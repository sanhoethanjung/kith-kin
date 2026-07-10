// Pure age helpers (no DOM / no framework deps) so they can be unit-tested.
// The same logic is mirrored inline in index.html (ageLabel) for the UI.

// Parse a 'YYYY-MM-DD' birthday into { y, mo, d } or null.
function parseBirthday(birthday) {
  if (!birthday) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthday));
  if (!m) return null;
  const y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, mo, d };
}

// Korean "만 나이" (full years). Integer >= 0, or null for missing/invalid/future.
function ageYears(birthday, now) {
  const p = parseBirthday(birthday);
  if (!p) return null;
  const ref = now instanceof Date ? now : new Date();
  let age = ref.getFullYear() - p.y;
  const beforeBirthday =
    ref.getMonth() + 1 < p.mo ||
    (ref.getMonth() + 1 === p.mo && ref.getDate() < p.d);
  if (beforeBirthday) age -= 1;
  return age < 0 ? null : age;
}

// Whole months elapsed since birthday (used for infants under 1 year).
function ageMonths(birthday, now) {
  const p = parseBirthday(birthday);
  if (!p) return null;
  const ref = now instanceof Date ? now : new Date();
  let months = (ref.getFullYear() - p.y) * 12 + (ref.getMonth() + 1 - p.mo);
  if (ref.getDate() < p.d) months -= 1;
  return months < 0 ? null : months;
}

// Human label: '만 4세', or 'N개월' when under 1 year, or '' if unknown/future.
function ageLabel(birthday, now) {
  const yrs = ageYears(birthday, now);
  if (yrs == null) return '';
  if (yrs >= 1) return '만 ' + yrs + '세';
  const mos = ageMonths(birthday, now);
  return (mos == null ? 0 : mos) + '개월';
}

module.exports = { parseBirthday, ageYears, ageMonths, ageLabel };
