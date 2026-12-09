// Nest Workspaces Worker: serves the static site from public/ and handles online pass sales.
//
//   POST /api/checkout         makes a Xendit invoice for one pass and returns its payment page URL
//   GET  /api/order?ref=...    tells the thank-you page whether that order is paid
//   POST /api/xendit/webhook   Xendit calls this when an invoice is paid or expires
//   /office                    private back office for the owner and accounting (worker/office.js)
//
// Secrets (set with `npx wrangler secret put NAME` or in the Cloudflare dashboard, never in the repo):
//   XENDIT_SECRET_KEY     Xendit secret API key (xnd_development_... while testing, xnd_production_... live)
//   XENDIT_WEBHOOK_TOKEN  the "Webhook verification token" from Xendit → Settings → Webhooks
// Optional variables:
//   POS_ORDERS_URL        where paid orders are sent: https://pos.nestworkspaces.com/api/intake/order
//                         records each as a POS sale with a pass code. Unset: filed as a lead instead.
//   POS_ORDERS_TOKEN      secret shared with the POS (its WEB_ORDERS_TOKEN), sent as X-Nest-Token
//   TURNSTILE_SECRET      Cloudflare Turnstile secret; when set, checkout needs a passed Turnstile check
//                         (the site key goes in build.py TURNSTILE_SITE_KEY)
import { CLOSED_DAYS, PASSES } from "./passes.js";
import { office } from "./office.js";

const XENDIT = "https://api.xendit.co";
const SITE = "https://nestworkspaces.com";
const POS_INTAKE = "https://pos.nestworkspaces.com/api/intake/web";
const MAX_DAYS_AHEAD = 60;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/office" || url.pathname.startsWith("/office/")) return await office(request, env);
      if (url.pathname === "/api/checkout" && request.method === "POST") return await checkout(request, env, url);
      if (url.pathname === "/api/order" && request.method === "GET") return await order(url, env);
      if (url.pathname === "/api/xendit/webhook" && request.method === "POST") return await webhook(request, env, ctx);
      if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
    } catch (err) {
      console.error("api error", url.pathname, err && err.stack || err);
      return json({ error: "Something went wrong on our side. Please try again, or message us." }, 500);
    }
    return env.ASSETS.fetch(request);
  },
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function xenditAuth(env) {
  return "Basic " + btoa(env.XENDIT_SECRET_KEY + ":");
}

// Payment links go back to the site the buyer came from, so preview URLs test end to end.
function origin(url) {
  return url.hostname === "localhost" || url.hostname.endsWith(".workers.dev") ? url.origin : SITE;
}

const clean = (v, max) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);

export function validate(body, today, closedDays = CLOSED_DAYS) {
  const pass = PASSES[body.pass];
  const name = clean(body.name, 80);
  const email = clean(body.email, 120);
  const phone = clean(body.phone, 30);
  const date = clean(body.date, 10);
  const errors = [];
  if (!pass) errors.push("Please choose a pass.");
  if (name.length < 2) errors.push("Please enter your name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push("Please enter a valid email.");
  if (/[^0-9+()\-.\s]/.test(phone) || phone.replace(/\D/g, "").length < 7) errors.push("Please enter a mobile number, like 0917 123 4567.");
  const latest = new Date(Date.parse(today + "T00:00:00Z") + MAX_DAYS_AHEAD * 86400e3).toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) errors.push("Please choose the day you're coming in.");
  else if (date > latest) errors.push(`Passes can be bought up to ${MAX_DAYS_AHEAD} days ahead.`);
  else if (closedDays.includes(date)) errors.push("We're closed that day. Please choose another day.");
  if (!body.agree) errors.push("Please agree to the pass terms.");
  return { errors, order: { pass: body.pass, item: pass, name, email, phone, date, source: cleanSource(body.source) } };
}

// Xendit wants E.164 (+639171234567). Philippine numbers are turned into that; anything else is left
// off the invoice (the number still travels in metadata to the POS), so an odd format never blocks a payment.
export function e164(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (/^09\d{9}$/.test(d)) return "+63" + d.slice(1);
  if (/^639\d{9}$/.test(d)) return "+" + d;
  if (/^9\d{9}$/.test(d)) return "+63" + d;
  if (String(phone || "").trim().startsWith("+") && d.length >= 8 && d.length <= 15) return "+" + d;
  return "";
}

// Ad/post attribution from assets/leads.js: window.nestSource() returns { summary, channel, first: {...}, last: {...} }.
// We keep the last touch (the one that led to the sale, falling back to the first) flattened, plus the summary
// line, kept short so Xendit metadata stays small. Only these keys, only short strings.
const SOURCE_KEYS = ["summary", "channel", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term",
  "gclid", "gbraid", "wbraid", "fbclid", "msclkid", "referrer", "landing"];
const LONG_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"];
export function cleanSource(src) {
  const out = {};
  if (!src || typeof src !== "object") return out;
  const touch = (src.last && typeof src.last === "object" ? src.last : null) || (src.first && typeof src.first === "object" ? src.first : null) || {};
  for (const k of SOURCE_KEYS) {
    const v = clean(src[k] != null && src[k] !== "" ? src[k] : touch[k], LONG_IDS.includes(k) ? 200 : 120);
    if (v) out[k] = v;
  }
  return out;
}

// Xendit metadata values are capped at 500 characters: keep fields in SOURCE_KEYS order until the next would not fit.
export function sourceForMetadata(src) {
  const kept = {};
  for (const k of SOURCE_KEYS) {
    if (!src[k]) continue;
    if (JSON.stringify({ ...kept, [k]: src[k] }).length > 490) continue;
    kept[k] = src[k];
  }
  return JSON.stringify(kept);
}

// Today in Cebu (UTC+8), as YYYY-MM-DD.
function manilaToday() {
  return new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
}

function reference() {
  const d = manilaToday().replace(/-/g, "").slice(2);
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).toUpperCase().padStart(6, "0").slice(-6);
  return `NEST-${d}-${rand}`;
}

async function checkout(request, env, url) {
  if (!env.XENDIT_SECRET_KEY) return json({ error: "Online payment isn't switched on yet. Message us to save a seat." }, 503);
  // Rate limit per visitor (wrangler.jsonc "ratelimits"), against bots trying stolen cards.
  if (env.CHECKOUT_LIMITER) {
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await env.CHECKOUT_LIMITER.limit({ key: ip });
    if (!success) return json({ error: "Too many tries. Please wait a minute and try again." }, 429);
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: "Please fill in the form again." }, 400); }
  if (body.website) return json({ error: "Please try again." }, 400); // honeypot field bots fill in
  if (env.TURNSTILE_SECRET && !(await turnstileOk(env, body["cf-turnstile-response"], request))) {
    return json({ error: "Please complete the security check and try again." }, 400);
  }
  const { errors, order } = validate(body, manilaToday());
  if (errors.length) return json({ error: errors.join(" ") }, 400);

  const ref = reference();
  const site = origin(url);
  const res = await fetch(`${XENDIT}/v2/invoices`, {
    method: "POST",
    headers: { Authorization: xenditAuth(env), "Content-Type": "application/json" },
    body: JSON.stringify({
      external_id: ref,
      amount: order.item.price,
      currency: "PHP",
      description: `Nest Workspaces ${order.item.name} (${order.item.detail}), first day ${order.date}`,
      invoice_duration: 86400,
      customer: Object.assign({ given_names: order.name, email: order.email }, e164(order.phone) ? { mobile_number: e164(order.phone) } : {}),
      customer_notification_preference: { invoice_paid: ["email"] },
      items: [{ name: order.item.name, quantity: 1, price: order.item.price, category: "Coworking pass" }],
      success_redirect_url: `${site}/pass-paid?ref=${ref}`,
      failure_redirect_url: `${site}/coworking?payment=cancelled#passes`,
      metadata: Object.assign({ pass: order.pass, first_day: order.date, name: order.name, phone: order.phone, email: order.email },
        Object.keys(order.source).length ? { source: sourceForMetadata(order.source) } : {}),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.invoice_url) {
    console.error("xendit invoice failed", res.status, JSON.stringify(data));
    return json({ error: "We couldn't start the payment. Please try again in a minute, or message us." }, 502);
  }
  return json({ ref, invoice_url: data.invoice_url });
}

async function turnstileOk(env, token, request) {
  if (!token) return false;
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", String(token).slice(0, 2048));
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) form.append("remoteip", ip);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}

async function findInvoice(env, ref) {
  const res = await fetch(`${XENDIT}/v2/invoices?external_id=${encodeURIComponent(ref)}`, {
    headers: { Authorization: xenditAuth(env) },
  });
  if (!res.ok) throw new Error(`xendit lookup ${res.status}`);
  const list = await res.json();
  return Array.isArray(list) ? list[0] : null;
}

async function order(url, env) {
  const ref = url.searchParams.get("ref") || "";
  if (!/^NEST-\d{6}-[0-9A-Z]{6}$/.test(ref) || !env.XENDIT_SECRET_KEY) return json({ error: "Order not found" }, 404);
  const inv = await findInvoice(env, ref);
  if (!inv) return json({ error: "Order not found" }, 404);
  const m = inv.metadata || {};
  const pass = PASSES[m.pass];
  // Only what the thank-you page shows: no email or phone, since anyone with the link can open it.
  return json({
    ref,
    status: inv.status === "SETTLED" ? "PAID" : inv.status,
    pass: pass ? pass.name : "",
    detail: pass ? pass.detail : "",
    first_day: m.first_day || "",
    first_name: (m.name || "").split(" ")[0],
    amount: inv.amount,
  });
}

function sameToken(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function webhook(request, env, ctx) {
  if (!env.XENDIT_WEBHOOK_TOKEN || !sameToken(request.headers.get("x-callback-token"), env.XENDIT_WEBHOOK_TOKEN)) {
    return json({ error: "Unauthorized" }, 401);
  }
  const event = await request.json().catch(() => null);
  if (!event || !event.id || !/^NEST-/.test(event.external_id || "")) return json({ ok: true, ignored: true });
  if (event.status !== "PAID" && event.status !== "SETTLED") return json({ ok: true, status: event.status });

  // Read the invoice back from Xendit rather than trusting the callback body.
  const res = await fetch(`${XENDIT}/v2/invoices/${encodeURIComponent(event.id)}`, { headers: { Authorization: xenditAuth(env) } });
  if (!res.ok) return json({ error: "Lookup failed" }, 502); // Xendit retries
  const inv = await res.json();
  if (inv.status !== "PAID" && inv.status !== "SETTLED") return json({ ok: true, status: inv.status });

  const sent = await sendToPos(env, inv);
  if (!sent) return json({ error: "POS unreachable" }, 502); // non-2xx makes Xendit retry
  return json({ ok: true });
}

function sourceOf(m) {
  try { return cleanSource(typeof m.source === "string" ? JSON.parse(m.source) : m.source); } catch { return {}; }
}

export function posPayload(inv) {
  const m = inv.metadata || {};
  const source = sourceOf(m);
  const sourceLine = source.summary || [source.utm_source, source.utm_medium, source.utm_campaign].filter(Boolean).join(" / ") ||
    (source.gclid ? "Google Ads" : source.fbclid ? "Meta (Facebook/Instagram)" : source.referrer || "");
  const pass = PASSES[m.pass] || { name: m.pass, detail: "" };
  const amount = "₱" + Number(inv.paid_amount || inv.amount).toLocaleString("en-PH");
  const method = [inv.payment_method, inv.payment_channel].filter(Boolean).join(" / ");
  return {
    // Fields the POS web intake already understands, so a paid order shows on the Leads tab today.
    name: m.name || inv.customer?.given_names || "",
    phone: m.phone || inv.customer?.mobile_number || "",
    email: m.email || inv.payer_email || inv.customer?.email || "",
    goal: "pass",
    recommendation: `PAID ONLINE · ${pass.name} · ${amount} · ${inv.external_id}`,
    date: m.first_day || "",
    time: "",
    message: [
      `Paid online through Xendit: ${pass.name} (${pass.detail})`,
      `Amount: ${amount}`,
      `Payment: ${method || "Xendit"}`,
      `First day: ${m.first_day || "not given"}`,
      `Order reference: ${inv.external_id}`,
      `Xendit invoice: ${inv.id}`,
      `Paid at: ${inv.paid_at || inv.updated || ""}`,
    ].concat(sourceLine ? [`Came from: ${sourceLine}`] : []).join("\n"),
    // Extra order fields for a POS endpoint that records sales.
    order: {
      ref: inv.external_id,
      xendit_invoice_id: inv.id,
      pass: m.pass,
      pass_name: pass.name,
      amount: Number(inv.paid_amount || inv.amount),
      currency: inv.currency || "PHP",
      payment_method: inv.payment_method || "",
      payment_channel: inv.payment_channel || "",
      paid_at: inv.paid_at || "",
      first_day: m.first_day || "",
      source,
    },
  };
}

async function sendToPos(env, inv) {
  const target = env.POS_ORDERS_URL || POS_INTAKE;
  const headers = { "Content-Type": "text/plain", Origin: SITE };
  if (env.POS_ORDERS_TOKEN) headers["X-Nest-Token"] = env.POS_ORDERS_TOKEN;
  try {
    const res = await fetch(target, { method: "POST", headers, body: JSON.stringify(posPayload(inv)) });
    if (!res.ok) console.error("pos rejected order", inv.external_id, res.status, await res.text().catch(() => ""));
    return res.ok;
  } catch (err) {
    console.error("pos unreachable", inv.external_id, err);
    return false;
  }
}
