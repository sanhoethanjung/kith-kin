// Oracle 연결 헬퍼 — node-oracledb Thin 모드 (Oracle Client 설치 불필요)
// 서버리스 환경에서 커넥션 풀을 모듈 스코프에 캐시하여 콜드스타트 간 재사용.
const oracledb = require('oracledb');

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB];

let poolPromise;

function getPool() {
  if (!poolPromise) {
    poolPromise = oracledb.createPool({
      user: process.env.ORACLE_USER,
      password: process.env.ORACLE_PASSWORD,
      connectString: process.env.ORACLE_CONNECT_STRING,
      poolMin: 0,
      poolMax: 4,
      poolTimeout: 60,
    });
  }
  return poolPromise;
}

async function withConnection(fn) {
  const pool = await getPool();
  const conn = await pool.getConnection();
  try {
    return await fn(conn);
  } finally {
    try {
      await conn.close();
    } catch (_) {
      /* ignore close errors */
    }
  }
}

module.exports = { oracledb, getPool, withConnection };
