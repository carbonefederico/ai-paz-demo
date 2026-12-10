import { randomUUID } from 'node:crypto';

const calls = {
  'employee-read': { server: 'employee', tool: 'get_employee', arguments: { employeeId: 'EMP-4001' } },
  'employee-write': { server: 'employee', tool: 'update_employee_profile', arguments: { employeeId: 'EMP-4001', jobTitle: 'Principal Software Engineer', reason: 'Promotion after annual review' } },
  'payroll-read': { server: 'payroll', tool: 'get_payroll_summary', arguments: { employeeId: 'EMP-4001' } },
  'payroll-write': { server: 'payroll', tool: 'draft_payroll_proposal', arguments: { employeeId: 'EMP-4001', changeType: 'SALARY_ADJUSTMENT', proposedValue: 82000, effectiveDate: '2027-01-01', justification: 'Annual review increase' } },
  'payroll-hitl': { server: 'payroll', tool: 'update_salary', arguments: { employeeId: 'EMP-4001', newValue: 82000 } },
  'payroll-deny': { server: 'payroll', tool: 'update_salary', arguments: { employeeId: 'EMP-4001', newValue: 150000 } },
};

function parsePayload(text) {
  const json = text.split('\n').filter(line => line.startsWith('data: ')).at(-1)?.slice(6) ?? text;
  try {
    return JSON.parse(json);
  } catch {
    return text;
  }
}

export async function runMcpCall(id, { gatewayUrl = 'http://127.0.0.1:8080', tokens, fetchImpl = fetch }) {
  const call = calls[id];
  if (!call) throw new Error('Unknown MCP call');
  const token = tokens?.[call.server];
  if (!token) throw new Error('Get MCP tokens before making MCP calls');
  const argumentsValue = { ...call.arguments };
  if (call.tool === 'update_salary') argumentsValue.txn = randomUUID();
  const response = await fetchImpl(`${gatewayUrl}/mcp/${call.server}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: call.tool, arguments: argumentsValue },
    }),
    signal: AbortSignal.timeout(30000),
  });
  return { id, tool: call.tool, status: response.status, body: parsePayload(await response.text()) };
}
