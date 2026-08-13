/**
 * engine.js — the phase state machine. The public brain surface both seams (pulse-mcp, the CLI plugin) call.
 *
 * Lifecycle:  start → next → submit → gate → (repeat) … → verify · board ops · sync
 * The engine is deterministic and does NO LLM work: next() emits a work-list, submit() validates the host's
 * returned results against the schema + the contract, gate() locks decisions + advances, verify() runs the
 * gate command. Persistence is delegated to a PulseState (injected, so tests use an in-memory fake).
 */

import { resolveContract } from './contract/loader.js';
import { composeWorkList, nextPhase, PHASE_ORDER } from './phases.js';
import { validate, validateArchitecture, validateBuildPlan } from './validator.js';
import { PHASE_SCHEMAS } from './schemas.js';
import { partitionFindings, formatProductDecision, formatArchitectureADR } from './decisions.js';
import { boardFromWorkItems, validateBoard, claimItem, updateStatus, renderBoardMd, stampSyncRequested } from './board.js';
import { runGates } from './gates.js';

export class Engine {
  /**
   * @param {Object} opts
   * @param {PulseState} opts.state   - persistence (injected)
   * @param {Object} [opts.contract]  - pre-resolved contract (else resolved from state.config())
   * @param {Function} [opts.now]     - () => ISO string, injected (scripts can't use Date.now in some hosts)
   * @param {Function} [opts.gateRunner] - injected shell runner for verify() (tests)
   */
  constructor({ state, contract, now, gateRunner } = {}) {
    this.state = state;
    this.now = now || (() => new Date().toISOString());
    this.gateRunner = gateRunner;
    this.contract = contract || resolveContract(state.config(), { readContractText: (p) => state.readContractText(p) });
  }

  // ── start ────────────────────────────────────────────────────────────────
  start({ requirements = '', grounding = '', name = 'engagement' } = {}) {
    this.state.init();
    const engagement = {
      name,
      phase: 'Discovery',
      status: 'ready',
      requirements,
      grounding,
      contract: this.contract.id,
      createdAt: this.now(),
      currentWorkList: null,
    };
    this.state.saveEngagement(engagement);
    this._writeStatus(engagement);
    return { phase: engagement.phase, status: engagement.status, contract: this.contract.id };
  }

  // ── next: emit the current phase work-list ─────────────────────────────────
  next() {
    const e = this._require();
    const ctx = {
      requirements: e.requirements,
      grounding: e.grounding,
      decisions: this._lockedDecisionsSummary(),
    };
    const wl = composeWorkList(e.phase, ctx, this.contract);
    e.currentWorkList = { phase: e.phase, taskIds: wl.tasks.map((t) => t.id) };
    this.state.saveEngagement(e);
    return wl;
  }

  // ── submit: validate the host's returned structured results ─────────────────
  /**
   * @param {Object} args
   * @param {Array<{id, data}>} args.results - one per work-list task; data conforms to that task's schema
   * @returns {Object} phase-specific validated synthesis + what (if anything) blocks the gate
   */
  submit({ results = [] } = {}) {
    const e = this._require();
    const phase = e.phase;

    // 1. schema-validate every result against its task's schema.
    const wl = composeWorkList(
      phase,
      { requirements: e.requirements, grounding: e.grounding, decisions: this._lockedDecisionsSummary() },
      this.contract
    );
    const schemaErrors = [];
    const byId = new Map();
    for (const r of results) {
      const task = wl.tasks.find((t) => t.id === r.id);
      if (!task) { schemaErrors.push(`unknown task "${r.id}"`); continue; }
      const { valid, errors } = validate(r.data, task.schema);
      if (!valid) schemaErrors.push(...errors.map((x) => `[${r.id}] ${x}`));
      byId.set(r.id, r.data);
    }
    if (schemaErrors.length) {
      return { phase, ok: false, schemaErrors, ready: false };
    }

    // 2. phase-specific synthesis + contract enforcement.
    if (phase === 'Discovery') {
      const findings = [...(byId.get('risks')?.findings || []), ...(byId.get('contradictions')?.findings || []),
                        ...(byId.get('archfit')?.findings || []), ...(byId.get('gaps')?.findings || [])];
      const { productBlockers, autoResolved, advisory } = partitionFindings(findings);
      this._stash('discovery', { findings, autoResolved });
      return { phase, ok: true, productBlockers, autoResolved, advisory,
               ready: productBlockers.length === 0,
               message: productBlockers.length
                 ? `${productBlockers.length} product decision(s) need the human before the gate.`
                 : `No product blockers. ${autoResolved.length} architecture point(s) auto-resolved to the aligned path.` };
    }

    if (phase === 'Stories') {
      const stories = byId.get('draft')?.stories || [];
      const critique = byId.get('critique')?.findings || [];
      const { productBlockers } = partitionFindings(critique);
      this._stash('stories', { stories, critique });
      return { phase, ok: true, stories, critique, productBlockers, ready: productBlockers.length === 0 };
    }

    if (phase === 'Architecture') {
      const components = byId.get('propose')?.components || [];
      const risks = byId.get('propose')?.risks || [];
      // deterministic contract check over the proposed components (the enforcement, not the LLM's opinion)
      const violations = validateArchitecture(components, this.contract);
      // per-component LLM verdicts, if the host ran them (perComponent task)
      const verdicts = Array.isArray(byId.get('review')) ? byId.get('review') : [];
      const llmInvalid = verdicts.filter((v) => v && v.valid === false);
      this._stash('architecture', { components, risks });
      return { phase, ok: true, components, risks, violations, llmInvalid,
               ready: violations.length === 0 && llmInvalid.length === 0,
               message: violations.length
                 ? `${violations.length} contract violation(s) must be fixed before the gate.`
                 : 'Architecture is contract-clean.' };
    }

    if (phase === 'Build') {
      const workItems = byId.get('plan')?.workItems || [];
      const violations = validateBuildPlan(workItems, this.contract);
      // build the board from the plan and structurally validate it (DAG, statuses, known deps)
      const board = boardFromWorkItems(workItems);
      const boardCheck = validateBoard(board);
      const allErr = [...violations.map((v) => `[${v.workItem}] ${v.violatedInvariant}: ${v.message}`), ...boardCheck.errors];
      if (allErr.length === 0) {
        this.state.saveBoard(board, renderBoardMd(board, { engagement: e.name }));
      }
      return { phase, ok: true, workItems, violations, boardErrors: boardCheck.errors,
               ready: allErr.length === 0,
               message: allErr.length ? `${allErr.length} issue(s) block the build plan.` : `Board created with ${workItems.length} item(s).` };
    }

    if (phase === 'Deliver') {
      return { phase, ok: true, ready: true, message: 'Deliver: run graduateDesign + document-app + post links.' };
    }

    return { phase, ok: false, ready: false, error: `submit: unhandled phase ${phase}` };
  }

  // ── gate: lock decisions + advance (the human-in-the-loop barrier) ──────────
  /**
   * @param {Object} args
   * @param {boolean} args.approved
   * @param {Array<{title,decision,rationale}>} [args.decisions] - human product decisions to lock
   */
  gate({ approved = false, decisions = [] } = {}) {
    const e = this._require();
    if (!approved) return { phase: e.phase, advanced: false, message: 'Not approved — phase held (silence = not approved).' };

    // lock human product decisions
    for (const d of decisions) {
      const seq = this.state.nextDecisionSeq('product');
      this.state.writeDecision('product', formatProductDecision({ seq, ...d }));
    }
    // lock auto-resolved architecture decisions from the stash
    const stash = this._readStash(e.phase.toLowerCase());
    for (const a of (stash?.autoResolved || [])) {
      const seq = this.state.nextDecisionSeq('architecture');
      this.state.writeDecision('architecture', formatArchitectureADR({ seq, title: a.title, resolution: a.resolution, invariant: a.invariant }));
    }

    const np = nextPhase(e.phase);
    e.phase = np || e.phase;
    e.status = np ? 'ready' : 'complete';
    this.state.saveEngagement(e);
    this._writeStatus(e);
    return { phase: e.phase, advanced: !!np, complete: !np, message: np ? `Advanced to ${np}.` : 'Engagement complete.' };
  }

  // ── verify: run the deterministic gate command (NEVER an LLM) ───────────────
  async verify({ cwd } = {}) {
    const result = await runGates({ gates: this.contract.gates, cwd: cwd || this.state.cwd, runner: this.gateRunner });
    return result;
  }

  // ── board operations (single-writer; caller holds the lock) ─────────────────
  boardUpdate({ id, status }) {
    const board = updateStatus(this.state.board(), id, status);
    this.state.saveBoard(board, renderBoardMd(board, { engagement: this._require().name }));
    return { id, status, ok: true };
  }
  claim({ id, agentId }) {
    const board = claimItem(this.state.board(), id, agentId);
    this.state.saveBoard(board, renderBoardMd(board, { engagement: this._require().name }));
    return { id, claimedBy: agentId, ok: true };
  }

  // ── sync: emit a delegation instruction for the host's PM MCP (never calls an API) ──
  sync({ ids } = {}) {
    const cfg = this.state.syncConfig();
    if (!cfg.enabled) return { enabled: false, message: 'PM sync disabled in .pulse/sync.json — nothing to do.' };
    const board = this.state.board();
    const targetIds = ids && ids.length ? ids : board.items.map((i) => i.id);
    const stamped = stampSyncRequested(board, targetIds, this.now());
    this.state.saveBoard(stamped, renderBoardMd(stamped, { engagement: this._require().name }));
    return {
      enabled: true,
      tool: cfg.tool,
      delegation: `Reflect these board items into the connected ${cfg.tool} MCP per mapping "${cfg.mapping || '(default)'}". ` +
                  `PUSH eng-status + gate-result + designRef; do NOT overwrite priority/sprint/assignee. ` +
                  `If no ${cfg.tool} MCP is connected: ${cfg.onMissingMcp || 'skip and tell the user one line'}.`,
      items: targetIds,
      note: 'Best-effort projection. board.json remains the source of truth; the gate is never delegated.',
    };
  }

  status() {
    const e = this.state.engagement();
    if (!e) return { started: false };
    const board = this.state.board();
    const done = board.items.filter((i) => i.status === 'done').length;
    return { started: true, name: e.name, phase: e.phase, status: e.status, contract: e.contract,
             board: { total: board.items.length, done }, phaseOrder: PHASE_ORDER };
  }

  // ── internals ──────────────────────────────────────────────────────────────
  _require() {
    const e = this.state.engagement();
    if (!e) throw new Error('no engagement — call start() first');
    return e;
  }
  _lockedDecisionsSummary() {
    // Read back locked decisions as short strings for prompt context (both kinds).
    return []; // MVP: decisions live as files; a future slice can summarize them. Kept explicit, not silent.
  }
  _stash(key, data) {
    const e = this.state.engagement();
    e.stash = e.stash || {};
    e.stash[key] = data;
    this.state.saveEngagement(e);
  }
  _readStash(key) {
    const e = this.state.engagement();
    return e?.stash?.[key] || null;
  }
  _writeStatus(e) {
    const board = this.state.board();
    const lines = [
      `# Pulse — ${e.name}`,
      '',
      `**Phase:** ${e.phase}  ·  **Status:** ${e.status}  ·  **Contract:** ${e.contract}`,
      '',
      `Phases: ${PHASE_ORDER.map((p) => (p === e.phase ? `**[${p}]**` : p)).join(' → ')}`,
      '',
      board.items.length ? `Board: ${board.items.filter((i) => i.status === 'done').length}/${board.items.length} done` : 'Board: not yet planned',
      '',
      '_Rendered by Pulse. Do not hand-edit._',
    ];
    this.state.writeStatus(lines.join('\n'));
  }
}

export default Engine;
