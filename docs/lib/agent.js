// Payment Guard — a specialized agent that triages incoming payment messages for
// small businesses and families in Latin America using ONLY the Scam Shield tools.
// The agent never pays, replies or blocks: anything risky goes to a human.
// callTool(name, args) can be backed by the MCP client, the REST API or the
// in-process registry, so the same agent runs in Node, over MCP and in the browser.

const PAYMENT_HINT = /(\$|c\$|usd|nio|córdoba|cordoba|pag(o|ar|ue)|deposit|transfer|cuenta|remesa|comisi[oó]n|factura|invoice|payment|pay\b|fee)/i;

export async function runPaymentGuard(input, callTool, { onStep } = {}) {
  const { text, amount, currency, claimed_sender, channel, locale = 'en' } = input;
  const trace = [];
  const step = async (thought, tool, args) => {
    const t0 = Date.now();
    const result = await callTool(tool, args);
    const s = { n: trace.length + 1, thought, tool, args, result, ms: Date.now() - t0 };
    trace.push(s);
    if (onStep) await onStep(s);
    return result;
  };

  const analysis = await step('Read the message and score it for fraud patterns.', 'analyze_message', { text, locale });
  let risk = analysis.riskScore;
  let category = analysis.category;
  const linkChecks = [];
  for (const url of analysis.urlsFound.slice(0, 3)) {
    const c = await step('Inspect the link: is it an official domain or a lookalike?', 'check_url', { url });
    linkChecks.push(c);
    risk = Math.max(risk, c.riskScore);
  }

  let payment = null;
  if (amount || PAYMENT_HINT.test(text)) {
    const args = { text };
    if (amount !== undefined && amount !== null && amount !== '') args.amount = Number(amount);
    if (currency) args.currency = currency;
    if (claimed_sender) args.claimed_sender = claimed_sender;
    if (channel) args.channel = channel;
    payment = await step('It involves money: run payment-specific checks before anyone pays.', 'verify_payment_request', args);
    risk = Math.max(risk, payment.riskScore);
    if (category === 'none' && payment.paymentSignals.some((p) => p.id === 'account_change')) category = 'advance_fee';
  }

  const impersonated = linkChecks.map((c) => c.impersonates).find(Boolean);
  let official = null;
  if (impersonated || /impersonation/.test(category)) {
    const q = impersonated ? impersonated.id : undefined;
    official = await step('Find the real official channel so the human can verify safely.', 'list_official_channels', q ? { query: q } : {});
  }

  const verdict = risk >= 60 ? 'scam' : risk >= 25 ? 'suspicious' : 'safe';
  const recommendation = payment ? payment.recommendation : verdict === 'scam' ? 'do_not_engage' : verdict === 'suspicious' ? 'verify_out_of_band' : 'no_action_needed';
  let reply = null;
  if (verdict !== 'safe') {
    reply = await step('Draft a safe reply the human can send — the agent will not send it.', 'draft_safe_reply', { category, locale: 'es' });
  }

  let escalation = null;
  if (verdict !== 'safe') {
    const evidence = [
      ...analysis.signals.filter((s) => s.weight > 0).slice(0, 4).map((s) => s.reason.en),
      ...(payment ? payment.paymentSignals.map((p) => p.reason.en) : []),
      ...linkChecks.filter((c) => c.impersonates).map((c) => 'Link ' + c.host + ' imitates ' + c.impersonates.name),
    ];
    escalation = await step('Risky: open a case so a human approves the next action (human-in-the-loop).', 'escalate_to_human', {
      summary: (claimed_sender ? claimed_sender + ': ' : '') + text.slice(0, 160),
      risk_score: risk,
      recommendation,
      evidence: [...new Set(evidence)].slice(0, 6),
    });
  }

  return {
    verdict,
    riskScore: risk,
    category,
    recommendation,
    explanation: analysis.explanation,
    advice: analysis.advice,
    officialChannels: official ? official.channels : [],
    safeReply: reply ? reply.reply : null,
    caseId: escalation ? escalation.case.id : null,
    trace,
  };
}

export const SAMPLES = [
  { id: 'remittance', label: 'Held remittance + crypto fee', channel: 'whatsapp', claimed_sender: 'Western Union', amount: 350, currency: 'USD', text: 'Hola, le saluda Western Union. Su remesa de $350 está retenida. Para liberarla debe pagar una comisión de liberación de $25 hoy mismo por Binance (USDT). Ingrese aquí: http://westernunion-liberar.top/remesa' },
  { id: 'bank', label: 'Fake bank + OTP', channel: 'sms', claimed_sender: 'BANPRO', text: 'BANPRO: Su cuenta fue bloqueada por seguridad. Verifique sus datos en https://banpro-seguro.xyz/login y envíe el código SMS que le llegará.' },
  { id: 'supplier', label: 'Supplier changed bank account', channel: 'email', claimed_sender: 'Distribuidora El Sol', amount: 2400, currency: 'USD', text: 'Buenas, somos su proveedor Distribuidora El Sol. Cambiamos de banco: a partir de hoy deposite la factura a nuestra nueva cuenta 100234556. Es urgente, antes de las 5pm, y no lo comente con nadie.' },
  { id: 'legit', label: 'Legit customer order', channel: 'whatsapp', claimed_sender: 'Doña Marta', amount: 1200, currency: 'NIO', text: 'Hola Doña Marta, le confirmo el pedido de 20 nacatamales para el sábado. Son C$1,200 y le pago en efectivo al recogerlos. ¡Gracias!' },
];
