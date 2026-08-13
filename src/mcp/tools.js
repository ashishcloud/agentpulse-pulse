/**
 * tools.js — the MCP tool registry (pure). Maps each Pulse tool name → { description, inputSchema, run }.
 * `run` receives (engine, args) and returns a JSON-serializable result. Kept separate from server.js so the
 * tool surface is testable without the MCP SDK (server.js just wires these into whatever transport).
 *
 * This is the nervous-system seam: thin. Every `run` is a one-liner onto an engine method. No discipline
 * logic lives here — it's all in the core.
 */

export const TOOLS = [
  {
    name: 'pulse_start',
    description: 'Begin a Pulse engagement in the current repo (.pulse/). Provide requirements + a short name.',
    inputSchema: {
      type: 'object',
      properties: {
        requirements: { type: 'string', description: 'Raw requirements text.' },
        grounding: { type: 'string', description: 'Optional domain grounding notes.' },
        name: { type: 'string', description: 'Short engagement name (used for filenames).' },
      },
      required: ['requirements'],
    },
    run: (engine, a) => engine.start(a),
  },
  {
    name: 'pulse_next',
    description: 'Emit the current phase work-list: the tasks (prompt + JSON schema) your model must run. The platform contract is injected into every prompt.',
    inputSchema: { type: 'object', properties: {} },
    run: (engine) => engine.next(),
  },
  {
    name: 'pulse_submit',
    description: 'Submit your model\'s structured results (one per work-list task). Pulse validates them against the schema AND the contract, then reports what blocks the gate.',
    inputSchema: {
      type: 'object',
      properties: {
        results: {
          type: 'array',
          items: {
            type: 'object',
            properties: { id: { type: 'string' }, data: { type: 'object' } },
            required: ['id', 'data'],
          },
        },
      },
      required: ['results'],
    },
    run: (engine, a) => engine.submit(a),
  },
  {
    name: 'pulse_gate',
    description: 'The human-in-the-loop barrier. Advance the phase ONLY with approved:true. Lock human product decisions here. Silence = not approved.',
    inputSchema: {
      type: 'object',
      properties: {
        approved: { type: 'boolean' },
        decisions: {
          type: 'array',
          items: {
            type: 'object',
            properties: { title: { type: 'string' }, decision: { type: 'string' }, rationale: { type: 'string' } },
            required: ['title', 'decision'],
          },
        },
      },
      required: ['approved'],
    },
    run: (engine, a) => engine.gate(a),
  },
  {
    name: 'pulse_verify',
    description: 'Run the contract\'s deterministic gate command (e.g. `npm run check`) and report pass/fail. "Done" is NEVER an LLM opinion — it is this exit code.',
    inputSchema: { type: 'object', properties: { cwd: { type: 'string' } } },
    run: (engine, a) => engine.verify(a),
  },
  {
    name: 'pulse_status',
    description: 'Where does the engagement stand? Phase, contract, board progress.',
    inputSchema: { type: 'object', properties: {} },
    run: (engine) => engine.status(),
  },
  {
    name: 'pulse_board_update',
    description: 'Set a board item\'s status (todo|in-progress|blocked|review|done). Re-renders BOARD.md.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, status: { type: 'string' } },
      required: ['id', 'status'],
    },
    run: (engine, a) => engine.boardUpdate(a),
  },
  {
    name: 'pulse_claim',
    description: 'Atomically claim a board item for an agent (fleet-safe). Refuses if already claimed by another.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' }, agentId: { type: 'string' } },
      required: ['id', 'agentId'],
    },
    run: (engine, a) => engine.claim(a),
  },
  {
    name: 'pulse_sync',
    description: 'If PM sync is enabled in .pulse/sync.json, emit a delegation instruction for YOUR connected PM MCP (Jira/GitHub/Asana) to reflect the board. Best-effort projection — board.json stays the source of truth; the gate is never delegated.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' } } } },
    run: (engine, a) => engine.sync(a),
  },
];

export function findTool(name) {
  return TOOLS.find((t) => t.name === name) || null;
}
