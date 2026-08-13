/**
 * portability.test.js — the core is host- and repo-agnostic (design principle: it must run inside Cursor on
 * a stranger's repo). Proves src/core/ imports NOTHING from platform/ | apps/ | shared/ and has no runtime
 * dependency. This is the guard that keeps @agentpulselabs/pulse extractable to its own repo.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..', 'src');

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

// Strip comments so a `from '...'` inside a JSDoc example isn't mistaken for a real import.
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '') // block comments
    .replace(/(^|[^:])\/\/.*$/gm, '$1'); // line comments (avoid eating "://" in URLs)
}

/** Collect the module specifiers of REAL static/dynamic imports (comments stripped). */
function importSpecifiers(text) {
  const src = stripComments(text);
  const specs = [];
  const staticRe = /\bfrom\s+['"]([^'"]+)['"]/g;
  const dynRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  let m;
  while ((m = staticRe.exec(src)) !== null) specs.push(m[1]);
  while ((m = dynRe.exec(src)) !== null) specs.push(m[1]);
  return specs;
}

test('core imports nothing from platform/ | apps/ | shared/', () => {
  const files = walk(path.join(SRC, 'core'));
  const bad = [];
  for (const f of files) {
    for (const spec of importSpecifiers(fs.readFileSync(f, 'utf8'))) {
      if (/(^|\/)(platform|apps|shared)\//.test(spec) || /@agentpulse\/(platform|shared)/.test(spec) || /@platform\//.test(spec)) {
        bad.push(`${path.relative(SRC, f)} imports "${spec}"`);
      }
    }
  }
  assert.deepEqual(bad, [], `core must be portable:\n${bad.join('\n')}`);
});

test('core imports only node: builtins and relative paths (no third-party runtime dep)', () => {
  const files = walk(path.join(SRC, 'core'));
  const bad = [];
  for (const f of files) {
    for (const spec of importSpecifiers(fs.readFileSync(f, 'utf8'))) {
      const ok = spec.startsWith('.') || spec.startsWith('node:');
      if (!ok) bad.push(`${path.relative(SRC, f)} imports non-builtin "${spec}"`);
    }
  }
  assert.deepEqual(bad, [], `core must have zero runtime deps:\n${bad.join('\n')}`);
});
