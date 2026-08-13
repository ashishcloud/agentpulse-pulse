/**
 * schemas.js — the JSON Schemas that define every structured payload flowing between Pulse and the host's LLM.
 *
 * These travel to the host verbatim inside each work-list task so the host forces its model to fill them.
 * Ported from the proven SEAP workflow (.claude/workflows/seap.js), with the platform-alignment additions:
 *   - FINDINGS gain `kind: product|architecture` (the decision-split — §6.2 of the design doc)
 *   - ARCH components are PLATFORM PRIMITIVES (appCode/ownedTables/scopes/…) not generic {name,resp}
 *   - BUILDPLAN items carry objects/manifest changes + a gate-command verification (migration-free, PD #4)
 *
 * Pure data. No I/O.
 */

/** Discovery / critique findings. `kind` drives the product-vs-architecture routing at the gate. */
export const FINDINGS = {
  type: 'object',
  additionalProperties: false,
  required: ['findings'],
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'severity', 'kind', 'detail', 'recommendation'],
        properties: {
          title: { type: 'string' },
          severity: { type: 'string', enum: ['blocker', 'high', 'medium', 'low'] },
          // product = a human must decide (business tradeoff); architecture = auto-resolve to the aligned
          // path citing the invariant (never ask the human — "no divergent options").
          kind: { type: 'string', enum: ['product', 'architecture'] },
          detail: { type: 'string' },
          recommendation: { type: 'string' },
          // when kind:architecture, the contract rule/invariant that dictates the resolution.
          invariant: { type: 'string' },
        },
      },
    },
  },
};

/** A single adversarial validity verdict (component review, critique item). */
export const VERDICT = {
  type: 'object',
  additionalProperties: false,
  required: ['valid', 'reason'],
  properties: {
    valid: { type: 'boolean' },
    reason: { type: 'string' },
    // set when valid:false and a specific contract invariant is violated.
    violatedInvariant: { type: 'string' },
  },
};

/** INVEST user stories with explicit dependency links. */
export const STORIES = {
  type: 'object',
  additionalProperties: false,
  required: ['stories'],
  properties: {
    stories: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'asA', 'iWant', 'soThat', 'acceptanceCriteria', 'dependsOn'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          asA: { type: 'string' },
          iWant: { type: 'string' },
          soThat: { type: 'string' },
          acceptanceCriteria: { type: 'array', items: { type: 'string' } },
          dependsOn: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};

/**
 * ARCH — components shaped as PLATFORM PRIMITIVES so the validator can check them against named invariants.
 * A generic {name,responsibility} can't be checked; an appCode + ownedTables + scopes CAN.
 */
export const ARCH = {
  type: 'object',
  additionalProperties: false,
  required: ['components', 'risks'],
  properties: {
    components: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'appCode', 'responsibility', 'depends', 'rationale'],
        properties: {
          name: { type: 'string' },
          // the owning app (existing appCode or a new one). Features live in apps, never platform (Invariant 3).
          appCode: { type: 'string' },
          responsibility: { type: 'string' },
          // OWN tenant tables this component introduces, as objects/ (schema source of truth, PD #4).
          ownedTables: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['table', 'category'],
              properties: {
                table: { type: 'string' },
                // a team_id table MUST be category:record, never metadata (Invariant 5).
                category: { type: 'string', enum: ['record', 'metadata', 'reference'] },
                tenantScoped: { type: 'boolean' },
              },
            },
          },
          // scopes declared in seed/*.seed.json (Invariant 8, declarative manifests).
          scopes: { type: 'array', items: { type: 'string' } },
          // cross-app ops consumed via the AppBridge broker (never private imports; feeds the dep graph).
          bridgeConsumes: { type: 'array', items: { type: 'string' } },
          // secrets this component needs → must go to system_settings, never env (PD #6).
          secrets: { type: 'array', items: { type: 'string' } },
          // component-to-component dependencies (must be acyclic — Invariant 7).
          depends: { type: 'array', items: { type: 'string' } },
          rationale: { type: 'string' },
        },
      },
    },
    risks: { type: 'array', items: { type: 'string' } },
  },
};

/**
 * BUILDPLAN — work items, each a self-contained build prompt an engineer agent executes. Migration-free,
 * manifest-driven, gate-verified.
 */
export const BUILDPLAN = {
  type: 'object',
  additionalProperties: false,
  required: ['workItems'],
  properties: {
    workItems: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'title', 'buildPrompt', 'filesAffected', 'verification'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          epic: { type: 'string' },
          buildPrompt: { type: 'string' },
          // schema changes expressed as objects/ (NEVER migrations/NNN.sql — the validator enforces this).
          objectsChanges: { type: 'array', items: { type: 'string' } },
          // manifest changes (seed/*.seed.json) — scopes, ops catalog, app-manifest.
          manifestChanges: { type: 'array', items: { type: 'string' } },
          filesAffected: { type: 'array', items: { type: 'string' } },
          dependsOn: { type: 'array', items: { type: 'string' } },
          // if this item introduces a NEW rule/pattern, the companion gate that enforces it (PD #3).
          companionGate: { type: 'string' },
          // the ADR / design section that authorizes this item (design-first traceability, PD #2).
          designRef: { type: 'string' },
          // how "done" is proven — the gate command, not freeform prose (PD #3, D10).
          verification: { type: 'string' },
        },
      },
    },
  },
};

/** Registry of phase → the schemas its work-list tasks emit (for host + tests). */
export const PHASE_SCHEMAS = {
  Discovery: { FINDINGS },
  Stories: { STORIES, FINDINGS },
  Architecture: { ARCH, VERDICT },
  Build: { BUILDPLAN },
  Deliver: {},
};
