// GET /api/auth/kakao/callback?code=&state=
// 1. Verify the CSRF state against the signed cookie.
// 2. Exchange the code for an access token, then fetch the Kakao profile.
// 3a. Known active user  -> issue a session, redirect to /.
// 3b. Unknown user       -> stash a signed "pending" cookie, redirect to
//     /?invite=1 so the SPA can collect an invite code.
const { query, ensureSchema } = require('../../_lib/db');
const {
  readStateCookie,
  clearStateCookie,
  verifyState,
  issueSession,
  createPendingToken,
  setPendingCookie,
} = require('../../_lib/auth');
const { exchangeToken, fetchUser } = require('../../_lib/kakao');

// Redirect helper — keep failures on the SPA (`/`) rather than dumping JSON.
function redirect(res, location) {
  res.setHeader('Location', location);
  return res.status(302).end();
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const code = req.query && req.query.code;
  const state = req.query && req.query.state;

  // Validate CSRF state first; consume the cookie regardless of outcome.
  const cookieToken = readStateCookie(req);
  clearStateCookie(res);
  if (!code || !verifyState(cookieToken, state)) {
    return redirect(res, '/?error=state');
  }

  const clientId = process.env.KAKAO_REST_API_KEY;
  const clientSecret = process.env.KAKAO_CLIENT_SECRET;
  const redirectUri = process.env.KAKAO_REDIRECT_URI;
  if (!clientId || !redirectUri) {
    return res.status(500).json({ error: 'Kakao login is not configured' });
  }

  let user;
  try {
    const accessToken = await exchangeToken({ code, clientId, clientSecret, redirectUri });
    user = await fetchUser({ accessToken });
  } catch (err) {
    console.error(err);
    return redirect(res, '/?error=kakao');
  }

  const kakaoId = user.kakao_id;
  const nickname = user.nickname || '';

  try {
    await ensureSchema();
    const r = await query(
      'SELECT nickname, status FROM app_user WHERE kakao_id = $1',
      [kakaoId]
    );
    if (r.rows.length && r.rows[0].status === 'active') {
      // Prefer the stored nickname; fall back to the freshly fetched one.
      issueSession(res, { kakao_id: kakaoId, nickname: r.rows[0].nickname || nickname });
      return redirect(res, '/');
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Database unavailable' });
  }

  // Not registered yet -> hand off to the invite-code step.
  setPendingCookie(res, createPendingToken({ kakao_id: kakaoId, nickname }));
  return redirect(res, '/?invite=1');
};
