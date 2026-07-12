'use strict';
// Integration test — exercises the REAL HTTP handlers + REAL SQL against a live
// PostgreSQL. Skipped unless DATABASE_URL is set, so `npm test` stays DB-free
// locally; CI provides a postgres:16 service container (see
// .github/workflows/test.yml). This is the layer that proves the ownership gate
// is enforced server-side (not just hidden in the UI), including IDOR-style
// cross-user writes, the legacy null-owner grandfather path, and the backfill.
const test = require('node:test');
const assert = require('node:assert');

const HAS_DB = !!process.env.DATABASE_URL;
// The handlers verify HMAC-signed session cookies, so a secret must be present.
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'integration-test-secret';

test(
  'ownership enforcement (integration)',
  { skip: HAS_DB ? false : 'DATABASE_URL not set' },
  async (t) => {
    const { query, ensureSchema, pool, backfillFamilyOwners } = require('../api/_lib/db');
    const auth = require('../api/_lib/auth');
    const families = require('../api/families');
    const members = require('../api/members');
    const photo = require('../api/photo');
    const familyPhoto = require('../api/family-photo');

    // ── harness ────────────────────────────────────────────────
    function cookieFor(kakaoId, nickname) {
      const token = auth.signData({
        kakao_id: kakaoId == null ? '' : String(kakaoId),
        nickname: nickname || '익명',
        exp: Date.now() + 3600 * 1000,
      });
      return `${auth.COOKIE_NAME}=${token}`;
    }
    function mockRes() {
      return {
        statusCode: 200,
        body: undefined,
        _headers: {},
        status(c) { this.statusCode = c; return this; },
        json(o) { this.body = o; return this; },
        setHeader(k, v) { this._headers[String(k).toLowerCase()] = v; },
        getHeader(k) { return this._headers[String(k).toLowerCase()]; },
        end(b) { this.body = b; return this; },
      };
    }
    async function call(handler, { method, query: q, body, as }) {
      const req = { method, query: q || {}, body: body || {}, headers: {} };
      if (as) req.headers.cookie = cookieFor(as.id, as.nick);
      const res = mockRes();
      await handler(req, res);
      return res;
    }

    const OWNER = { id: 111, nick: 'Owner-Alice' };
    const OTHER = { id: 222, nick: 'Other-Bob' };

    // Clean slate. ensureSchema() creates the tables (+ runs the one-shot
    // backfill on the empty DB); TRUNCATE keeps the run idempotent.
    await ensureSchema();
    await query('TRUNCATE family_member, family, app_user RESTART IDENTITY CASCADE');
    await query('INSERT INTO app_user (kakao_id, nickname) VALUES ($1,$2),($3,$4)', [
      OWNER.id, OWNER.nick, OTHER.id, OTHER.nick,
    ]);
    t.after(async () => { await pool.end(); });

    // Helper: create an owned family, return its id.
    async function newOwnedFamily(name) {
      const res = await call(families, { method: 'POST', as: OWNER, body: { friend_name: name } });
      assert.strictEqual(res.statusCode, 201);
      return res.body.id;
    }

    await t.test('create stamps owner_kakao_id + created_by', async () => {
      const id = await newOwnedFamily('앨리스네');
      const row = (await query('SELECT owner_kakao_id, created_by FROM family WHERE id=$1', [id])).rows[0];
      assert.strictEqual(String(row.owner_kakao_id), String(OWNER.id));
      assert.strictEqual(row.created_by, OWNER.nick);
    });

    await t.test('family: owner may update, non-owner gets 403', async () => {
      const id = await newOwnedFamily('가족1');
      const ok = await call(families, { method: 'PUT', query: { id }, as: OWNER, body: { friend_name: '가족1-수정' } });
      assert.strictEqual(ok.statusCode, 200);
      const bad = await call(families, { method: 'PUT', query: { id }, as: OTHER, body: { friend_name: '탈취' } });
      assert.strictEqual(bad.statusCode, 403);
    });

    await t.test('family: non-owner cannot delete (403)', async () => {
      const id = await newOwnedFamily('가족2');
      const bad = await call(families, { method: 'DELETE', query: { id }, as: OTHER });
      assert.strictEqual(bad.statusCode, 403);
      // still there
      assert.strictEqual((await query('SELECT 1 FROM family WHERE id=$1', [id])).rowCount, 1);
    });

    await t.test('member: inherits family owner — non-owner blocked, owner allowed', async () => {
      const famId = await newOwnedFamily('가족3');
      // non-owner cannot add
      const badAdd = await call(members, {
        method: 'POST', as: OTHER, body: { family_id: famId, name: '침입자', relation: '기타' },
      });
      assert.strictEqual(badAdd.statusCode, 403);
      // owner adds
      const add = await call(members, {
        method: 'POST', as: OWNER, body: { family_id: famId, name: '자녀1', relation: '자녀' },
      });
      assert.strictEqual(add.statusCode, 201);
      const memberId = add.body.id;
      // non-owner cannot update / owner can
      const badUpd = await call(members, {
        method: 'PUT', query: { id: memberId }, as: OTHER, body: { name: '변조', relation: '자녀' },
      });
      assert.strictEqual(badUpd.statusCode, 403);
      const okUpd = await call(members, {
        method: 'PUT', query: { id: memberId }, as: OWNER, body: { name: '자녀1-수정', relation: '자녀' },
      });
      assert.strictEqual(okUpd.statusCode, 200);
      // non-owner cannot delete
      const badDel = await call(members, { method: 'DELETE', query: { id: memberId }, as: OTHER });
      assert.strictEqual(badDel.statusCode, 403);
    });

    await t.test('photos: non-owner gets 403 on member + family photo writes', async () => {
      const famId = await newOwnedFamily('가족4');
      const add = await call(members, {
        method: 'POST', as: OWNER, body: { family_id: famId, name: '멤버', relation: '본인' },
      });
      const memberId = add.body.id;
      const badMemberPhoto = await call(photo, {
        method: 'POST', query: { memberId }, as: OTHER, body: { mime: 'image/png', dataBase64: 'AAAA' },
      });
      assert.strictEqual(badMemberPhoto.statusCode, 403);
      const badFamilyPhoto = await call(familyPhoto, {
        method: 'POST', query: { familyId: famId }, as: OTHER, body: { mime: 'image/png', dataBase64: 'AAAA' },
      });
      assert.strictEqual(badFamilyPhoto.statusCode, 403);
    });

    await t.test('legacy family (owner NULL) is editable by anyone', async () => {
      const legacy = (await query(
        "INSERT INTO family (friend_name, updated_by) VALUES ('레거시', 'someone') RETURNING id"
      )).rows[0].id;
      const res = await call(families, { method: 'PUT', query: { id: legacy }, as: OTHER, body: { friend_name: '레거시-수정' } });
      assert.strictEqual(res.statusCode, 200);
    });

    await t.test('backfill assigns owner from a uniquely-named updated_by, then gates', async () => {
      const legacy = (await query(
        'INSERT INTO family (friend_name, updated_by) VALUES ($1,$2) RETURNING id', ['백필대상', OWNER.nick]
      )).rows[0].id;
      await backfillFamilyOwners(query);
      const row = (await query('SELECT owner_kakao_id FROM family WHERE id=$1', [legacy])).rows[0];
      assert.strictEqual(String(row.owner_kakao_id), String(OWNER.id));
      // now a non-owner is blocked on the backfilled row
      const bad = await call(families, { method: 'PUT', query: { id: legacy }, as: OTHER, body: { friend_name: 'x' } });
      assert.strictEqual(bad.statusCode, 403);
    });

    await t.test('backfill leaves an ambiguous (duplicate) nickname NULL', async () => {
      await query('INSERT INTO app_user (kakao_id, nickname) VALUES ($1,$2),($3,$4)', [333, 'Dup', 444, 'Dup']);
      const legacy = (await query(
        "INSERT INTO family (friend_name, updated_by) VALUES ('중복닉', 'Dup') RETURNING id"
      )).rows[0].id;
      await backfillFamilyOwners(query);
      const row = (await query('SELECT owner_kakao_id FROM family WHERE id=$1', [legacy])).rows[0];
      assert.strictEqual(row.owner_kakao_id, null);
    });
  }
);
