// Pure photo-payload validation helpers (no DB / no framework deps),
// so they can be unit-tested without a database connection.
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BYTES = 3 * 1024 * 1024; // 3 MB

function isAllowedMime(mime) {
  return typeof mime === 'string' && ALLOWED_MIME.includes(mime);
}

// Validate + decode a base64 image payload.
// Returns { ok: true, buffer, mime } or { ok: false, status, error }.
function validatePhoto({ mime, dataBase64 } = {}) {
  if (!isAllowedMime(mime)) {
    return { ok: false, status: 400, error: 'unsupported mime type' };
  }
  if (typeof dataBase64 !== 'string' || dataBase64.length === 0) {
    return { ok: false, status: 400, error: 'dataBase64 is required' };
  }
  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length === 0) {
    return { ok: false, status: 400, error: 'empty image' };
  }
  if (buffer.length > MAX_BYTES) {
    return { ok: false, status: 400, error: 'image exceeds 3MB limit' };
  }
  return { ok: true, buffer, mime };
}

module.exports = { ALLOWED_MIME, MAX_BYTES, isAllowedMime, validatePhoto };
