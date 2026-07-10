// Pure member-field helpers (no DB deps) so they can be unit-tested.
const ALLOWED_GENDERS = ['남', '여'];

// Lenient gender normalization:
//   null / '' / '미지정'  -> null      (unspecified)
//   '남' / '여'           -> kept as-is
//   anything else         -> undefined (invalid sentinel; caller returns 400)
function normGender(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === '' || s === '미지정') return null;
  if (ALLOWED_GENDERS.includes(s)) return s;
  return undefined;
}

module.exports = { ALLOWED_GENDERS, normGender };
