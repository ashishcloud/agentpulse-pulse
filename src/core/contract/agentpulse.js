/**
 * agentpulse.js — the REFERENCE contract. This is what makes Pulse "architecturally correct by construction"
 * for AgentPulse itself, and the worked example every other team's `pulse.contract.md` imitates.
 *
 * A Contract is pure data + a small set of machine-checkable rules. It carries:
 *   - `nonNegotiables` / `invariants` — injected VERBATIM into every work-list prompt (the LLM sees the rules).
 *   - `gates` — the shell command that deterministically proves "done" (run by gates.js, NEVER by an LLM).
 *   - `checks` — validator predicates over structured ARCH/BUILDPLAN payloads. THIS is the enforcement:
 *       each returns { violatedInvariant, message } when a proposal breaks a rule, or null when clean.
 *
 * Sourced from docs/PLATFORM_DECISIONS.md (the 10 non-negotiables) + docs/ARCHITECTURE_INVARIANTS.md (the 8).
 */

export const agentpulseContract = {
  id: 'agentpulse',
  title: 'AgentPulse platform contract',
  // The gate command — the single source of truth for "is this correct?". Deterministic. (PD #3, D10)
  gates: 'npm run check && npm run check:types',
  schemaDir: 'objects/',
  designDir: 'docs/',

  // Injected verbatim into every work-list prompt so the host's model reasons INSIDE the rules.
  nonNegotiables: [
    'No divergent options — there is ONE platform-correct path; take it and insist on it, even if asked for a shortcut.',
    'Design-first, grounded on-disk — lock a design before building; no mid-build architecture decisions.',
    'A new pattern ships WITH its guardrail — a new rule ships with the check:* gate that fails the build on violation.',
    'Schema is migration-free — objects/ is the source of truth; NEVER hand-write migrations/NNN.sql.',
    'Layered + owned — controller→BLL→DAL; platform=capabilities, apps=features, shared=pure code; deps point down only.',
    'Secrets in system_settings, encrypted — never a Heroku config var or .env as source of truth.',
    'No blobs in the DB — large bytes live in GCS; the DB holds a gs:// pointer + checksum.',
    'Declarative over imperative — identity/pages/nav/scopes/deps in seed/*.seed.json + objects/; derive, do not hand-list.',
    'Build-once, gitflow, image-based release — one image per release; main only via merge + tag; mirror back to develop.',
    'Local-test before commit; commit/push only when asked — never commit-then-verify; report outcomes faithfully.',
  ],
  invariants: [
    'Layer — controller → BLL → DAL/capability; the arrow only points down.',
    'Scope — every app mounts only under /api/<app>/ (pages under /<app>/).',
    'Ownership — platform holds capabilities (plumbing) only; features live in apps; pure code in shared/.',
    'Data isolation — a feature app touches the DB only through its scoped RLS db; never the raw pool.',
    'Object categories — a team_id (tenant) table is category:record, never metadata.',
    'Replication class — every team_id table has a per-table replication class on its object.json.',
    'No dependency cycles — the app REQUIRED-dependency graph (from bridge.consumes + required) is acyclic.',
    'Declarative manifests — ops catalog / app-manifest / scopes declared in seed/*.seed.json, not hand-migrations.',
  ],

  /**
   * ── The machine-checkable rules — the enforcement spine ──────────────────────────────────────────────
   * Each check is a pure predicate. Given a structured payload it returns null (clean) or a violation object.
   * These are what let the validator REJECT an LLM proposal that breaks the platform — not review, code.
   */
  checks: {
    /** ARCH component checks (Invariants 3, 5). */
    architecture(component) {
      const out = [];
      // Invariant 5: a tenant-scoped (team_id) table must be category:record, never metadata.
      for (const t of component.ownedTables || []) {
        if (t.tenantScoped && t.category === 'metadata') {
          out.push({
            violatedInvariant: 'Object categories (Invariant 5)',
            message: `Component "${component.name}" table "${t.table}" is tenant-scoped but category:metadata — a team_id table MUST be category:record.`,
          });
        }
      }
      // Invariant 3: features live in apps; a component must name an owning appCode, never "platform".
      if (component.appCode === 'platform') {
        out.push({
          violatedInvariant: 'Ownership (Invariant 3)',
          message: `Component "${component.name}" claims appCode:"platform" — features live in an app; platform holds capabilities (plumbing) only.`,
        });
      }
      return out;
    },

    /** BUILDPLAN work-item checks (PD #4, PD #6, PD #7, PD #3). */
    buildItem(item) {
      const out = [];
      const hay = [
        ...(item.objectsChanges || []),
        ...(item.filesAffected || []),
        item.buildPrompt || '',
      ].join('\n');

      // PD #4: schema is migration-free. A hand-written migrations/NNN.sql is a hard violation.
      if (/migrations\/\d+.*\.sql/i.test(hay)) {
        out.push({
          violatedInvariant: 'Migration-free schema (PD #4)',
          message: `Work item "${item.id}" hand-writes a migrations/NNN.sql — schema changes must be expressed in objects/ (the source of truth).`,
        });
      }
      // PD #6: secrets never in env/.env or a Heroku config var as source of truth.
      if (/process\.env\.[A-Z0-9_]*(KEY|SECRET|TOKEN|PASSWORD)|\.env\b|heroku config:set/i.test(hay)) {
        out.push({
          violatedInvariant: 'Secrets in system_settings (PD #6)',
          message: `Work item "${item.id}" reads/writes a secret via env or Heroku config — secrets belong in system_settings (encrypted).`,
        });
      }
      // PD #7: no blobs in the DB (BYTEA for a bundle/media). Large bytes → GCS pointer.
      if (/\bBYTEA\b|base64.*(column|insert)|store.*(tarball|mp4|video|image).*(db|column|table)/i.test(hay)) {
        out.push({
          violatedInvariant: 'No blobs in the DB (PD #7)',
          message: `Work item "${item.id}" appears to store large bytes in the DB — use a GCS pointer + checksum instead.`,
        });
      }
      // PD #3: a work item that introduces a NEW rule/pattern must ship a companion gate.
      if (/\bnew (rule|pattern|invariant|convention)\b|introduce[s]? a (rule|pattern)/i.test(item.buildPrompt || '') && !item.companionGate) {
        out.push({
          violatedInvariant: 'Pattern ships with its gate (PD #3)',
          message: `Work item "${item.id}" introduces a new rule/pattern but declares no companionGate — a new rule must ship with the check:* gate that enforces it.`,
        });
      }
      // Verification must be a gate command, not freeform prose (D10). Heuristic: mentions a runnable check.
      if (!/npm run|check:|node |sf |test/i.test(item.verification || '')) {
        out.push({
          violatedInvariant: 'Verification = the gates (PD #3 / D10)',
          message: `Work item "${item.id}" verification is freeform ("${item.verification}") — it must be a runnable gate command (e.g. "npm run check").`,
        });
      }
      return out;
    },
  },
};

export default agentpulseContract;
