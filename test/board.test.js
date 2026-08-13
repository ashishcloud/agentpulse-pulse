/**
 * board.test.js — the board is the durable truth; these prove its invariants: DAG acyclicity (Invariant 7),
 * atomic claim (fleet safety, §8), status enum, and deterministic render (BOARD.md is reproducible).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  boardFromWorkItems, detectCycle, validateBoard, claimItem, updateStatus, renderBoardMd, stampSyncRequested,
} from '../src/core/board.js';

const plan = [
  { id: 'a', title: 'A', dependsOn: [], verification: 'npm run check' },
  { id: 'b', title: 'B', dependsOn: ['a'], verification: 'npm run check' },
  { id: 'c', title: 'C', dependsOn: ['b'], verification: 'npm run check' },
];

test('detectCycle: acyclic plan passes', () => {
  const board = boardFromWorkItems(plan);
  assert.equal(detectCycle(board).acyclic, true);
});

test('detectCycle: a cycle is caught and the path reported (Invariant 7)', () => {
  const cyclic = boardFromWorkItems([
    { id: 'a', title: 'A', dependsOn: ['c'], verification: 'npm run check' },
    { id: 'b', title: 'B', dependsOn: ['a'], verification: 'npm run check' },
    { id: 'c', title: 'C', dependsOn: ['b'], verification: 'npm run check' },
  ]);
  const { acyclic, cycle } = detectCycle(cyclic);
  assert.equal(acyclic, false);
  assert.ok(cycle.length >= 3, 'reports the offending path');
});

test('validateBoard: flags an unknown dependency', () => {
  const board = boardFromWorkItems([{ id: 'a', title: 'A', dependsOn: ['ghost'], verification: 'npm run check' }]);
  const res = validateBoard(board);
  assert.equal(res.valid, false);
  assert.ok(res.errors.some((e) => /unknown item "ghost"/.test(e)));
});

test('claimItem: sets claimedBy + moves todo→in-progress, and refuses a double-claim', () => {
  let board = boardFromWorkItems(plan);
  board = claimItem(board, 'a', 'agent-1');
  const a = board.items.find((i) => i.id === 'a');
  assert.equal(a.claimedBy, 'agent-1');
  assert.equal(a.status, 'in-progress');
  assert.throws(() => claimItem(board, 'a', 'agent-2'), /already claimed/);
});

test('updateStatus: enforces the status enum', () => {
  const board = boardFromWorkItems(plan);
  assert.throws(() => updateStatus(board, 'a', 'finished'), /invalid status/);
  const done = updateStatus(board, 'a', 'done');
  assert.equal(done.items.find((i) => i.id === 'a').status, 'done');
});

test('renderBoardMd: is deterministic (same board → same markdown)', () => {
  const board = boardFromWorkItems(plan);
  const md1 = renderBoardMd(board, { engagement: 'demo' });
  const md2 = renderBoardMd(board, { engagement: 'demo' });
  assert.equal(md1, md2);
  assert.match(md1, /# Board — demo/);
  assert.match(md1, /## todo \(3\)/);
});

test('stampSyncRequested: marks only the named items (auditable delegation, §7)', () => {
  const board = boardFromWorkItems(plan);
  const stamped = stampSyncRequested(board, ['a', 'c'], '2026-08-02T00:00:00Z');
  assert.equal(stamped.items.find((i) => i.id === 'a').syncRequestedAt, '2026-08-02T00:00:00Z');
  assert.equal(stamped.items.find((i) => i.id === 'b').syncRequestedAt, null);
});
