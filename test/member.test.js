'use strict';
const test = require('node:test');
const assert = require('node:assert');

const { ageYears, ageMonths, ageLabel } = require('../api/_lib/age-util');
const { normGender } = require('../api/_lib/member-util');

// Fixed reference date so tests are deterministic (2026-07-10).
const NOW = new Date(2026, 6, 10);

test('ageYears computes 만 나이 with birthday-not-yet-reached handling', () => {
  assert.strictEqual(ageYears('2021-10-21', NOW), 4); // birthday later this year
  assert.strictEqual(ageYears('2021-07-10', NOW), 5); // birthday is today
  assert.strictEqual(ageYears('2021-07-11', NOW), 4); // birthday tomorrow
  assert.strictEqual(ageYears('2000-01-01', NOW), 26);
});

test('ageYears returns null for missing/invalid/future dates', () => {
  assert.strictEqual(ageYears(null, NOW), null);
  assert.strictEqual(ageYears('', NOW), null);
  assert.strictEqual(ageYears('not-a-date', NOW), null);
  assert.strictEqual(ageYears('2021-13-40', NOW), null);
  assert.strictEqual(ageYears('2030-01-01', NOW), null); // future
});

test('ageMonths computes whole months for infants', () => {
  assert.strictEqual(ageMonths('2026-01-10', NOW), 6);
  assert.strictEqual(ageMonths('2026-07-01', NOW), 0);
  assert.strictEqual(ageMonths('2025-07-10', NOW), 12);
});

test('ageLabel picks 세 for >=1yr and 개월 for infants', () => {
  assert.strictEqual(ageLabel('2021-10-21', NOW), '만 4세');
  assert.strictEqual(ageLabel('2026-01-10', NOW), '6개월');
  assert.strictEqual(ageLabel('2026-07-05', NOW), '0개월');
  assert.strictEqual(ageLabel(null, NOW), '');
  assert.strictEqual(ageLabel('2030-01-01', NOW), '');
});

test('normGender is lenient: empty/미지정 -> null', () => {
  assert.strictEqual(normGender(null), null);
  assert.strictEqual(normGender(''), null);
  assert.strictEqual(normGender('   '), null);
  assert.strictEqual(normGender('미지정'), null);
});

test('normGender keeps 남/여 and rejects others', () => {
  assert.strictEqual(normGender('남'), '남');
  assert.strictEqual(normGender('여'), '여');
  assert.strictEqual(normGender(' 남 '), '남');
  assert.strictEqual(normGender('male'), undefined);
  assert.strictEqual(normGender('X'), undefined);
});
