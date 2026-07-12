// /api/families — 가정(family) CRUD (Vercel Node Serverless Function)
//   GET    /api/families            목록 (?q= 검색: friend_name·memo·구성원 name·relation)
//   GET    /api/families?id=1       단건
//   POST   /api/families            생성  { friend_name(필수), phone, email, address, memo }
//   PUT    /api/families?id=1       수정  (friend_name 필수)
//   DELETE /api/families?id=1       삭제 (구성원은 ON DELETE CASCADE)
const { query, ensureSchema } = require('./_lib/db');
const { requireSession } = require('./_lib/auth');
const { canEdit } = require('./_lib/ownership');

module.exports = async function handler(req, res) {
  try {
    await ensureSchema();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database unavailable' });
  }

  const session = requireSession(req, res);
  if (!session) return; // 401 already sent

  const id = req.query && req.query.id ? Number(req.query.id) : null;

  try {
    switch (req.method) {
      case 'GET':
        return id ? await getOne(res, id) : await list(req, res);
      case 'POST':
        return await create(req, res, session);
      case 'PUT':
        return await update(req, res, id, session);
      case 'DELETE':
        return await remove(res, id, session);
      default:
        return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

// Column projections shared by list/getOne. The photo BYTEA is deliberately
// excluded (served separately by /api/family-photo); only a boolean flag +
// metadata are returned so cards can build the <img> URL.
const FAMILY_COLS =
  'id, friend_name, phone, email, address, memo, owner_kakao_id, created_by, updated_by, updated_at, ' +
  '(photo IS NOT NULL) AS has_photo, photo_mime, photo_updated_at';
// Same projection, qualified for the search JOIN (photo lives on the family row).
const FAMILY_COLS_F =
  'f.id, f.friend_name, f.phone, f.email, f.address, f.memo, f.owner_kakao_id, f.created_by, f.updated_by, f.updated_at, ' +
  '(f.photo IS NOT NULL) AS has_photo, f.photo_mime, f.photo_updated_at';

async function list(req, res) {
  const q = ((req.query && req.query.q) || '').trim();
  if (q) {
    const kw = `%${q.toLowerCase()}%`;
    const r = await query(
      `SELECT DISTINCT ${FAMILY_COLS_F}
         FROM family f
         LEFT JOIN family_member m ON m.family_id = f.id
        WHERE LOWER(f.friend_name) LIKE $1
           OR LOWER(COALESCE(f.memo, '')) LIKE $1
           OR LOWER(COALESCE(m.name, '')) LIKE $1
           OR LOWER(COALESCE(m.relation, '')) LIKE $1
        ORDER BY f.friend_name`,
      [kw]
    );
    return res.status(200).json(r.rows);
  }
  const r = await query(`SELECT ${FAMILY_COLS} FROM family ORDER BY friend_name`, []);
  return res.status(200).json(r.rows);
}

async function getOne(res, id) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const r = await query(`SELECT ${FAMILY_COLS} FROM family WHERE id = $1`, [id]);
  if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json(r.rows[0]);
}

async function create(req, res, session) {
  const b = req.body || {};
  if (!b.friend_name) return res.status(400).json({ error: 'friend_name is required' });
  // Stamp ownership at creation. An empty kakao_id stays NULL (leaves the row
  // legacy/grandfathered) rather than failing the BIGINT cast.
  const ownerId = ownerIdOf(session);
  const r = await query(
    `INSERT INTO family (friend_name, phone, email, address, memo, owner_kakao_id, created_by, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
     RETURNING id`,
    [str(b.friend_name), str(b.phone), str(b.email), str(b.address), str(b.memo), ownerId, session.nickname, session.nickname]
  );
  return res.status(201).json({ id: r.rows[0].id });
}

async function update(req, res, id, session) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const b = req.body || {};
  if (!b.friend_name) return res.status(400).json({ error: 'friend_name is required' });
  const gate = await requireOwner(res, id, session);
  if (!gate) return; // 404/403 already sent
  // owner_kakao_id / created_by are immutable — not touched here.
  const r = await query(
    `UPDATE family
        SET friend_name = $1, phone = $2, email = $3, address = $4, memo = $5,
            updated_by = $6, updated_at = now()
      WHERE id = $7`,
    [str(b.friend_name), str(b.phone), str(b.email), str(b.address), str(b.memo), session.nickname, id]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ id, updated: r.rowCount });
}

async function remove(res, id, session) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const gate = await requireOwner(res, id, session);
  if (!gate) return; // 404/403 already sent
  const r = await query('DELETE FROM family WHERE id = $1', [id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ id, deleted: r.rowCount });
}

// Empty kakao_id -> null (keeps the row legacy, avoids a BIGINT cast error).
function ownerIdOf(session) {
  return session && session.kakao_id ? String(session.kakao_id) : null;
}

// Ownership gate: returns true if the session may edit family `id`, otherwise
// writes a 404 (missing) or 403 (forbidden) response and returns false.
async function requireOwner(res, id, session) {
  const r = await query('SELECT owner_kakao_id FROM family WHERE id = $1', [id]);
  if (!r.rows.length) {
    res.status(404).json({ error: 'Not found' });
    return false;
  }
  if (!canEdit(r.rows[0].owner_kakao_id, session.kakao_id)) {
    res.status(403).json({ error: 'Forbidden: 생성자만 수정할 수 있습니다' });
    return false;
  }
  return true;
}

// Empty string -> NULL, otherwise stringified value.
function str(v) {
  return v != null && v !== '' ? String(v) : null;
}
