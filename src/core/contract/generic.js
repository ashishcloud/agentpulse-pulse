/**
 * generic.js — the pluggable contract for ANY repo (the open-source path, design D9).
 *
 * A team that isn't AgentPulse writes a `pulse.contract.md` (their non-negotiables/invariants, prose) and a
 * `gates` command in pulse.config.json. Pulse loads that markdown as the injected rule text and runs their
 * gate command. Structured `checks` (the deep validator predicates) are OPTIONAL for generic contracts —
 * without them Pulse still enforces schema-validity, the DAG, and the gate; it just can't do AgentPulse's
 * table-category / migration-free / secrets-in-settings deep checks (those are contract-specific knowledge).
 */

/**
 * Build a generic contract from a team's markdown + config.
 * @param {Object} opts
 * @param {string} opts.contractText - the raw text of the team's pulse.contract.md (their rules)
 * @param {string} opts.gates        - the shell command that proves "done" (e.g. "make check")
 * @param {string} [opts.schemaDir]  - where schema source lives (informational)
 * @param {string} [opts.designDir]  - where locked design graduates (default docs/)
 */
export function buildGenericContract({ contractText = '', gates, schemaDir = '', designDir = 'docs/' } = {}) {
  if (!gates || !String(gates).trim()) {
    throw new Error('generic contract requires a `gates` command in pulse.config.json (the deterministic proof of "done")');
  }
  // Split the markdown into rule lines so they inject like the reference contract's arrays.
  const rules = String(contractText)
    .split('\n')
    .map((l) => l.replace(/^\s*[-*+]\s+/, '').trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));

  return {
    id: 'generic',
    title: 'Team contract (from pulse.contract.md)',
    gates,
    schemaDir,
    designDir,
    nonNegotiables: rules,
    invariants: [],
    // No deep structured checks for a generic contract — enforcement = schema + DAG + the gate command.
    // A team CAN supply their own by shipping a JS contract instead of markdown (advanced; documented).
    checks: {
      architecture() { return []; },
      buildItem() { return []; },
    },
  };
}

export default buildGenericContract;
