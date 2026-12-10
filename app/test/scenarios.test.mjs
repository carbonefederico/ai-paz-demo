import test from 'node:test';
import assert from 'node:assert/strict';
import { scenarioCatalog, scenarioCall } from '../scenarios.mjs';

const options = {
  gatewayUrl: 'http://localhost:8080',
  audienceBase: 'https://gateway.example.test',
};

function call(id) {
  return scenarioCall(id, options);
}

test('catalog exposes concepts but not token-building implementation', () => {
  const scenarios = scenarioCatalog();
  assert.ok(scenarios.length >= 8);
  for (const scenario of scenarios) {
    assert.equal(typeof scenario.title, 'string');
    assert.equal(typeof scenario.expected, 'string');
    assert.equal('claims' in scenario, false);
  }
});

test('delegated assistant carries both user and actor', () => {
  const result = call('delegated-assistant');
  assert.equal(result.claims.sub, 'adam.reed');
  assert.equal(result.claims.act.type, 'assistant');
  assert.equal(result.claims.act.sub, 'assistant');
  assert.equal(result.claims.aud, 'https://gateway.example.test/mcp/customer');
  assert.equal(result.url, 'http://localhost:8080/mcp/customer');
});

test('autonomous agent has no user subject and cannot gain assistant scope by accident', () => {
  const allowed = call('autonomous-product');
  const denied = call('autonomous-assistant-tool');
  assert.equal('sub' in allowed.claims, false);
  assert.equal(allowed.claims.agent_type, 'autonomous');
  assert.equal(allowed.claims.agent_type, denied.claims.agent_type);
  assert.notEqual(allowed.path, denied.path);
});

test('direct user-token passthrough has no actor claim', () => {
  assert.equal('act' in call('direct-user-token').claims, false);
});

test('exact transaction claims mirror the tool payload', () => {
  const result = call('transaction-mirrored');
  const args = result.body.params.arguments;
  for (const key of ['customerId', 'symbol', 'side', 'quantity', 'amount']) {
    assert.equal(result.claims.tctx[key], args[key]);
  }
  assert.equal(result.claims.tctx.tool, result.body.params.name);
  assert.equal(result.claims.txn, args.txn);
  assert.equal(result.claims.act.sub, 'customer_support_agent');
  assert.equal(result.claims.act.type, 'assistant');
  assert.equal(result.claims.approved_for, 'submit_trade_order');
});

test('mismatched transaction changes the mirrored amount only', () => {
  const result = call('transaction-mismatch');
  assert.notEqual(result.claims.tctx.amount, result.body.params.arguments.amount);
});

test('above-threshold order exceeds the ten-thousand limit', () => {
  const result = call('amount-above-threshold');
  assert.ok(result.body.params.arguments.amount > 10000);
  assert.equal(result.expected, 'deny');
});
