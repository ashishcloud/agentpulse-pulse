/**
 * loader.js — resolve `.pulse/pulse.config.json` → a concrete Contract object.
 *
 * The ONLY place that decides which contract governs an engagement (design D9). Pure resolution: given the
 * config (and, for generic, the contract markdown text), return the Contract. Reads are injected by the
 * caller (state.js owns fs) so this stays testable without a filesystem.
 */

import { agentpulseContract } from './agentpulse.js';
import { buildGenericContract } from './generic.js';

/**
 * @param {Object} config - parsed pulse.config.json: { contract, gates?, schemaDir?, designDir? }
 * @param {Object} [io]   - { readContractText: (path)=>string } for generic contracts
 * @returns {Object} the resolved Contract
 */
export function resolveContract(config = {}, io = {}) {
  const which = (config.contract || 'agentpulse').toLowerCase();

  if (which === 'agentpulse') {
    // Allow config to override the gate command (e.g. a monorepo running a subset), else use the reference.
    return config.gates ? { ...agentpulseContract, gates: config.gates } : agentpulseContract;
  }

  if (which === 'generic') {
    const contractText = typeof io.readContractText === 'function'
      ? io.readContractText(config.contractPath || 'pulse.contract.md')
      : (config.contractText || '');
    return buildGenericContract({
      contractText,
      gates: config.gates,
      schemaDir: config.schemaDir,
      designDir: config.designDir,
    });
  }

  throw new Error(`unknown contract "${config.contract}" — expected "agentpulse" or "generic"`);
}

export default resolveContract;
