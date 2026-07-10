// /api/family-photo — 가정(family) 대표 사진 (PostgreSQL BYTEA)
//   POST   /api/family-photo?familyId=1   { mime, dataBase64 }  업로드/교체
//   GET    /api/family-photo?familyId=1   바이너리 스트리밍 (ETag + 304 지원)
//   DELETE /api/family-photo?familyId=1   사진 삭제
const { query, ensureSchema } = require('./_lib/db');
const { requireSession } = require('./_lib/auth');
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

  const familyId = req.query && req.query.familyId ? Number(req.query.familyId) : null;
  if (!familyId) return res.status(400).json({ error: 'familyId is required' });

  try {
    switch (req.method) {
      case 'GET':
        return await getPhoto(req, res, familyId);
      case 'POST':
        return await putPhoto(req, res, familyId);
      case 'DELETE':
        return await deletePhoto(res, familyId);
      default:
        return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

async function getPhoto(req, res, familyId) {
  const r = await query(
    'SELECT photo, photo_mime, photo_updated_at FROM family WHERE id = $1',
    [familyId]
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

async function putPhoto(req, res, familyId) {
  const b = req.body || {};
  const v = validatePhoto({ mime: b.mime, dataBase64: b.dataBase64 });
  if (!v.ok) return res.status(v.status).json({ error: v.error });

  const r = await query(
    `UPDATE family
        SET photo = $1, photo_mime = $2, photo_updated_at = now()
      WHERE id = $3
      RETURNING photo_updated_at`,
    [v.buffer, v.mime, familyId]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ ok: true, photo_updated_at: r.rows[0].photo_updated_at });
}

async function deletePhoto(res, familyId) {
  const r = await query(
    `UPDATE family
        SET photo = NULL, photo_mime = NULL, photo_updated_at = NULL
      WHERE id = $1`,
    [familyId]
  );
  if (!r.rowCount) return res.status(404).json({ error: 'Not found' });
  return res.status(200).json({ ok: true });
}
