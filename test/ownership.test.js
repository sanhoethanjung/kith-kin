'use strict';
const test = require('node:test');
const assert = require('node:assert');

const { canEdit } = require('../api/_lib/ownership');

test('legacy rows (null/undefined/empty owner) are editable by anyone', () => {
  assert.strictEqual(canEdit(null, '123'), true);
  assert.strictEqual(canEdit(undefined, '123'), true);
  assert.strictEqual(canEdit('', '123'), true);
  assert.strictEqual(canEdit(null, ''), true); // even without a session id
});

test('owner may edit — string/number ids compare by String()', () => {
  assert.strictEqual(canEdit('123', '123'), true);
  assert.strictEqual(canEdit(123, '123'), true); // BIGINT may arrive as number
  assert.strictEqual(canEdit('123', 123), true);
});

test('non-owner is denied', () => {
  assert.strictEqual(canEdit('123', '456'), false);
});

test('an owned row is not editable by an empty session id', () => {
  assert.strictEqual(canEdit('123', ''), false);
  assert.strictEqual(canEdit('123', null), false);
});
