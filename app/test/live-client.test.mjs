import test from 'node:test';
import assert from 'node:assert/strict';
import { runScenario } from '../live-client.mjs';

function jwt(claims) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode(claims)}.demo-signature`;
}

const options = {
  gatewayUrl: 'http://localhost:8080',
  audienceBase: 'https://gateway.example.test',
};

test('scenario uses real token and gateway HTTP interactions and parses SSE MCP responses', async () => {
  const requests = [];
  const token = jwt({ sub: 'adam.reed' });
  const fetchImpl = async (url, init) => {
    requests.push({ url, ...init });
    if (url === 'https://jwt-lab-beta.vercel.app/api/token') {
      return new Response(JSON.stringify({ access_token: token }), { status: 200 });
    }
    return new Response('event: message\ndata: {"result":{"content":[{"text":"customer"}]},"jsonrpc":"2.0","id":1}\n\n', {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  const result = await runScenario('delegated-assistant', { ...options, fetchImpl });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, 'http://localhost:8080/mcp/customer');
  assert.equal(requests[1].headers.authorization, `Bearer ${token}`);
  assert.equal(requests[1].headers['mcp-protocol-version'], '2025-06-18');
  assert.equal(result.response.status, 200);
  assert.equal(result.response.body.result.content[0].text, 'customer');
  assert.equal(result.token.encoded, token);
  assert.deepEqual(result.token.claims, { sub: 'adam.reed' });
  assert.equal(result.request.url, requests[1].url);
});

test('gateway transport errors are not turned into successful decisions', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) return new Response(JSON.stringify({ access_token: jwt({ sub: 'adam.reed' }) }));
    throw new Error('gateway unavailable');
  };
  await assert.rejects(
    runScenario('delegated-assistant', { ...options, fetchImpl }),
    /gateway unavailable/,
  );
});
