import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  createEngine,
  Engine,
  PulseState,
  resolveContract,
  schemas,
  board,
  validator,
  phases,
  agentpulseContract,
  buildGenericContract,
} from '../src/core/index.js';
import { PHASE_ORDER, nextPhase, composeWorkList } from '../src/core/phases.js';
import { runGates, parseFailures } from '../src/core/gates.js';
import { findTool } from '../src/mcp/tools.js';

const tempDirs = [];
function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-c2-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PulseState: paths, init, exists, readJson/writeJson/writeText, config, and contract text', () => {
  const cwd = makeTmpDir();
  const state = new PulseState(cwd);

  assert.equal(state.exists(), false);
  assert.equal(state.configPath(), path.join(cwd, '.pulse', 'pulse.config.json'));
  assert.equal(state.engagementPath(), path.join(cwd, '.pulse', 'engagement.json'));
  assert.equal(state.boardPath(), path.join(cwd, '.pulse', 'board.json'));
  assert.equal(state.boardMdPath(), path.join(cwd, '.pulse', 'BOARD.md'));
  assert.equal(state.statusPath(), path.join(cwd, '.pulse', 'STATUS.md'));
  assert.equal(state.syncPath(), path.join(cwd, '.pulse', 'sync.json'));
  assert.equal(state.lockPath(), path.join(cwd, '.pulse', '.lock'));

  state.init();
  assert.equal(state.exists(), true);
  assert.equal(fs.existsSync(state.p('decisions', 'product')), true);
  assert.equal(fs.existsSync(state.p('decisions', 'architecture')), true);
  assert.equal(fs.existsSync(state.p('design')), true);

  assert.deepEqual(state.config(), { contract: 'agentpulse' });
  assert.equal(state.engagement(), null);
  assert.deepEqual(state.board(), { items: [] });
  assert.deepEqual(state.syncConfig(), { enabled: false });

  fs.writeFileSync(state.configPath(), '{bad-json');
  assert.deepEqual(state.readJson(state.configPath(), { fallback: true }), { fallback: true });

  state.writeJson(state.configPath(), { contract: 'generic', gates: 'npm test' });
  assert.deepEqual(state.config(), { contract: 'generic', gates: 'npm test' });

  state.writeText(state.statusPath(), 'status line without newline');
  assert.equal(fs.readFileSync(state.statusPath(), 'utf8'), 'status line without newline\n');
  state.writeStatus('status line with newline\n');
  assert.equal(fs.readFileSync(state.statusPath(), 'utf8'), 'status line with newline\n');

  fs.writeFileSync(path.join(cwd, 'RULES.md'), 'Rule 1');
  assert.equal(state.readContractText('RULES.md'), 'Rule 1');
  assert.equal(state.readContractText('MISSING.md'), '');
});

test('PulseState: engagement, board persistence, single-writer lock, decisions, and design graduation', () => {
  const cwd = makeTmpDir();
  const state = new PulseState(cwd);
  state.init();

  state.saveEngagement({ name: 'demo', phase: 'Discovery' });
  assert.deepEqual(state.engagement(), { name: 'demo', phase: 'Discovery' });

  state.saveBoard({ items: [{ id: 'W1', status: 'todo' }] });
  assert.deepEqual(state.board(), { items: [{ id: 'W1', status: 'todo' }] });
  assert.equal(fs.existsSync(state.boardMdPath()), false);

  state.saveBoard({ items: [{ id: 'W1', status: 'done' }] }, '# Board\n');
  assert.equal(fs.readFileSync(state.boardMdPath(), 'utf8'), '# Board\n');

  assert.equal(state.acquireLock('agent-1', { retries: 2, waitMs: 2 }), true);
  assert.equal(state.acquireLock('agent-2', { retries: 2, waitMs: 2 }), false);
  state.releaseLock();
  state.releaseLock();
  assert.equal(state.acquireLock('agent-2', { retries: 2, waitMs: 2 }), true);
  state.releaseLock();

  assert.equal(state.nextDecisionSeq('product'), 1);
  assert.equal(state.nextDecisionSeq('nonexistent'), 1);
  state.writeDecision('product', { filename: '0001-auth.md', content: '# Auth\n' });
  state.writeDecision('product', { filename: '0004-db.md', content: '# DB\n' });
  assert.equal(state.nextDecisionSeq('product'), 5);

  const docsDir = path.join(cwd, 'docs');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, 'README.md'), '# Docs\n');

  const written = state.graduateDesign({
    engagementName: 'demo',
    designMarkdown: '# Design Demo\n',
    adrs: [{ filename: '0001-arch.md', content: '# ADR 1\n' }],
  });
  assert.equal(written.length, 2);
  assert.equal(fs.readFileSync(written[0], 'utf8'), '# Design Demo\n');
  assert.equal(fs.readFileSync(written[1], 'utf8'), '# ADR 1\n');
  const readme1 = fs.readFileSync(path.join(docsDir, 'README.md'), 'utf8');
  assert.match(readme1, /DESIGN_demo\.md/);

  // Calling again should not duplicate the CURRENT pointer
  state.graduateDesign({ engagementName: 'demo', designMarkdown: '# Design Demo\n' });
  const readme2 = fs.readFileSync(path.join(docsDir, 'README.md'), 'utf8');
  assert.equal(readme2, readme1);
});

test('core/index.js: createEngine and public re-exports', () => {
  const cwd = makeTmpDir();
  const engine = createEngine({ cwd, now: () => '2026-11-28T00:00:00Z' });
  assert.ok(engine instanceof Engine);
  assert.ok(engine.state instanceof PulseState);
  assert.equal(typeof resolveContract, 'function');
  assert.ok(schemas.FINDINGS);
  assert.ok(typeof board.renderBoardMd === 'function');
  assert.ok(typeof validator.validate === 'function');
  assert.ok(Array.isArray(phases.PHASE_ORDER));
  assert.equal(agentpulseContract.id, 'agentpulse');
  assert.equal(typeof buildGenericContract, 'function');
});

test('phases.js: PHASE_ORDER, nextPhase, and composeWorkList across all phases', () => {
  assert.deepEqual(PHASE_ORDER, ['Discovery', 'Stories', 'Architecture', 'Build', 'Deliver']);
  assert.equal(nextPhase('Discovery'), 'Stories');
  assert.equal(nextPhase('Build'), 'Deliver');
  assert.equal(nextPhase('Deliver'), null);
  assert.equal(nextPhase('Unknown'), null);

  const ctx = {
    requirements: 'Build a widget',
    decisions: ['Use Postgres', { title: 'Auth', decision: 'SSO' }],
    grounding: 'Internal spec v2',
  };

  const stories = composeWorkList('Stories', ctx, agentpulseContract);
  assert.equal(stories.phase, 'Stories');
  assert.deepEqual(stories.tasks.map((t) => t.id), ['draft', 'critique']);
  assert.match(stories.tasks[0].prompt, /LOCKED DECISIONS/);
  assert.match(stories.tasks[0].prompt, /DOMAIN GROUNDING/);

  const arch = composeWorkList('Architecture', ctx, agentpulseContract);
  assert.equal(arch.phase, 'Architecture');
  assert.deepEqual(arch.tasks.map((t) => t.id), ['propose', 'review']);
  assert.equal(arch.tasks[1].perComponent, true);

  const build = composeWorkList('Build', ctx, agentpulseContract);
  assert.equal(build.phase, 'Build');
  assert.deepEqual(build.tasks.map((t) => t.id), ['plan']);
  assert.match(build.tasks[0].prompt, /migrations\/NNN\.sql/);

  const deliver = composeWorkList('Deliver', ctx, agentpulseContract);
  assert.equal(deliver.phase, 'Deliver');
  assert.deepEqual(deliver.tasks, []);
  assert.match(deliver.note, /Deliver:/);

  assert.throws(() => composeWorkList('Nope', ctx, agentpulseContract), /unknown phase/);
});

test('gates.js: empty gate, injected runner, parseFailures, and defaultRunner', async () => {
  const emptyRes = await runGates({ gates: '   ' });
  assert.equal(emptyRes.green, false);
  assert.equal(emptyRes.code, -1);
  assert.match(emptyRes.failures[0], /no gate command configured/);

  const passRes = await runGates({
    gates: 'npm run check',
    runner: async () => ({ code: 0, stdout: 'ok', stderr: '' }),
  });
  assert.equal(passRes.green, true);
  assert.deepEqual(passRes.failures, []);

  const failRes = await runGates({
    gates: 'npm run check',
    runner: async () => ({ code: 1, stdout: 'ERROR: bad import\nERROR: bad import', stderr: 'failed check' }),
  });
  assert.equal(failRes.green, false);
  assert.equal(failRes.code, 1);
  assert.deepEqual(failRes.failures, ['ERROR: bad import', 'failed check']);

  assert.deepEqual(parseFailures('all quiet', '', 3), ['gate command exited 3']);

  const cwd = makeTmpDir();
  const realPass = await runGates({ gates: 'node -e "process.exit(0)"', cwd });
  assert.equal(realPass.green, true);
  assert.equal(realPass.code, 0);

  const realFail = await runGates({ gates: 'node -e "console.error(\'Error: boom\'); process.exit(2)"', cwd });
  assert.equal(realFail.green, false);
  assert.equal(realFail.code, 2);
  assert.ok(realFail.failures.some((f) => f.includes('Error: boom')));

  const timedOut = await runGates({
    gates: 'node -e "setTimeout(() => {}, 5000)"',
    cwd,
    timeoutMs: 30,
  });
  assert.equal(timedOut.green, false);
  assert.equal(timedOut.code, 124);
  assert.match(timedOut.stderr, /timed out/);
});

test('mcp/tools.js: remaining tool handlers delegate to engine', async () => {
  const cwd = makeTmpDir();
  const engine = createEngine({
    cwd,
    contract: agentpulseContract,
    now: () => '2026-11-28T00:00:00Z',
    gateRunner: async () => ({ code: 0, stdout: 'ok', stderr: '' }),
  });

  findTool('pulse_start').run(engine, { requirements: 'req', name: 'mcp-e2e' });
  const status0 = findTool('pulse_status').run(engine);
  assert.equal(status0.phase, 'Discovery');

  const submitRes = findTool('pulse_submit').run(engine, {
    results: [
      { id: 'risks', data: { findings: [] } },
      { id: 'contradictions', data: { findings: [] } },
      { id: 'archfit', data: { findings: [] } },
      { id: 'gaps', data: { findings: [] } },
    ],
  });
  assert.equal(submitRes.ok, true);

  const gateRes = findTool('pulse_gate').run(engine, {
    approved: true,
    decisions: [{ title: 'Scope', decision: 'MVP only' }],
  });
  assert.equal(gateRes.advanced, true);

  const verifyRes = await findTool('pulse_verify').run(engine, { cwd });
  assert.equal(verifyRes.green, true);

  engine.state.saveBoard({
    items: [{ id: 'W1', title: 'Task 1', status: 'todo', dependsOn: [], verification: 'npm test' }],
  }, '# Board\n');

  const claimRes = findTool('pulse_claim').run(engine, { id: 'W1', agentId: 'coder-1' });
  assert.equal(claimRes.ok, true);
  assert.equal(claimRes.claimedBy, 'coder-1');

  const updRes = findTool('pulse_board_update').run(engine, { id: 'W1', status: 'done' });
  assert.equal(updRes.ok, true);

  const syncRes = findTool('pulse_sync').run(engine, { ids: ['W1'] });
  assert.equal(syncRes.enabled, false);
});
