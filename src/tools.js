// Scam Shield MCP — tool registry shared by the MCP server, the REST API,
// the Payment Guard agent and the browser playground. Pure ESM, no Node APIs.
import { analyze, analyzeRules, draftSafeReply, CATEGORY_LABELS, BRANDS, extractUrls, parseUrl } from './core/index.js';
import { detectLookalike, isOfficialAny, RISKY_TLDS, SHORTENERS } from './core/url.js';

export const VERSION = '1.0.0';

const PAYMENT_SIGNALS = [
  { id: 'fee_to_receive', re: /(pag(ar|ue|a)|deposit(ar|e|a)|transfer(ir|ia|ir)|cancel(ar|e)).{0,40}(comisi[oó]n|impuesto|tarifa|cargo|fee|liberaci[oó]n|desbloque)|(release|unlock|processing|clearance)\s+fee/i, weight: 45, es: 'Pide pagar una comisión para recibir o liberar dinero.', en: 'Asks you to pay a fee to receive or release money.' },
  { id: 'account_change', re: /(nuev[ao]|otr[ao]|cambi[oó]|actualiz).{0,25}(cuenta|n[uú]mero de cuenta|iban|beneficiario)|(new|updated|changed).{0,20}(account|bank details|beneficiary)/i, weight: 40, es: 'Cambia la cuenta de destino del pago (fraude de “cuenta nueva”).', en: 'Changes the destination account (classic “new account” fraud).' },
  { id: 'untraceable_method', re: /(tarjetas? de regalo|gift ?cards?|recargas?|usdt|bitcoin|btc|cripto|crypto|binance|western union a nombre|moneygram)/i, weight: 30, es: 'Pide un método de pago difícil de rastrear o revertir.', en: 'Requests a hard-to-trace or irreversible payment method.' },
  { id: 'payment_urgency', re: /(hoy mismo|inmediatamente|urgente|en las pr[oó]ximas \d+ ?h|antes de las|ahora mismo|today only|immediately|urgent|within \d+ ?h)/i, weight: 15, es: 'Presión de tiempo para pagar.', en: 'Time pressure to pay.' },
  { id: 'secrecy', re: /(no le digas|no comentes|confidencial|discreci[oó]n|don'?t tell|keep (this|it) (quiet|secret))/i, weight: 20, es: 'Pide mantener el pago en secreto.', en: 'Asks to keep the payment secret.' },
  { id: 'overpayment_refund', re: /(pagu[eé] de m[aá]s|devu[eé]lv(a|e|eme) la diferencia|overpaid|refund the difference)/i, weight: 35, es: 'Patrón de sobrepago y devolución.', en: 'Overpayment-and-refund pattern.' },
];

function clampLocale(l) { return l === 'en' ? 'en' : 'es'; }
function brandSummary(b) { return b ? { id: b.id, name: b.name, kind: b.kind, officialDomains: b.domains } : null; }

/** In-memory case store for human-in-the-loop escalations (swappable). */
export function createCaseStore(initial = []) {
  const cases = new Map(initial.map((c) => [c.id, c]));
  let seq = cases.size;
  return {
    create(data) {
      seq += 1;
      const id = 'CASE-' + String(seq).padStart(4, '0');
      const c = { id, status: 'pending_human_review', createdAt: new Date().toISOString(), decision: null, ...data };
      cases.set(id, c);
      return c;
    },
    get(id) { return cases.get(id) || null; },
    list(status) { return [...cases.values()].filter((c) => !status || c.status === status); },
    decide(id, decision, note, reviewer) {
      const c = cases.get(id);
      if (!c) return null;
      c.status = decision === 'approve' ? 'approved_by_human' : 'rejected_by_human';
      c.decision = { decision, note: note || '', reviewer: reviewer || 'human', decidedAt: new Date().toISOString() };
      return c;
    },
  };
}

export async function checkUrl({ url }) {
  const parsed = parseUrl(url);
  if (!parsed) return { url, valid: false, verdict: 'suspicious', reasons: ['Could not parse URL'] };
  const official = isOfficialAny(parsed);
  const lookalike = official ? undefined : detectLookalike(parsed);
  const r = analyzeRules({ text: '', url });
  const host = parsed.host;
  const tld = host.split('.').pop();
  return {
    url,
    valid: true,
    host,
    unicodeHost: parsed.unicodeHost,
    scheme: parsed.scheme,
    officialBrand: brandSummary(official),
    impersonates: brandSummary(lookalike),
    riskyTld: RISKY_TLDS.has(tld),
    shortener: SHORTENERS.has(host.replace(/^www\./, '')),
    punycode: host !== parsed.unicodeHost || host.includes('xn--'),
    riskScore: official && r.verdict !== 'scam' ? Math.min(r.riskScore, 10) : r.riskScore,
    verdict: official && r.verdict !== 'scam' ? 'safe' : r.verdict,
    reasons: r.signals.map((s) => s.reasonEn),
  };
}

export async function analyzeMessage({ text, url, locale }, opts = {}) {
  const r = await analyze({ text: text || '', url, locale: clampLocale(locale) }, opts);
  const urls = extractUrls(text || '');
  if (url) urls.push(url);
  return {
    verdict: r.verdict,
    riskScore: r.riskScore,
    category: r.category,
    categoryLabel: CATEGORY_LABELS[r.category],
    signals: r.signals.map((s) => ({ id: s.id, weight: s.weight, reason: { es: s.reasonEs, en: s.reasonEn } })),
    explanation: { es: r.explanationEs, en: r.explanationEn },
    advice: { es: r.adviceEs, en: r.adviceEn },
    urlsFound: [...new Set(urls)],
    llmUsed: r.llmUsed,
  };
}

export async function verifyPaymentRequest({ text, amount, currency, claimed_sender, channel }, opts = {}) {
  const base = await analyzeMessage({ text }, opts);
  const hits = PAYMENT_SIGNALS.filter((p) => p.re.test(text || ''));
  let score = base.riskScore;
  for (const h of hits) score = score + Math.round(h.weight * (1 - score / 140));
  if (amount && Number(amount) >= 500 && hits.length) score += 5;
  score = Math.max(0, Math.min(100, Math.round(score)));
  const recommendation = score >= 60 ? 'do_not_pay' : score >= 25 ? 'verify_out_of_band' : 'ok_to_proceed';
  const checklist = [
    'Call the sender on a number you already had (not one in this message).',
    'Never pay a “fee” to receive money or a prize.',
    'Confirm any change of bank account in person or by a known phone number.',
    'Do not share OTP/SMS codes, PINs or card numbers.',
  ];
  return {
    recommendation,
    riskScore: score,
    verdict: score >= 60 ? 'scam' : score >= 25 ? 'suspicious' : 'safe',
    category: base.category,
    amount: amount ?? null,
    currency: currency ?? null,
    claimedSender: claimed_sender ?? null,
    channel: channel ?? null,
    paymentSignals: hits.map((h) => ({ id: h.id, weight: h.weight, reason: { es: h.es, en: h.en } })),
    messageSignals: base.signals,
    checklist,
    requiresHumanApproval: recommendation !== 'ok_to_proceed',
  };
}

export function listOfficialChannels({ kind, query } = {}) {
  const q = (query || '').toLowerCase();
  return BRANDS.filter((b) => (!kind || b.kind === kind) && (!q || b.name.toLowerCase().includes(q) || b.id.includes(q)))
    .map((b) => ({ id: b.id, name: b.name, kind: b.kind, officialDomains: b.domains }));
}

export function draftReply({ category, locale }) {
  const cat = CATEGORY_LABELS[category] ? category : 'none';
  return { category: cat, locale: clampLocale(locale), reply: draftSafeReply(cat, clampLocale(locale)) };
}

/**
 * Tool definitions. JSON Schemas are used by the REST API and docs; the MCP
 * server builds equivalent zod shapes from the same metadata.
 */
export function createTools({ store = createCaseStore(), llm = {} } = {}) {
  return {
    store,
    tools: [
      {
        name: 'analyze_message',
        title: 'Analyze a suspicious message',
        description: 'Score an SMS / WhatsApp / email text (Spanish or English) for fraud. Returns verdict (safe|suspicious|scam), 0-100 risk score, category, explainable signals and bilingual advice. Tuned for Nicaragua and Latin America.',
        readOnly: true,
        params: { text: { type: 'string', description: 'Full message text', required: true }, url: { type: 'string', description: 'Optional extra link to check' }, locale: { type: 'string', enum: ['es', 'en'], description: 'Preferred language' } },
        run: (a) => analyzeMessage(a, llm),
      },
      {
        name: 'check_url',
        title: 'Check a link',
        description: 'Inspect a URL for phishing: official-domain allowlist for LATAM banks, payment and remittance brands, lookalike/typosquat detection, punycode (IDN homograph), risky TLDs and link shorteners.',
        readOnly: true,
        params: { url: { type: 'string', description: 'URL or bare domain', required: true } },
        run: (a) => checkUrl(a),
      },
      {
        name: 'verify_payment_request',
        title: 'Verify a payment request',
        description: 'Decide whether a small business or person should pay a request they received. Adds payment-specific checks (fee-to-receive, changed bank account, gift cards/crypto, secrecy, overpayment) and returns do_not_pay | verify_out_of_band | ok_to_proceed plus a verification checklist.',
        readOnly: true,
        params: { text: { type: 'string', description: 'The payment request message', required: true }, amount: { type: 'number', description: 'Requested amount' }, currency: { type: 'string', description: 'Currency code, e.g. NIO, USD' }, claimed_sender: { type: 'string', description: 'Who the sender claims to be' }, channel: { type: 'string', description: 'sms | whatsapp | email | call' } },
        run: (a) => verifyPaymentRequest(a, llm),
      },
      {
        name: 'list_official_channels',
        title: 'List official channels',
        description: 'Return the verified official web domains for banks, payment platforms and remittance companies used in Nicaragua/LATAM, so an agent can point users to safe channels.',
        readOnly: true,
        params: { kind: { type: 'string', enum: ['bank', 'payment', 'remittance', 'messaging'], description: 'Filter by kind' }, query: { type: 'string', description: 'Filter by name' } },
        run: async (a) => ({ channels: listOfficialChannels(a) }),
      },
      {
        name: 'draft_safe_reply',
        title: 'Draft a safe reply',
        description: 'Draft a short, safe reply (Spanish or English) the user can send or forward for a given scam category. Never includes personal data.',
        readOnly: true,
        params: { category: { type: 'string', description: 'Category from analyze_message', required: true }, locale: { type: 'string', enum: ['es', 'en'], description: 'Language' } },
        run: async (a) => draftReply(a),
      },
      {
        name: 'escalate_to_human',
        title: 'Escalate to a human reviewer',
        description: 'Open a case for a human (owner, family member or bank fraud desk) to approve or reject. Agents must call this instead of taking any irreversible action such as paying, replying or blocking.',
        readOnly: false,
        params: { summary: { type: 'string', description: 'One-paragraph summary', required: true }, risk_score: { type: 'number', description: '0-100', required: true }, recommendation: { type: 'string', description: 'Agent recommendation', required: true }, evidence: { type: 'array', items: 'string', description: 'Key evidence bullet points' } },
        run: async (a) => ({ case: store.create({ summary: a.summary, riskScore: a.risk_score, recommendation: a.recommendation, evidence: a.evidence || [] }) }),
      },
      {
        name: 'record_human_decision',
        title: 'Record the human decision',
        description: 'Record a human approve/reject decision on an escalated case. This is the only way a case leaves pending_human_review.',
        readOnly: false,
        params: { case_id: { type: 'string', description: 'Case id, e.g. CASE-0001', required: true }, decision: { type: 'string', enum: ['approve', 'reject'], description: 'approve = follow agent recommendation', required: true }, note: { type: 'string', description: 'Optional note' }, reviewer: { type: 'string', description: 'Reviewer name' } },
        run: async (a) => { const c = store.decide(a.case_id, a.decision, a.note, a.reviewer); if (!c) throw new Error('Unknown case ' + a.case_id); return { case: c }; },
      },
      {
        name: 'list_cases',
        title: 'List cases',
        description: 'List escalated cases, optionally filtered by status.',
        readOnly: true,
        params: { status: { type: 'string', enum: ['pending_human_review', 'approved_by_human', 'rejected_by_human'], description: 'Filter' } },
        run: async (a) => ({ cases: store.list(a.status) }),
      },
    ],
  };
}

export function toJsonSchema(params) {
  const properties = {};
  const required = [];
  for (const [k, v] of Object.entries(params)) {
    const p = { type: v.type, description: v.description };
    if (v.enum) p.enum = v.enum;
    if (v.type === 'array') p.items = { type: v.items };
    properties[k] = p;
    if (v.required) required.push(k);
  }
  return { type: 'object', properties, required };
}

/** Validate args against params; throws on missing/invalid required fields. */
export function validateArgs(params, args = {}) {
  for (const [k, v] of Object.entries(params)) {
    const val = args[k];
    if (val === undefined || val === null || val === '') { if (v.required) throw new Error('Missing required argument: ' + k); continue; }
    if (v.type === 'number' && typeof val !== 'number') throw new Error(k + ' must be a number');
    if (v.type === 'string' && typeof val !== 'string') throw new Error(k + ' must be a string');
    if (v.enum && !v.enum.includes(val)) throw new Error(k + ' must be one of ' + v.enum.join(', '));
  }
  return args;
}

export async function callTool(registry, name, args) {
  const t = registry.tools.find((x) => x.name === name);
  if (!t) throw new Error('Unknown tool: ' + name);
  validateArgs(t.params, args);
  return t.run(args || {});
}
