import { scenarioCall } from './scenarios.mjs';

const tokenEndpoint = 'https://jwt-lab-beta.vercel.app/api/token';

function decodeClaims(token) {
  return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
}

function parsePayload(text) {
  const json = text.split('\n').filter(line => line.startsWith('data: ')).at(-1)?.slice(6) ?? text;
  try {
    return JSON.parse(json);
  } catch {
    return text;
  }
}

export async function runScenario(id, { gatewayUrl, audienceBase, fetchImpl = fetch }) {
  const invocation = scenarioCall(id, { gatewayUrl, audienceBase });
  const tokenRequest = { claims: invocation.claims, expiresIn: 300 };
  const mintResponse = await fetchImpl(tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(tokenRequest),
    signal: AbortSignal.timeout(20000),
  });
  if (!mintResponse.ok) throw new Error(`Token issuer returned HTTP ${mintResponse.status}`);
  const { access_token: token } = await mintResponse.json();
  if (!token) throw new Error('Token issuer returned no access token');

  const request = {
    url: invocation.url,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      authorization: `Bearer ${token}`,
    },
    body: invocation.body,
  };
  const started = performance.now();
  const gatewayResponse = await fetchImpl(request.url, {
    ...request,
    body: JSON.stringify(request.body),
    signal: AbortSignal.timeout(30000),
  });
  const rawBody = await gatewayResponse.text();
  return {
    expected: invocation.expected,
    token: { encoded: token, claims: decodeClaims(token) },
    tokenRequest: { url: tokenEndpoint, method: 'POST', body: tokenRequest },
    request,
    response: {
      status: gatewayResponse.status,
      contentType: gatewayResponse.headers.get('content-type'),
      body: parsePayload(rawBody),
      durationMs: Math.round(performance.now() - started),
    },
  };
}
