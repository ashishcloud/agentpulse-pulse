/**
 * decisions.js — the product-vs-architecture decision split (design §6.2) and doc graduation (§D5).
 *
 * The core discipline: a Discovery/Stories finding of kind:'product' is a business tradeoff the HUMAN must
 * decide; a finding of kind:'architecture' is auto-resolved to the aligned path citing the invariant, and is
 * NEVER put to the human ("no divergent options"). This module is pure — it partitions findings and formats
 * decision/ADR markdown; state.js writes the files.
 */

/**
 * Partition raw findings into { productBlockers, autoResolved }.
 *  - productBlockers: kind:'product' AND severity blocker|high → the human must decide before the gate.
 *  - autoResolved:    kind:'architecture' → resolved to the aligned path, citing the invariant. Not asked.
 * Lower-severity product findings are returned as `advisory` (surfaced, not gating).
 */
export function partitionFindings(findings = []) {
  const productBlockers = [];
  const autoResolved = [];
  const advisory = [];
  for (const f of findings) {
    if (f.kind === 'architecture') {
      autoResolved.push({
        title: f.title,
        resolution: f.recommendation,
        invariant: f.invariant || '(unspecified invariant)',
        detail: f.detail,
      });
    } else if (f.severity === 'blocker' || f.severity === 'high') {
      productBlockers.push(f);
    } else {
      advisory.push(f);
    }
  }
  return { productBlockers, autoResolved, advisory };
}

/** Format a locked human PRODUCT decision as markdown (goes to .pulse/decisions/product/). */
export function formatProductDecision({ seq, title, decision, rationale, decidedBy = 'human' }) {
  const n = String(seq).padStart(4, '0');
  return {
    filename: `${n}-${slug(title)}.md`,
    content: [
      `# ${n} — ${title}`,
      '',
      '**Kind:** product · **Decided by:** ' + decidedBy,
      '',
      '## Decision',
      decision,
      '',
      '## Rationale',
      rationale || '(none given)',
      '',
    ].join('\n'),
  };
}

/**
 * Format an auto-resolved ARCHITECTURE decision as an ADR (goes to BOTH .pulse/decisions/architecture/ and,
 * on graduation, docs/adr/). Each cites the invariant that dictated it — that's what makes it non-negotiable
 * and traceable, exactly like the platform-architect skill demands.
 */
export function formatArchitectureADR({ seq, title, resolution, invariant }) {
  const n = String(seq).padStart(4, '0');
  return {
    filename: `${n}-${slug(title)}.md`,
    content: [
      `# ADR ${n} — ${title}`,
      '',
      '**Kind:** architecture (auto-resolved to the platform-aligned path — not a human choice)',
      `**Dictated by invariant:** ${invariant}`,
      '',
      '## Resolution',
      resolution,
      '',
      '## Why this is not a choice',
      'The contract admits exactly one aligned path for this. It is recorded, not decided. ' +
      'Deviating requires changing the contract + its gate, not a per-engagement exception.',
      '',
    ].join('\n'),
  };
}

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'decision';
}
