import { createTools, callTool } from './lib/tools.js';
import { runPaymentGuard, SAMPLES } from './lib/agent.js';

const reg = createTools();
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function load(s) { $('text').value = s.text; $('sender').value = s.claimed_sender || ''; $('amount').value = s.amount ?? ''; $('currency').value = s.currency || ''; document.querySelectorAll('.samples button').forEach((b) => b.classList.toggle('on', b.dataset.id === s.id)); }
$('samples').innerHTML = SAMPLES.map((s) => '<button data-id="' + s.id + '">' + esc(s.label) + '</button>').join('');
$('samples').onclick = (e) => { const s = SAMPLES.find((x) => x.id === e.target.dataset.id); if (s) load(s); };
load(SAMPLES[0]);

$('toolgrid').innerHTML = reg.tools.map((t) => '<div class="tool"><code>' + t.name + '</code>' + (t.readOnly ? '<span class="tag ro">read-only</span>' : '<span class="tag hitl">human-in-the-loop</span>') + '<p>' + esc(t.description) + '</p></div>').join('');

function summary(r) { return r.verdict ? r.verdict + (r.riskScore !== undefined ? ' · ' + r.riskScore + '/100' : '') : r.recommendation || (r.case ? r.case.id + ' · ' + r.case.status : r.channels ? r.channels.length + ' official channel(s)' : r.reply ? 'reply drafted' : 'ok'); }

$('run').onclick = async () => {
  $('run').disabled = true; $('trace').innerHTML = ''; $('result').className = 'empty'; $('result').textContent = 'Agent working…';
  const input = { text: $('text').value, claimed_sender: $('sender').value || undefined, amount: $('amount').value ? Number($('amount').value) : undefined, currency: $('currency').value || undefined };
  const out = await runPaymentGuard(input, (n, a) => callTool(reg, n, a), { onStep: async (s) => {
    await sleep(450);
    const li = document.createElement('li');
    const v = s.result.verdict || '';
    li.innerHTML = '<div class="th">' + esc(s.thought) + '</div><div class="call"><code>' + s.tool + '</code><span class="badge ' + v + '">' + esc(summary(s.result)) + '</span></div><details><summary>args / result JSON</summary><pre>' + esc(JSON.stringify({ arguments: s.args, result: s.result }, null, 2)) + '</pre></details>';
    $('trace').appendChild(li);
  } });
  render(out); $('run').disabled = false;
};

function render(out) {
  const el = $('result'); el.className = '';
  el.innerHTML = '<div class="verdict ' + out.verdict + '"><b>' + out.verdict.toUpperCase() + '</b><span>' + out.riskScore + '/100 risk</span></div>' +
    '<p class="rec">Recommendation: <b>' + out.recommendation.replaceAll('_', ' ') + '</b></p>' +
    '<p>' + esc(out.explanation.en) + '</p><p class="es">🇳🇮 ' + esc(out.explanation.es) + '</p>' +
    (out.officialChannels.length ? '<p>Verify only via: ' + out.officialChannels.map((c) => '<b>' + esc(c.name) + '</b> ' + c.officialDomains.map(esc).join(', ')).join('; ') + '</p>' : '') +
    (out.safeReply ? '<div class="reply"><small>Safe reply draft (not sent)</small><p>' + esc(out.safeReply) + '</p></div>' : '') +
    (out.caseId ? '<div class="hitl" id="hitl"><b>' + out.caseId + ' · pending human review</b><p>The agent took no irreversible action. You decide:</p><button data-d="approve" class="ok">✔ Approve: block &amp; don\'t pay</button><button data-d="reject" class="no">✖ Reject: it\'s legit</button></div>' : '<div class="okbox">✅ No red flags. Normal business — no human review needed.</div>');
  const h = $('hitl');
  if (h) h.onclick = async (e) => { const d = e.target.dataset.d; if (!d) return; const r = await callTool(reg, 'record_human_decision', { case_id: out.caseId, decision: d, reviewer: 'Business owner' }); h.innerHTML = '<b>' + r.case.id + ' · ' + r.case.status.replaceAll('_', ' ') + '</b><p>Logged via <code>record_human_decision</code> at ' + new Date(r.case.decision.decidedAt).toLocaleTimeString() + '.</p>'; h.classList.add('done'); };
}
