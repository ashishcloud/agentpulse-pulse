/**
 * validator.test.js — proves the enforcement is REAL: a proposal that breaks a platform invariant is
 * REJECTED by code, not by review. This is the whole thesis of Pulse in one test file.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate, validateArchitecture, validateBuildPlan } from '../src/core/validator.js';
import { ARCH, BUILDPLAN, FINDINGS } from '../src/core/schemas.js';
import { agentpulseContract } from '../src/core/contract/agentpulse.js';

test('schema validator: accepts a well-formed FINDINGS payload', () => {
  const ok = { findings: [{ title: 't', severity: 'high', kind: 'product', detail: 'd', recommendation: 'r' }] };
  assert.equal(validate(ok, FINDINGS).valid, true);
});

test('schema validator: rejects a bad enum and an extra property', () => {
  const bad = { findings: [{ title: 't', severity: 'catastrophic', kind: 'product', detail: 'd', recommendation: 'r', extra: 1 }] };
  const res = validate(bad, FINDINGS);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => /not one of/.test(e)), 'bad severity enum caught');
  assert.ok(res.errors.some((e) => /additional property/.test(e)), 'extra property caught');
});

test('ARCH check: REJECTS a tenant-scoped table declared category:metadata (Invariant 5)', () => {
  const components = [{
    name: 'AgentStore', appCode: 'agentforce', responsibility: 'store agents',
    ownedTables: [{ table: 'agents', category: 'metadata', tenantScoped: true }],
    depends: [], rationale: 'x',
  }];
  const violations = validateArchitecture(components, agentpulseContract);
  assert.equal(violations.length, 1);
  assert.match(violations[0].violatedInvariant, /Object categories/);
});

test('ARCH check: REJECTS a component that claims appCode "platform" (Invariant 3)', () => {
  const components = [{ name: 'X', appCode: 'platform', responsibility: 'y', ownedTables: [], depends: [], rationale: 'z' }];
  const violations = validateArchitecture(components, agentpulseContract);
  assert.ok(violations.some((v) => /Ownership/.test(v.violatedInvariant)));
});

test('ARCH check: PASSES a clean component (record table, real appCode)', () => {
  const components = [{
    name: 'AgentStore', appCode: 'agentforce', responsibility: 'store agents',
    ownedTables: [{ table: 'agents', category: 'record', tenantScoped: true }],
    scopes: ['agentforce:agents:read'], depends: [], rationale: 'x',
  }];
  assert.equal(validateArchitecture(components, agentpulseContract).length, 0);
});

test('BUILD check: REJECTS a work item that hand-writes migrations/NNN.sql (PD #4)', () => {
  const items = [{
    id: 'wi-1', title: 'add table', buildPrompt: 'create the table',
    objectsChanges: [], filesAffected: ['migrations/161_add_widgets.sql'], verification: 'npm run check',
  }];
  const violations = validateBuildPlan(items, agentpulseContract);
  assert.ok(violations.some((v) => /Migration-free/.test(v.violatedInvariant)), 'migration file rejected');
});

test('BUILD check: REJECTS a secret read from process.env (PD #6)', () => {
  const items = [{
    id: 'wi-2', title: 'use key', buildPrompt: 'read process.env.STRIPE_SECRET and call the API',
    filesAffected: ['apps/x/service.js'], verification: 'npm run check',
  }];
  const violations = validateBuildPlan(items, agentpulseContract);
  assert.ok(violations.some((v) => /Secrets in system_settings/.test(v.violatedInvariant)));
});

test('BUILD check: REJECTS freeform (non-gate) verification (PD #3 / D10)', () => {
  const items = [{
    id: 'wi-3', title: 'do a thing', buildPrompt: 'implement it',
    filesAffected: ['apps/x/y.js'], verification: 'manually click around and see if it works',
  }];
  const violations = validateBuildPlan(items, agentpulseContract);
  assert.ok(violations.some((v) => /Verification = the gates/.test(v.violatedInvariant)));
});

test('BUILD check: PASSES a clean, migration-free, gate-verified item', () => {
  const items = [{
    id: 'wi-4', title: 'add widgets object', buildPrompt: 'add objects/widgets/widgets.object.json',
    objectsChanges: ['apps/x/objects/widgets/widgets.object.json'], filesAffected: ['apps/x/objects/widgets/widgets.object.json'],
    verification: 'npm run check && npm run check:types',
  }];
  assert.equal(validateBuildPlan(items, agentpulseContract).length, 0);
});
