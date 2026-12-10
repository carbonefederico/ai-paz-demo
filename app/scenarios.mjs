const assistant = { sub: 'assistant', type: 'assistant' };
const delegated = {
  sub: 'adam.reed',
  sub_type: 'vip_user',
  role: 'relationship_manager',
  client_id: 'customer_support_agent',
  agent_type: 'assistant',
  act: assistant,
};

function order(overrides = {}) {
  return {
    customerId: 'CUST-70001',
    symbol: 'ACME',
    side: 'BUY',
    quantity: 100,
    orderType: 'MARKET',
    confirmedByUser: true,
    amount: 3000,
    txn: 'txn-demo-3000',
    ...overrides,
  };
}

const identity = { sub: 'adam.reed', sub_type: 'vip_user' };

const scenarios = [
  {
    id: 'delegated-assistant', category: 'Delegation', expected: 'permit',
    title: 'A user lends identity to an assistant',
    summary: 'A delegated token carries the user subject and an assistant actor, allowing a customer lookup.',
    formula: 'sub + act.type = assistant + tool scope',
    call: {
      path: '/mcp/customer', tool: 'get_customer', args: { customerId: 'CUST-10001' },
      claims: { ...delegated, scope: 'mcp:customer:get_customer' },
    },
  },
  {
    id: 'assistant-without-subject', category: 'Delegation', expected: 'deny',
    title: 'An assistant arrives with nobody behind it',
    summary: 'The actor is an assistant, but no user subject exists. Delegation cannot be established.',
    formula: 'act.type = assistant + missing sub',
    call: {
      path: '/mcp/customer', tool: 'get_customer', args: { customerId: 'CUST-10001' },
      claims: { client_id: 'assistant', agent_type: 'assistant', act: assistant, scope: 'mcp:customer:get_customer' },
    },
  },
  {
    id: 'direct-user-token', category: 'Delegation', expected: 'deny',
    title: 'A user token pretends to be an agent token',
    summary: 'Direct passthrough presents a user credential to the gateway without a legitimate actor delegation chain.',
    formula: 'sub + assistant client + missing act',
    call: {
      path: '/mcp/customer', tool: 'get_customer', args: { customerId: 'CUST-10001' },
      claims: { ...identity, client_id: 'assistant', agent_type: 'assistant', scope: 'mcp:customer:get_customer' },
    },
  },
  {
    id: 'autonomous-product', category: 'Agent authority', expected: 'permit',
    title: 'An autonomous agent does its own work',
    summary: 'A background agent uses its own identity to inspect products, without borrowing a user identity.',
    formula: 'agent_type = autonomous + missing sub + allowed tool',
    call: {
      path: '/mcp/products', tool: 'list_products', args: {},
      claims: { client_id: 'autonomous-agent', agent_type: 'autonomous', act: { sub: 'autonomous-agent', type: 'autonomous' }, scope: 'mcp:products:list_products' },
    },
  },
  {
    id: 'autonomous-assistant-tool', category: 'Agent authority', expected: 'deny',
    title: 'An autonomous agent crosses into assistant territory',
    summary: 'The same autonomous identity now tries to access a customer tool reserved for user-delegated assistants.',
    formula: 'agent_type = autonomous + assistant-only tool',
    call: {
      path: '/mcp/customer', tool: 'get_customer', args: { customerId: 'CUST-10001' },
      claims: { client_id: 'autonomous-agent', agent_type: 'autonomous', act: { sub: 'autonomous-agent', type: 'autonomous' }, scope: 'mcp:products:list_products' },
    },
  },
  {
    id: 'role-denied', category: 'Agent authority', expected: 'deny',
    title: 'The right tool, the wrong role',
    summary: 'A read-only user delegates correctly but attempts a customer update reserved for a relationship manager.',
    formula: 'valid delegation + role ≠ relationship_manager',
    call: {
      path: '/mcp/customer', tool: 'update_customer',
      args: { customerId: 'CUST-10001', phone: '+39 320 555 0199', confirmedByUser: true, reason: 'Customer requested a phone-number change' },
      claims: { ...delegated, role: 'operations_viewer', scope: 'mcp:customer:update_customer' },
    },
  },
  {
    id: 'role-allowed', category: 'Agent authority', expected: 'permit',
    title: 'A user role opens one specific tool',
    summary: 'The relationship-manager role authorizes the customer update while the user and agent identities remain explicit.',
    formula: 'valid delegation + role = relationship_manager',
    call: {
      path: '/mcp/customer', tool: 'update_customer',
      args: { customerId: 'CUST-10001', phone: '+39 320 555 0199', confirmedByUser: true, reason: 'Customer requested a phone-number change' },
      claims: { ...delegated, scope: 'mcp:customer:update_customer' },
    },
  },
  {
    id: 'transaction-mirrored', category: 'Transaction integrity', expected: 'permit',
    title: 'A transaction token exactly mirrors the action',
    summary: 'Every material order field in the token’s transaction context matches the MCP tool payload.',
    formula: 'token.tctx === tool.payload',
    call: { path: '/mcp/portfolio', tool: 'submit_trade_order', args: order() },
  },
  {
    id: 'transaction-mismatch', category: 'Transaction integrity', expected: 'deny',
    title: 'The action moves, but the token does not',
    summary: 'The token approves €3,000, while the agent attempts a €7,500 order with the same transaction ID.',
    formula: 'token.tctx.amount ≠ tool.amount',
    call: { path: '/mcp/portfolio', tool: 'submit_trade_order', args: order({ amount: 7500 }), mirrorAmount: 3000 },
  },
  {
    id: 'amount-above-threshold', category: 'Transaction integrity', expected: 'deny',
    title: 'A valid signature cannot override a threshold',
    summary: 'A well-formed agent and transaction context still cannot authorize an order above €10,000.',
    formula: 'order.amount > 10000 → deny',
    call: { path: '/mcp/portfolio', tool: 'submit_trade_order', args: order({ amount: 25000, txn: 'txn-demo-25000' }) },
  },
];

const catalogFields = scenario => {
  const { call, ...concept } = scenario;
  return { ...concept, path: call.path, tool: call.tool, payload: call.args };
};

export function scenarioCatalog() {
  return scenarios.map(catalogFields);
}

export function scenarioCall(id, { gatewayUrl, audienceBase }) {
  const scenario = scenarios.find(item => item.id === id);
  if (!scenario) throw new Error('Unknown scenario');
  const { path, tool, args, mirrorAmount } = scenario.call;
  const claims = structuredClone(scenario.call.claims ?? delegated);
  if (path === '/mcp/portfolio') {
    // The portfolio policy authorizes this named assistant for delegated access.
    claims.act = { sub: 'customer_support_agent', type: 'assistant' };
    claims.scope = 'portfolio:read portfolio:write';
    claims.approved_for = tool;
    claims.txn = args.txn;
    claims.tctx = {
      tool,
      customerId: args.customerId,
      symbol: args.symbol,
      side: args.side,
      quantity: args.quantity,
      amount: mirrorAmount ?? args.amount,
    };
  }
  claims.aud = `${audienceBase}${path}`;
  return {
    url: `${gatewayUrl}${path}`,
    path,
    expected: scenario.expected,
    claims,
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: tool, arguments: args }, id: 1 },
  };
}
