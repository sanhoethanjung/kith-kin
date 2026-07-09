// Stateless, HMAC-signed cookie sessions (no DB session table).
// Cookie value = base64url(JSON payload) + '.' + base64url(HMAC-SHA256(payload)).
// Only Node's built-in `crypto` is used — no external dependency.
const crypto = require('crypto');

const COOKIE_NAME = 'kk_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_AGE_SEC = 7 * 24 * 60 * 60; // 604800

function b64url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return Buffer.from(s, 'base64');
}

function sign(payloadB64) {
  const secret = process.env.SESSION_SECRET || '';
  return b64url(crypto.createHmac('sha256', secret).update(payloadB64).digest());
}

function serialize(session) {
  const payloadB64 = b64url(Buffer.from(JSON.stringify(session), 'utf8'));
  return payloadB64 + '.' + sign(payloadB64);
}

// Verify signature + expiry. Returns { name } or null.
function deserialize(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  const expected = sign(payloadB64);
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  let session;
  try {
    session = JSON.parse(b64urlDecode(payloadB64).toString('utf8'));
  } catch (_) {
    return null;
  }
  if (!session || typeof session.exp !== 'number' || Date.now() > session.exp) return null;
  return { name: session.name };
}

function appendSetCookie(res, cookie) {
  const prev = res.getHeader && res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', cookie);
  else if (Array.isArray(prev)) res.setHeader('Set-Cookie', prev.concat(cookie));
  else res.setHeader('Set-Cookie', [prev, cookie]);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

function issueSession(res, { name } = {}) {
  const session = { name: name || '익명', exp: Date.now() + SESSION_TTL_MS };
  const token = serialize(session);
  appendSetCookie(
    res,
    `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${MAX_AGE_SEC}`
  );
  return session;
}

function readSession(req) {
  const header = req && req.headers && req.headers.cookie;
  const token = parseCookies(header)[COOKIE_NAME];
  if (!token) return null;
  return deserialize(token);
}

// Returns the session if valid, otherwise writes a 401 JSON response and returns null.
function requireSession(req, res) {
  const session = readSession(req);
  if (!session) {
    res.status(401).json({ error: 'Unauthorized' });
    return null;
  }
  return session;
}

function clearSession(res) {
  appendSetCookie(
    res,
    `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`
  );
}

function verifyPassword(pw) {
  const expected = process.env.APP_PASSWORD;
  if (!expected || typeof pw !== 'string') return false;
  const a = Buffer.from(pw);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

module.exports = {
  COOKIE_NAME,
  issueSession,
  readSession,
  requireSession,
  clearSession,
  verifyPassword,
};
