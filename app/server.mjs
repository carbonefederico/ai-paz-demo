import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scenarioCatalog } from './scenarios.mjs';
import { runScenario } from './live-client.mjs';
import { createOidc } from './oidc.mjs';
import { createJwtLab } from './jwt-lab.mjs';
import { runMcpCall } from './mcp-calls.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const environmentFile = join(root, '..', '.env');
try {
  for (const line of readFileSync(environmentFile, 'utf8').split('\n')) {
    const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2];
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/favicon.svg', ['favicon.svg', 'image/svg+xml']],
]);

function send(response, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  response.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    ...headers,
  });
  response.end(body);
}

function redirect(response, location, headers = {}) {
  send(response, 302, '', 'text/plain; charset=utf-8', { location, ...headers });
}

function sessionId(request) {
  for (const cookie of (request.headers.cookie ?? '').split(';')) {
    const [name, ...parts] = cookie.trim().split('=');
    if (name === 'delegation_session') return parts.join('=');
  }
  return '';
}

function cookie(session, redirectUri, maxAge) {
  const attributes = [
    `delegation_session=${session}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (redirectUri.startsWith('https://')) attributes.push('Secure');
  return attributes.join('; ');
}

function safeErrorPage(error) {
  const message = error.message.replace(/[&<>"]/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;',
  })[character]);
  return `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign-in failed</title><main style="font-family:system-ui;max-width:32rem;margin:15vh auto;padding:2rem"><h1>Sign-in failed</h1><p>${message}</p><p><a href="/login">Try AIC sign-in again</a></p></main>`;
}

export function createApp({
  gatewayUrl = process.env.GATEWAY_URL ?? 'http://127.0.0.1:8080',
  audienceBase = process.env.MCP_AUDIENCE_BASE ?? 'https://ai-paz-demo-ag.ping-devops.com',
  oidc: suppliedOidc,
  oidcConfig,
  provider = process.env.OIDC_PROVIDER ?? 'platform',
  mcpCaller = runMcpCall,
} = {}) {
  if (!['platform', 'jwt-lab'].includes(provider)) throw new Error('OIDC_PROVIDER must be platform or jwt-lab');
  const redirectUri = oidcConfig?.redirectUri ?? `http://127.0.0.1:${process.env.REDIRECT_PORT ?? 8400}/callback`;
  const auth = suppliedOidc ?? (provider === 'jwt-lab' ? createJwtLab({
    baseUrl: process.env.JWT_LAB_URL,
    clientId: process.env.WEB_CLIENT_ID,
    agentAudience: process.env.AGENT_CLIENT_ID,
    mcpAudienceBase: audienceBase,
  }) : createOidc(oidcConfig ?? {
    realmUrl: process.env.AIC_REALM_URL,
    clientId: process.env.WEB_CLIENT_ID,
    clientSecret: process.env.WEB_CLIENT_SECRET,
    redirectUri,
    scope: process.env.LOGIN_SCOPE ?? 'openid profile',
    agentAudience: process.env.AGENT_CLIENT_ID,
  }));
  const profile = request => auth.profile(sessionId(request));

  return createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const user = profile(request);

      if (request.method === 'GET' && url.pathname === '/login') {
        if (user) return redirect(response, '/');
        if (provider === 'jwt-lab') {
          return send(response, 200, await readFile(join(root, 'public', 'login.html')), 'text/html; charset=utf-8');
        }
        return redirect(response, (await auth.authorizationUrl()).href);
      }
      if (provider === 'jwt-lab' && request.method === 'POST' && url.pathname === '/login') {
        if (request.headers['content-type'] !== 'application/x-www-form-urlencoded') {
          return send(response, 415, JSON.stringify({ error: 'Use application/x-www-form-urlencoded.' }));
        }
        let body = '';
        for await (const chunk of request) {
          body += chunk;
          if (body.length > 4096) return send(response, 413, JSON.stringify({ error: 'Login form is too large.' }));
        }
        const form = new URLSearchParams(body);
        const session = await auth.login(form.get('username'), form.get('password'));
        return redirect(response, '/', {
          'set-cookie': cookie(session.sessionId, redirectUri, 3600),
        });
      }
      if (provider === 'platform' && request.method === 'GET' && url.pathname === '/callback') {
        try {
          const session = await auth.handleCallback(url);
          return redirect(response, '/', {
            'set-cookie': cookie(session.sessionId, redirectUri, 3600),
          });
        } catch (error) {
          return send(response, 401, safeErrorPage(error), 'text/html; charset=utf-8');
        }
      }
      if (request.method === 'GET' && url.pathname === '/logout') {
        auth.destroy(sessionId(request));
        return redirect(response, '/login', {
          'set-cookie': cookie('', redirectUri, 0),
        });
      }

      const staticAsset = request.method === 'GET' && url.pathname !== '/' ? assets.get(url.pathname) : null;
      if (staticAsset) {
        const [name, type] = staticAsset;
        return send(response, 200, await readFile(join(root, 'public', name)), type);
      }
      if (!user) {
        if (url.pathname.startsWith('/api/')) {
          return send(response, 401, JSON.stringify({ error: 'Authentication required', loginUrl: '/login' }));
        }
        return redirect(response, '/login');
      }

      if (request.method === 'GET' && url.pathname === '/api/scenarios') {
        return send(response, 200, JSON.stringify({
          scenarios: scenarioCatalog(), gatewayUrl, user, provider, inboundToken: auth.inboundToken(sessionId(request)),
        }));
      }
      if (request.method === 'POST' && url.pathname === '/api/agent-token') {
        if (request.headers['content-type'] !== 'application/json') {
          return send(response, 415, JSON.stringify({ error: 'Use application/json.' }));
        }
        return send(response, 200, JSON.stringify(await auth.exchangeForAgent(sessionId(request))));
      }
      if (request.method === 'POST' && url.pathname === '/api/mcp-tokens') {
        if (request.headers['content-type'] !== 'application/json') {
          return send(response, 415, JSON.stringify({ error: 'Use application/json.' }));
        }
        return send(response, 200, JSON.stringify(await auth.exchangeForMcps(sessionId(request))));
      }
      const call = request.method === 'POST' && url.pathname.match(/^\/api\/mcp-calls\/(employee-read|employee-write|payroll-read|payroll-write|payroll-hitl|payroll-deny)$/);
      if (call) {
        if (request.headers['content-type'] !== 'application/json') {
          return send(response, 415, JSON.stringify({ error: 'Use application/json.' }));
        }
        const result = await mcpCaller(call[1], {
          gatewayUrl, tokens: auth.mcpAccessTokens(sessionId(request)),
        });
        return send(response, 200, JSON.stringify(result));
      }
      const match = request.method === 'POST' && url.pathname.match(/^\/api\/scenarios\/([a-z0-9-]+)\/run$/);
      if (match) {
        if (request.headers['content-type'] !== 'application/json') {
          return send(response, 415, JSON.stringify({ error: 'Use application/json.' }));
        }
        const result = await runScenario(match[1], { gatewayUrl, audienceBase });
        return send(response, 200, JSON.stringify(result));
      }
      const asset = request.method === 'GET' ? assets.get(url.pathname) : null;
      if (asset && (url.pathname === '/' || url.pathname === '/index.html')) {
        return send(response, 200, await readFile(join(root, 'public', asset[0])), asset[1]);
      }
      send(response, 404, JSON.stringify({ error: 'Not found' }));
    } catch (error) {
      const status = error.message === 'Unknown scenario' ? 404 : 502;
      send(response, status, JSON.stringify({ error: error.message }));
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.REDIRECT_PORT ?? 8400);
  const app = createApp();
  app.listen(port, '127.0.0.1', () => console.log(`AgentPlayground: http://127.0.0.1:${port}`));
}
