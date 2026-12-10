import test from 'node:test';
import assert from 'node:assert/strict';
import { runMcpCall } from '../mcp-calls.mjs';

const cases = [
  ['employee-read', 'employee', 'get_employee', { employeeId: 'EMP-4001' }],
  ['employee-write', 'employee', 'update_employee_profile', { employeeId: 'EMP-4001', jobTitle: 'Principal Software Engineer', reason: 'Promotion after annual review' }],
  ['payroll-read', 'payroll', 'get_payroll_summary', { employeeId: 'EMP-4001' }],
  ['payroll-write', 'payroll', 'draft_payroll_proposal', { employeeId: 'EMP-4001', changeType: 'SALARY_ADJUSTMENT', proposedValue: 82000, effectiveDate: '2027-01-01', justification: 'Annual review increase' }],
  ['payroll-hitl', 'payroll', 'update_salary', { employeeId: 'EMP-4001', newValue: 82000 }],
  ['payroll-deny', 'payroll', 'update_salary', { employeeId: 'EMP-4001', newValue: 150000 }],
];

for (const [id, server, tool, argumentsValue] of cases) {
  test(`${id} calls ${tool} using only its server-side MCP token`, async () => {
    const requests = [];
    const result = await runMcpCall(id, {
      gatewayUrl: 'http://127.0.0.1:8080',
      tokens: { employee: 'employee-token', payroll: 'payroll-token' },
      fetchImpl: async (url, options) => {
        requests.push({ url, options });
        return new Response('event: message\ndata: {"result":{"content":[{"text":"actual backend data"}]},"jsonrpc":"2.0","id":1}\n\n', {
          status: id === 'payroll-deny' ? 403 : 200,
          headers: { 'content-type': 'text/event-stream' },
        });
      },
    });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, `http://127.0.0.1:8080/mcp/${server}`);
    assert.equal(requests[0].options.headers.authorization, `Bearer ${server}-token`);
    assert.equal(requests[0].options.headers['mcp-protocol-version'], '2025-06-18');
    const body = JSON.parse(requests[0].options.body);
    assert.equal(body.method, 'tools/call');
    assert.equal(body.params.name, tool);
    assert.deepEqual(body.params.arguments, {
      ...argumentsValue,
      ...(tool === 'update_salary' ? { txn: body.params.arguments.txn } : {}),
    });
    if (tool === 'update_salary') assert.match(body.params.arguments.txn, /^[a-f0-9-]{36}$/);
    assert.equal(result.status, id === 'payroll-deny' ? 403 : 200);
    assert.equal(result.body.result.content[0].text, 'actual backend data');
    assert.equal(Object.hasOwn(result, 'request'), false);
    assert.equal(Object.hasOwn(result, 'token'), false);
  });
}

test('unknown MCP calls fail explicitly without a network request', async () => {
  let called = false;
  await assert.rejects(runMcpCall('not-a-call', {
    tokens: {},
    fetchImpl: async () => { called = true; },
  }), /Unknown MCP call/);
  assert.equal(called, false);
});
