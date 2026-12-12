#!/usr/bin/env node
// Local web server: serves the playground (docs/) and a REST mirror of the MCP tools.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTools, callTool, toJsonSchema } from './src/tools.js';
import { runPaymentGuard } from './src/agent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const registry = createTools();
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

async function body(req) { let s = ''; for await (const c of req) s += c; return s ? JSON.parse(s) : {}; }
function send(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj, null, 2)); }

export const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/tools' && req.method === 'GET') return send(res, 200, registry.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: toJsonSchema(t.params) })));
    if (url.pathname.startsWith('/api/tools/') && req.method === 'POST') return send(res, 200, await callTool(registry, url.pathname.split('/').pop(), await body(req)));
    if (url.pathname === '/api/agent' && req.method === 'POST') return send(res, 200, await runPaymentGuard(await body(req), (n, a) => callTool(registry, n, a)));
    const file = path.join(here, 'docs', url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(path.join(here, 'docs'))) return send(res, 403, { error: 'forbidden' });
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch (e) {
    send(res, e.code === 'ENOENT' ? 404 : 400, { error: String(e.message || e) });
  }
});

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const port = Number(process.env.PORT || 8787);
  server.listen(port, () => console.log('Scam Shield playground + REST API on http://localhost:' + port));
}
