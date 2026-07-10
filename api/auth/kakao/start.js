// GET /api/auth/kakao/start
// Generates a CSRF state (signed HttpOnly cookie) and 302-redirects the browser
// to Kakao's authorize endpoint requesting the profile_nickname scope.
const { createState, setStateCookie } = require('../../_lib/auth');
const { authorizeUrl } = require('../../_lib/kakao');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const clientId = process.env.KAKAO_REST_API_KEY;
  const redirectUri = process.env.KAKAO_REDIRECT_URI;
  if (!clientId || !redirectUri) {
    return res.status(500).json({ error: 'Kakao login is not configured' });
  }

  const { nonce, token } = createState();
  setStateCookie(res, token);

  res.setHeader('Location', authorizeUrl({ clientId, redirectUri, state: nonce }));
  return res.status(302).end();
};
