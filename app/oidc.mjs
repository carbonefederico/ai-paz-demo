import { createHash, createPublicKey, createVerify, randomBytes } from 'node:crypto';

function randomToken() {
  return randomBytes(32).toString('base64url');
}

function decodeJson(segment) {
  const decoded = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
  if (!decoded || Array.isArray(decoded)) throw new Error('Invalid JWT structure');
  return decoded;
}

export function displayClaims(token) {
  const claims = decodeJson(token.split('.')[1]);
  return {
    subject: claims.sub ?? null,
    actor: typeof claims.act === 'string' ? claims.act : claims.act?.sub ?? null,
    audience: claims.aud ?? null,
    scopes: claims.scope ?? null,
    role: claims.role ?? null,
    claims,
  };
}

export function createOidc({
  realmUrl,
  clientId,
  clientSecret,
  redirectUri,
  scope = 'openid profile',
  agentAudience,
  sessionTtlMs = 60 * 60 * 1000,
  now = Date.now,
  fetchImpl = fetch,
}) {
  for (const [name, value] of Object.entries({ realmUrl, clientId, clientSecret, redirectUri })) {
    if (!value) throw new Error(`Missing OIDC setting: ${name}`);
  }
  const realm = realmUrl.replace(/\/+$/, '');
  const pending = new Map();
  const sessions = new Map();
  let discoveryPromise;

  async function requestJson(url, options = {}) {
    const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(20000) });
    if (!response.ok) {
      let detail = '';
      try {
        const body = await response.json();
        detail = [body.error, body.error_description]
          .filter(value => typeof value === 'string')
          .join(' — ')
          .replace(/\s+/g, ' ')
          .slice(0, 300);
      } catch {}
      throw new Error(`OIDC request failed: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
    }
    return response.json();
  }

  function discovery() {
    discoveryPromise ??= requestJson(`${realm}/.well-known/openid-configuration`).catch(error => {
      discoveryPromise = undefined;
      throw error;
    });
    return discoveryPromise;
  }

  function activeSession(sessionId) {
    const session = sessions.get(sessionId);
    if (!session) return null;
    if (session.expiresAt < now()) {
      sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  async function verifyIdentityToken(token, expectedNonce, issuer, jwksUri) {
    const parts = token.split('.');
    if (parts.length !== 3) throw new Error('Invalid ID token');
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported JWT signature');
    const keyset = await requestJson(jwksUri);
    const jwk = keyset.keys?.find(key => key.kid === header.kid && key.kty === 'RSA');
    if (!jwk) throw new Error('ID-token signing key not found');
    const verified = createVerify('RSA-SHA256')
      .update(`${parts[0]}.${parts[1]}`)
      .verify(createPublicKey({ key: jwk, format: 'jwk' }), parts[2], 'base64url');
    if (!verified) throw new Error('Invalid ID-token signature');
    if (claims.iss !== issuer) throw new Error('Invalid ID-token issuer');
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(clientId)) throw new Error('Invalid ID-token audience');
    if (!Number.isFinite(claims.exp) || claims.exp * 1000 < now() - 30000) {
      throw new Error('ID-token expiry check failed');
    }
    if (!claims.nonce || claims.nonce !== expectedNonce) throw new Error('Invalid ID-token nonce');
    if (typeof claims.sub !== 'string' || !claims.sub) throw new Error('ID token has no subject');
    return claims;
  }

  return {
    async authorizationUrl() {
      const state = randomToken();
      const nonce = randomToken();
      const verifier = randomBytes(64).toString('base64url');
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      pending.set(state, { verifier, nonce, expiresAt: now() + 10 * 60 * 1000 });
      const url = new URL(`${realm}/authorize`);
      url.search = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope,
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      return url;
    },

    async handleCallback(url) {
      const state = url.searchParams.get('state');
      const attempt = pending.get(state);
      pending.delete(state);
      if (url.searchParams.has('error')) throw new Error(`AIC login failed: ${url.searchParams.get('error')}`);
      if (!attempt || attempt.expiresAt < now()) throw new Error('Invalid or expired OIDC state');
      const code = url.searchParams.get('code');
      if (!code) throw new Error('Missing authorization code');
      const { token_endpoint: tokenEndpoint, issuer, jwks_uri: jwksUri } = await discovery();
      const tokens = await requestJson(tokenEndpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
          authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: attempt.verifier,
        }).toString(),
      });
      if (!tokens.id_token) throw new Error('AIC returned no ID token');
      const claims = await verifyIdentityToken(tokens.id_token, attempt.nonce, issuer, jwksUri);
      const profile = {};
      for (const name of ['sub', 'name', 'preferred_username', 'email', 'picture']) {
        if (typeof claims[name] === 'string') profile[name] = claims[name];
      }
      const sessionId = randomToken();
      sessions.set(sessionId, { profile, accessToken: tokens.access_token, expiresAt: now() + sessionTtlMs });
      return { sessionId, profile };
    },

    profile(sessionId) {
      const session = activeSession(sessionId);
      return session ? { ...session.profile } : null;
    },

    inboundToken(sessionId) {
      const session = activeSession(sessionId);
      return session?.accessToken ? displayClaims(session.accessToken) : null;
    },

    async exchangeForAgent(sessionId) {
      const session = activeSession(sessionId);
      if (!session) throw new Error('Authenticated session required');
      if (!session.accessToken) throw new Error('AIC login returned no access token');
      if (!agentAudience) throw new Error('Missing OIDC setting: agentAudience');
      const { token_endpoint: tokenEndpoint } = await discovery();
      const tokens = await requestJson(tokenEndpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
          authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
          subject_token: session.accessToken,
          subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
          client_id: clientId,
          audience: agentAudience,
        }).toString(),
      });
      if (!tokens.access_token) throw new Error('Token exchange returned no access token');
      return displayClaims(tokens.access_token);
    },

    destroy(sessionId) {
      sessions.delete(sessionId);
    },
  };
}
