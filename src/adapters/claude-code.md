# Pulse adapter — Claude Code

Two ways to wire Pulse into Claude Code. Both replace the old bespoke `/seap` workflow with the portable core.

## 1. MCP (recommended)

`.mcp.json` (project root):

```jsonc
{
  "mcpServers": {
    "pulse": { "command": "npx", "args": ["pulse-mcp"] }
  }
}
```

Then a thin skill tells Claude the loop. `.claude/skills/pulse/SKILL.md`:

```markdown
---
name: pulse
description: Run a contract-enforced engagement via the Pulse MCP server. TRIGGER on /pulse or "run an engagement".
---
You drive an engagement through the `pulse` MCP tools. You own the human gate + all external I/O; Pulse owns
the method, the contract, and validation.

Procedure:
1. `pulse_start` with the requirements.
2. `pulse_next` → run each task's prompt on your model (parallel if independent), filling its JSON schema.
3. `pulse_submit` the results. If `schemaErrors`, fix and resubmit. Present `productBlockers` to the human
   (AskUserQuestion); NEVER ask about `autoResolved` architecture points — they are dictated by the contract.
4. On human approval, `pulse_gate({approved:true, decisions})`. Silence = not approved.
5. Repeat through Stories → Architecture → Build. In Build, dispatch an engineer agent per board item.
6. `pulse_verify` — a work item is done ONLY when the gate is green.
7. If `.pulse/sync.json` is enabled, call `pulse_sync` and reflect the board into your connected PM MCP.
```

## 2. No MCP (pure fallback)

If you can't run the server, use the CLI plugin (`agentpulse plugins install @agentpulselabs/cli-plugin-pulse`)
via the Bash tool: `agentpulse pulse next`, `agentpulse pulse submit -f results.json`, etc.
