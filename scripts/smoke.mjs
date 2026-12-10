// Exercise PAZ directly: one valid JWT-Lab token and one invalid token.
const url = process.env.PAZ_SIDEBAND_URL;
const secret = process.env.SIDEBAND_SHARED_SECRET;
const audience = process.env.MCP_AUD;
const tokenResponse = await fetch("https://jwt-lab-beta.vercel.app/api/token", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    claims: {
      sub: "vip_user",
      sub_type: "vip_user",
      client_id: "customer_support_agent",
      aud: audience,
      scope: "portfolio:read",
      act: { sub: "customer_support_agent" },
    },
    expiresIn: 300,
  }),
  signal: AbortSignal.timeout(20000),
});
if (!tokenResponse.ok) throw new Error(`JWT-Lab failed: HTTP ${tokenResponse.status}`);
const { access_token: validToken } = await tokenResponse.json();
if (!validToken) throw new Error("JWT-Lab returned no access token");

async function decide(token) {
  const envelope = {
    method: "POST",
    url: audience,
    http_version: "1.1",
    source_ip: "10.0.0.9",
    source_port: "41000",
    headers: [
      { "content-type": "application/json" },
      { accept: "application/json, text/event-stream" },
      { authorization: `Bearer ${token}` },
      { host: new URL(audience).host },
    ],
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "tools/call",
      params: { name: "get_portfolio_summary", arguments: { customerId: "CUST-70001" } },
      id: 1,
    }),
  };
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "PDG-TOKEN": secret },
    body: JSON.stringify(envelope),
    signal: AbortSignal.timeout(20000),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

let failures = 0;
function report(label, result, expected) {
  const pass = expected(result);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${label}: HTTP ${result.status} ${pass ? "" : JSON.stringify(result.body).slice(0, 300)}`);
}

report("valid token is permitted", await decide(validToken),
  result => result.status === 200 && result.body && !result.body.response);
report("invalid token is denied with 401", await decide("garbage.token.value"),
  result => result.status === 200 && String(result.body?.response?.response_code) === "401");

process.exitCode = failures ? 1 : 0;
