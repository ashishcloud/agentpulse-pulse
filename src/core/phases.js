/**
 * phases.js — the work-list composer. For a given phase + engagement context, produce the TASKS the host's
 * LLM must run (each = a prompt + the JSON schema it must fill). Pulse never calls the model; it hands the
 * host these tasks and validates what comes back.
 *
 * Ported from the proven SEAP workflow lenses, with the platform-alignment change: the CONTRACT is injected
 * into every prompt so the host's model reasons INSIDE the rules (this is the fix for "SEAP was
 * architecturally blind"). Pure — returns data.
 */

import { FINDINGS, VERDICT, STORIES, ARCH, BUILDPLAN } from './schemas.js';

export const PHASE_ORDER = ['Discovery', 'Stories', 'Architecture', 'Build', 'Deliver'];

export function nextPhase(phase) {
  const i = PHASE_ORDER.indexOf(phase);
  return i >= 0 && i < PHASE_ORDER.length - 1 ? PHASE_ORDER[i + 1] : null;
}

/** Build the CONTRACT block injected verbatim into every prompt. */
function contractBlock(contract) {
  const nn = (contract.nonNegotiables || []).map((r, i) => `  ${i + 1}. ${r}`).join('\n');
  const inv = (contract.invariants || []).map((r, i) => `  ${i + 1}. ${r}`).join('\n');
  return [
    `PLATFORM CONTRACT — "${contract.title}" (NON-NEGOTIABLE. Every proposal MUST comply. There is ONE aligned path — take it, do not offer divergent options):`,
    nn ? `NON-NEGOTIABLES:\n${nn}` : '',
    inv ? `INVARIANTS:\n${inv}` : '',
    `PROOF OF DONE (deterministic gate): \`${contract.gates}\``,
  ].filter(Boolean).join('\n');
}

/** Build the shared context block (requirements + locked decisions + grounding). */
function contextBlock({ requirements = '', decisions = [], grounding = '' }) {
  const dec = decisions.length
    ? `\n\nLOCKED DECISIONS (already approved — honor them, do NOT re-litigate):\n${decisions.map((d, i) => `${i + 1}. ${typeof d === 'string' ? d : JSON.stringify(d)}`).join('\n')}`
    : '\n\n(No prior decisions locked yet.)';
  const grd = grounding ? `\n\nDOMAIN GROUNDING (authoritative — prefer over general knowledge):\n${grounding}` : '';
  return `REQUIREMENTS:\n${requirements}${dec}${grd}`;
}

/**
 * Compose the work-list for a phase.
 * @returns {{ phase, tasks: Array<{id,prompt,schema}>, contract: {title, gates} }}
 */
export function composeWorkList(phase, ctx, contract) {
  const CONTRACT = contractBlock(contract);
  const BASE = contextBlock(ctx);
  const base = `${CONTRACT}\n\n${BASE}`;
  const tasks = [];

  if (phase === 'Discovery') {
    const lenses = [
      { id: 'risks', ask: 'Identify delivery, compliance, and technical RISKS. What could fail, what is unstated, what is dangerous if assumed.' },
      { id: 'contradictions', ask: 'Find CONTRADICTIONS and ambiguities — requirements that conflict, are mutually exclusive, or are un-buildable as stated.' },
      { id: 'archfit', ask: 'Assess ARCHITECTURE FIT strictly against the PLATFORM CONTRACT above. For each concern, mark kind:"architecture" and cite the exact invariant/non-negotiable it engages. Flag any requirement that would force a contract violation.' },
      { id: 'gaps', ask: 'Find GAPS a senior architect would insist on before committing: NFRs, security, observability, rollback, tenancy, edge cases.' },
    ];
    for (const l of lenses) {
      tasks.push({
        id: l.id,
        schema: FINDINGS,
        prompt:
          `You are a senior delivery architect on the AgentPulse platform, in the DISCOVERY phase.\n${l.ask}\n\n` +
          `For EACH finding set kind: "architecture" if the platform contract dictates the answer (then also set "invariant" to the rule), or "product" if it is a genuine business tradeoff a human must decide. Do NOT present divergent architecture options — architecture findings have one aligned resolution.\n\n${base}`,
      });
    }
    return { phase, tasks, contract: { title: contract.title, gates: contract.gates } };
  }

  if (phase === 'Stories') {
    tasks.push({
      id: 'draft',
      schema: STORIES,
      prompt:
        `You are drafting USER STORIES. Stay strictly within the story phase — do NOT design architecture or name technologies. Produce INVEST-quality stories with testable acceptance criteria and explicit dependsOn links.\n\n${base}`,
    });
    tasks.push({
      id: 'critique',
      schema: FINDINGS,
      dependsOn: 'draft',
      prompt:
        `You are a skeptical QA lead. Given the drafted user stories (provided as {{draft}}), return findings for stories that are: not independently testable, missing acceptance criteria, HIDING an architecture decision, or leaving a requirement uncovered. Mark kind appropriately.\n\n${base}`,
    });
    return { phase, tasks, contract: { title: contract.title, gates: contract.gates } };
  }

  if (phase === 'Architecture') {
    tasks.push({
      id: 'propose',
      schema: ARCH,
      prompt:
        `You are the solution architect. Propose a COMPONENT architecture that satisfies the approved stories and HONORS every contract rule. Shape each component as a PLATFORM PRIMITIVE: name, owning appCode (features live in an app, NEVER "platform"), ownedTables (each with category — a team_id table is category:"record", never "metadata"), scopes (declared in manifests), bridgeConsumes (cross-app via the broker), secrets (→ system_settings), depends (must be acyclic), rationale.\n\nAPPROVED STORIES:\n{{stories}}\n\n${base}`,
    });
    tasks.push({
      id: 'review',
      schema: VERDICT,
      perComponent: true,
      prompt:
        `Adversarially review this architecture component for soundness, coupling, and CONTRACT compliance. Return valid=false with violatedInvariant set if it breaks any contract rule or introduces an avoidable risk.\n\nCOMPONENT: {{component}}\n\n${base}`,
    });
    return { phase, tasks, contract: { title: contract.title, gates: contract.gates } };
  }

  if (phase === 'Build') {
    tasks.push({
      id: 'plan',
      schema: BUILDPLAN,
      prompt:
        `You are the build planner. Decompose the approved architecture + stories into independent WORK ITEMS. For each, COMPOSE a precise, self-contained build prompt a downstream engineer agent will execute. HARD RULES the build prompt MUST honor and you must reflect in objectsChanges/verification:\n` +
        `  • schema changes go in objects/ — NEVER write migrations/NNN.sql (migration-free).\n` +
        `  • secrets go to system_settings (encrypted) — never process.env/.env/Heroku config.\n` +
        `  • large bytes → GCS pointer, never a DB blob.\n` +
        `  • a feature touches the DB only via its scoped RLS db — never the raw pool.\n` +
        `  • if the item introduces a NEW rule/pattern, add a companionGate (the check:* that enforces it).\n` +
        `  • verification MUST be the runnable gate command (\`${contract.gates}\`), not prose.\n` +
        `  • instruct the engineer to invoke /platform-architect for any structural decision.\n` +
        `  • set designRef to the ADR/section that authorizes the item.\n\n` +
        `ARCHITECTURE:\n{{components}}\n\n${base}`,
    });
    return { phase, tasks, contract: { title: contract.title, gates: contract.gates } };
  }

  if (phase === 'Deliver') {
    // Deliver is orchestration, not LLM fan-out: graduate docs, invoke document-app, post links. No tasks.
    return { phase, tasks: [], contract: { title: contract.title, gates: contract.gates },
      note: 'Deliver: graduate design docs (D5), invoke the document-app skill for end-user docs (D6), post links. Refuse "done" unless the gate is green.' };
  }

  throw new Error(`composeWorkList: unknown phase "${phase}"`);
}
