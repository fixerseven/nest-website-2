// The /office page (owner and accounting only). Served by worker/office.js after the sign-in check,
// so it is never in public/ and never in the sitemap.
export const OFFICE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Nest back office</title>
<style>
:root{--bg:#FFFCF7;--tint:#F7F1E6;--ink:#082B32;--ink-2:#4D5D60;--orange:#EC622B;--orange-ink:#9C3A10;--lime:#A2CC2E;--line:#E6DED0;--card:#fff;--bad:#B3261E}
@media (prefers-color-scheme:dark){:root{--bg:#06191D;--tint:#0C252A;--ink:#FFF4DF;--ink-2:#B9D3D2;--line:#1E3A40;--card:#0A2227;--orange-ink:#F39A73;--bad:#FF8A80}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 Poppins,"Segoe UI","Helvetica Neue",Arial,sans-serif}
header{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;padding:16px clamp(16px,3vw,32px);border-bottom:1px solid var(--line)}
h1{font:600 20px/1.2 "Roboto Serif",Georgia,serif;margin:0}
h2{font:600 17px/1.2 "Roboto Serif",Georgia,serif;margin:28px 0 10px}
main{padding:0 clamp(16px,3vw,32px) 48px;max-width:1280px;margin:0 auto}
.who{font-size:13px;color:var(--ink-2)}
.bar{display:flex;flex-wrap:wrap;gap:10px;align-items:end;margin:20px 0}
label{display:grid;gap:4px;font-size:12px;color:var(--ink-2)}
input,select,textarea{font:inherit;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:7px 10px}
button,.btn{font:inherit;font-weight:600;border:0;border-radius:999px;padding:8px 16px;background:var(--ink);color:var(--bg);cursor:pointer;text-decoration:none;display:inline-block}
button.ghost,.btn.ghost{background:transparent;color:var(--ink);border:1px solid var(--line)}
button.warn{background:var(--orange)}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}
.tile b{display:block;font:600 22px/1.2 "Roboto Serif",Georgia,serif;font-variant-numeric:tabular-nums}
.tile span{font-size:12px;color:var(--ink-2)}
.wrap{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:8px 10px;border-bottom:1px solid var(--line);text-align:left;white-space:nowrap}
th{font-weight:600;color:var(--ink-2);background:var(--tint);position:sticky;top:0}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums}
tr:last-child td{border-bottom:0}
tr.row{cursor:pointer}tr.row:hover td{background:var(--tint)}
.pill{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;background:var(--tint)}
.pill.PAID{background:var(--lime);color:#082B32}.pill.EXPIRED{opacity:.6}
.note{font-size:13px;color:var(--ink-2)}
.err{color:var(--bad);font-weight:600}
dialog{border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);max-width:520px;width:calc(100% - 32px)}
dialog dl{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:14px}dialog dt{color:var(--ink-2)}dialog dd{margin:0}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:16px}
</style>
</head>
<body>
<header>
  <h1>Nest back office</h1>
  <div class="who" id="who">Checking who you are…</div>
</header>
<main>
  <div class="bar">
    <label>From <input type="date" id="from"></label>
    <label>To <input type="date" id="to"></label>
    <label>Show <select id="status"><option value="PAID">Paid</option><option value="">All</option><option value="PENDING">Waiting for payment</option><option value="EXPIRED">Expired</option></select></label>
    <button id="load">Show</button>
    <a class="btn ghost" id="csv" href="#">Download for accounting (CSV)</a>
  </div>
  <p id="msg" class="note"></p>

  <div class="tiles" id="tiles"></div>

  <h2>Online orders</h2>
  <p class="note">Website pass sales only. Desk sales, members and check-ins stay in Nest POS; match a row to its POS sale by the order ref.</p>
  <div class="wrap"><table>
    <thead><tr><th>Paid (Cebu)</th><th>Order ref</th><th>Customer</th><th>Pass</th><th>First day</th><th>Status</th><th class="n">Gross</th><th class="n">Fee + VAT</th><th class="n">Net</th><th class="n">Refunded</th><th>Method</th><th>Settlement</th></tr></thead>
    <tbody id="rows"><tr><td colspan="12" class="note">Loading…</td></tr></tbody>
  </table></div>

  <h2>Xendit balance</h2>
  <div class="tiles" id="balance"><div class="tile"><span>Loading…</span></div></div>
  <p class="note">Cash is money you can withdraw to the bank. Holding is paid but not yet settled by Xendit.</p>
</main>

<dialog id="detail"><form method="dialog" id="detailForm"></form></dialog>

<script>
const $ = (id) => document.getElementById(id);
const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cebu = (iso) => iso ? new Date(Date.parse(iso) + 8 * 3600e3).toISOString().replace("T", " ").slice(0, 16) : "";
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let me = null, rows = [];

const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
$("from").value = today.slice(0, 8) + "01";
$("to").value = today;

async function api(path, init) {
  const res = await fetch(path, { credentials: "same-origin", ...init });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || ("Error " + res.status));
  return data;
}

function csvLink() {
  $("csv").href = "/office/api/export.csv?from=" + $("from").value + "&to=" + $("to").value;
  $("csv").hidden = !(me && me.can.export);
}

async function load() {
  $("msg").textContent = "";
  $("rows").innerHTML = '<tr><td colspan="12" class="note">Loading…</td></tr>';
  csvLink();
  try {
    const data = await api("/office/api/orders?from=" + $("from").value + "&to=" + $("to").value);
    rows = data.rows;
    const t = data.totals;
    $("tiles").innerHTML = [
      ["Paid orders", t.orders],
      ["Gross sales (incl. VAT)", peso(t.gross)],
      ["Output VAT 12%", peso(t.output_vat)],
      ["Xendit fees (incl. VAT)", peso(t.fees)],
      ["Refunded", peso(t.refunded)],
      ["Net to Nest", peso(t.net)],
      ["Not yet settled", peso(t.unsettled)],
    ].map(([k, v]) => '<div class="tile"><b>' + esc(v) + "</b><span>" + esc(k) + "</span></div>").join("");
    if (!data.fees_known) $("msg").textContent = "Fees and settlements couldn't be read from Xendit just now, so net figures are estimates.";
    draw();
  } catch (e) {
    $("rows").innerHTML = '<tr><td colspan="12" class="err">' + esc(e.message) + "</td></tr>";
  }
}

function draw() {
  const want = $("status").value;
  const list = rows.filter((r) => !want || r.status === want);
  $("rows").innerHTML = list.length ? list.map((r, i) =>
    '<tr class="row" data-i="' + rows.indexOf(r) + '"><td>' + esc(cebu(r.paid_at)) + "</td><td>" + esc(r.ref) + "</td><td>" + esc(r.name) +
    "</td><td>" + esc(r.pass) + "</td><td>" + esc(r.first_day) + '</td><td><span class="pill ' + esc(r.status) + '">' + esc(r.status) +
    '</span></td><td class="n">' + peso(r.gross) + '</td><td class="n">' + peso(r.xendit_fee + r.fee_vat) + '</td><td class="n">' + peso(r.net) +
    '</td><td class="n">' + (r.refunded ? peso(r.refunded) : "") + "</td><td>" + esc(r.method) + "</td><td>" + esc(r.settlement) + "</td></tr>").join("")
    : '<tr><td colspan="12" class="note">No orders in these dates.</td></tr>';
}

$("rows").addEventListener("click", (e) => {
  const tr = e.target.closest("tr.row");
  if (tr) openDetail(rows[Number(tr.dataset.i)]);
});

function openDetail(r) {
  const canRefund = me && me.can.refund && r.status === "PAID" && r.refunded < r.gross;
  $("detailForm").innerHTML =
    "<h2>" + esc(r.ref) + "</h2><dl>" +
    [["Customer", r.name], ["Email", r.email], ["Phone", r.phone], ["Pass", r.pass], ["First day", r.first_day], ["Status", r.status],
     ["Paid", cebu(r.paid_at)], ["Gross", peso(r.gross)], ["VATable / VAT", peso(r.vatable) + " / " + peso(r.output_vat)], ["Xendit fee", peso(r.xendit_fee)], ["VAT on fee", peso(r.fee_vat)], ["Net", peso(r.net)],
     ["Refunded", peso(r.refunded)], ["Method", r.method], ["Settlement", r.settlement + (r.settles_on ? " (" + cebu(r.settles_on).slice(0, 10) + ")" : "")],
     ["Xendit invoice", r.invoice_id]].map(([k, v]) => "<dt>" + k + "</dt><dd>" + esc(v) + "</dd>").join("") + "</dl>" +
    (canRefund ? '<h2>Refund</h2><div class="bar" style="margin:0"><label>Amount <input id="ramt" type="number" min="1" step="0.01" max="' + (r.gross - r.refunded) + '" value="' + (r.gross - r.refunded) + '"></label>' +
      '<label>Reason <select id="rwhy"><option value="REQUESTED_BY_CUSTOMER">Customer asked</option><option value="CANCELLATION">Cancelled</option><option value="DUPLICATE">Paid twice</option><option value="OTHERS">Other</option></select></label>' +
      '<label style="flex:1">Note <input id="rnote" maxlength="200" placeholder="Why, for the books"></label></div>' +
      (r.first_day && today < r.first_day ? '<p class="note">Before the first day, so refundable under the pass terms.</p>' :
        '<p class="note err">The first day has started, so the pass may have been used. Refunding needs an override and a note.</p><label style="display:flex;gap:8px;align-items:center;font-size:14px;color:var(--ink)"><input type="checkbox" id="rover"> Override: refund anyway</label>') +
      '<p class="note">Cancel or remove the pass in Nest POS too, so it can\\'t be used after the refund. Some payment methods (bank transfer, over the counter) can\\'t be refunded through Xendit.</p>' : "") +
    '<p id="rmsg"></p><div class="actions">' + (canRefund ? '<button type="button" class="warn" id="rgo">Refund</button>' : "") + '<button class="ghost">Close</button></div>';
  if (canRefund) $("rgo").onclick = () => doRefund(r);
  $("detail").showModal();
}

async function doRefund(r) {
  const amount = Number($("ramt").value);
  if (!(amount > 0)) return;
  if (!confirm("Refund " + peso(amount) + " to " + r.name + " for " + r.ref + "? This sends money back and can't be undone.")) return;
  $("rgo").disabled = true;
  $("rmsg").textContent = "Sending to Xendit…";
  try {
    const out = await api("/office/api/refund", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoice_id: r.invoice_id, amount, reason: $("rwhy").value, note: $("rnote").value, override: Boolean($("rover") && $("rover").checked), attempt: Date.now() }) });
    $("rmsg").textContent = "Refund " + out.status.toLowerCase() + ". It shows here once Xendit finishes it.";
  } catch (e) {
    $("rmsg").innerHTML = '<span class="err">' + esc(e.message) + "</span>";
    $("rgo").disabled = false;
  }
}

async function loadBalance() {
  try {
    const b = await api("/office/api/balance");
    $("balance").innerHTML = [["Cash", b.cash], ["Holding", b.holding]].map(([k, v]) =>
      '<div class="tile"><b>' + (v == null ? "n/a" : peso(v)) + "</b><span>" + k + "</span></div>").join("");
  } catch (e) { $("balance").innerHTML = '<div class="tile"><span class="err">' + esc(e.message) + "</span></div>"; }
}

$("load").onclick = load;
$("status").onchange = draw;
$("from").onchange = $("to").onchange = csvLink;

(async () => {
  try {
    me = await api("/office/api/me");
    $("who").textContent = me.email + " · " + (me.role === "owner" ? "Owner" : "Accounting");
    if (!me.xendit) { $("msg").textContent = "The Xendit key isn't set on the Worker yet, so there's nothing to show."; return; }
    load(); loadBalance();
  } catch (e) { $("who").textContent = e.message; }
})();
</script>
</body>
</html>`;
