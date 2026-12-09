// Thank-you page after a Xendit payment (pass-paid.html?ref=NEST-...). Asks the Worker for the
// order's status; Xendit can take a few seconds to confirm, so it checks again a few times.
(function () {
  "use strict";
  var box = document.querySelector("[data-paid]");
  if (!box) return;
  var ref = (location.search.match(/[?&]ref=([A-Z0-9-]+)/) || [])[1];
  var title = box.querySelector("[data-paid-title]");
  var lead = box.querySelector("[data-paid-lead]");
  var rows = box.querySelector("[data-paid-rows]");
  var note = box.querySelector("[data-paid-note]");
  var tries = 0;

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function day(iso) {
    var d = new Date(iso + "T00:00:00+08:00");
    return isNaN(d) ? iso : d.toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "Asia/Manila" });
  }
  function row(name, detail, amt) {
    return '<div class="rate"><span class="name">' + esc(name) + '</span><span class="detail">' + esc(detail) + '</span><span class="amt">' + esc(amt) + "</span></div>";
  }
  function fail(text) {
    title.textContent = "We're still confirming your payment.";
    lead.textContent = text;
  }
  function paid(o) {
    title.textContent = "You're all set" + (o.first_name ? ", " + o.first_name : "") + ".";
    lead.textContent = "Your " + o.pass + " is paid. See you on " + day(o.first_day) + ".";
    rows.innerHTML = row(o.pass, o.detail, "₱" + Number(o.amount).toLocaleString("en-PH"));
    var refBox = box.querySelector("[data-paid-ref]");
    if (refBox) { refBox.querySelector("[data-paid-ref-code]").textContent = o.ref; refBox.hidden = false; }
    rows.hidden = false;
    note.hidden = false;
    try {
      if (!sessionStorage.getItem("paid-" + o.ref)) {
        sessionStorage.setItem("paid-" + o.ref, "1");
        // eventID = the order reference, so a later server-side Conversions API event for the same order is deduplicated.
        if (window.fbq) window.fbq("track", "Purchase", { currency: "PHP", value: o.amount, content_name: o.pass }, { eventID: o.ref });
        var dl = (window.dataLayer = window.dataLayer || []);
        dl.push({ ecommerce: null });
        dl.push({ event: "purchase", ecommerce: { transaction_id: o.ref, currency: "PHP", value: o.amount, items: [{ item_name: o.pass, price: o.amount, quantity: 1 }] } });
      }
    } catch (e) {}
  }
  function check() {
    if (!ref) return fail("We couldn't find an order reference in this link. If you paid, your receipt email has the details.");
    fetch("/api/order?ref=" + encodeURIComponent(ref)).then(function (r) { return r.json(); }).then(function (o) {
      if (o.status === "PAID") return paid(o);
      if (o.status === "EXPIRED") { title.textContent = "This payment link expired."; lead.textContent = "Nothing was charged. You can buy a pass again from the Coworking page."; return; }
      if (++tries < 6) return setTimeout(check, 2500);
      fail("If you completed the payment, your receipt email is on its way and the front desk will see your order. Reference: " + ref + ".");
    }).catch(function () {
      if (++tries < 6) return setTimeout(check, 2500);
      fail("If you completed the payment, your receipt email is on its way. Reference: " + ref + ".");
    });
  }
  check();
})();
