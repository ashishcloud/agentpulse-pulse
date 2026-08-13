/**
 * @agentpulselabs/pulse — public core API (the brain).
 *
 * The single import both nervous-system seams use:
 *   import { createEngine } from '@agentpulselabs/pulse'
 * The MCP server (pulse-mcp) and the CLI plugin (@agentpulselabs/cli-plugin-pulse) are thin shims over this.
 *
 * Nothing here imports platform/ | apps/ | shared/ — the core is host- and repo-agnostic (portability test).
 */

import { Engine } from './engine.js';
import { PulseState } from './state.js';
import { resolveContract } from './contract/loader.js';

/**
 * Create an engine bound to a target repo's .pulse/ directory.
 * @param {Object} opts
 * @param {string} [opts.cwd]         - target repo root (default process.cwd())
 * @param {PulseState} [opts.state]   - inject a custom/fake state (tests)
 * @param {Object} [opts.contract]    - inject a pre-resolved contract (tests)
 * @param {Function} [opts.now]       - inject a clock (tests / hosts without Date)
 * @param {Function} [opts.gateRunner]- inject a shell runner for verify() (tests)
 * @returns {Engine}
 */
export function createEngine(opts = {}) {
  const state = opts.state || new PulseState(opts.cwd || process.cwd());
  return new Engine({ state, contract: opts.contract, now: opts.now, gateRunner: opts.gateRunner });
}

export { Engine, PulseState, resolveContract };

// Re-export the building blocks so advanced hosts / tests can use them directly.
export * as schemas from './schemas.js';
export * as board from './board.js';
export * as validator from './validator.js';
export * as phases from './phases.js';
export { agentpulseContract } from './contract/agentpulse.js';
export { buildGenericContract } from './contract/generic.js';
