// GET /api/me -> { kakao_id, nickname } for the current session, else 401.
// Lets the SPA resolve login state + header nickname without a page reload
// after the Kakao redirect.
const { requireSession } = require('./_lib/auth');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const session = requireSession(req, res);
  if (!session) return; // 401 already sent
  return res.status(200).json({ kakao_id: session.kakao_id, nickname: session.nickname });
};
