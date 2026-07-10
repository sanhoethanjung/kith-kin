// Kakao OAuth 2.0 helpers. Network calls are isolated in `exchangeToken` and
// `fetchUser`, each accepting an injectable `fetchImpl` so unit tests can mock
// them without hitting kauth.kakao.com / kapi.kakao.com.
const AUTH_HOST = 'https://kauth.kakao.com';
const API_HOST = 'https://kapi.kakao.com';

// Build the authorize URL the browser is redirected to (step 1 of the dance).
function authorizeUrl({ clientId, redirectUri, state, scope = 'profile_nickname' }) {
  const p = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state,
    scope,
  });
  return `${AUTH_HOST}/oauth/authorize?${p.toString()}`;
}

// Exchange an authorization code for an access token (step 2).
async function exchangeToken(
  { code, clientId, clientSecret, redirectUri },
  fetchImpl = fetch
) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code,
  });
  if (clientSecret) body.set('client_secret', clientSecret);

  const r = await fetchImpl(`${AUTH_HOST}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8' },
    body: body.toString(),
  });
  if (!r.ok) {
    const detail = await safeText(r);
    throw new Error(`Kakao token exchange failed (${r.status}): ${detail}`);
  }
  const json = await r.json();
  if (!json || !json.access_token) {
    throw new Error('Kakao token exchange returned no access_token');
  }
  return json.access_token;
}

// Fetch the Kakao profile (step 3) -> { kakao_id, nickname }.
async function fetchUser({ accessToken }, fetchImpl = fetch) {
  const r = await fetchImpl(`${API_HOST}/v2/user/me`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!r.ok) {
    const detail = await safeText(r);
    throw new Error(`Kakao user fetch failed (${r.status}): ${detail}`);
  }
  const json = await r.json();
  return normalizeUser(json);
}

// Pull { kakao_id, nickname } out of Kakao's /v2/user/me payload. Nickname may
// live under `properties.nickname` or `kakao_account.profile.nickname`.
function normalizeUser(json) {
  if (!json || json.id == null) {
    throw new Error('Kakao user response missing id');
  }
  const nickname =
    (json.properties && json.properties.nickname) ||
    (json.kakao_account &&
      json.kakao_account.profile &&
      json.kakao_account.profile.nickname) ||
    '';
  return { kakao_id: String(json.id), nickname };
}

async function safeText(r) {
  try {
    return (await r.text()).slice(0, 300);
  } catch (_) {
    return '';
  }
}

module.exports = {
  AUTH_HOST,
  API_HOST,
  authorizeUrl,
  exchangeToken,
  fetchUser,
  normalizeUser,
};
