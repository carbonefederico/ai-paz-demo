const tokenDetails = new Map();

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function json(value) {
  return JSON.stringify(value, null, 2);
}

function renderToken(containerId, claims) {
  const container = document.querySelector(`#${containerId}`);
  tokenDetails.set(containerId, claims?.claims ?? claims);
  const cards = [
    ['Subject', 'subject'],
    ['Role', 'role'],
    ['Actor', 'actor'],
    ['Audience', 'audience'],
    ['Scopes', 'scopes'],
  ].map(([label, field]) => {
    const value = Array.isArray(claims?.[field]) ? claims[field].join(', ') : claims?.[field];
    const card = element('article', 'token-card');
    card.append(element('span', 'token-label', label), element('span', 'token-value', value || '—'));
    return card;
  });
  container.replaceChildren(...cards);
}

async function getAgentToken() {
  const button = document.querySelector('#get-agent-token');
  const status = document.querySelector('#agent-token-status');
  const section = document.querySelector('#agent-token-section');
  button.disabled = true;
  section.hidden = true;
  document.querySelector('#mcp-tokens-section').hidden = true;
  document.querySelector('#mcp-calls-section').hidden = true;
  document.querySelector('#mcp-token-status').textContent = '';
  status.className = 'token-status';
  status.textContent = 'Exchanging the user token with agent-playground…';
  try {
    const response = await fetch('/api/agent-token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (response.status === 401) {
      window.location.assign('/login');
      return;
    }
    const claims = await response.json();
    if (!response.ok) throw new Error(claims.error ?? `Application returned HTTP ${response.status}`);
    renderToken('agent-token', claims);
    section.hidden = false;
    status.textContent = 'Token minted for hr-agent.';
  } catch (error) {
    status.className = 'token-status error';
    status.textContent = `Token exchange failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

async function getMcpTokens() {
  const button = document.querySelector('#get-mcp-tokens');
  const status = document.querySelector('#mcp-token-status');
  const section = document.querySelector('#mcp-tokens-section');
  button.disabled = true;
  section.hidden = true;
  document.querySelector('#mcp-calls-section').hidden = true;
  status.className = 'token-status';
  status.textContent = 'Exchanging the hr-agent token for Employee and Payroll MCP tokens…';
  try {
    const response = await fetch('/api/mcp-tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (response.status === 401) {
      window.location.assign('/login');
      return;
    }
    const tokens = await response.json();
    if (!response.ok) throw new Error(tokens.error ?? `Application returned HTTP ${response.status}`);
    renderToken('employee-token', tokens.employee);
    renderToken('payroll-token', tokens.payroll);
    section.hidden = false;
    document.querySelector('#mcp-calls-section').hidden = false;
    status.textContent = 'Employee and Payroll MCP tokens minted.';
  } catch (error) {
    status.className = 'token-status error';
    status.textContent = `MCP token exchange failed: ${error.message}`;
  } finally {
    button.disabled = false;
  }
}

async function runMcpCall(selectedButton) {
  const buttons = [...document.querySelectorAll('.mcp-call-chip')];
  const output = document.querySelector('#mcp-call-response');
  for (const button of buttons) {
    button.disabled = true;
    button.setAttribute('aria-pressed', String(button === selectedButton));
  }
  output.className = 'code-block mcp-call-response';
  output.textContent = `Calling ${selectedButton.textContent}…`;
  try {
    const response = await fetch(`/api/mcp-calls/${selectedButton.dataset.call}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    if (response.status === 401) {
      window.location.assign('/login');
      return;
    }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Application returned HTTP ${response.status}`);
    output.classList.add(result.status >= 200 && result.status < 300 ? 'call-success' : 'call-denied');
    output.textContent = json(result);
  } catch (error) {
    output.classList.add('call-denied');
    output.textContent = `MCP call failed: ${error.message}`;
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

document.querySelector('#get-agent-token').addEventListener('click', getAgentToken);
document.querySelector('#get-mcp-tokens').addEventListener('click', getMcpTokens);
for (const button of document.querySelectorAll('.mcp-call-chip')) {
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => runMcpCall(button));
}

const claimsDialog = document.querySelector('#token-claims-dialog');
for (const button of document.querySelectorAll('[data-claims-for]')) {
  button.addEventListener('click', () => {
    document.querySelector('#token-claims-title').textContent = `${button.dataset.tokenTitle} claims`;
    document.querySelector('#token-claims-content').textContent = json(tokenDetails.get(button.dataset.claimsFor) ?? {});
    claimsDialog.showModal();
  });
}
document.querySelector('#close-token-claims').addEventListener('click', () => claimsDialog.close());

try {
  const response = await fetch('/api/scenarios');
  if (response.status === 401) {
    window.location.assign('/login');
  } else if (!response.ok) {
    throw new Error(`Configuration returned HTTP ${response.status}`);
  } else {
    const { user, inboundToken, provider } = await response.json();
    const identity = document.querySelector('#current-user');
    identity.textContent = `Signed in · ${user.name ?? user.preferred_username ?? user.email ?? user.sub}`;
    identity.hidden = false;
    document.querySelector('#logout-link').hidden = false;
    document.querySelector('#get-mcp-tokens').hidden = provider !== 'jwt-lab';
    renderToken('inbound-token', inboundToken);
  }
} catch (error) {
  const status = document.querySelector('#agent-token-status');
  status.className = 'token-status error';
  status.textContent = `Cannot load AgentPlayground: ${error.message}`;
}
