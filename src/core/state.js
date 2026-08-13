/**
 * state.js — the ONLY module that touches the filesystem. Owns the .pulse/ layout (design §3), engagement
 * persistence, the single-writer lock, and doc graduation into docs/. Everything else in the core is pure and
 * receives data from here. This isolation is what keeps the engine/validator/board testable without a disk.
 *
 * .pulse/ layout:
 *   pulse.config.json · engagement.json · board.json · BOARD.md · STATUS.md · sync.json
 *   decisions/product/*.md · decisions/architecture/*.md · design/*.md
 */

import fs from 'node:fs';
import path from 'node:path';

export class PulseState {
  constructor(cwd = process.cwd()) {
    this.cwd = cwd;
    this.dir = path.join(cwd, '.pulse');
  }

  // ── paths ──────────────────────────────────────────────────────────────
  p(...segs) { return path.join(this.dir, ...segs); }
  configPath() { return this.p('pulse.config.json'); }
  engagementPath() { return this.p('engagement.json'); }
  boardPath() { return this.p('board.json'); }
  boardMdPath() { return this.p('BOARD.md'); }
  statusPath() { return this.p('STATUS.md'); }
  syncPath() { return this.p('sync.json'); }
  lockPath() { return this.p('.lock'); }

  exists() { return fs.existsSync(this.dir); }

  init() {
    for (const d of ['', 'decisions', 'decisions/product', 'decisions/architecture', 'design']) {
      fs.mkdirSync(this.p(d), { recursive: true });
    }
  }

  // ── JSON read/write ──────────────────────────────────────────────────────
  readJson(file, fallback = null) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { return fallback; }
  }
  writeJson(file, obj) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
  }
  writeText(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text.endsWith('\n') ? text : text + '\n');
  }

  config() { return this.readJson(this.configPath(), { contract: 'agentpulse' }); }
  readContractText(rel) {
    try { return fs.readFileSync(path.join(this.cwd, rel), 'utf8'); } catch { return ''; }
  }

  engagement() { return this.readJson(this.engagementPath(), null); }
  saveEngagement(e) { this.writeJson(this.engagementPath(), e); }

  board() { return this.readJson(this.boardPath(), { items: [] }); }
  saveBoard(board, md) {
    this.writeJson(this.boardPath(), board);
    if (md != null) this.writeText(this.boardMdPath(), md);
  }

  syncConfig() { return this.readJson(this.syncPath(), { enabled: false }); }

  // ── single-writer lock (design §8: board.json under a fleet needs atomic writes) ──
  // Advisory lock via exclusive file create. The MCP server is the single writer in the common case; the
  // CLI takes this lock so two concurrent `agentpulse pulse` invocations can't corrupt the board.
  acquireLock(owner = 'pulse', { retries = 50, waitMs = 100 } = {}) {
    for (let i = 0; i < retries; i++) {
      try {
        const fd = fs.openSync(this.lockPath(), 'wx'); // wx = fail if exists
        fs.writeSync(fd, `${owner}\n`);
        fs.closeSync(fd);
        return true;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        // busy-wait without a timer dep; short sleeps. (Fine for a CLI; MCP is single-writer anyway.)
        const until = Date.now() + waitMs;
        while (Date.now() < until) { /* spin */ }
      }
    }
    return false;
  }
  releaseLock() { try { fs.unlinkSync(this.lockPath()); } catch { /* already gone */ } }

  // ── decisions ────────────────────────────────────────────────────────────
  nextDecisionSeq(kind) {
    const dir = this.p('decisions', kind);
    try {
      const files = fs.readdirSync(dir).filter((f) => /^\d{4}-/.test(f));
      const max = files.reduce((m, f) => Math.max(m, parseInt(f.slice(0, 4), 10) || 0), 0);
      return max + 1;
    } catch { return 1; }
  }
  writeDecision(kind, { filename, content }) {
    this.writeText(this.p('decisions', kind, filename), content);
  }

  // ── design graduation (§D5): draft in .pulse/design → locked docs/DESIGN + docs/adr, update README map ──
  graduateDesign({ engagementName, designMarkdown, adrs = [] }) {
    const docsDir = path.join(this.cwd, this.config().designDir || 'docs');
    const designFile = path.join(docsDir, `DESIGN_${engagementName}.md`);
    this.writeText(designFile, designMarkdown);
    const written = [designFile];
    for (const adr of adrs) {
      const adrFile = path.join(docsDir, 'adr', adr.filename);
      this.writeText(adrFile, adr.content);
      written.push(adrFile);
    }
    this._updateReadmeCurrentMap(docsDir, `DESIGN_${engagementName}.md`);
    return written;
  }

  // Keep docs/README.md CURRENT map honest (§D5) — append a CURRENT pointer if a README exists and lacks it.
  _updateReadmeCurrentMap(docsDir, designFilename) {
    const readme = path.join(docsDir, 'README.md');
    if (!fs.existsSync(readme)) return;
    const text = fs.readFileSync(readme, 'utf8');
    if (text.includes(designFilename)) return; // already referenced
    const pointer = `\n- [CURRENT] [${designFilename}](./${designFilename}) — locked by Pulse engagement\n`;
    fs.appendFileSync(readme, pointer);
  }

  writeStatus(text) { this.writeText(this.statusPath(), text); }
}

export default PulseState;
