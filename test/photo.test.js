'use strict';
const test = require('node:test');
const assert = require('node:assert');

const { isAllowedMime, validatePhoto, MAX_BYTES } = require('../api/_lib/photo-util');

test('isAllowedMime whitelist', () => {
  assert.strictEqual(isAllowedMime('image/jpeg'), true);
  assert.strictEqual(isAllowedMime('image/png'), true);
  assert.strictEqual(isAllowedMime('image/webp'), true);
  assert.strictEqual(isAllowedMime('image/gif'), false);
  assert.strictEqual(isAllowedMime('application/pdf'), false);
  assert.strictEqual(isAllowedMime(''), false);
  assert.strictEqual(isAllowedMime(undefined), false);
});

test('validatePhoto rejects unsupported mime', () => {
  const r = validatePhoto({
    mime: 'image/gif',
    dataBase64: Buffer.from([1, 2, 3]).toString('base64'),
  });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.status, 400);
});

test('validatePhoto accepts a small valid image', () => {
  const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const r = validatePhoto({ mime: 'image/png', dataBase64: bytes.toString('base64') });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.mime, 'image/png');
  assert.ok(Buffer.isBuffer(r.buffer));
  assert.strictEqual(r.buffer.length, 4);
});

test('validatePhoto enforces the 3MB size guard', () => {
  const atLimit = Buffer.alloc(MAX_BYTES, 0x41);
  const okRes = validatePhoto({ mime: 'image/jpeg', dataBase64: atLimit.toString('base64') });
  assert.strictEqual(okRes.ok, true);

  const overLimit = Buffer.alloc(MAX_BYTES + 1, 0x41);
  const badRes = validatePhoto({ mime: 'image/jpeg', dataBase64: overLimit.toString('base64') });
  assert.strictEqual(badRes.ok, false);
  assert.strictEqual(badRes.status, 400);
  assert.match(badRes.error, /3MB/);
});

test('validatePhoto rejects missing / empty data', () => {
  assert.strictEqual(validatePhoto({ mime: 'image/png', dataBase64: '' }).ok, false);
  assert.strictEqual(validatePhoto({ mime: 'image/png' }).ok, false);
  assert.strictEqual(validatePhoto({}).ok, false);
  assert.strictEqual(validatePhoto().ok, false);
});
