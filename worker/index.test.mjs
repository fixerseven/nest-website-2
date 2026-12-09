// Run with: node --test worker/index.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { validate, posPayload } from "./index.js";

const env = { XENDIT_SECRET_KEY: "xnd_development_test", XENDIT_WEBHOOK_TOKEN: "tok123", ASSETS: { fetch: () => new Response("asset") } };
const future = new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10);
const today = new Date().toISOString().slice(0, 10);
const farOff = new Date(Date.now() + 90 * 86400e3).toISOString().slice(0, 10);
const good = { pass: "day", name: "Ana Cruz", email: "ana@example.com", phone: "0917 123 4567", date: future, agree: true };

function mockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return handler(String(url), init); };
  return calls;
}
const post = (path, body, headers = {}) => new Request("https://nestworkspaces.com" + path, { method: "POST", headers, body: JSON.stringify(body) });

test("validate rejects bad input and unknown passes", () => {
  assert.equal(validate(good, today).errors.length, 0);
  assert.ok(validate({ ...good, pass: "flexi7" }, today).errors.length);
  assert.ok(validate({ ...good, date: "2020-01-01" }, today).errors.length);
  assert.ok(validate({ ...good, agree: false }, today).errors.length);
  assert.ok(validate({ ...good, date: farOff }, today).errors.length); // over 60 days ahead
  assert.ok(validate({ ...good, phone: "abc" }, today).errors.length);
});

test("checkout charges the Worker's price, not the browser's", async () => {
  const calls = mockFetch(() => Response.json({ id: "inv_1", invoice_url: "https://checkout.xendit.co/web/inv_1" }));
  const res = await worker.fetch(post("/api/checkout", { ...good, pass: "week", amount: 1 }), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.invoice_url, "https://checkout.xendit.co/web/inv_1");
  const sent = JSON.parse(calls[0].init.body);
  assert.equal(calls[0].url, "https://api.xendit.co/v2/invoices");
  assert.equal(sent.amount, 1500);
  assert.equal(sent.currency, "PHP");
  assert.match(sent.external_id, /^NEST-\d{6}-[0-9A-Z]{6}$/);
  assert.equal(sent.success_redirect_url, "https://nestworkspaces.com/pass-paid?ref=" + sent.external_id);
  assert.equal(calls[0].init.headers.Authorization, "Basic " + btoa("xnd_development_test:"));
});

test("checkout says so when Xendit isn't set up", async () => {
  const res = await worker.fetch(post("/api/checkout", good), { ASSETS: env.ASSETS });
  assert.equal(res.status, 503);
});

test("closed days are refused", () => {
  assert.ok(validate({ ...good, date: future }, today, [future]).errors.join(" ").includes("closed"));
  assert.equal(validate({ ...good, date: future }, today, []).errors.length, 0);
});

test("Turnstile is required once its secret is set", async () => {
  const calls = mockFetch((url) => url.includes("turnstile") ? Response.json({ success: false }) : Response.json({ invoice_url: "x" }));
  const res = await worker.fetch(post("/api/checkout", { ...good, "cf-turnstile-response": "tok" }), { ...env, TURNSTILE_SECRET: "s" });
  assert.equal(res.status, 400);
  assert.equal(calls.length, 1);
});

test("paid orders go to the POS orders endpoint with the shared secret when set", async () => {
  const inv = { id: "inv_1", external_id: "NEST-261130-ABC123", status: "PAID", amount: 400, metadata: { pass: "day", first_day: future, name: "Ana", phone: "0917", email: "a@b.co" } };
  const calls = mockFetch((url) => url.includes("/v2/invoices/") ? Response.json(inv) : new Response("ok", { status: 201 }));
  const res = await worker.fetch(post("/api/xendit/webhook", { id: "inv_1", external_id: inv.external_id, status: "PAID" }, { "x-callback-token": "tok123" }),
    { ...env, POS_ORDERS_URL: "https://pos.example/api/intake/order", POS_ORDERS_TOKEN: "shh" });
  assert.equal(res.status, 200);
  assert.equal(calls[1].url, "https://pos.example/api/intake/order");
  assert.equal(calls[1].init.headers["X-Nest-Token"], "shh");
  assert.equal(JSON.parse(calls[1].init.body).order.first_day, future);
});

test("checkout is rate limited per visitor", async () => {
  mockFetch(() => { throw new Error("should not call Xendit"); });
  const limited = { ...env, CHECKOUT_LIMITER: { limit: async () => ({ success: false }) } };
  const res = await worker.fetch(post("/api/checkout", good), limited);
  assert.equal(res.status, 429);
});

test("webhook needs the callback token", async () => {
  mockFetch(() => { throw new Error("should not call out"); });
  const res = await worker.fetch(post("/api/xendit/webhook", { id: "inv_1", external_id: "NEST-1", status: "PAID" }, { "x-callback-token": "wrong" }), env);
  assert.equal(res.status, 401);
});

test("paid webhook re-reads the invoice and files the order in the POS", async () => {
  const inv = { id: "inv_1", external_id: "NEST-261130-ABC123", status: "PAID", amount: 400, paid_amount: 400, currency: "PHP",
    payment_method: "EWALLET", payment_channel: "GCASH", paid_at: "2026-11-30T12:00:00Z",
    metadata: { pass: "day", first_day: future, name: "Ana Cruz", phone: "09171234567", email: "ana@example.com" } };
  const calls = mockFetch((url) => url.includes("/v2/invoices/") ? Response.json(inv) : new Response("ok"));
  const res = await worker.fetch(post("/api/xendit/webhook", { id: "inv_1", external_id: inv.external_id, status: "PAID" }, { "x-callback-token": "tok123" }), env);
  assert.equal(res.status, 200);
  assert.equal(calls[1].url, "https://pos.nestworkspaces.com/api/intake/web");
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.goal, "pass");
  assert.match(body.recommendation, /PAID ONLINE · Day Pass · ₱400 · NEST-261130-ABC123/);
  assert.equal(body.order.payment_channel, "GCASH");
});

test("webhook asks Xendit to retry when the POS is down", async () => {
  const inv = { id: "inv_1", external_id: "NEST-261130-ABC123", status: "PAID", amount: 400, metadata: { pass: "day" } };
  mockFetch((url) => url.includes("/v2/invoices/") ? Response.json(inv) : new Response("down", { status: 503 }));
  const res = await worker.fetch(post("/api/xendit/webhook", { id: "inv_1", external_id: inv.external_id, status: "PAID" }, { "x-callback-token": "tok123" }), env);
  assert.equal(res.status, 502);
});

test("order lookup hides contact details", async () => {
  mockFetch(() => Response.json([{ status: "PAID", amount: 550, metadata: { pass: "owl", first_day: future, name: "Ana Cruz", email: "ana@example.com" } }]));
  const res = await worker.fetch(new Request("https://nestworkspaces.com/api/order?ref=NEST-261130-ABC123"), env);
  const o = await res.json();
  assert.equal(o.status, "PAID");
  assert.equal(o.first_name, "Ana");
  assert.equal(JSON.stringify(o).includes("example.com"), false);
});

test("other paths are the static site", async () => {
  const res = await worker.fetch(new Request("https://nestworkspaces.com/coworking"), env);
  assert.equal(await res.text(), "asset");
});

test("posPayload survives a missing pass", () => {
  assert.ok(posPayload({ id: "x", external_id: "NEST-1", amount: 1 }).message);
});

import { e164, cleanSource, sourceForMetadata } from "./index.js";

test("phones go to Xendit as E.164, odd formats are left off", () => {
  assert.equal(e164("0917 123 4567"), "+639171234567");
  assert.equal(e164("+63 917-123-4567"), "+639171234567");
  assert.equal(e164("639171234567"), "+639171234567");
  assert.equal(e164("9171234567"), "+639171234567");
  assert.equal(e164("+1 415 555 0100"), "+14155550100");
  assert.equal(e164("(032) 123 4567"), "");
});

test("attribution is cut down to known short fields and reaches the POS order", () => {
  const src = cleanSource({ utm_source: "facebook", utm_campaign: "dec-day-pass", evil: "x", fbclid: "a".repeat(500) });
  assert.deepEqual(Object.keys(src).sort(), ["fbclid", "utm_campaign", "utm_source"]);
  const shaped = cleanSource({ summary: "Meta ads · xmas (landed on /coworking)", channel: "Meta ads",
    first: { utm_source: "google", landing: "/" }, last: { utm_source: "facebook", utm_campaign: "xmas", fbclid: "abc", landing: "/coworking" } });
  assert.equal(shaped.utm_source, "facebook");
  assert.equal(shaped.landing, "/coworking");
  assert.equal(shaped.summary, "Meta ads · xmas (landed on /coworking)");
  assert.equal(posPayload({ id: "i", external_id: "NEST-261209-ABC124", amount: 400,
    metadata: { pass: "day", first_day: "2026-12-20", name: "A", phone: "0917", source: JSON.stringify(shaped) } }).message.split("\n").pop(),
    "Came from: Meta ads · xmas (landed on /coworking)");
  assert.equal(src.fbclid.length, 200);
  assert.deepEqual(cleanSource("nope"), {});
  const inv = { id: "inv_9", external_id: "NEST-261209-ABC123", status: "PAID", amount: 400,
    metadata: { pass: "day", first_day: "2026-12-20", name: "Ana", phone: "09171234567", email: "a@b.co", source: JSON.stringify(src) } };
  const p = posPayload(inv);
  assert.equal(p.order.source.utm_source, "facebook");
  assert.match(p.message, /Came from: facebook \/ dec-day-pass/);
  const bare = posPayload({ ...inv, metadata: { ...inv.metadata, source: undefined } });
  assert.deepEqual(bare.order.source, {});
  assert.doesNotMatch(bare.message, /Came from/);
});

test("attribution fits Xendit's 500-character metadata value", () => {
  const big = cleanSource({ utm_source: "s".repeat(200), utm_medium: "m".repeat(200), utm_campaign: "c".repeat(200), gclid: "g".repeat(300), fbclid: "f".repeat(300), referrer: "r".repeat(200) });
  const out = sourceForMetadata(big);
  assert.ok(out.length <= 500);
  assert.ok(JSON.parse(out).utm_source);
});
