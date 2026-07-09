// 단순 공유 비밀번호 인증. Authorization: Bearer <APP_PASSWORD> 헤더를 검사.
function checkAuth(req) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) {
    return { ok: false, status: 500, msg: 'APP_PASSWORD is not configured on the server' };
  }
  const header = req.headers['authorization'] || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : header;
  if (token !== expected) {
    return { ok: false, status: 401, msg: 'Unauthorized' };
  }
  return { ok: true };
}

module.exports = { checkAuth };
