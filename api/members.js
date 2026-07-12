// /api/members — 가족 구성원(family_member) CRUD
//   GET    /api/members?familyId=1   특정 가정의 구성원 목록
//   GET    /api/members?id=1         구성원 단건
//   POST   /api/members              생성 { family_id(필수), name(필수), relation(필수), birthday, memo }
//   PUT    /api/members?id=1         수정
//   DELETE /api/members?id=1         삭제
// 조회 응답에는 BYTEA(photo)를 싣지 않고 has_photo / photo_updated_at 만 노출한다.
// 쓰기(생성/수정/삭제) 시 소속 가정의 updated_at / updated_by 를 갱신한다.
const { query, ensureSchema } = require('./_lib/db');
const { requireSession } = require('./_lib/auth');
const { canEdit } = require('./_lib/ownership');
const { normGender } = require('./_lib/member-util');

const RELATIONS = ['본인', '배우자', '자녀', '부모', '형제자매', '기타'];
const INVALID = Symbol('invalid-date');

// Columns returned to clients — photo (BYTEA) intentionally excluded.
const SELECT_COLS = `id, family_id, name, relation, birthday, gender, memo,
  (photo IS NOT NULL) AS has_photo, photo_mime, photo_updated_at`;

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
  const familyId = req.query && req.query.familyId ? Number(req.query.familyId) : null;

  try {
    switch (req.method) {
      case 'GET':
        return id ? await getOne(res, id) : await list(res, familyId);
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

async function list(res, familyId) {
  if (!familyId) return res.status(400).json({ error: 'familyId is required' });
  const r = await query(
    `SELECT ${SELECT_COLS} FROM family_member WHERE family_id = $1 ORDER BY id`,
    [familyId]
  );
  return res.status(200).json(r.rows);
}

async function getOne(res, id) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const r = await query(`SELECT ${SELECT_COLS} FROM family_member WHERE id = $1`, [id]);
  if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json(r.rows[0]);
}

async function create(req, res, session) {
  const b = req.body || {};
  if (!b.family_id) return res.status(400).json({ error: 'family_id is required' });
  if (!b.name) return res.status(400).json({ error: 'name is required' });
  if (!b.relation) return res.status(400).json({ error: 'relation is required' });
  if (!RELATIONS.includes(b.relation)) {
    return res.status(400).json({ error: 'invalid relation' });
  }
  const birthday = normDate(b.birthday);
  if (birthday === INVALID) return res.status(400).json({ error: 'invalid birthday (expected YYYY-MM-DD)' });
  const gender = normGender(b.gender);
  if (gender === undefined) return res.status(400).json({ error: 'invalid gender (expected 남/여/미지정)' });

  const familyId = Number(b.family_id);
  // Members inherit their family's owner — gate on the family.
  if (!(await requireFamilyOwnerById(res, familyId, session))) return; // 404/403 sent
  const r = await query(
    `INSERT INTO family_member (family_id, name, relation, birthday, gender, memo)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id`,
    [familyId, str(b.name), b.relation, birthday, gender, str(b.memo)]
  );
  await touchFamily(familyId, session.nickname);
  return res.status(201).json({ id: r.rows[0].id });
}

async function update(req, res, id, session) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const b = req.body || {};
  if (!b.name) return res.status(400).json({ error: 'name is required' });
  if (!b.relation) return res.status(400).json({ error: 'relation is required' });
  if (!RELATIONS.includes(b.relation)) {
    return res.status(400).json({ error: 'invalid relation' });
  }
  const birthday = normDate(b.birthday);
  if (birthday === INVALID) return res.status(400).json({ error: 'invalid birthday (expected YYYY-MM-DD)' });
  const gender = normGender(b.gender);
  if (gender === undefined) return res.status(400).json({ error: 'invalid gender (expected 남/여/미지정)' });

  // Resolve + gate on the owning family *before* writing.
  const familyId = await requireMemberFamilyOwner(res, id, session);
  if (familyId == null) return; // 404/403 sent

  const r = await query(
    `UPDATE family_member
        SET name = $1, relation = $2, birthday = $3, gender = $4, memo = $5
      WHERE id = $6
      RETURNING family_id`,
    [str(b.name), b.relation, birthday, gender, str(b.memo), id]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  await touchFamily(r.rows[0].family_id, session.nickname);
  return res.status(200).json({ id, updated: r.rowCount });
}

async function remove(res, id, session) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  // Resolve + gate on the owning family *before* deleting.
  const familyId = await requireMemberFamilyOwner(res, id, session);
  if (familyId == null) return; // 404/403 sent
  const r = await query('DELETE FROM family_member WHERE id = $1 RETURNING family_id', [id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  await touchFamily(r.rows[0].family_id, session.nickname);
  return res.status(200).json({ id, deleted: r.rowCount });
}

// Ownership gate for a family by id. Returns true if the session may edit,
// otherwise writes 404 (missing) / 403 (forbidden) and returns false.
async function requireFamilyOwnerById(res, familyId, session) {
  const r = await query('SELECT owner_kakao_id FROM family WHERE id = $1', [familyId]);
  if (!r.rows.length) {
    res.status(404).json({ error: 'Family not found' });
    return false;
  }
  if (!canEdit(r.rows[0].owner_kakao_id, session.kakao_id)) {
    res.status(403).json({ error: 'Forbidden: 생성자만 수정할 수 있습니다' });
    return false;
  }
  return true;
}

// Ownership gate for a member by id (owner is inherited from its family).
// Returns the family_id on success, otherwise writes 404/403 and returns null.
async function requireMemberFamilyOwner(res, memberId, session) {
  const r = await query(
    `SELECT f.owner_kakao_id, m.family_id
       FROM family_member m
       JOIN family f ON f.id = m.family_id
      WHERE m.id = $1`,
    [memberId]
  );
  if (!r.rows.length) {
    res.status(404).json({ error: 'Not found' });
    return null;
  }
  if (!canEdit(r.rows[0].owner_kakao_id, session.kakao_id)) {
    res.status(403).json({ error: 'Forbidden: 생성자만 수정할 수 있습니다' });
    return null;
  }
  return r.rows[0].family_id;
}

async function touchFamily(familyId, name) {
  await query('UPDATE family SET updated_at = now(), updated_by = $1 WHERE id = $2', [
    name,
    familyId,
  ]);
}

// Empty/null -> null. 'YYYY-MM-DD' -> same string. Anything else -> INVALID sentinel.
function normDate(v) {
  if (v == null || v === '') return null;
  const s = String(v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return INVALID;
  return s;
}

function str(v) {
  return v != null && v !== '' ? String(v) : null;
}
