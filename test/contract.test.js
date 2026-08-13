/**
 * contract.test.js — the pluggable contract (design D9): the agentpulse reference loads its 10+8 rules; a
 * generic contract loads a team's markdown + gate command; an unknown contract errors.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveContract } from '../src/core/contract/loader.js';

test('agentpulse contract: loads the non-negotiables + invariants + gate', () => {
  const c = resolveContract({ contract: 'agentpulse' });
  assert.equal(c.id, 'agentpulse');
  assert.equal(c.nonNegotiables.length, 10);
  assert.equal(c.invariants.length, 8);
  assert.match(c.gates, /npm run check/);
  assert.equal(typeof c.checks.architecture, 'function');
});

test('agentpulse contract: config can override the gate command', () => {
  const c = resolveContract({ contract: 'agentpulse', gates: 'make verify' });
  assert.equal(c.gates, 'make verify');
});

test('generic contract: loads markdown rules + requires a gate command', () => {
  const c = resolveContract(
    { contract: 'generic', gates: 'make check', contractPath: 'pulse.contract.md' },
    { readContractText: () => '# Rules\n- Keep modules small\n- No global state\n' }
  );
  assert.equal(c.id, 'generic');
  assert.equal(c.gates, 'make check');
  assert.deepEqual(c.nonNegotiables, ['Keep modules small', 'No global state']);
});

test('generic contract: throws without a gate (no deterministic proof of done)', () => {
  assert.throws(
    () => resolveContract({ contract: 'generic' }, { readContractText: () => 'x' }),
    /requires a `gates` command/
  );
});

test('unknown contract: errors clearly', () => {
  assert.throws(() => resolveContract({ contract: 'salesforce' }), /unknown contract/);
});
