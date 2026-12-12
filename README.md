# 🛡️ Scam Shield MCP — stop payment scams before anyone pays

**Agent Stack 48 (lablab) · Track: Tools & Toolkits for AI Agents (+ Specialized AI Agents, Human+Tech Week: Human+AI Collaboration & Trust)**

An **MCP server** with 8 fraud-defense tools tuned for Latin America (Spanish-first, bilingual output), plus **Payment Guard**, a specialized agent that uses those tools to triage payment requests for small businesses and families — and **always hands the final decision to a human**.

- 🌐 **Live demo (no keys, runs in your browser):** https://alejoetienne.github.io/scam-shield-mcp/
- 🎬 **Demo video:** see the lablab submission
- 🧪 **Tests:** 13/13 passing (`npm test`), including a real MCP stdio round-trip

![Playground](docs/screenshot.png)

## The problem

In Nicaragua and across Latin America, the most common fraud is not a hacked server — it is a **message**: a fake BAC/Banpro SMS asking for the OTP code, a "held remittance" that needs a $25 "release fee" in USDT, a supplier that "changed banks" and wants the invoice paid to a new account today. Small businesses and remittance-receiving families lose money in minutes, and generic chatbots either ignore local brands or confidently tell people to pay.

AI agents are starting to handle inboxes and payments for these users. **They need trustworthy, local fraud tools — and a rule that money never moves without a human.**

## The solution

| Piece | What it is |
|---|---|
| `scam-shield-mcp` | A Model Context Protocol server (official TypeScript SDK, stdio) exposing 8 tools, 1 resource and 1 prompt. Works in Claude Desktop, Claude Code, Cursor, VS Code or any MCP client. |
| **Payment Guard agent** | A specialized agent that plans: analyze → check every link → payment checks → find official channel → draft safe reply → escalate to human. It calls tools *only* through the tool interface (MCP, REST or in-process). |
| **Human-in-the-loop** | `escalate_to_human` / `record_human_decision` turn every risky case into a reviewable case file. The agent never pays, replies or blocks by itself. |
| **Playground** | Static web app (GitHub Pages) running the exact same tool code in the browser, showing every tool call, its JSON, the verdict and the approve/reject step. |

### MCP tools

| Tool | Type | Purpose |
|---|---|---|
| `analyze_message` | read-only | Verdict (safe/suspicious/scam), 0–100 risk, category, explainable signals, bilingual advice |
| `check_url` | read-only | Official-domain allowlist for LATAM banks/payments/remittances, lookalike & typosquat, punycode homographs, risky TLDs, shorteners |
| `verify_payment_request` | read-only | Fee-to-receive, changed bank account, gift cards/crypto, secrecy, overpayment → `do_not_pay | verify_out_of_band | ok_to_proceed` + checklist |
| `list_official_channels` | read-only | Verified official domains (BAC, Banpro, LAFISE, Bancentro, BDF, PayPal, Western Union, Remitly, WhatsApp) |
| `draft_safe_reply` | read-only | Short safe reply in Spanish/English for the detected category |
| `escalate_to_human` | human-in-the-loop | Opens a case (`pending_human_review`) with summary, risk and evidence |
| `record_human_decision` | human-in-the-loop | The only way a case is approved or rejected |
| `list_cases` | read-only | Review queue |

Resource: `scamshield://official-channels` · Prompt: `payment_guard`

## Architecture

```
 SMS / WhatsApp / email
          │
          ▼
 ┌──────────────────────┐     MCP tools/call (stdio JSON-RPC)    ┌──────────────────────────┐
 │  Payment Guard agent │ ─────────────────────────────────────▶ │     scam-shield-mcp      │
 │  (planner, src/      │ ◀───────────────────────────────────── │  8 tools · 1 resource ·  │
 │   agent.js)          │        structuredContent JSON          │  1 prompt (src/tools.js) │
 └─────────┬────────────┘                                         └────────────┬─────────────┘
           │ risky?                                                            │
           ▼                                                                   ▼
 ┌──────────────────────┐                                     ┌───────────────────────────────┐
 │ escalate_to_human →  │  approve / reject                   │ Scam Shield core (rules +     │
 │ human reviewer       │ ──▶ record_human_decision           │ optional LLM: Anthropic /     │
 └──────────────────────┘                                     │ OpenAI / Gemini, never        │
                                                              │ overrides strong evidence)    │
   Same tools also served as REST (server.js)                 └───────────────────────────────┘
   and in-browser (docs/, GitHub Pages)
```

**Design choices**
- **Deterministic first, LLM optional.** The rules engine runs offline with zero keys. Set `SCAM_SHIELD_LLM=anthropic|openai|gemini` plus the provider key to blend in a model assessment; strong evidence (OTP request, lookalike domain) can't be talked down by the model, which blunts prompt injection hidden inside scam messages.
- **One tool registry, three transports.** `src/tools.js` is pure ESM: the MCP server, the REST API and the browser all call the same code.
- **Safety by construction.** Every write-capable tool is a human-in-the-loop tool; tool annotations mark `readOnlyHint`.

## Run it

```bash
git clone https://github.com/alejoetienne/scam-shield-mcp
cd scam-shield-mcp
npm install
npm test              # 13 tests incl. real MCP stdio round-trip
npm run demo:agent    # agent ↔ MCP server end-to-end in the terminal (try: remittance | bank | supplier | legit)
npm start             # playground + REST API on http://localhost:8787
```

### Use it from Claude Desktop / Cursor / VS Code

```json
{
  "mcpServers": {
    "scam-shield": { "command": "npx", "args": ["-y", "github:alejoetienne/scam-shield-mcp"] }
  }
}
```
(or `"command": "node", "args": ["/path/to/scam-shield-mcp/src/mcp-server.js"]`)

### REST mirror
`GET /api/tools` · `POST /api/tools/<name>` · `POST /api/agent`

## Business value

- **Who pays:** banks and cooperatives (white-label fraud desk triage), remittance companies, WhatsApp-commerce platforms, and agent builders who need a trusted local fraud tool.
- **Why now:** agents are getting inbox and payment access; MCP makes a specialized safety tool installable in one line.
- **Distribution:** FinanciLab.com and Blockchain Nicaragua's financial-education community (events with hundreds of participants) for user feedback in Spanish.

## Roadmap
Community-reported scam feed · WhatsApp Business webhook · per-country brand packs (GT, HN, SV, CR, MX) · signed case export for bank fraud desks.

## Disclaimer
Heuristics are a safety aid, not a guarantee. Always verify with the institution's official channels.

## License
MIT © 2026 Alejandro Arana / FinanciLab
