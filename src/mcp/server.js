#!/usr/bin/env node
/**
 * server.js — the `pulse-mcp` stdio MCP server (the PRIMARY cross-host seam, design D2).
 *
 * A thin adapter: it exposes the tool registry (tools.js) over MCP and routes each call to a fresh Engine
 * bound to the host's cwd. The Engine (the brain) does all the work. The MCP SDK is an OPTIONAL peer
 * dependency — if it's not installed we print a clear, actionable message and exit non-zero rather than
 * throwing a cryptic import error. This keeps `@agentpulselabs/pulse` installable as a pure library even where
 * the MCP transport isn't wanted (e.g. the CLI plugin only needs the core).
 *
 * The server is the SINGLE WRITER to .pulse/board.json in the common case (one server process per repo), which
 * is what makes board mutations safe under a fleet of agent tool-calls (design §8).
 */

import { pathToFileURL } from 'node:url';
import { createEngine } from '../core/index.js';
import { TOOLS, findTool } from './tools.js';

async function loadSdk() {
  try {
    const { Server } = await import('@modelcontextprotocol/sdk/server/index.js');
    const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
    const { CallToolRequestSchema, ListToolsRequestSchema } = await import('@modelcontextprotocol/sdk/types.js');
    return { Server, StdioServerTransport, CallToolRequestSchema, ListToolsRequestSchema };
  } catch {
    return null;
  }
}

export async function startServer({ cwd = process.cwd() } = {}) {
  const sdk = await loadSdk();
  if (!sdk) {
    process.stderr.write(
      '[pulse-mcp] The MCP SDK is not installed.\n' +
      '  This server needs "@modelcontextprotocol/sdk" (declared as an optional peer dependency).\n' +
      '  Install it in your project, or run pulse via the CLI plugin instead:\n' +
      '    npm i @modelcontextprotocol/sdk\n'
    );
    process.exit(1);
    return;
  }
  const { Server, StdioServerTransport, CallToolRequestSchema, ListToolsRequestSchema } = sdk;

  const server = new Server(
    { name: 'pulse-mcp', version: '0.1.0' },
    { capabilities: { tools: {} } }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = findTool(req.params.name);
    if (!tool) {
      return { isError: true, content: [{ type: 'text', text: `unknown tool: ${req.params.name}` }] };
    }
    try {
      // A fresh engine per call, bound to the repo — reads current .pulse/ state each time (stateless server).
      const engine = createEngine({ cwd });
      const result = await tool.run(engine, req.params.arguments || {});
      return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: `pulse error: ${err.message}` }] };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[pulse-mcp] ready (stdio). Tools: ' + TOOLS.map((t) => t.name).join(', ') + '\n');
}

// Run when invoked directly (bin), not when imported. Compare via pathToFileURL so a space in the repo path
// (e.g. "My Experiments") — which import.meta.url percent-encodes — still matches process.argv[1].
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  startServer().catch((err) => {
    process.stderr.write(`[pulse-mcp] fatal: ${err.stack || err.message}\n`);
    process.exit(1);
  });
}

export default startServer;
