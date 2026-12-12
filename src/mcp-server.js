#!/usr/bin/env node
// Scam Shield MCP server (stdio). Exposes fraud-defense tools to any MCP client:
// Claude Desktop, Claude Code, Cursor, VS Code, or your own agent.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTools, callTool, listOfficialChannels, VERSION } from './tools.js';

function zodShape(params) {
  const shape = {};
  for (const [k, v] of Object.entries(params)) {
    let t = v.type === 'number' ? z.number() : v.type === 'array' ? z.array(z.string()) : v.enum ? z.enum(v.enum) : z.string();
    t = t.describe(v.description || k);
    shape[k] = v.required ? t : t.optional();
  }
  return shape;
}

export function buildServer(registry = createTools()) {
  const server = new McpServer({ name: 'scam-shield-mcp', version: VERSION });
  for (const tool of registry.tools) {
    server.registerTool(tool.name, {
      title: tool.title,
      description: tool.description,
      inputSchema: zodShape(tool.params),
      annotations: { readOnlyHint: tool.readOnly, destructiveHint: false, openWorldHint: false },
    }, async (args) => {
      try {
        const result = await callTool(registry, tool.name, args);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }], structuredContent: result };
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: String(e && e.message || e) }] };
      }
    });
  }
  server.registerResource('official-channels', 'scamshield://official-channels', {
    title: 'Official LATAM financial channels', description: 'Verified official domains for banks, payment and remittance brands', mimeType: 'application/json',
  }, async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'application/json', text: JSON.stringify(listOfficialChannels({}), null, 2) }] }));
  server.registerPrompt('payment_guard', {
    title: 'Payment Guard triage', description: 'Triage a payment message with Scam Shield tools and escalate to a human', argsSchema: { message: z.string() },
  }, ({ message }) => ({ messages: [{ role: 'user', content: { type: 'text', text: 'You are Payment Guard. Use analyze_message, check_url for every link, verify_payment_request if money is involved, draft_safe_reply, and escalate_to_human for anything not safe. Never advise paying before a human approves.\n\nMessage:\n' + message } }] }));
  return server;
}

let isMain = false;
try { isMain = realpathSync(process.argv[1]) === fileURLToPath(import.meta.url); } catch {}
if (isMain) {
  const server = buildServer();
  await server.connect(new StdioServerTransport());
  console.error('scam-shield-mcp ' + VERSION + ' ready on stdio');
}
