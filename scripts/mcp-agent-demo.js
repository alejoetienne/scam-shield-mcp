#!/usr/bin/env node
// End-to-end demo: spawn the MCP server over stdio, list its tools, and run the
// Payment Guard agent with every tool call going through the MCP protocol.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runPaymentGuard, SAMPLES } from '../src/agent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export async function connect() {
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.join(here, '..', 'src', 'mcp-server.js')], stderr: 'ignore' });
  const client = new Client({ name: 'payment-guard-agent', version: '1.0.0' });
  await client.connect(transport);
  const callTool = async (name, args) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw new Error(r.content?.[0]?.text);
    return r.structuredContent ?? JSON.parse(r.content[0].text);
  };
  return { client, callTool };
}

if (process.argv[1] && process.argv[1].endsWith('mcp-agent-demo.js')) {
  const which = process.argv[2] || 'remittance';
  const { client, callTool } = await connect();
  const { tools } = await client.listTools();
  console.log('Connected to scam-shield-mcp. Tools: ' + tools.map((t) => t.name).join(', '));
  const sample = SAMPLES.find((s) => s.id === which) || SAMPLES[0];
  console.log('\nIncoming (' + sample.channel + ', ' + sample.claimed_sender + '): ' + sample.text + '\n');
  const out = await runPaymentGuard(sample, callTool, { onStep: (s) => console.log('[' + s.n + '] ' + s.tool + ' -> ' + (s.result.verdict || s.result.recommendation || (s.result.case && s.result.case.id) || 'ok') + '   # ' + s.thought) });
  console.log('\nVERDICT: ' + out.verdict.toUpperCase() + ' (' + out.riskScore + '/100) | ' + out.recommendation + (out.caseId ? ' | ' + out.caseId + ' awaiting human approval' : ''));
  if (out.safeReply) console.log('Safe reply draft: ' + out.safeReply);
  await client.close();
}
