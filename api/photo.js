// /api/photo — 구성원 프로필 사진 (PostgreSQL BYTEA)
//   POST   /api/photo?memberId=1   { mime, dataBase64 }  업로드/교체
//   GET    /api/photo?memberId=1   바이너리 스트리밍 (ETag + 304 지원)
//   DELETE /api/photo?memberId=1   사진 삭제
const { query, ensureSchema } = require('./_lib/db');
const { requireSession } = require('./_lib/auth');
const { canEdit } = require('./_lib/ownership');
const { validatePhoto } = require('./_lib/photo-util');

module.exports = async function handler(req, res) {
  try {
    await ensureSchema();
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database unavailable' });
  }

  const session = requireSession(req, res);
  if (!session) return; // 401 already sent

  const memberId = req.query && req.query.memberId ? Number(req.query.memberId) : null;
  if (!memberId) return res.status(400).json({ error: 'memberId is required' });

  try {
    switch (req.method) {
      case 'GET':
        return await getPhoto(req, res, memberId);
      case 'POST':
        return await putPhoto(req, res, memberId, session);
      case 'DELETE':
        return await deletePhoto(res, memberId, session);
      default:
        return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

async function getPhoto(req, res, memberId) {
  const r = await query(
    'SELECT photo, photo_mime, photo_updated_at FROM family_member WHERE id = $1',
    [memberId]
  );
  if (!r.rows.length || !r.rows[0].photo) {
    return res.status(404).json({ error: 'Not found' });
  }
  const row = r.rows[0];
  const epoch = row.photo_updated_at ? new Date(row.photo_updated_at).getTime() : 0;
  const etag = `"${epoch}"`;

  // Versioned URL (?v=photo_updated_at) → safe to cache long-term in the browser.
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.setHeader('ETag', etag);

  if (req.headers['if-none-match'] === etag) {
    res.statusCode = 304;
    return res.end();
  }

  res.setHeader('Content-Type', row.photo_mime || 'application/octet-stream');
  res.statusCode = 200;
  return res.end(row.photo); // BYTEA is returned as a Node Buffer
}

async function putPhoto(req, res, memberId, session) {
  if (!(await requireMemberOwner(res, memberId, session))) return; // 404/403 sent
  const b = req.body || {};
  const v = validatePhoto({ mime: b.mime, dataBase64: b.dataBase64 });
  if (!v.ok) return res.status(v.status).json({ error: v.error });

  const r = await query(
    `UPDATE family_member
        SET photo = $1, photo_mime = $2, photo_updated_at = now()
      WHERE id = $3
      RETURNING photo_updated_at`,
    [v.buffer, v.mime, memberId]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ ok: true, photo_updated_at: r.rows[0].photo_updated_at });
}

async function deletePhoto(res, memberId, session) {
  if (!(await requireMemberOwner(res, memberId, session))) return; // 404/403 sent
  const r = await query(
    `UPDATE family_member
        SET photo = NULL, photo_mime = NULL, photo_updated_at = NULL
      WHERE id = $1`,
    [memberId]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ ok: true });
}

// Ownership gate: a member inherits its family's owner. Returns true if the
// session may edit, otherwise writes 404/403 and returns false.
async function requireMemberOwner(res, memberId, session) {
  const r = await query(
    `SELECT f.owner_kakao_id
       FROM family_member m
       JOIN family f ON f.id = m.family_id
      WHERE m.id = $1`,
    [memberId]
  );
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
