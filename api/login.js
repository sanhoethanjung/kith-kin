// POST /api/login  { password, name } -> issues an HttpOnly session cookie.
const { issueSession, verifyPassword } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const body = req.body || {};
  const name = (body.name && String(body.name).trim()) || '익명';
  if (!verifyPassword(body.password)) {
    return res.status(401).json({ error: 'Invalid password' });
  }
  issueSession(res, { name });
  return res.status(200).json({ name });
};
