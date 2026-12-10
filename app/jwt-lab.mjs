import { randomBytes } from 'node:crypto';
import { displayClaims } from './oidc.mjs';

export function createJwtLab({
  baseUrl = 'https://jwt-lab-beta.vercel.app',
  clientId,
  agentAudience,
  mcpActorId = 'hr_agent',
  mcpAudienceBase = 'https://ai-paz-demo-ag.ping-devops.com',
  sessionTtlMs = 60 * 60 * 1000,
  now = Date.now,
  fetchImpl = fetch,
}) {
  if (!clientId || !agentAudience) throw new Error('JWT-Lab requires clientId and agentAudience');
  const sessions = new Map();

  async function requestJson(url, options) {
    const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(20000) });
    const body = await response.json();
    if (!response.ok) {
      const detail = [body.error, body.error_description]
        .filter(value => typeof value === 'string')
        .join(' — ')
        .replace(/\s+/g, ' ')
        .slice(0, 300);
      throw new Error(`Token request failed: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
    }
    if (!body.access_token) throw new Error('Token issuer returned no access token');
    return body.access_token;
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

  async function exchange(subjectToken, { clientId, audience, scope }) {
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: subjectToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      client_id: clientId,
      audience,
    });
    if (scope) body.set('scope', scope);
    return requestJson(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json',
        authorization: `Basic ${Buffer.from(`${clientId}:jwt-lab`).toString('base64')}`,
      },
      body: body.toString(),
    });
  }

  return {
    async login(username, password) {
      if (!username?.trim() || !password) throw new Error('Username and password are required');
      const subject = username.trim();
      const accessToken = await requestJson(`${baseUrl}/api/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          claims: {
            sub: subject,
            aud: clientId,
            scope: 'openid profile',
            role: subject === 'hr-manager' ? 'hr_manager' : 'hr_employee',
          },
          expiresIn: 3600,
        }),
      });
      const sessionId = randomBytes(32).toString('base64url');
      sessions.set(sessionId, {
        profile: { sub: subject, name: subject },
        accessToken,
        expiresAt: now() + sessionTtlMs,
      });
      return { sessionId, profile: { sub: subject, name: subject } };
    },

    profile(sessionId) {
      const session = activeSession(sessionId);
      return session ? { ...session.profile } : null;
    },

    inboundToken(sessionId) {
      const session = activeSession(sessionId);
      return session ? displayClaims(session.accessToken) : null;
    },

    async exchangeForAgent(sessionId) {
      const session = activeSession(sessionId);
      if (!session) throw new Error('Authenticated session required');
      session.agentAccessToken = await exchange(session.accessToken, {
        clientId, audience: agentAudience,
      });
      return displayClaims(session.agentAccessToken);
    },

    async exchangeForMcps(sessionId) {
      const session = activeSession(sessionId);
      if (!session) throw new Error('Authenticated session required');
      if (!session.agentAccessToken) throw new Error('Get an agent token first');
      const employee = await exchange(session.agentAccessToken, {
        clientId: mcpActorId,
        audience: `${mcpAudienceBase}/mcp/employee`,
        scope: 'employee:read employee:write',
      });
      const payroll = await exchange(session.agentAccessToken, {
        clientId: mcpActorId,
        audience: `${mcpAudienceBase}/mcp/payroll`,
        scope: 'payroll:read payroll:write payroll:update_salary',
      });
      session.mcpTokens = { employee, payroll };
      return { employee: displayClaims(employee), payroll: displayClaims(payroll) };
    },

    mcpAccessTokens(sessionId) {
      return activeSession(sessionId)?.mcpTokens ?? null;
    },

    destroy(sessionId) {
      sessions.delete(sessionId);
    },
  };
}
