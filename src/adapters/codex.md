# Pulse adapter — Codex (AGENTS.md snippet)

Add this to your repo's `AGENTS.md` so Codex drives Pulse correctly.

---

## Running a Pulse engagement

This repo uses **Pulse** for contract-enforced delivery. Pulse owns the method, the platform contract, and
validation; you (Codex) own the model, progress display, and the human gate.

**Seam:** prefer the `pulse` MCP server if configured; otherwise use the CLI fallback
`agentpulse pulse <cmd>` (after `agentpulse plugins install @agentpulselabs/cli-plugin-pulse`).

**Loop:**
1. `pulse start` with the requirements.
2. `pulse next` → run each task's prompt on your model; return output matching its JSON schema exactly.
3. `pulse submit` the results. Resolve any `schemaErrors`. Ask the human ONLY about `productBlockers`; the
   `autoResolved` architecture items are dictated by the contract — record them, don't debate them.
4. `pulse gate --approved` only after human sign-off. No approval = do not advance.
5. Repeat through Stories → Architecture → Build. In Build, `pulse claim` an item before working it.
6. `pulse verify` — an item is done only when the gate command exits 0.
7. If `.pulse/sync.json` is enabled, `pulse sync`, then reflect the board into your connected PM MCP
   (Jira/GitHub/Asana). This is best-effort; `.pulse/board.json` remains the source of truth.

**Never:** hand-write a `migrations/NNN.sql`, put a secret in `.env`, store a blob in the DB, or call an item
"done" without a green gate. The validator will reject the first three; the gate enforces the fourth.
