import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const IDs = {
  set: '59473014-ee49-41c7-8f65-4bfb8388e8e6',
  audience: '183b9113-9fba-4127-8cb5-7c1312e47429',
  actor: '7f3a9d10-9000-4000-8000-000000000001',
  userType: '40fcfec0-7da1-4127-9833-48137b23c8db',
  mirror: 'c2ff86c1-9741-4d19-9ea6-7b77768fd89c',
};
const originals = {
  session: '7f3a9d10-8000-4000-8000-000000000017',
  read: '7f3a9d10-8000-4000-8000-000000000035',
  unpriceable: '7f3a9d10-b000-4000-8000-000000000021',
  write: '7f3a9d10-b000-4000-8000-000000000023',
  oversized: '7f3a9d10-b000-4000-8000-000000000027',
  default: 'a7d01939-808b-4588-98f0-5138d4c730be',
};
const definitions = new Set(['ServiceDefinition', 'AttributeDefinition', 'ActionDefinition', 'ConditionDefinition', 'TestCaseDefinition', 'AssertionDefinition', 'TestScenarioDefinition']);
const compare = (left, op, right) => ({ comparison: { left: { attribute: { id: left }}, op, right } });
const constant = value => ({ constant: { value } });

function idKey(key) {
  const hash = createHash('sha256').update(key).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

function cloneAttribute(source, key, overrides) {
  return { ...structuredClone(source), id: idKey(key), version: randomUUID(), ...overrides };
}

function or(...conditions) {
  return { or: { conditions } };
}

function and(...conditions) {
  return { and: { conditions } };
}

function roleCondition(attribute, managerOnly) {
  return managerOnly
    ? and(compare(attribute, 'Equals', constant('hr_manager')))
    : or(compare(attribute, 'Equals', constant('hr_manager')), compare(attribute, 'Equals', constant('hr_employee')));
}

function chooseTools(tool, names) {
  return or(...names.map(name => compare(tool, 'Equals', constant(name))));
}

export function augmentSnapshot(snapshot) {
  const base = structuredClone(snapshot).filter(object => object['@class'] !== 'DataStreamFooter');
  const original = new Map(base.filter(object => object.id).map(object => [object.id, object]));
  const request = name => original.get([...original.values()].find(object => object.name === name)?.id)?.id;
  const gateway = original.values().find(object => object.type === 'PolicySet' && object.name === 'AgentGateway');
  if (!gateway) throw new Error('Missing AgentGateway PolicySet');
  const additions = [];
  const added = [];
  const addedDefinitions = [];

  const sharedActor = cloneAttribute(original.get(IDs.actor), 'shared:hr-agent', {
    name: 'Allowed HR Agent', fullName: 'Constants.Allowed HR Agent',
    description: 'The only acting agent allowed by Employee and Payroll MCP policies.',
  });
  sharedActor.resolvers[0].value = 'hr_agent';
  const sharedRole = cloneAttribute(original.get(IDs.userType), 'shared:hr-role', {
    name: 'role', fullName: 'HttpRequest.AccessToken.role',
    description: 'HR role: hr_employee for reads and hr_manager for all tools.',
  });
  sharedRole.valueProcessor.expression = '$.role';
  addedDefinitions.push(sharedActor, sharedRole);

  for (const [label, readScope, writeScope] of [['Employee', 'employee:read', 'employee:write'], ['Payroll', 'payroll:read', 'payroll:write']]) {
    if (gateway.children.some(child => original.get(child.id)?.name === `${label} MCP`)) {
      throw new Error(`${label} MCP already exists in this snapshot`);
    }
    const clones = new Map();
    const finalized = new Map();
    function statement(id) {
      if (clones.has(id)) return clones.get(id);
      const object = structuredClone(original.get(id));
      if (!object) throw new Error(`Missing policy statement ${id}`);
      object.id = idKey(`${label}:statement:${id}`);
      finalized.set(object.id, object);
      object.version = randomUUID();
      object.name = `${label} ${object.name}`;
      if (JSON.stringify(object).includes('Portfolio Analysis Agent')) {
        Object.assign(object, JSON.parse(JSON.stringify(object).replaceAll('Portfolio Analysis Agent', 'hr_agent')));
      }
      if (object.payload) {
        const payload = JSON.parse(object.payload);
        if (payload.scopes?.includes('portfolio:read')) {
          payload.errorDescription = `Tool requires scope ${readScope}`;
          payload.scopes = [readScope];
        }
        if (payload.scopes?.includes('portfolio:write')) {
          payload.errorDescription = label === 'Payroll' ? 'Write requires payroll:write or payroll:update_salary' : `Write requires scope ${writeScope}`;
          payload.scopes = label === 'Payroll' ? ['payroll:write', 'payroll:update_salary'] : [writeScope];
        }
        if (payload.message === 'approval_required') {
          payload.message = 'approval_required';
          payload.detail = 'This salary change requires human approval with an exact payload mirror.';
        }
        object.payload = JSON.stringify(payload);
      }
      clones.set(id, object);
      return object;
    }
    function policy(id) {
      if (clones.has(id)) return clones.get(id);
      const object = structuredClone(original.get(id));
      if (!object) throw new Error(`Missing policy resource ${id}`);
      clones.set(id, object);
      object.id = idKey(`${label}:policy:${id}`);
      finalized.set(object.id, object);
      object.version = randomUUID();
      object.name = `${label} ${object.name}`;
      object.children = object.children?.map(child => ({ ...child, id: policy(child.id).id }));
      object.statements = object.statements?.map(id => statement(id).id);
      for (const [property, value] of [
        ['audience', original.get(IDs.audience).resolvers[0].value],
        ['agent', 'Portfolio Analysis Agent'],
        ['service', 'Portfolio MCP'],
      ]) {
        if (JSON.stringify(object).includes(value)) {
          const replacement = property === 'audience' ? `https://ai-paz-demo-ag.ping-devops.com/mcp/${label.toLowerCase()}/${label === 'Payroll' ? 'update_salary' : 'update_employee_profile'}` : property === 'agent' ? 'hr_agent' : `${label} MCP`;
          const text = JSON.stringify(object).replaceAll(value, replacement);
          Object.assign(object, JSON.parse(text));
        }
      }
      return object;
    }

    const audience = cloneAttribute(original.get(IDs.audience), `${label}:audience`, {
      name: `${label}_MCP Audience`, fullName: `Constants.${label}_MCP Audience`,
      description: `Required audience for ${label} MCP.`,
    });
    audience.resolvers[0].value = `https://ai-paz-demo-ag.ping-devops.com/mcp/${label.toLowerCase()}`;
    addedDefinitions.push(audience);
    function replaceAttribute(replacement) {
      function visit(object) {
        if (!object || typeof object !== 'object') return;
        for (const [key, value] of Object.entries(object)) {
          if (key === 'id' && value === replacement[0]) object[key] = replacement[1];
          else visit(value);
        }
      }
      return visit;
    }
    const session = policy(originals.session);
    const read = policy(originals.read);
    read.name = `${label} allow read operations`;
    const readTool = original.values().find(object => object.name === 'MCP Tool Name').id;
    read.condition = chooseTools(readTool, label === 'Employee'
      ? ['get_employee', 'search_employees', 'list_direct_reports']
      : ['get_payroll_summary', 'list_payslips']);
    const scopeAttribute = original.get(request('scope'))?.id;
    finalized.get(read.children[3].id).effectSettings.condition = and(compare(scopeAttribute, 'Contains', constant(readScope)));
    finalized.get(read.children[3].id).name = `${label} R4 ${readScope}`;
    finalized.get(read.children[3].id).description = `Permit tokens carrying ${readScope}; deny with the RFC 6750 read-scope challenge otherwise.`;

    const write = policy(originals.write);
    write.name = `${label} allow write operations`;
    const tools = label === 'Employee'
      ? ['update_employee_profile']
      : ['draft_payroll_proposal', 'approve_payroll_proposal', 'update_salary'];
    write.condition = chooseTools(readTool, tools);
    const salary = label === 'Payroll';
    if (!salary) write.children = write.children.filter(child => !finalized.get(child.id).name.includes('approval bound to the transaction'));
    if (salary) {
        const employeeId = cloneAttribute(original.values().find(object => object.name === 'MCP Customer Id'), 'payroll:employeeId', {
        name: 'Payroll Employee Id', fullName: 'Payroll Employee Id',
      });
      employeeId.valueProcessor.expression = '$.params.arguments.employeeId';
      const valueNumber = cloneAttribute(original.values().find(object => object.name === 'MCP Amount'), 'payroll:newValue', {
        name: 'Payroll Salary Value', fullName: 'Payroll Salary Value',
      });
      valueNumber.valueProcessor.expression = '$.params.arguments.newValue';
      const valueMirror = cloneAttribute(original.values().find(object => object.name === 'MCP Symbol'), 'payroll:newValueMirror', {
        name: 'Payroll Salary Value Mirror', fullName: 'Payroll Salary Value Mirror',
      });
      valueMirror.valueProcessor.expression = '$.params.arguments.newValue';
      const tctxEmployee = cloneAttribute(original.values().find(object => object.name === 'tctx_customer_id'), 'payroll:tctxEmployeeId', {
        name: 'tctx_employee_id', fullName: 'HttpRequest.AccessToken.tctx_employee_id',
      });
      tctxEmployee.valueProcessor.expression = '$.tctx.employeeId';
      const tctxSalary = cloneAttribute(original.values().find(object => object.name === 'tctx_symbol'), 'payroll:tctxNewValue', {
        name: 'tctx_new_value', fullName: 'HttpRequest.AccessToken.tctx_new_value',
      });
      tctxSalary.valueProcessor.expression = '$.tctx.newValue';
      const limit = cloneAttribute(original.values().find(object => object.name === 'Order Approval Threshold'), 'payroll:limit', {
        name: 'Payroll Salary Upper Limit', fullName: 'Constants.Payroll Salary Upper Limit',
        description: 'Salary changes above this value are denied outright.',
      });
      limit.resolvers[0].value = '100000';
      addedDefinitions.push(employeeId, valueNumber, valueMirror, tctxEmployee, tctxSalary, limit);
      const mirror = finalized.get(write.children[4].id);
      mirror.name = 'Payroll salary approval mirror';
      mirror.description = 'For the middle salary band, require an exact approval and payload mirror.';
      mirror.condition = and(
        compare(readTool, 'Equals', constant('update_salary')),
        compare(valueNumber.id, 'GreaterThan', constant(50000)),
        compare(valueNumber.id, 'LesserThanOrEqual', { attribute: { id: limit.id }}),
      );
      mirror.effectSettings.condition = and(
          compare(request('tctx_tool'), 'NotEquals', constant('_null')),
          compare(request('txn'), 'NotEquals', constant('_null')),
          compare(request('tctx_tool'), 'Equals', { attribute: { id: readTool }}),
          compare(request('approved_for'), 'Equals', { attribute: { id: readTool }}),
          compare(tctxEmployee.id, 'Equals', { attribute: { id: employeeId.id }}),
          compare(tctxSalary.id, 'Equals', { attribute: { id: valueMirror.id }}),
          compare(request('txn'), 'Equals', { attribute: { id: request('MCP Transaction Id') }}),
        compare(scopeAttribute, 'Contains', constant('payroll:update_salary')),
      );
      for (const object of clones.values()) replaceAttribute([request('MCP Amount'), valueNumber.id])(object);
      replaceAttribute([limit.id, limit.id])(limit);
    }

    for (const [policy, managerOnly] of [[session, false], [read, false], [write, true]]) {
      if (!managerOnly) policy.description = `${label} session/read authorization using HR identity, roles and scopes.`;
      if (managerOnly) policy.description = `${label} writes: hr_manager, HR scopes, and only banded salary approvals.`;
      const roleRule = policy.children.map(child => finalized.get(child.id)).find(rule => rule?.name.includes('R3 user claim'));
      if (!roleRule) throw new Error(`Missing role rule in ${policy.name}`);
      replaceAttribute([IDs.userType, sharedRole.id])(roleRule);
      roleRule.effectSettings.condition = roleCondition(sharedRole.id, managerOnly);
      roleRule.name = `${label} R3 role: ${managerOnly ? 'hr_manager for all writes' : 'hr_employee or hr_manager for reads'}`;
      roleRule.description = managerOnly ? 'Only hr_manager can write.' : 'Both hr_employee and hr_manager can read.';
    }
    const writeScopeRule = finalized.get(write.children[3].id);
    writeScopeRule.effectSettings.condition = salary ? or(
      and(compare(readTool, 'NotEquals', constant('update_salary')), compare(scopeAttribute, 'Contains', constant('payroll:write'))),
      and(compare(readTool, 'Equals', constant('update_salary')), compare(scopeAttribute, 'Contains', constant('payroll:update_salary'))),
    ) : and(compare(scopeAttribute, 'Contains', constant(writeScope)));
    writeScopeRule.name = `${label} R4 ${writeScope}`;
    writeScopeRule.description = salary ? 'Proposal writes use payroll:write; update_salary uses payroll:update_salary.' : `Write requires ${writeScope}.`;

    const children = [session, read];
    if (salary) {
      for (const [originalKey, name] of [['unpriceable', 'Unpriceable Salary'], ['oversized', 'Oversized Salary']]) {
        const denied = policy(originals[originalKey]);
        denied.name = `${label} ${name}`;
        const salaryValue = addedDefinitions.find(object => object.name === 'Payroll Salary Value').id;
        if (originalKey === 'unpriceable') {
          denied.condition = and(compare(readTool, 'Equals', constant('update_salary')), compare(salaryValue, 'LesserThanOrEqual', constant(0)));
        } else {
          const limit = addedDefinitions.find(object => object.name === 'Payroll Salary Upper Limit').id;
          denied.condition = and(compare(readTool, 'Equals', constant('update_salary')), compare(salaryValue, 'GreaterThan', { attribute: { id: limit }}));
        }
        children.push(denied);
      }
    }
    children.push(write);
    children.push(policy(originals.default));
    for (const object of clones.values()) {
      if (object.name) object.name = object.name.replaceAll('Portfolio_MCP', `${label}_MCP`);
      if (object.description) object.description = object.description.replaceAll('Portfolio_MCP', `${label}_MCP`);
      replaceAttribute([IDs.audience, audience.id])(object);
      replaceAttribute([IDs.actor, sharedActor.id])(object);
    }
    const setTemplate = structuredClone(original.get(IDs.set));
    const set = {
      ...setTemplate,
      id: idKey(`${label}:leaf`), version: randomUUID(), name: `${label} MCP`,
      description: `${label} delegated actions using hr_agent, HR roles, scopes and audience validation.`,
      children: children.map(object => ({ id: object.id, type: object.type })),
      condition: and(compare('354ae71a-f26d-4449-aa8b-f203c1e92d08', 'Equals', constant(label.toLowerCase()))),
    };
    if (!original.has('354ae71a-f26d-4449-aa8b-f203c1e92d08')) throw new Error('MCP Leaf resolver not found');
    gateway.children.push({ id: set.id, type: 'PolicySet' });
    additions.push(set, ...[...clones.values()]);
  }
  added.push(...addedDefinitions, ...additions);
  const leading = base.slice(0, 2);
  const originalRest = base.slice(2);
  const originalSeparator = originalRest.findIndex(object => object.type === 'SnapshotPackageFile$PackageSeparator');
  const rest = [
    ...originalRest.slice(0, originalSeparator),
    ...addedDefinitions,
    ...originalRest.slice(originalSeparator),
    ...additions,
  ];
  const separator = rest.findIndex(object => object.type === 'SnapshotPackageFile$PackageSeparator');
  if (separator < 0) throw new Error('Missing PAP package separator');
  const policySection = rest.slice(separator + 1);
  const nodes = policySection.filter(object => ['PolicySet', 'Policy', 'Rule', 'Statement'].includes(object.type));
  const byId = new Map(nodes.map(object => [object.id, object]));
  const ordered = [];
  const visited = new Set();
  function append(object) {
    if (visited.has(object.id)) return;
    visited.add(object.id);
    for (const child of [...(object.children || []), ...(object.statements || []).map(id => ({ id }))]) {
      if (!byId.has(child.id)) throw new Error(`Missing child ${child.id} for ${object.name}`);
      append(byId.get(child.id));
    }
    ordered.push(object);
  }
  for (const object of nodes) append(object);
  const output = [
    ...leading,
    ...rest.slice(0, separator + 1),
    ...ordered,
    ...policySection.filter(object => !['PolicySet', 'Policy', 'Rule', 'Statement'].includes(object.type)),
  ];
  validateSnapshot(output);
  return output;
}

export function validateSnapshot(snapshot) {
  if (snapshot.at(-1)?.['@class'] === 'DataStreamFooter') snapshot.pop();
  const signature = createHash('sha256');
  for (const object of snapshot) signature.update(JSON.stringify(object));
  snapshot.push({ '@class': 'DataStreamFooter', digest: signature.digest('base64') });
  const ids = snapshot.filter(object => object.id).map(object => object.id);
  if (new Set(ids).size !== ids.length) throw new Error('Duplicate policy object ID');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/build-hr-policies.mjs input.SNAPSHOT output.SNAPSHOT');
  const result = augmentSnapshot(JSON.parse(readFileSync(input, 'utf8')));
  writeFileSync(output, `${JSON.stringify(result)}\n`);
  console.log(`Generated ${result.length} entities in ${output}`);
}
