/**
 * mcp-tools.test.js — the MCP tool registry is a thin, correct mapping onto engine methods (no discipline
 * logic in the seam). Runs without the MCP SDK (tools.js is pure).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS, findTool } from '../src/mcp/tools.js';
import { Engine } from '../src/core/engine.js';
import { agentpulseContract } from '../src/core/contract/agentpulse.js';
import { FakeState } from './_fakeState.js';

test('registry exposes the full documented tool surface', () => {
  const names = TOOLS.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'pulse_board_update', 'pulse_claim', 'pulse_gate', 'pulse_next',
    'pulse_start', 'pulse_status', 'pulse_submit', 'pulse_sync', 'pulse_verify',
  ]);
});

test('every tool has a description, an object inputSchema, and a run fn', () => {
  for (const t of TOOLS) {
    assert.ok(t.description && t.description.length > 10, `${t.name} description`);
    assert.equal(t.inputSchema.type, 'object', `${t.name} inputSchema`);
    assert.equal(typeof t.run, 'function', `${t.name} run`);
  }
});

test('run routes onto the engine: start → next through the registry', () => {
  const engine = new Engine({ state: new FakeState(), contract: agentpulseContract, now: () => '2026-08-03T00:00:00Z' });
  findTool('pulse_start').run(engine, { requirements: 'r', name: 'x' });
  const wl = findTool('pulse_next').run(engine);
  assert.equal(wl.phase, 'Discovery');
  assert.equal(wl.tasks.length, 4);
});

test('findTool returns null for an unknown tool', () => {
  assert.equal(findTool('pulse_nope'), null);
});
