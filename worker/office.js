// Nest back office: a private page at /office for the owner and accounting only.
//
// It keeps no copy of the money. Online payments are read live from Xendit (invoices, fees, settlements, balance),
// and the POS stays the record of what was sold and who checked in. The order reference (NEST-YYMMDD-XXXXXX) is the
// key both sides share, so the accountant can match a website order to its POS sale.
//
// Who can open it: Cloudflare Access sits in front of /office (Zero Trust → Access → Applications) and only lets in
// the emails Nath allows. This file checks Access's signed token again on every request and looks the email up in
// OFFICE_USERS, so a missing or misconfigured Access rule fails closed instead of opening the page.
//
// Settings (Cloudflare dashboard → Worker nest-website-2 → Settings → Variables; emails never go in the repo):
//   OFFICE_ACCESS_TEAM   the Zero Trust team name, as in <team>.cloudflareaccess.com
//   OFFICE_ACCESS_AUD    the Access application's "Application Audience (AUD) Tag"
//   OFFICE_USERS         who has which role, e.g. "owner:you@example.com, accounting:books@example.com"
//   XENDIT_SECRET_KEY    the same Xendit key the checkout uses (needs read on Invoices, Balance, Transactions,
//                        and write on Refunds for the owner's refund button)
import { PASSES } from "./passes.js";
import { OFFICE_PAGE } from "./office-page.js";

const XENDIT = "https://api.xendit.co";
const ROLES = {
  owner: { refund: true, export: true },
  accounting: { refund: false, export: true },
};
const MAX_PAGES = 10; // at most 1,000 invoices or transactions per request
const REFUND_REASONS = ["REQUESTED_BY_CUSTOMER", "DUPLICATE", "CANCELLATION", "FRAUDULENT", "OTHERS"];

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
};

function reply(body, status = 200, type = "application/json") {
  const text = type === "application/json" ? JSON.stringify(body) : body;
  return new Response(text, { status, headers: { "Content-Type": type, ...SECURITY_HEADERS } });
}

// ---------- who is this? ----------

export function parseUsers(text) {
  const users = {};
  for (const part of String(text || "").split(/[,;\n]/)) {
    const [role, email] = part.split(":").map((s) => (s || "").trim().toLowerCase());
    if (ROLES[role] && email && email.includes("@")) users[email] = role;
  }
  return users;
}

const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

let certCache = { team: "", at: 0, keys: [] };
async function accessKeys(team) {
  if (certCache.team === team && Date.now() - certCache.at < 3600e3) return certCache.keys;
  const res = await fetch(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`access certs ${res.status}`);
  const { keys = [] } = await res.json();
  certCache = { team, at: Date.now(), keys };
  return keys;
}
export function resetCertCache() { certCache = { team: "", at: 0, keys: [] }; }

// Checks the Cf-Access-Jwt-Assertion token Cloudflare Access adds. Returns the signed-in email, or null.
export async function verifyAccess(token, env, now = Date.now()) {
  const team = (env.OFFICE_ACCESS_TEAM || "").trim();
  const aud = (env.OFFICE_ACCESS_AUD || "").trim();
  if (!token || !team || !aud || !/^[a-z0-9-]+$/i.test(team)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  let header, claims;
  try { header = b64urlJson(parts[0]); claims = b64urlJson(parts[1]); } catch { return null; }
  if (header.alg !== "RS256") return null;
  const jwk = (await accessKeys(team)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), new TextEncoder().encode(parts[0] + "." + parts[1]));
  if (!ok) return null;
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.includes(aud)) return null;
  if (claims.iss !== `https://${team}.cloudflareaccess.com`) return null;
  if (!claims.exp || claims.exp * 1000 < now) return null;
  return typeof claims.email === "string" ? claims.email.toLowerCase() : null;
}

async function whoIs(request, env) {
  const email = await verifyAccess(request.headers.get("Cf-Access-Jwt-Assertion"), env);
  if (!email) return null;
  const role = parseUsers(env.OFFICE_USERS)[email];
  return role ? { email, role, can: ROLES[role] } : null;
}

// ---------- Xendit ----------

function xendit(env, path, init = {}) {
  return fetch(XENDIT + path, {
    ...init,
    headers: { Authorization: "Basic " + btoa(env.XENDIT_SECRET_KEY + ":"), ...(init.headers || {}) },
  });
}

// "2026-12-01" in Cebu time → ISO instant at the start (or end) of that day.
export function dayBound(date, end = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || "")) return null;
  return new Date(Date.parse(`${date}T${end ? "23:59:59.999" : "00:00:00.000"}+08:00`)).toISOString();
}

function range(url) {
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const from = url.searchParams.get("from") || today.slice(0, 8) + "01";
  const to = url.searchParams.get("to") || today;
  const a = dayBound(from), b = dayBound(to, true);
  if (!a || !b || a > b) return null;
  return { from, to, after: a, before: b };
}

export async function listInvoices(env, r) {
  const all = [];
  let last = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const q = new URLSearchParams({ limit: "100", created_after: r.after, created_before: r.before });
    if (last) q.set("last_invoice_id", last);
    const res = await xendit(env, `/v2/invoices?${q}`);
    if (!res.ok) throw new Error(`xendit invoices ${res.status}`);
    const page = await res.json();
    if (!Array.isArray(page) || !page.length) break;
    all.push(...page);
    if (page.length < 100) break;
    last = page[page.length - 1].id;
  }
  // Only website pass orders; other invoices on the same Xendit account (made by hand, or by the POS) are left out.
  return all.filter((inv) => /^NEST-/.test(inv.external_id || ""));
}

export async function listTransactions(env, r) {
  const all = [];
  let after = "";
  for (let i = 0; i < MAX_PAGES; i++) {
    const q = new URLSearchParams({ limit: "50", "created[gte]": r.after, "created[lte]": r.before });
    q.append("types", "PAYMENT");
    q.append("types", "REFUND");
    if (after) q.set("after_id", after);
    const res = await xendit(env, `/transactions?${q}`);
    if (!res.ok) throw new Error(`xendit transactions ${res.status}`);
    const page = await res.json();
    const data = page.data || [];
    all.push(...data);
    if (!page.has_more || !data.length) break;
    after = data[data.length - 1].id;
  }
  return all;
}

const num = (v) => (typeof v === "number" ? v : Number(v) || 0);

// One row per website order, with Xendit's fee and settlement joined on the order reference.
export function joinOrders(invoices, transactions) {
  const pay = {}, refunds = {};
  for (const t of transactions) {
    const key = t.reference_id || t.product_id;
    if (t.type === "REFUND") (refunds[key] = refunds[key] || []).push(t);
    else pay[key] = t;
  }
  return invoices
    .map((inv) => {
      const m = inv.metadata || {};
      const t = pay[inv.external_id] || pay[inv.id];
      const fee = t && t.fee ? t.fee : {};
      const refunded = (refunds[inv.external_id] || refunds[inv.id] || []).filter((x) => x.status !== "FAILED").reduce((s, x) => s + Math.abs(num(x.amount)), 0);
      const gross = num(inv.paid_amount || inv.amount);
      const paid = inv.status === "PAID" || inv.status === "SETTLED";
      const feeTotal = num(fee.xendit_fee) + num(fee.value_added_tax);
      return {
        ref: inv.external_id,
        invoice_id: inv.id,
        status: inv.status === "SETTLED" ? "PAID" : inv.status,
        created: inv.created,
        paid_at: inv.paid_at || "",
        name: m.name || inv.customer?.given_names || "",
        email: m.email || inv.payer_email || inv.customer?.email || "",
        phone: m.phone || inv.customer?.mobile_number || "",
        pass: (PASSES[m.pass] || {}).name || m.pass || "",
        first_day: m.first_day || "",
        gross: paid ? gross : 0,
        ...vatSplit(paid ? gross : 0),
        amount: num(inv.amount),
        method: [inv.payment_method, inv.payment_channel].filter(Boolean).join(" / "),
        xendit_fee: num(fee.xendit_fee),
        fee_vat: num(fee.value_added_tax),
        withholding: num(fee.xendit_withholding_tax) + num(fee.third_party_withholding_tax),
        net: t ? num(t.net_amount) : paid ? gross - feeTotal : 0,
        settlement: t ? t.settlement_status || "" : "",
        settles_on: t ? t.estimated_settlement_time || "" : "",
        refunded,
      };
    })
    .sort((a, b) => String(b.paid_at || b.created).localeCompare(String(a.paid_at || a.created)));
}

// Nest is VAT-registered (Nath, 2026-12-01): pass prices include 12% VAT.
export function vatSplit(gross) {
  const vatable = Math.round((gross / 1.12) * 100) / 100;
  return { vatable, output_vat: Math.round((gross - vatable) * 100) / 100 };
}

export function totals(rows) {
  const paid = rows.filter((r) => r.status === "PAID");
  const sum = (k) => paid.reduce((s, r) => s + r[k], 0);
  return {
    orders: paid.length,
    gross: sum("gross"),
    output_vat: Math.round(sum("output_vat") * 100) / 100,
    fees: sum("xendit_fee") + sum("fee_vat"),
    refunded: sum("refunded"),
    net: sum("net") - sum("refunded"),
    unsettled: paid.filter((r) => r.settlement && r.settlement !== "SETTLED" && r.settlement !== "EARLY_SETTLED").reduce((s, r) => s + r.net, 0),
    by_pass: paid.reduce((m, r) => ((m[r.pass] = (m[r.pass] || 0) + r.gross), m), {}),
  };
}

// Cebu time, as the accountant reads it.
const manila = (iso) => (iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 16) : "");

const CSV_COLUMNS = [
  ["Paid (Cebu time)", (r) => manila(r.paid_at)],
  ["Order ref", (r) => r.ref],
  ["Xendit invoice", (r) => r.invoice_id],
  ["Status", (r) => r.status],
  ["Customer", (r) => r.name],
  ["Email", (r) => r.email],
  ["Pass", (r) => r.pass],
  ["First day", (r) => r.first_day],
  ["Gross incl. VAT (PHP)", (r) => r.gross.toFixed(2)],
  ["VATable sales", (r) => r.vatable.toFixed(2)],
  ["Output VAT 12%", (r) => r.output_vat.toFixed(2)],
  ["Xendit fee", (r) => r.xendit_fee.toFixed(2)],
  ["VAT on fee", (r) => r.fee_vat.toFixed(2)],
  ["Withholding", (r) => r.withholding.toFixed(2)],
  ["Net (PHP)", (r) => r.net.toFixed(2)],
  ["Refunded", (r) => r.refunded.toFixed(2)],
  ["Payment method", (r) => r.method],
  ["Settlement", (r) => r.settlement],
  ["Settles on", (r) => manila(r.settles_on).slice(0, 10)],
];

export function toCsv(rows) {
  const cell = (v) => {
    let s = String(v == null ? "" : v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; // keep spreadsheet formulas out
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [CSV_COLUMNS.map(([h]) => h).join(",")];
  for (const r of rows) lines.push(CSV_COLUMNS.map(([, f]) => cell(f(r))).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n"; // BOM so Excel reads ₱ and ñ right
}

async function balance(env) {
  const out = {};
  for (const type of ["CASH", "HOLDING"]) {
    const res = await xendit(env, `/balance?account_type=${type}`);
    out[type.toLowerCase()] = res.ok ? num((await res.json()).balance) : null;
  }
  return out;
}

// True before the pass's first day in Cebu. Unknown first day counts as started (needs an override).
export function refundableWithoutOverride(firstDay, now = Date.now()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(firstDay)) return false;
  const today = new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
  return today < firstDay;
}

async function refund(request, env, user) {
  if (!user.can.refund) return reply({ error: "Only the owner can refund." }, 403);
  let body;
  try { body = await request.json(); } catch { return reply({ error: "Bad request" }, 400); }
  const invoiceId = String(body.invoice_id || "");
  const amount = Math.round(num(body.amount) * 100) / 100;
  const reason = REFUND_REASONS.includes(body.reason) ? body.reason : "OTHERS";
  const note = String(body.note || "").trim().slice(0, 200);
  const override = body.override === true;
  if (!/^[0-9a-f]{24}$/i.test(invoiceId)) return reply({ error: "Unknown invoice." }, 400);

  // Check the invoice is a paid website order and the amount isn't more than was paid.
  const res = await xendit(env, `/v2/invoices/${invoiceId}`);
  if (!res.ok) return reply({ error: "Couldn't find that invoice in Xendit." }, 404);
  const inv = await res.json();
  if (!/^NEST-/.test(inv.external_id || "") || (inv.status !== "PAID" && inv.status !== "SETTLED")) return reply({ error: "Only paid website orders can be refunded here." }, 400);
  const paid = num(inv.paid_amount || inv.amount);
  if (!(amount > 0) || amount > paid) return reply({ error: `Refund must be more than ₱0 and at most ₱${paid}.` }, 400);
  // Policy (Nath, 2026-12-01): refund before the pass is used, i.e. before its first day (Cebu time).
  // From the first day on, the owner can still refund with an override and a written reason.
  const firstDay = (inv.metadata || {}).first_day || "";
  const late = !refundableWithoutOverride(firstDay);
  if (late && !override) return reply({ error: "This pass's first day has started, so it may have been used. Tick Override and write why to refund anyway.", needs_override: true }, 409);
  if (late && note.length < 5) return reply({ error: "An override needs a note saying why." }, 400);

  const out = await xendit(env, "/refunds", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-key": `${inv.external_id}-${amount}-${String(body.attempt || "1").slice(0, 20)}` },
    body: JSON.stringify({
      invoice_id: invoiceId,
      amount,
      currency: "PHP",
      reason,
      reference_id: `${inv.external_id}-R`,
      metadata: { by: user.email, note, override: late ? "yes" : "no" },
    }),
  });
  const data = await out.json().catch(() => ({}));
  console.log("office refund", JSON.stringify({ by: user.email, ref: inv.external_id, amount, reason, note, override: late, status: out.status, refund_id: data.id }));
  if (!out.ok) return reply({ error: data.message || "Xendit refused the refund.", code: data.error_code || "" }, 502);
  return reply({ ok: true, refund_id: data.id, status: data.status });
}

// ---------- routes ----------

export async function office(request, env) {
  const url = new URL(request.url);
  const user = await whoIs(request, env).catch((err) => { console.error("office auth", err); return null; });
  if (!user) {
    // Same answer whether Access is missing, the token is bad or the email isn't on the list.
    return reply("<!doctype html><meta charset=utf-8><title>Nest office</title><p style='font:16px system-ui;margin:40px'>This page is for the Nest team. Sign in with the email the owner added, or ask Nath for access.</p>", 403, "text/html; charset=utf-8");
  }
  const p = url.pathname.replace(/\/+$/, "") || "/office";
  if (p === "/office" && request.method === "GET") return reply(OFFICE_PAGE, 200, "text/html; charset=utf-8");
  if (p === "/office/api/me") return reply({ email: user.email, role: user.role, can: user.can, xendit: Boolean(env.XENDIT_SECRET_KEY) });
  if (!env.XENDIT_SECRET_KEY) return reply({ error: "The Xendit key isn't set on the Worker yet." }, 503);

  if (p === "/office/api/orders" && request.method === "GET") {
    const r = range(url);
    if (!r) return reply({ error: "Pick a valid date range." }, 400);
    const [inv, tx] = await Promise.all([listInvoices(env, r), listTransactions(env, r).catch((e) => { console.error(e); return null; })]);
    const rows = joinOrders(inv, tx || []);
    return reply({ from: r.from, to: r.to, rows, totals: totals(rows), fees_known: tx !== null });
  }
  if (p === "/office/api/export.csv" && request.method === "GET") {
    if (!user.can.export) return reply({ error: "Not allowed" }, 403);
    const r = range(url);
    if (!r) return reply({ error: "Pick a valid date range." }, 400);
    const [inv, tx] = await Promise.all([listInvoices(env, r), listTransactions(env, r)]);
    const rows = joinOrders(inv, tx);
    console.log("office export", JSON.stringify({ by: user.email, from: r.from, to: r.to, rows: rows.length }));
    return new Response(toCsv(rows), {
      headers: { ...SECURITY_HEADERS, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="nest-online-sales-${r.from}-to-${r.to}.csv"` },
    });
  }
  if (p === "/office/api/balance" && request.method === "GET") return reply(await balance(env));
  if (p === "/office/api/refund" && request.method === "POST") {
    // Same-origin only, so another site can't make a signed-in owner's browser send a refund.
    const origin = request.headers.get("Origin");
    if (!origin || origin !== url.origin) return reply({ error: "Bad origin" }, 403);
    return refund(request, env, user);
  }
  return reply({ error: "Not found" }, 404);
}
