// Run with: node --test worker/
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import worker from "./index.js";
import { parseUsers, verifyAccess, resetCertCache, joinOrders, totals, toCsv, dayBound, vatSplit, refundableWithoutOverride } from "./office.js";

const cebuDay = (days) => new Date(Date.now() + 8 * 3600e3 + days * 86400e3).toISOString().slice(0, 10);

const TEAM = "nestteam";
const AUD = "aud123";
const env = {
  XENDIT_SECRET_KEY: "xnd_development_test",
  OFFICE_ACCESS_TEAM: TEAM,
  OFFICE_ACCESS_AUD: AUD,
  OFFICE_USERS: "owner:boss@example.com, accounting:books@example.com",
  ASSETS: { fetch: () => new Response("asset") },
};

// A signing key standing in for Cloudflare Access.
const { privateKey, publicKey } = await crypto.subtle.generateKey(
  { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid: "k1", alg: "RS256" };
const b64url = (buf) => Buffer.from(buf).toString("base64url");
async function token(claims, kid = "k1") {
  const head = b64url(JSON.stringify({ alg: "RS256", kid }));
  const body = b64url(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}.cloudflareaccess.com`, exp: Math.floor(Date.now() / 1000) + 600, ...claims }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(head + "." + body));
  return head + "." + body + "." + b64url(sig);
}

let calls;
function mockFetch(handler) {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    calls.push({ url, init });
    if (url.endsWith("/cdn-cgi/access/certs")) return Response.json({ keys: [jwk] });
    return handler(url, init);
  };
}
beforeEach(() => resetCertCache());

const get = async (path, email, extra = {}) => new Request("https://nestworkspaces.com" + path, {
  ...extra,
  headers: { ...(email ? { "Cf-Access-Jwt-Assertion": await token({ email }) } : {}), ...(extra.headers || {}) },
});

const INV = {
  id: "6750a1b2c3d4e5f6a7b8c9d0", external_id: "NEST-261201-ABC123", status: "PAID", amount: 400, paid_amount: 400,
  created: "2026-12-01T01:00:00.000Z", paid_at: "2026-12-01T01:05:00.000Z", payment_method: "EWALLET", payment_channel: "GCASH",
  metadata: { pass: "day", name: "Ana Cruz", email: "ana@example.com", phone: "0917", first_day: cebuDay(3) },
};
const TX = { id: "txn_1", type: "PAYMENT", reference_id: "NEST-261201-ABC123", product_id: "py_1", amount: 400, net_amount: 386.56,
  fee: { xendit_fee: 12, value_added_tax: 1.44 }, settlement_status: "PENDING", estimated_settlement_time: "2026-12-02T00:00:00Z" };

test("roles come from OFFICE_USERS and ignore junk", () => {
  assert.deepEqual(parseUsers("owner:A@x.com; accounting:b@y.com, admin:c@z.com, owner:nope"), { "a@x.com": "owner", "b@y.com": "accounting" });
});

test("Access token: good one passes, tampered, expired, wrong audience or unknown key fail", async () => {
  mockFetch(() => new Response("", { status: 404 }));
  assert.equal(await verifyAccess(await token({ email: "Boss@Example.com" }), env), "boss@example.com");
  const t = await token({ email: "boss@example.com" });
  const [h, , s] = t.split(".");
  const forged = h + "." + b64url(JSON.stringify({ aud: [AUD], iss: `https://${TEAM}.cloudflareaccess.com`, exp: 9e9, email: "boss@example.com" })) + "." + s;
  assert.equal(await verifyAccess(forged, env), null);
  assert.equal(await verifyAccess(await token({ email: "boss@example.com", exp: 1 }), env), null);
  assert.equal(await verifyAccess(await token({ email: "boss@example.com", aud: ["other"] }), env), null);
  assert.equal(await verifyAccess(await token({ email: "boss@example.com" }, "k2"), env), null);
  assert.equal(await verifyAccess(await token({ email: "boss@example.com" }), { ...env, OFFICE_ACCESS_AUD: "" }), null);
});

test("/office is closed to strangers, people not on the list, and when Access isn't set up", async () => {
  mockFetch(() => Response.json([]));
  assert.equal((await worker.fetch(await get("/office"), env)).status, 403);
  assert.equal((await worker.fetch(await get("/office", "someone@example.com"), env)).status, 403);
  assert.equal((await worker.fetch(await get("/office/api/orders", "boss@example.com"), { ...env, OFFICE_ACCESS_TEAM: "" })).status, 403);
  // No Xendit call was made for any of them.
  assert.ok(calls.every((c) => !c.url.includes("api.xendit.co")));
  const ok = await worker.fetch(await get("/office", "boss@example.com"), env);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("X-Robots-Tag"), "noindex, nofollow");
  assert.match(await ok.text(), /Nest back office/);
});

test("orders join Xendit fees and settlement on the order ref, and skip non-website invoices", async () => {
  mockFetch((url) => {
    if (url.includes("/v2/invoices")) return Response.json([INV, { ...INV, id: "x", external_id: "POS-1" }]);
    if (url.includes("/transactions")) return Response.json({ data: [TX], has_more: false });
    return new Response("", { status: 404 });
  });
  const res = await worker.fetch(await get("/office/api/orders?from=2026-12-01&to=2026-12-01", "books@example.com"), env);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.rows.length, 1);
  assert.equal(data.rows[0].pass, "Day Pass");
  assert.equal(data.rows[0].net, 386.56);
  assert.equal(data.totals.gross, 400);
  assert.equal(data.totals.fees, 13.44);
  const inv = calls.find((c) => c.url.includes("/v2/invoices"));
  assert.match(inv.url, /created_after=2026-11-30T16%3A00%3A00.000Z/); // Cebu midnight
});

test("refunds net out of totals", () => {
  const rows = joinOrders([INV], [TX, { type: "REFUND", reference_id: INV.external_id, amount: -100, status: "SUCCESS" }]);
  assert.equal(rows[0].refunded, 100);
  assert.equal(totals(rows).net, 286.56);
});

test("accounting can export a CSV but can't refund", async () => {
  mockFetch((url) => {
    if (url.includes("/v2/invoices")) return Response.json([{ ...INV, metadata: { ...INV.metadata, name: "=HYPERLINK(\"x\")" } }]);
    if (url.includes("/transactions")) return Response.json({ data: [TX], has_more: false });
    return new Response("", { status: 500 });
  });
  const csv = await worker.fetch(await get("/office/api/export.csv?from=2026-12-01&to=2026-12-01", "books@example.com"), env);
  assert.equal(csv.status, 200);
  const bytes = new Uint8Array(await csv.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]); // BOM, so Excel reads ₱ and ñ
  const text = new TextDecoder().decode(bytes);
  assert.match(text, /^Paid \(Cebu time\),Order ref/);
  assert.match(text, /2026-12-01 09:05,NEST-261201-ABC123/);
  assert.match(text, /"'=HYPERLINK\(""x""\)"/); // formula defused
  const r = await worker.fetch(await get("/office/api/refund", "books@example.com", { method: "POST", headers: { Origin: "https://nestworkspaces.com", "Content-Type": "application/json" }, body: JSON.stringify({ invoice_id: INV.id, amount: 400 }) }), env);
  assert.equal(r.status, 403);
  assert.ok(!calls.some((c) => c.url.endsWith("/refunds")));
});

test("owner refund: checks the invoice, caps the amount, needs same origin", async () => {
  mockFetch((url, init) => {
    if (url.endsWith(`/v2/invoices/${INV.id}`)) return Response.json(INV);
    if (url.endsWith("/refunds")) return Response.json({ id: "rfd_1", status: "PENDING" });
    return new Response("", { status: 404 });
  });
  const body = (b) => ({ method: "POST", headers: { Origin: "https://nestworkspaces.com", "Content-Type": "application/json" }, body: JSON.stringify(b) });
  assert.equal((await worker.fetch(await get("/office/api/refund", "boss@example.com", { ...body({ invoice_id: INV.id, amount: 400 }), headers: { Origin: "https://evil.example" } }), env)).status, 403);
  assert.equal((await worker.fetch(await get("/office/api/refund", "boss@example.com", body({ invoice_id: INV.id, amount: 401 })), env)).status, 400);
  const ok = await worker.fetch(await get("/office/api/refund", "boss@example.com", body({ invoice_id: INV.id, amount: 150, reason: "CANCELLATION" })), env);
  assert.equal(ok.status, 200);
  const sent = calls.find((c) => c.url.endsWith("/refunds"));
  const payload = JSON.parse(sent.init.body);
  assert.equal(payload.amount, 150);
  assert.equal(payload.invoice_id, INV.id);
  assert.equal(payload.metadata.by, "boss@example.com");
  assert.ok(sent.init.headers["Idempotency-key"]);
});

test("Cebu day bounds", () => {
  assert.equal(dayBound("2026-12-01"), "2026-11-30T16:00:00.000Z");
  assert.equal(dayBound("2026-12-01", true), "2026-12-01T15:59:59.999Z");
  assert.equal(dayBound("12/01/2026"), null);
});

test("CSV escapes commas and quotes", () => {
  const rows = joinOrders([{ ...INV, metadata: { ...INV.metadata, name: 'Cruz, "Ana"' } }], []);
  assert.match(toCsv(rows), /"Cruz, ""Ana"""/);
});

test("VAT: prices include 12%, split for the books", () => {
  assert.deepEqual(vatSplit(400), { vatable: 357.14, output_vat: 42.86 });
  assert.deepEqual(vatSplit(1500), { vatable: 1339.29, output_vat: 160.71 });
  const rows = joinOrders([INV], [TX]);
  assert.equal(totals(rows).output_vat, 42.86);
  assert.match(toCsv(rows), /400\.00,357\.14,42\.86/);
});

test("refund before the first day is fine; from the first day it needs an override and a note", async () => {
  assert.equal(refundableWithoutOverride(cebuDay(1)), true);
  assert.equal(refundableWithoutOverride(cebuDay(0)), false);
  assert.equal(refundableWithoutOverride(""), false);
  const started = { ...INV, metadata: { ...INV.metadata, first_day: cebuDay(0) } };
  mockFetch((url) => {
    if (url.endsWith(`/v2/invoices/${INV.id}`)) return Response.json(started);
    if (url.endsWith("/refunds")) return Response.json({ id: "rfd_2", status: "PENDING" });
    return new Response("", { status: 404 });
  });
  const send = async (b) => worker.fetch(await get("/office/api/refund", "boss@example.com", { method: "POST", headers: { Origin: "https://nestworkspaces.com", "Content-Type": "application/json" }, body: JSON.stringify({ invoice_id: INV.id, amount: 400, ...b }) }), env);
  assert.equal((await send({})).status, 409);
  assert.equal((await send({ override: true, note: "" })).status, 400);
  assert.ok(!calls.some((c) => c.url.endsWith("/refunds")));
  assert.equal((await send({ override: true, note: "Aircon broke, guest left" })).status, 200);
  const payload = JSON.parse(calls.find((c) => c.url.endsWith("/refunds")).init.body);
  assert.equal(payload.metadata.override, "yes");
});
