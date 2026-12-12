import { cp, rm } from 'node:fs/promises';
await rm('docs/lib', { recursive: true, force: true });
await cp('src', 'docs/lib', { recursive: true, filter: (p) => !p.endsWith('mcp-server.js') });
console.log('docs/lib synced');
