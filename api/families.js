// /api/families — 친구 가족정보 CRUD (Vercel Node Serverless Function)
//   GET    /api/families           목록 (?q=검색어)
//   GET    /api/families?id=1      단건
//   POST   /api/families           생성
//   PUT    /api/families?id=1      수정
//   DELETE /api/families?id=1      삭제
const { withConnection, oracledb } = require('./_lib/db');
const { checkAuth } = require('./_lib/auth');

const COLUMNS = [
  'friend_name', 'spouse', 'children', 'parents',
  'birthday', 'phone', 'email', 'address', 'memo', 'updated_by',
];

module.exports = async function handler(req, res) {
  const auth = checkAuth(req);
  if (!auth.ok) return res.status(auth.status).json({ error: auth.msg });

  const id = req.query && req.query.id ? Number(req.query.id) : null;

  try {
    switch (req.method) {
      case 'GET':
        return id ? await getOne(res, id) : await list(req, res);
      case 'POST':
        return await create(req, res);
      case 'PUT':
        return await update(req, res, id);
      case 'DELETE':
        return await remove(res, id);
      default:
        return res.status(405).json({ error: 'Method not allowed' });
    }
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: err.message });
  }
};

async function list(req, res) {
  const q = ((req.query && req.query.q) || '').trim().toLowerCase();
  return withConnection(async (conn) => {
    let sql = 'SELECT * FROM friends_family';
    const binds = {};
    if (q) {
      sql += ` WHERE LOWER(friend_name) LIKE :kw
                OR LOWER(spouse)   LIKE :kw
                OR LOWER(children) LIKE :kw
                OR LOWER(memo)     LIKE :kw`;
      binds.kw = `%${q}%`;
    }
    sql += ' ORDER BY friend_name';
    const r = await conn.execute(sql, binds);
    res.status(200).json(r.rows);
  });
}

async function getOne(res, id) {
  return withConnection(async (conn) => {
    const r = await conn.execute('SELECT * FROM friends_family WHERE id = :id', { id });
    if (!r.rows.length) return res.status(404).json({ error: 'Not found' });
    res.status(200).json(r.rows[0]);
  });
}

async function create(req, res) {
  const b = req.body || {};
  if (!b.friend_name) return res.status(400).json({ error: 'friend_name is required' });
  return withConnection(async (conn) => {
    const binds = bindsFromBody(b);
    binds.id = { dir: oracledb.BIND_OUT, type: oracledb.NUMBER };
    const cols = COLUMNS.join(', ');
    const vals = COLUMNS.map((c) => `:${c}`).join(', ');
    const r = await conn.execute(
      `INSERT INTO friends_family (${cols}, updated_at)
       VALUES (${vals}, SYSTIMESTAMP)
       RETURNING id INTO :id`,
      binds,
      { autoCommit: true },
    );
    res.status(201).json({ id: r.outBinds.id[0] });
  });
}

async function update(req, res, id) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  const b = req.body || {};
  return withConnection(async (conn) => {
    const binds = bindsFromBody(b);
    binds.id = id;
    const setClause = COLUMNS.map((c) => `${c} = :${c}`).join(', ');
    const r = await conn.execute(
      `UPDATE friends_family
          SET ${setClause}, updated_at = SYSTIMESTAMP
        WHERE id = :id`,
      binds,
      { autoCommit: true },
    );
    if (!r.rowsAffected) return res.status(404).json({ error: 'Not found' });
    res.status(200).json({ id, updated: r.rowsAffected });
  });
}

async function remove(res, id) {
  if (!id) return res.status(400).json({ error: 'id is required' });
  return withConnection(async (conn) => {
    const r = await conn.execute(
      'DELETE FROM friends_family WHERE id = :id',
      { id },
      { autoCommit: true },
    );
    if (!r.rowsAffected) return res.status(404).json({ error: 'Not found' });
    res.status(200).json({ id, deleted: r.rowsAffected });
  });
}

function bindsFromBody(b) {
  const binds = {};
  for (const c of COLUMNS) {
    binds[c] = b[c] != null && b[c] !== '' ? String(b[c]) : null;
  }
  return binds;
}
