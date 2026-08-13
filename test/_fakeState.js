/**
 * _fakeState.js — an in-memory PulseState for tests. No disk. Mirrors the real API surface the Engine uses.
 * This is what lets the engine/validator/board tests run pure (design principle: state.js is the only fs).
 */
export class FakeState {
  constructor(config = { contract: 'agentpulse' }) {
    this.cwd = '/fake/repo';
    this._config = config;
    this._engagement = null;
    this._board = { items: [] };
    this._boardMd = '';
    this._sync = { enabled: false };
    this._decisions = { product: [], architecture: [] };
    this._status = '';
    this._contractText = '';
  }
  init() {}
  config() { return this._config; }
  readContractText() { return this._contractText; }
  engagement() { return this._engagement; }
  saveEngagement(e) { this._engagement = JSON.parse(JSON.stringify(e)); }
  board() { return JSON.parse(JSON.stringify(this._board)); }
  saveBoard(board, md) { this._board = JSON.parse(JSON.stringify(board)); if (md != null) this._boardMd = md; }
  syncConfig() { return this._sync; }
  nextDecisionSeq(kind) { return this._decisions[kind].length + 1; }
  writeDecision(kind, d) { this._decisions[kind].push(d); }
  writeStatus(t) { this._status = t; }
  graduateDesign() { return []; }
}
