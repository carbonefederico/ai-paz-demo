import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createSign } from 'node:crypto';
import { createOidc, displayClaims } from '../oidc.mjs';

const realm = 'https://aic.example.test/am/oauth2/alpha';

function unsignedToken(claims) {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`;
}

function summary({ subject, actor, audience, scopes }) {
  return { subject, actor, audience, scopes };
}

function fixture({ sessionTtlMs = 60000, includeAccessToken = true, subjectClaims = {}, exchangeFailure = null } = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  jwk.kid = 'test-key';
  jwk.kty = 'RSA';
  let timestamp = 1700000000000;
  let pendingIdToken;
  const subjectToken = unsignedToken({
    sub: 'adam.reed', aud: 'test-script-client', scope: 'openid profile', ...subjectClaims,
  });
  const actorToken = unsignedToken({ sub: 'hr-agent', aud: 'hr-agent', scope: 'openid profile' });
  const exchanges = [];
  const actorRequests = [];
  const fetchImpl = async (url, options = {}) => {
    if (url.endsWith('/.well-known/openid-configuration')) {
      return new Response(JSON.stringify({
        issuer: realm,
        token_endpoint: `${realm}/token`,
        jwks_uri: `${realm}/jwks`,
      }));
    }
    if (url === `${realm}/jwks`) return new Response(JSON.stringify({ keys: [jwk] }));
    if (url === `${realm}/token`) {
      const body = new URLSearchParams(options.body);
      if (body.get('grant_type') === 'client_credentials') {
        actorRequests.push({ body, headers: options.headers });
        return new Response(JSON.stringify({
          access_token: actorToken, token_type: 'Bearer', expires_in: 300,
        }));
      }
      if (body.get('grant_type') === 'urn:ietf:params:oauth:grant-type:token-exchange') {
        exchanges.push({ body, headers: options.headers });
        if (exchangeFailure) return new Response(JSON.stringify(exchangeFailure), { status: 400 });
        return new Response(JSON.stringify({
          access_token: unsignedToken({
            sub: 'adam.reed', aud: 'hr-agent', act: { sub: 'hr-agent' }, scope: 'openid profile',
          }),
          token_type: 'Bearer',
          expires_in: 300,
        }));
      }
      return new Response(JSON.stringify({
        ...(includeAccessToken ? { access_token: subjectToken } : {}),
        id_token: pendingIdToken,
        token_type: 'Bearer',
        expires_in: 300,
        scope: 'openid profile',
      }));
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  const oidc = createOidc({
    realmUrl: realm,
    clientId: 'test-script-client',
    clientSecret: 'test-secret',
    redirectUri: 'http://127.0.0.1:8400/callback',
    scope: 'openid profile',
    agentAudience: 'hr-agent',
    sessionTtlMs,
    now: () => timestamp,
    fetchImpl,
  });
  return {
    oidc,
    subjectToken,
    actorToken,
    exchanges,
    actorRequests,
    expire: () => { timestamp += 60001; },
    useToken: token => { pendingIdToken = token; },
    async callback(overrides = {}, header = {}) {
      const url = new URL(await oidc.authorizationUrl());
      const nonce = url.searchParams.get('nonce');
      const payload = {
        iss: realm,
        sub: 'adam.reed',
        name: 'Adam Reed',
        aud: 'test-script-client',
        nonce,
        exp: (timestamp / 1000) + 300,
        ...overrides,
      };
      const jwt = sign(payload, privateKey, { alg: 'RS256', kid: 'test-key', ...header });
      const callback = new URL('http://127.0.0.1:8400/callback');
      callback.searchParams.set('code', 'test-code');
      callback.searchParams.set('state', url.searchParams.get('state'));
      pendingIdToken = jwt;
      return oidc.handleCallback(callback);
    },
  };
}

function sign(payload, privateKey, header) {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = createSign('RSA-SHA256').update(signingInput).sign(privateKey).toString('base64url');
  return `${signingInput}.${signature}`;
}

test('token presentation retains the role and complete decoded claims', () => {
  const decoded = {
    iss: realm, sub: 'adam.reed', aud: 'hr-agent', act: { sub: 'agent-playground' },
    scope: 'employee:read employee:write', role: 'hr_manager', exp: 1700000000,
  };
  const displayed = displayClaims(unsignedToken(decoded));
  assert.deepEqual(displayed.claims, decoded);
  assert.equal(displayed.role, 'hr_manager');
  assert.equal(displayed.actor, 'agent-playground');
  assert.equal(displayed.token, undefined);
});

test('authorization URL preserves registered redirect, PKCE, state, nonce, and confidential client identity', async () => {
  const { oidc } = fixture();
  const url = new URL(await oidc.authorizationUrl());
  assert.equal(url.origin + url.pathname, `${realm}/authorize`);
  assert.equal(url.searchParams.get('client_id'), 'test-script-client');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:8400/callback');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(url.searchParams.get('state').length >= 32);
  assert.ok(url.searchParams.get('nonce').length >= 32);
  assert.ok(url.searchParams.get('code_challenge').length >= 43);
});

test('valid callback verifies signature and creates a private session', async () => {
  const { oidc, callback } = fixture();
  const result = await callback();
  assert.equal(result.profile.sub, 'adam.reed');
  assert.equal('access_token' in result, false);
  assert.equal('id_token' in result, false);
  assert.equal(oidc.profile(result.sessionId).name, 'Adam Reed');
  oidc.destroy(result.sessionId);
  assert.equal(oidc.profile(result.sessionId), null);
});

test('inbound token claims stay separate from the raw token and expire with the session', async () => {
  const { oidc, callback, expire } = fixture();
  const session = await callback();
  assert.deepEqual(summary(oidc.inboundToken(session.sessionId)), {
    subject: 'adam.reed', actor: null, audience: 'test-script-client', scopes: 'openid profile',
  });
  expire();
  assert.equal(oidc.inboundToken(session.sessionId), null);
});

test('claim normalization preserves audience arrays and allows absent actor and scopes', async () => {
  const { oidc, callback } = fixture({ subjectClaims: { aud: ['agent-playground', 'profile'], scope: undefined } });
  const session = await callback();
  assert.deepEqual(summary(oidc.inboundToken(session.sessionId)), {
    subject: 'adam.reed', actor: null, audience: ['agent-playground', 'profile'], scopes: null,
  });
});

test('agent exchange authenticates as the frontend client without second-hop parameters', async () => {
  const { oidc, callback, subjectToken, exchanges, actorRequests } = fixture();
  const session = await callback();
  assert.deepEqual(summary(await oidc.exchangeForAgent(session.sessionId)), {
    subject: 'adam.reed', actor: 'hr-agent', audience: 'hr-agent', scopes: 'openid profile',
  });
  assert.equal(exchanges.length, 1);
  assert.deepEqual(Object.fromEntries(exchanges[0].body), {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: subjectToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    client_id: 'test-script-client',
    audience: 'hr-agent',
  });
  assert.equal(exchanges[0].headers.authorization, `Basic ${Buffer.from('test-script-client:test-secret').toString('base64')}`);
  assert.equal(actorRequests.length, 0);
});

test('agent exchange fails explicitly when login returned no access token', async () => {
  const { oidc, callback, exchanges } = fixture({ includeAccessToken: false });
  const session = await callback();
  await assert.rejects(oidc.exchangeForAgent(session.sessionId), /access token/i);
  assert.equal(exchanges.length, 0);
});

test('OIDC failures retain the provider reason without echoing token fields', async () => {
  const { oidc, callback } = fixture({
    exchangeFailure: {
      error: 'invalid_request',
      error_description: 'Audience is not allowed\nfor this client',
      access_token: 'must-not-be-exposed',
    },
  });
  const session = await callback();
  await assert.rejects(
    oidc.exchangeForAgent(session.sessionId),
    error => {
      assert.match(error.message, /HTTP 400/);
      assert.match(error.message, /invalid_request/);
      assert.match(error.message, /Audience is not allowed for this client/);
      assert.doesNotMatch(error.message, /must-not-be-exposed/);
      return true;
    },
  );
});

test('single-use state rejects a replayed callback', async () => {
  const { oidc } = fixture();
  const url = new URL(await oidc.authorizationUrl());
  const state = url.searchParams.get('state');
  const badState = `http://127.0.0.1:8400/callback?code=bad&state=wrong`;
  const providerError = `http://127.0.0.1:8400/callback?code=bad&state=${state}&error=expired_session`;
  await assert.rejects(oidc.handleCallback(new URL(badState)), /state/i);
  await assert.rejects(oidc.handleCallback(new URL(providerError)), /expired_session/);
});

for (const [name, overrides] of [
  ['nonce', { nonce: 'wrong' }],
  ['issuer', { iss: 'https://attacker.example.test' }],
  ['audience', { aud: 'another-client' }],
  ['expiry', { exp: 1 }],
]) {
  test(`OIDC rejects incorrect ${name}`, async () => {
    const { callback } = fixture();
    await assert.rejects(callback(overrides), new RegExp(name, 'i'));
  });
}

test('OIDC rejects a modified JWT signature and expired sessions', async () => {
  const { oidc, callback, expire } = fixture();
  const session = await callback({ name: 'Initial Name' });
  expire();
  assert.equal(oidc.profile(session.sessionId), null);

  const tampered = fixture();
  const url = new URL(await tampered.oidc.authorizationUrl());
  const timestamp = Math.floor(Date.now() / 1000);
  const token = sign({ iss: realm, sub: 'adam.reed', aud: 'test-script-client', nonce: url.searchParams.get('nonce'), exp: timestamp + 300 }, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey, { alg: 'RS256', kid: 'test-key' });
  const callbackUrl = new URL('http://127.0.0.1:8400/callback');
  callbackUrl.searchParams.set('code', 'test-code');
  callbackUrl.searchParams.set('state', url.searchParams.get('state'));
  tampered.useToken(token);
  await assert.rejects(tampered.oidc.handleCallback(callbackUrl), /signature|key/i);
});

test('a failed discovery request can recover on the next login attempt', async () => {
  let discoveries = 0;
  const oidc = createOidc({
    realmUrl: realm,
    clientId: 'test-script-client',
    clientSecret: 'test-secret',
    redirectUri: 'http://127.0.0.1:8400/callback',
    fetchImpl: async url => {
      if (url.endsWith('/.well-known/openid-configuration')) {
        discoveries += 1;
        if (discoveries === 1) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify({
          issuer: realm, token_endpoint: `${realm}/token`, jwks_uri: `${realm}/jwks`,
        }));
      }
      if (url === `${realm}/token`) return new Response(JSON.stringify({ id_token: 'invalid' }));
      throw new Error(`Unexpected request: ${url}`);
    },
  });
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const url = new URL(await oidc.authorizationUrl());
    url.pathname = '/callback';
    url.searchParams.set('code', 'test-code');
    if (attempt === 1) {
      await assert.rejects(oidc.handleCallback(url), /HTTP 503/);
    } else {
      await assert.rejects(oidc.handleCallback(url), /Invalid ID token/);
    }
  }
  assert.equal(discoveries, 2);
});
