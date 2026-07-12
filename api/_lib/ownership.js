// Ownership / edit-permission logic (pure, DB-free).
// Ownership lives on the family row (owner_kakao_id = the creator's Kakao id);
// family_member inherits its family's owner.

// Pure edit-permission decision. Legacy rows (null/empty owner) are editable by
// anyone (grandfathered); once an owner is set, only that Kakao id may edit.
function canEdit(ownerKakaoId, sessionKakaoId) {
  if (ownerKakaoId == null || ownerKakaoId === '') return true;
  return String(ownerKakaoId) === String(sessionKakaoId);
}

module.exports = { canEdit };
