// POST /api/auth/invite  { code }
// Completes registration for a Kakao-authenticated but not-yet-registered user.
// Reads the signed "pending" cookie (set by the OAuth callback), checks the
// invite code, upserts app_user, then issues a full session.
const { query, ensureSchema } = require('../_lib/db');
const {
  readPendingCookie,
  verifyPendingToken,
  clearPendingCookie,
  verifyInviteCode,
  issueSession,
} = require('../_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const pending = verifyPendingToken(readPendingCookie(req));
  if (!pending) {
    return res.status(401).json({ error: 'Invite session expired — please sign in again' });
  }

  const body = req.body || {};
  if (!verifyInviteCode(body.code)) {
    return res.status(401).json({ error: 'Invalid invite code' });
  }

  try {
    await ensureSchema();
    await query(
      `INSERT INTO app_user (kakao_id, nickname, status)
       VALUES ($1, $2, 'active')
       ON CONFLICT (kakao_id)
       DO UPDATE SET nickname = EXCLUDED.nickname, status = 'active'`,
      [pending.kakao_id, pending.nickname || null]
    );
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database unavailable' });
  }

  clearPendingCookie(res);
  issueSession(res, { kakao_id: pending.kakao_id, nickname: pending.nickname });
  return res.status(200).json({ nickname: pending.nickname || '익명' });
};
