/**
 * gates.js — the deterministic proof of "done" (design D10). Runs the contract's gate command and reports
 * pass/fail from the EXIT CODE. This is the one thing Pulse guarantees and the one thing it NEVER delegates
 * to an LLM: "done" means the gate command exited 0, full stop.
 *
 * The command runner is injected (default = node:child_process) so tests can run gates without a real shell
 * and so a host can supply its own runner. Keeps the module honest and testable.
 */

/**
 * @param {Object} opts
 * @param {string} opts.gates          - the shell command (from the contract), e.g. "npm run check"
 * @param {string} [opts.cwd]          - working directory (the target repo)
 * @param {Function} [opts.runner]     - async ({command, cwd}) => { code, stdout, stderr }; default spawns a shell
 * @param {number} [opts.timeoutMs]    - default 15 min
 * @returns {Promise<{green:boolean, code:number, failures:string[], stdout:string, stderr:string, command:string}>}
 */
export async function runGates({ gates, cwd = process.cwd(), runner, timeoutMs = 15 * 60 * 1000 } = {}) {
  if (!gates || !String(gates).trim()) {
    // No gate configured is itself a failure — a contract with no deterministic proof of "done" is not a contract.
    return { green: false, code: -1, failures: ['no gate command configured (contract.gates is empty)'], stdout: '', stderr: '', command: '' };
  }
  const run = runner || defaultRunner;
  const { code, stdout, stderr } = await run({ command: gates, cwd, timeoutMs });
  const green = code === 0;
  return {
    green,
    code,
    command: gates,
    stdout: stdout || '',
    stderr: stderr || '',
    failures: green ? [] : parseFailures(stdout, stderr, code),
  };
}

/**
 * Extract human-useful failure lines from gate output so the host can show the user WHY it's red without
 * dumping the whole log. Heuristic and best-effort — the exit code is the source of truth, this is just UX.
 */
export function parseFailures(stdout = '', stderr = '', code = 1) {
  const text = `${stdout}\n${stderr}`;
  const lines = text.split('\n');
  const hits = lines.filter((l) =>
    /\b(fail|failed|error|violat|✗|✖|not allowed|must be|expected)\b/i.test(l) && l.trim().length > 0
  );
  const uniq = [...new Set(hits.map((l) => l.trim()))].slice(0, 20);
  return uniq.length ? uniq : [`gate command exited ${code}`];
}

async function defaultRunner({ command, cwd, timeoutMs }) {
  const { spawn } = await import('node:child_process');
  return await new Promise((resolve) => {
    const child = spawn(command, { cwd, shell: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({ code: 124, stdout, stderr: stderr + `\n[pulse] gate timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, stdout, stderr }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ code: 1, stdout, stderr: stderr + '\n' + err.message }); });
  });
}
