import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTools, callTool, validateArgs } from '../src/tools.js';
import { runPaymentGuard, SAMPLES } from '../src/agent.js';
import { connect } from '../scripts/mcp-agent-demo.js';
import { server } from '../server.js';
import { readFile } from 'node:fs/promises';

const reg = createTools();
const local = (n, a) => callTool(reg, n, a);

test('check_url: official domain is safe', async () => {
  const r = await local('check_url', { url: 'https://www.banpro.com.ni/personas' });
  assert.equal(r.verdict, 'safe'); assert.equal(r.officialBrand.id, 'banpro');
});
test('check_url: lookalike on risky TLD is flagged', async () => {
  const r = await local('check_url', { url: 'http://bac-credomatic-seguro.xyz/login' });
  assert.equal(r.impersonates.id, 'bac'); assert.equal(r.riskyTld, true); assert.notEqual(r.verdict, 'safe');
});
test('analyze_message: bank OTP phishing = scam', async () => {
  const r = await local('analyze_message', { text: SAMPLES[1].text });
  assert.equal(r.verdict, 'scam'); assert.ok(r.riskScore >= 60); assert.ok(r.urlsFound.length === 1);
});
test('verify_payment_request: remittance fee = do_not_pay', async () => {
  const r = await local('verify_payment_request', { text: SAMPLES[0].text, amount: 350 });
  assert.equal(r.recommendation, 'do_not_pay'); assert.ok(r.paymentSignals.some((p) => p.id === 'fee_to_receive'));
});
test('verify_payment_request: supplier account change is not ok', async () => {
  const r = await local('verify_payment_request', { text: SAMPLES[2].text, amount: 2400 });
  assert.notEqual(r.recommendation, 'ok_to_proceed'); assert.ok(r.paymentSignals.some((p) => p.id === 'account_change'));
});
test('verify_payment_request: legit order passes', async () => {
  const r = await local('verify_payment_request', { text: SAMPLES[3].text });
  assert.equal(r.recommendation, 'ok_to_proceed');
});
test('validation rejects bad args', () => {
  assert.throws(() => validateArgs(reg.tools[0].params, {}), /text/);
  assert.throws(() => validateArgs(reg.tools[4].params, { category: 'x', locale: 'fr' }), /locale/);
});
test('human-in-the-loop case lifecycle', async () => {
  const r = createTools();
  const c = await callTool(r, 'escalate_to_human', { summary: 's', risk_score: 80, recommendation: 'do_not_pay' });
  assert.equal(c.case.status, 'pending_human_review');
  const d = await callTool(r, 'record_human_decision', { case_id: c.case.id, decision: 'approve' });
  assert.equal(d.case.status, 'approved_by_human');
  await assert.rejects(() => callTool(r, 'record_human_decision', { case_id: 'CASE-9999', decision: 'reject' }));
});
test('agent: scams escalate, legit does not', async () => {
  for (const s of SAMPLES) {
    const out = await runPaymentGuard(s, local);
    if (s.id === 'legit') { assert.equal(out.verdict, 'safe'); assert.equal(out.caseId, null); }
    else { assert.notEqual(out.verdict, 'safe'); assert.match(out.caseId, /^CASE-/); assert.ok(out.safeReply); }
    assert.ok(out.trace.length >= 2);
  }
});
test('agent never calls a tool outside the registry', async () => {
  const names = new Set(reg.tools.map((t) => t.name));
  const out = await runPaymentGuard(SAMPLES[0], local);
  for (const s of out.trace) assert.ok(names.has(s.tool));
});
test('MCP: server lists 8 tools and agent runs over stdio', async () => {
  const { client, callTool: mcpCall } = await connect();
  try {
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    assert.ok(tools.find((t) => t.name === 'verify_payment_request').inputSchema.properties.text);
    const res = await client.listResources();
    assert.ok(res.resources.some((r) => r.uri === 'scamshield://official-channels'));
    const out = await runPaymentGuard(SAMPLES[0], mcpCall);
    assert.equal(out.verdict, 'scam'); assert.match(out.caseId, /^CASE-/);
  } finally { await client.close(); }
});
test('REST API mirrors MCP tools', async () => {
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  try {
    const list = await (await fetch('http://localhost:' + port + '/api/tools')).json();
    assert.equal(list.length, 8);
    const r = await (await fetch('http://localhost:' + port + '/api/tools/check_url', { method: 'POST', body: JSON.stringify({ url: 'paypa1-secure.top' }) })).json();
    assert.notEqual(r.verdict, 'safe');
    const page = await fetch('http://localhost:' + port + '/');
    assert.equal(page.status, 200);
  } finally { server.close(); }
});
test('browser bundle in docs/lib is in sync with src', async () => {
  for (const f of ['tools.js', 'agent.js', 'core/index.js', 'core/rules.js']) {
    assert.equal(await readFile('docs/lib/' + f, 'utf8'), await readFile('src/' + f, 'utf8'), f);
  }
});
