import test from 'node:test';
import assert from 'node:assert/strict';
import { createJwtLab } from '../jwt-lab.mjs';

function token(claims) {
  return `e30.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.test-signature`;
}

function summary({ subject, actor, audience, scopes }) {
  return { subject, actor, audience, scopes };
}

test('JWT-Lab login issues a user token and exchanges it for the HR agent', async () => {
  const userToken = token({ sub: 'hr-manager', aud: 'agent-playground', scope: 'openid profile' });
  const agentToken = token({ sub: 'hr-manager', aud: 'hr-agent', scope: 'openid profile', act: { sub: 'agent-playground' } });
  const employeeToken = token({ sub: 'hr-manager', aud: 'https://ai-paz-demo-ag.ping-devops.com/mcp/employee', scope: 'employee:read employee:write', act: { sub: 'hr_agent', act: { sub: 'agent-playground' } } });
  const payrollToken = token({ sub: 'hr-manager', aud: 'https://ai-paz-demo-ag.ping-devops.com/mcp/payroll', scope: 'payroll:read payroll:write payroll:update_salary', act: { sub: 'hr_agent', act: { sub: 'agent-playground' } } });
  const requests = [];
  const auth = createJwtLab({
    clientId: 'agent-playground',
    agentAudience: 'hr-agent',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      if (url.endsWith('/api/token')) return new Response(JSON.stringify({ access_token: userToken }));
      const form = new URLSearchParams(options.body);
      const responseToken = form.get('audience') === 'hr-agent'
        ? agentToken
        : form.get('audience').endsWith('/employee') ? employeeToken : payrollToken;
      return new Response(JSON.stringify({ access_token: responseToken }));
    },
  });

  const session = await auth.login('hr-manager', 'dummy-password');
  assert.equal(session.profile.name, 'hr-manager');
  assert.deepEqual(summary(auth.inboundToken(session.sessionId)), {
    subject: 'hr-manager', actor: null, audience: 'agent-playground', scopes: 'openid profile',
  });
  await assert.rejects(auth.exchangeForMcps(session.sessionId), /Get an agent token first/);
  assert.deepEqual(summary(await auth.exchangeForAgent(session.sessionId)), {
    subject: 'hr-manager', actor: 'agent-playground', audience: 'hr-agent', scopes: 'openid profile',
  });
  const mcpSummary = Object.fromEntries(
    Object.entries(await auth.exchangeForMcps(session.sessionId)).map(([name, claims]) => [name, summary(claims)]),
  );
  assert.deepEqual(mcpSummary, {
    employee: {
      subject: 'hr-manager', actor: 'hr_agent', audience: 'https://ai-paz-demo-ag.ping-devops.com/mcp/employee', scopes: 'employee:read employee:write',
    },
    payroll: {
      subject: 'hr-manager', actor: 'hr_agent', audience: 'https://ai-paz-demo-ag.ping-devops.com/mcp/payroll', scopes: 'payroll:read payroll:write payroll:update_salary',
    },
  });

  assert.equal(requests[0].url, 'https://jwt-lab-beta.vercel.app/api/token');
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    claims: { sub: 'hr-manager', aud: 'agent-playground', scope: 'openid profile', role: 'hr_manager' },
    expiresIn: 3600,
  });
  assert.doesNotMatch(requests[0].options.body, /dummy-password/);

  assert.equal(requests[1].url, 'https://jwt-lab-beta.vercel.app/oauth/token');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[1].options.body)), {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: userToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
    client_id: 'agent-playground',
    audience: 'hr-agent',
  });
  assert.equal(requests[1].options.headers.authorization, `Basic ${Buffer.from('agent-playground:jwt-lab').toString('base64')}`);
  assert.equal(requests.length, 4);
  for (const [index, server, scopes] of [
    [2, 'employee', 'employee:read employee:write'],
    [3, 'payroll', 'payroll:read payroll:write payroll:update_salary'],
  ]) {
    assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[index].options.body)), {
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: agentToken,
      subject_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      client_id: 'hr_agent',
      audience: `https://ai-paz-demo-ag.ping-devops.com/mcp/${server}`,
      scope: scopes,
    });
    assert.equal(requests[index].options.headers.authorization, `Basic ${Buffer.from('hr_agent:jwt-lab').toString('base64')}`);
  }
  assert.deepEqual(auth.mcpAccessTokens(session.sessionId), {
    employee: employeeToken, payroll: payrollToken,
  });
  auth.destroy(session.sessionId);
  assert.equal(auth.profile(session.sessionId), null);
});

test('JWT-Lab maps hr-user to employee and hr-manager to manager', async () => {
  const roles = [];
  const auth = createJwtLab({
    clientId: 'agent-playground',
    agentAudience: 'hr-agent',
    fetchImpl: async (url, options) => {
      roles.push(JSON.parse(options.body).claims.role);
      return new Response(JSON.stringify({ access_token: token({ sub: 'demo', role: 'hr_employee' }) }));
    },
  });
  await auth.login('hr-user', 'dummy-password');
  await auth.login('hr-manager', 'dummy-password');
  assert.deepEqual(roles, ['hr_employee', 'hr_manager']);
});

test('JWT-Lab login rejects empty fields without sending a request', async () => {
  let called = false;
  const auth = createJwtLab({
    clientId: 'agent-playground',
    agentAudience: 'hr-agent',
    fetchImpl: async () => { called = true; return new Response('{}'); },
  });
  await assert.rejects(auth.login('', ''), /username and password/i);
  assert.equal(called, false);
});
