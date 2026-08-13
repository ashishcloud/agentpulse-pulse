/**
 * engine.test.js — the state machine end-to-end, with an in-memory FakeState and an injected clock + gate
 * runner (no disk, no shell). Proves: phase transitions, the gate barrier (silence = not approved), the
 * product/architecture decision split, and that verify() reports the injected gate result deterministically.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Engine } from '../src/core/engine.js';
import { agentpulseContract } from '../src/core/contract/agentpulse.js';
import { FakeState } from './_fakeState.js';

function makeEngine(gateRunner) {
  const state = new FakeState();
  return new Engine({ state, contract: agentpulseContract, now: () => '2026-08-02T00:00:00Z', gateRunner });
}

test('start → next emits a Discovery work-list with the contract injected', () => {
  const e = makeEngine();
  e.start({ requirements: 'Build a widget store', name: 'widgets' });
  const wl = e.next();
  assert.equal(wl.phase, 'Discovery');
  assert.equal(wl.tasks.length, 4);
  assert.ok(wl.tasks[0].prompt.includes('PLATFORM CONTRACT'), 'contract injected into the prompt');
  assert.ok(wl.tasks[0].prompt.includes('migration-free') || wl.tasks[0].prompt.includes('objects/'), 'rules present');
});

test('Discovery submit: architecture findings auto-resolve, product blockers gate', () => {
  const e = makeEngine();
  e.start({ requirements: 'r', name: 'x' });
  e.next();
  const res = e.submit({ results: [
    { id: 'risks', data: { findings: [{ title: 'pricing model unclear', severity: 'high', kind: 'product', detail: 'd', recommendation: 'ask' }] } },
    { id: 'contradictions', data: { findings: [] } },
    { id: 'archfit', data: { findings: [{ title: 'store bundles in DB', severity: 'high', kind: 'architecture', detail: 'd', recommendation: 'use GCS pointer', invariant: 'No blobs in the DB (PD #7)' }] } },
    { id: 'gaps', data: { findings: [] } },
  ] });
  assert.equal(res.ok, true);
  assert.equal(res.productBlockers.length, 1, 'the product finding blocks the gate');
  assert.equal(res.autoResolved.length, 1, 'the architecture finding is auto-resolved, not asked');
  assert.equal(res.ready, false, 'not ready until the human decides the product blocker');
});

test('gate: silence (approved:false) holds the phase; approval advances + locks decisions', () => {
  const e = makeEngine();
  e.start({ requirements: 'r', name: 'x' });
  e.next();
  e.submit({ results: [
    { id: 'risks', data: { findings: [] } }, { id: 'contradictions', data: { findings: [] } },
    { id: 'archfit', data: { findings: [{ title: 'a', severity: 'high', kind: 'architecture', detail: 'd', recommendation: 'aligned', invariant: 'Invariant 3' }] } },
    { id: 'gaps', data: { findings: [] } },
  ] });
  assert.equal(e.gate({ approved: false }).advanced, false, 'not approved → held');
  const adv = e.gate({ approved: true, decisions: [{ title: 'scope', decision: 'MVP only', rationale: 'time' }] });
  assert.equal(adv.advanced, true);
  assert.equal(adv.phase, 'Stories');
  assert.equal(e.state._decisions.product.length, 1, 'human product decision locked');
  assert.equal(e.state._decisions.architecture.length, 1, 'auto-resolved architecture decision locked as ADR');
});

test('schema-invalid submission is rejected before any synthesis', () => {
  const e = makeEngine();
  e.start({ requirements: 'r', name: 'x' });
  e.next();
  const res = e.submit({ results: [{ id: 'risks', data: { findings: [{ title: 't' /* missing required */ }] } }] });
  assert.equal(res.ok, false);
  assert.ok(res.schemaErrors.length > 0);
});

test('Build submit: a migration-file work item is rejected; a clean plan builds the board', () => {
  const e = makeEngine();
  e.start({ requirements: 'r', name: 'x' });
  // fast-forward to Build
  e._require().phase = 'Build'; e.state.saveEngagement(e._require());
  const dirty = e.submit({ results: [{ id: 'plan', data: { workItems: [
    { id: 'wi-1', title: 'bad', buildPrompt: 'x', filesAffected: ['migrations/162_x.sql'], verification: 'npm run check' },
  ] } }] });
  assert.equal(dirty.ready, false, 'migration violation blocks the plan');

  const clean = e.submit({ results: [{ id: 'plan', data: { workItems: [
    { id: 'wi-1', title: 'ok', buildPrompt: 'add objects/widgets', objectsChanges: ['apps/x/objects/w/w.object.json'], filesAffected: ['apps/x/objects/w/w.object.json'], dependsOn: [], verification: 'npm run check && npm run check:types' },
  ] } }] });
  assert.equal(clean.ready, true);
  assert.equal(e.state._board.items.length, 1, 'board created from the clean plan');
});

test('verify: returns the injected gate result deterministically (never an LLM)', async () => {
  const green = makeEngine(async () => ({ code: 0, stdout: 'all good', stderr: '' }));
  green.start({ requirements: 'r', name: 'x' });
  assert.equal((await green.verify()).green, true);

  const red = makeEngine(async () => ({ code: 1, stdout: 'check:categories FAILED: agents is metadata', stderr: '' }));
  red.start({ requirements: 'r', name: 'x' });
  const r = await red.verify();
  assert.equal(r.green, false);
  assert.ok(r.failures.some((f) => /FAILED|check:categories/.test(f)));
});

test('sync: disabled by default; when enabled emits a delegation instruction (no API call)', () => {
  const e = makeEngine();
  e.start({ requirements: 'r', name: 'x' });
  assert.equal(e.sync().enabled, false);
  e.state._sync = { enabled: true, tool: 'jira', mapping: 'stories→Story', onMissingMcp: 'skip-and-note' };
  e.state.saveBoard({ items: [{ id: 'wi-1', title: 'x', status: 'todo', dependsOn: [] }] }, null);
  const s = e.sync();
  assert.equal(s.enabled, true);
  assert.match(s.delegation, /connected jira MCP/i);
  assert.match(s.note, /source of truth/);
});
