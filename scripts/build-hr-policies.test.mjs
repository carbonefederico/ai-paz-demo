import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { augmentSnapshot } from './build-hr-policies.mjs';

const base = JSON.parse(readFileSync(new URL('./fixtures/hr-current-head.SNAPSHOT', import.meta.url), 'utf8'));
const result = augmentSnapshot(base);
const entity = (type, name) => result.find(object => object.type === type && object.name === name);
const employee = entity('PolicySet', 'Employee MCP');
const payroll = entity('PolicySet', 'Payroll MCP');
const children = policySet => (policySet.children || []).map(child => result.find(object => object.id === child.id));
function literals(object) {
  const values = [];
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (typeof value.value === 'string' || typeof value.value === 'number') values.push(value.value);
    for (const child of value.children || []) visit(result.find(object => object.id === child.id));
    Object.values(value).filter(value => value && typeof value === 'object').forEach(visit);
  }
  visit(object);
  return values;
}

const tree = object => ({ ...object, children: children(object).map(tree) });

test('two leaves preserve every existing Portfolio and global object', () => {
  assert.equal(employee.type, 'PolicySet');
  assert.equal(payroll.type, 'PolicySet');
  for (const original of base) {
    if (original.name === 'AgentGateway' || original['@class'] === 'DataStreamFooter') continue;
    assert.ok(result.some(object => JSON.stringify(object) === JSON.stringify(original)), `changed existing object ${original.name}`);
  }
  for (const object of [...children(employee), ...children(payroll)]) {
    const rootId = object.id.substring(0, 36);
    assert.equal(typeof rootId, 'string');
  }
});

test('Employee has session, read, write and default-deny only', () => {
  assert.equal(employee.children.length, 4);
  assert.deepEqual(literals(employee).filter(value => String(value).startsWith('portfolio:')), []);
  assert.equal(JSON.stringify(employee).includes('approval_required'), false);
  assert.ok(literals(employee).includes('employee:read'));
  assert.ok(literals(employee).includes('employee:write'));
});

test('Payroll retains six policies and ordinary proposal writes without a mirror', () => {
  assert.equal(payroll.children.length, 6);
  const text = JSON.stringify(tree(payroll));
  for (const tool of ['draft_payroll_proposal', 'approve_payroll_proposal']) assert.ok(text.includes(tool));
  const writeMirror = result.find(object => object.name === 'Payroll salary approval mirror');
  assert.equal(literals(writeMirror).includes('approve_payroll_proposal'), false);
  assert.equal(literals(writeMirror).includes('draft_payroll_proposal'), false);
});

test('only hr_agent is accepted, with distinct read and write roles', () => {
  const agent = result.find(object => object.name === 'Allowed HR Agent');
  assert.equal(agent.resolvers[0].value, 'hr_agent');
  for (const set of [employee, payroll]) {
    const read = children(set).find(policy => /read operations/i.test(policy.name));
    assert.ok(literals(read).includes('hr_employee'));
    assert.ok(literals(read).includes('hr_manager'));
    const write = children(set).find(policy => /write operations/i.test(policy.name));
    assert.ok(literals(write).includes('hr_manager'));
    assert.equal(literals(write).includes('hr_employee'), false);
  }
});

test('salary scopes and band conditions are exact', () => {
  const text = JSON.stringify(tree(payroll));
  assert.ok(text.includes('payroll:read'));
  assert.ok(text.includes('payroll:write'));
  assert.ok(text.includes('payroll:update_salary'));
  assert.equal(result.find(object => object.name === 'Payroll Salary Upper Limit').resolvers[0].value, '100000');
  const mirror = result.find(object => object.name === 'Payroll salary approval mirror');
  assert.ok(mirror.condition.and, 'Mirror must be inapplicable outside the middle salary band');
  assert.ok(JSON.stringify(mirror.condition).includes('50000'));
  assert.ok(JSON.stringify(mirror.condition).includes('update_salary'));
  assert.ok(JSON.stringify(mirror.effectSettings.condition).includes('payroll:update_salary'));
  assert.ok(literals(mirror).includes(50000));
  assert.ok(literals(mirror).includes('update_salary'));
  assert.ok(literals(mirror).includes('_null'));
  const oversized = children(payroll).find(policy => /Oversized/.test(policy.name));
  assert.ok(JSON.stringify(oversized).includes('GreaterThan'));
  const noSalary = children(payroll).find(policy => /Unpriceable/.test(policy.name));
  assert.ok(JSON.stringify(noSalary).includes('LesserThanOrEqual'));
  assert.ok(literals(noSalary).includes(0));
});

test('the mirror binds tool, employeeId, salary and txn via raw strings', () => {
  const mirror = result.find(object => object.name === 'Payroll salary approval mirror');
  for (const attribute of ['tctx.employeeId', 'tctx.newValue', 'txn', 'params.arguments.employeeId', 'params.arguments.newValue', 'params.arguments.txn']) {
    assert.ok(JSON.stringify(result).includes(attribute));
  }
  for (const name of ['Payroll Salary Value Mirror', 'tctx_new_value']) {
    const attribute = result.find(object => object.name === name);
    assert.equal(attribute.valueProcessor.valueType, 'STRING');
  }
});

test('every policy child exists and is exported before its parent', () => {
  const indices = new Map(result.map((object, index) => [object.id, index]));
  const separator = result.findIndex(object => object.type === 'SnapshotPackageFile$PackageSeparator');
  for (const name of ['Allowed HR Agent', 'role', 'Employee_MCP Audience', 'Payroll_MCP Audience', 'Payroll Salary Value']) {
    assert.ok(result.findIndex(object => object.name === name && object.objectType) < separator);
  }
  for (const parent of result) {
    for (const statement of parent.statements || []) assert.ok(indices.get(statement) < indices.get(parent.id));
    for (const child of parent.children || []) {
      assert.ok(indices.has(child.id), `Missing child ${child.id} for ${parent.name}`);
      assert.ok(indices.get(child.id) < indices.get(parent.id), `Child ${child.id} follows ${parent.name}`);
    }
  }
});

test('HR audience descriptions name the actual MCP', () => {
  for (const label of ['Employee', 'Payroll']) {
    const rules = result.filter(object => object.name?.startsWith(`${label} R1 audience:`));
    assert.equal(rules.length, 3);
    for (const rule of rules) {
      assert.equal(rule.name, `${label} R1 audience: token minted for ${label}_MCP`);
      assert.ok(rule.description.includes(`Constants.${label}_MCP Audience`));
      assert.doesNotMatch(rule.description, /Portfolio_MCP/);
    }
  }
});

test('IDs are unique and footer digest is valid', () => {
  const ids = result.filter(object => object.id).map(object => object.id);
  assert.equal(new Set(ids).size, ids.length);
  const items = result.slice(0, -1);
  const digest = createHash('sha256');
  for (const object of items) digest.update(JSON.stringify(object));
  assert.equal(result.at(-1).digest, digest.digest('base64'));
});
