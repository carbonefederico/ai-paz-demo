import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server.mjs';

const profile = { sub: 'adam.reed', name: 'Adam Reed' };
const inboundToken = { subject: 'adam.reed', actor: null, audience: 'agent-playground', scopes: 'openid profile' };
const agentToken = { subject: 'adam.reed', actor: 'hr-agent', audience: 'hr-agent', scopes: 'openid profile' };
const mcpTokens = {
  employee: { subject: 'adam.reed', actor: 'hr-agent', audience: 'https://ai-paz-demo-ag.ping-devops.com/mcp/employee', scopes: 'employee:read employee:write' },
  payroll: { subject: 'adam.reed', actor: 'hr-agent', audience: 'https://ai-paz-demo-ag.ping-devops.com/mcp/payroll', scopes: 'payroll:read payroll:write payroll:update_salary' },
};
let destroyed;
let exchangeSessionId;
let exchangeError;
let lastMcpCall;
const oidc = {
  authorizationUrl: async () => new URL('https://aic.example.test/authorize?state=valid-state'),
  handleCallback: async () => ({ sessionId: 'session-123', profile }),
  login: async () => ({ sessionId: 'session-123', profile }),
  profile: sessionId => sessionId === 'session-123' ? profile : null,
  inboundToken: sessionId => sessionId === 'session-123' ? inboundToken : null,
  mcpAccessTokens: sessionId => sessionId === 'session-123'
    ? { employee: 'employee-test-token', payroll: 'payroll-test-token' } : null,
  exchangeForAgent: async sessionId => {
    exchangeSessionId = sessionId;
    if (exchangeError) throw exchangeError;
    return agentToken;
  },
  exchangeForMcps: async sessionId => {
    exchangeSessionId = sessionId;
    if (exchangeError) throw exchangeError;
    return mcpTokens;
  },
  destroy: sessionId => { destroyed = sessionId; },
};

function listen(provider = 'platform') {
  exchangeSessionId = null;
  exchangeError = null;
  lastMcpCall = null;
  const app = createApp({
    provider,
    oidc,
    oidcConfig: { redirectUri: 'http://127.0.0.1:8400/callback' },
    mcpCaller: async (id, options) => {
      lastMcpCall = { id, options };
      return { id, tool: 'get_employee', status: 200, body: { result: { content: [{ text: 'employee data' }] } } };
    },
  });
  return new Promise(resolve => app.listen(0, '127.0.0.1', () => resolve({ app, base: `http://127.0.0.1:${app.address().port}` })));
}

const close = app => new Promise(resolve => app.close(resolve));

test('the playground HTML redirects an unauthenticated browser to login', async () => {
  const { app, base } = await listen();
  const response = await fetch(base, { redirect: 'manual' });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/login');
  await close(app);
});

test('scenario API rejects requests without a valid session', async () => {
  const { app, base } = await listen();
  const catalog = await fetch(`${base}/api/scenarios`);
  const call = await fetch(`${base}/api/scenarios/delegated-assistant/run`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
  });
  assert.equal(catalog.status, 401);
  assert.equal(call.status, 401);
  await close(app);
});

test('valid authentication enables scenarios without exposing an AIC token', async t => {
  const { app, base } = await listen();
  t.after(() => close(app));
  const login = await fetch(`${base}/login`, { redirect: 'manual' });
  assert.equal(login.headers.get('location'), 'https://aic.example.test/authorize?state=valid-state');
  const callback = await fetch(`${base}/callback?code=valid&state=valid-state`, { redirect: 'manual' });
  const cookie = callback.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /SameSite=Lax/);
  assert.doesNotMatch(cookie, /access_token/);
  const response = await fetch(`${base}/api/scenarios`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(response.status, 200);
  const { user, scenarios, inboundToken: actualInboundToken } = await response.json();
  assert.equal(user.sub, 'adam.reed');
  assert.equal('access_token' in user, false);
  assert.deepEqual(actualInboundToken, inboundToken);
  assert.ok(scenarios.length > 0);
  const html = await fetch(base, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(html.status, 200);
  const body = await html.text();
  assert.match(body, /<title>AgentPlayground<\/title>/);
  assert.match(body, /aria-label="AgentPlayground home"/);
  assert.match(body, />Get token for agent</);
  assert.match(body, /id="get-mcp-tokens"/);
  assert.match(body, /id="employee-token"/);
  assert.match(body, /id="payroll-token"/);
  assert.match(body, /id="token-claims-dialog"/);
  assert.match(body, /data-claims-for="employee-token"/);
  assert.match(body, /id="mcp-call-employee-read"/);
  assert.match(body, /id="mcp-call-payroll-deny"/);
  assert.doesNotMatch(body, /Every action has|class="flow"/);
});

test('agent exchange requires an authenticated JSON request and returns only display claims', async t => {
  const { app, base } = await listen();
  t.after(() => close(app));
  const unauthenticated = await fetch(`${base}/api/agent-token`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
  });
  assert.equal(unauthenticated.status, 401);

  const cookie = 'delegation_session=session-123';
  const wrongType = await fetch(`${base}/api/agent-token`, { method: 'POST', headers: { cookie } });
  assert.equal(wrongType.status, 415);

  const response = await fetch(`${base}/api/agent-token`, {
    method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), agentToken);
  assert.equal(exchangeSessionId, 'session-123');
});

test('MCP exchange requires an authenticated JSON request and returns both display claim sets', async t => {
  const { app, base } = await listen();
  t.after(() => close(app));
  const unauthenticated = await fetch(`${base}/api/mcp-tokens`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
  });
  assert.equal(unauthenticated.status, 401);
  const response = await fetch(`${base}/api/mcp-tokens`, {
    method: 'POST',
    headers: { cookie: 'delegation_session=session-123', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), mcpTokens);
  assert.equal(exchangeSessionId, 'session-123');
});

test('MCP calls use private tokens and return tool data without exposing credentials', async t => {
  const { app, base } = await listen();
  t.after(() => close(app));
  const unauthenticated = await fetch(`${base}/api/mcp-calls/employee-read`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
  });
  assert.equal(unauthenticated.status, 401);
  const response = await fetch(`${base}/api/mcp-calls/employee-read`, {
    method: 'POST',
    headers: { cookie: 'delegation_session=session-123', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 200);
  assert.equal(lastMcpCall.id, 'employee-read');
  assert.equal(lastMcpCall.options.tokens.employee, 'employee-test-token');
  const body = await response.text();
  assert.match(body, /employee data/);
  assert.doesNotMatch(body, /test-token|authorization/);
});

test('agent exchange failures return a safe error without AIC token or client material', async t => {
  const { app, base } = await listen();
  t.after(() => close(app));
  exchangeError = new Error('OIDC request failed: HTTP 400');
  const response = await fetch(`${base}/api/agent-token`, {
    method: 'POST',
    headers: { cookie: 'delegation_session=session-123', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(response.status, 502);
  const body = await response.text();
  assert.doesNotMatch(body, /raw-user-token|PingDemo_01/);
  assert.equal(response.headers.get('cache-control'), 'no-store');
});

test('JWT-Lab mode presents a local login and creates an HTTP-only user session', async t => {
  const { app, base } = await listen('jwt-lab');
  t.after(() => close(app));
  const page = await fetch(`${base}/login`);
  assert.equal(page.status, 200);
  const body = await page.text();
  assert.match(body, /name="username"/);
  assert.match(body, /name="password"/);
  assert.match(body, /type="password"/);

  const response = await fetch(`${base}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'adam.reed', password: 'dummy-password' }),
    redirect: 'manual',
  });
  assert.equal(response.status, 302, await response.clone().text());
  assert.equal(response.headers.get('location'), '/');
  const cookie = response.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  const catalog = await fetch(`${base}/api/scenarios`, { headers: { cookie: cookie.split(';')[0] } });
  assert.equal(catalog.status, 200);
  assert.deepEqual((await catalog.json()).inboundToken, inboundToken);
});

test('unsupported OIDC providers fail explicitly', () => {
  assert.throws(() => createApp({ provider: 'wrong', oidc: null }), /OIDC_PROVIDER must be platform or jwt-lab/);
});

test('logout destroys the application session and expires the cookie', async () => {
  destroyed = null;
  const { app, base } = await listen();
  const response = await fetch(`${base}/logout`, {
    redirect: 'manual', headers: { cookie: 'delegation_session=session-123' },
  });
  assert.equal(destroyed, 'session-123');
  assert.match(response.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(response.headers.get('location'), '/login');
  await close(app);
});

test('missing OIDC configuration fails explicitly rather than silently disabling authentication', () => {
  assert.throws(() => createApp({ provider: 'platform', oidc: null, oidcConfig: {} }), /Missing OIDC setting/);
});
