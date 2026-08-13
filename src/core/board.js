/**
 * board.js — pure operations over the project board (design D4, §8).
 *
 * board.json is the machine SOURCE OF TRUTH; BOARD.md is a deterministic RENDER. This module is pure — it
 * takes a board object and returns a new one (or a rendered string / a validation result). Persistence +
 * the single-writer lock live in state.js; concurrency safety is the caller's job (the MCP server is the
 * single writer). Keeping this pure makes the DAG + claim logic trivially testable.
 *
 * A board = { items: [ { id, title, epic?, status, dependsOn[], claimedBy?, verification, designRef?,
 *                        externalRef?, syncRequestedAt? } ] }
 */

export const STATUSES = ['todo', 'in-progress', 'blocked', 'review', 'done'];

/** Create an empty board. */
export function emptyBoard() {
  return { items: [] };
}

/** Build board items from a BUILDPLAN's workItems (Build phase → board). */
export function boardFromWorkItems(workItems = []) {
  return {
    items: workItems.map((w) => ({
      id: w.id,
      title: w.title,
      epic: w.epic || null,
      status: 'todo',
      dependsOn: w.dependsOn || [],
      claimedBy: null,
      verification: w.verification || '',
      designRef: w.designRef || null,
      externalRef: null,
      syncRequestedAt: null,
    })),
  };
}

/**
 * Detect cycles in the dependsOn graph (Invariant 7 — the app REQUIRED-dependency graph is acyclic).
 * Returns { acyclic, cycle } — cycle is the first offending path found, or null.
 */
export function detectCycle(board) {
  const items = board.items || [];
  const byId = new Map(items.map((i) => [i.id, i]));
  const WHITE = 0, GRAY = 1, BLACK = 2;
  const color = new Map(items.map((i) => [i.id, WHITE]));
  const stack = [];

  function dfs(id) {
    color.set(id, GRAY);
    stack.push(id);
    const node = byId.get(id);
    for (const dep of (node?.dependsOn || [])) {
      if (!byId.has(dep)) continue; // unknown dep — not a cycle; surfaced separately if needed
      const c = color.get(dep);
      if (c === GRAY) {
        const from = stack.indexOf(dep);
        return stack.slice(from).concat(dep); // the cycle path
      }
      if (c === WHITE) {
        const found = dfs(dep);
        if (found) return found;
      }
    }
    stack.pop();
    color.set(id, BLACK);
    return null;
  }

  for (const i of items) {
    if (color.get(i.id) === WHITE) {
      const cycle = dfs(i.id);
      if (cycle) return { acyclic: false, cycle };
    }
  }
  return { acyclic: true, cycle: null };
}

/** Validate structural integrity of a board: known deps, no cycles, valid statuses. */
export function validateBoard(board) {
  const errors = [];
  const ids = new Set((board.items || []).map((i) => i.id));
  const seen = new Set();
  for (const i of board.items || []) {
    if (seen.has(i.id)) errors.push(`duplicate item id "${i.id}"`);
    seen.add(i.id);
    if (!STATUSES.includes(i.status)) errors.push(`item "${i.id}" has invalid status "${i.status}"`);
    for (const dep of i.dependsOn || []) {
      if (!ids.has(dep)) errors.push(`item "${i.id}" dependsOn unknown item "${dep}"`);
    }
  }
  const { acyclic, cycle } = detectCycle(board);
  if (!acyclic) errors.push(`dependency cycle: ${cycle.join(' → ')}`);
  return { valid: errors.length === 0, errors };
}

/**
 * Atomically claim an item for an agent (pure: returns a NEW board or throws). The single-writer discipline
 * (only the MCP server / a lock-holding CLI mutates board.json) is what makes this safe under a fleet.
 */
export function claimItem(board, id, agentId) {
  const item = (board.items || []).find((i) => i.id === id);
  if (!item) throw new Error(`claim: no item "${id}"`);
  if (item.claimedBy && item.claimedBy !== agentId) {
    throw new Error(`claim: item "${id}" already claimed by "${item.claimedBy}"`);
  }
  return mapItem(board, id, (i) => ({ ...i, claimedBy: agentId, status: i.status === 'todo' ? 'in-progress' : i.status }));
}

/** Update an item's status (pure). Enforces the status enum. */
export function updateStatus(board, id, status) {
  if (!STATUSES.includes(status)) throw new Error(`updateStatus: invalid status "${status}"`);
  const item = (board.items || []).find((i) => i.id === id);
  if (!item) throw new Error(`updateStatus: no item "${id}"`);
  return mapItem(board, id, (i) => ({ ...i, status }));
}

/** Mark that a sync-to-PM-tool was requested for items (design §7 — auditable delegation). */
export function stampSyncRequested(board, ids, at) {
  const set = new Set(ids);
  return { ...board, items: (board.items || []).map((i) => (set.has(i.id) ? { ...i, syncRequestedAt: at } : i)) };
}

function mapItem(board, id, fn) {
  return { ...board, items: (board.items || []).map((i) => (i.id === id ? fn(i) : i)) };
}

/**
 * Render BOARD.md — the universal, host-agnostic, git-diffable view (design D7). Deterministic: same board
 * in → same markdown out (tests depend on this).
 */
export function renderBoardMd(board, { engagement = 'engagement' } = {}) {
  const items = board.items || [];
  const cols = STATUSES;
  const byStatus = Object.fromEntries(cols.map((s) => [s, items.filter((i) => i.status === s)]));
  const lines = [];
  lines.push(`# Board — ${engagement}`);
  lines.push('');
  lines.push('> Rendered from `.pulse/board.json` — do not hand-edit. Regenerated by Pulse on every board change.');
  lines.push('');
  const counts = cols.map((s) => `${s}: ${byStatus[s].length}`).join(' · ');
  lines.push(`**${items.length} items** — ${counts}`);
  lines.push('');
  for (const s of cols) {
    lines.push(`## ${s} (${byStatus[s].length})`);
    if (byStatus[s].length === 0) {
      lines.push('_none_');
    } else {
      for (const i of byStatus[s]) {
        const deps = (i.dependsOn || []).length ? ` — depends: ${i.dependsOn.join(', ')}` : '';
        const who = i.claimedBy ? ` _[${i.claimedBy}]_` : '';
        const ref = i.externalRef ? ` (${i.externalRef.system}:${i.externalRef.key})` : '';
        lines.push(`- **${i.id}** ${i.title}${who}${deps}${ref}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}
