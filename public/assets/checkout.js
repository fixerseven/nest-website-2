// Buy a pass online: the "Buy" buttons on coworking.html open the #buy dialog, which asks the
// Worker (/api/checkout, worker/index.js) for a Xendit payment page and sends the visitor there.
// Prices shown here are for display only; the Worker charges its own (worker/passes.js).
(function () {
  "use strict";
  var dialog = document.getElementById("buy");
  if (!dialog || typeof dialog.showModal !== "function") { document.documentElement.classList.add("no-checkout"); return; }
  var form = dialog.querySelector("form");
  var PRICES = { day: "₱400", owl: "₱550", week: "₱1,500" };
  var NAMES = { day: "Day Pass", owl: "Owl Pass", week: "Week Pass" };
  var select = form.querySelector('[name="pass"]');
  var dateInput = form.querySelector('[name="date"]');
  var status = form.querySelector(".form-status");
  var button = form.querySelector('button[type="submit"]');

  // Today in Cebu, so the earliest day matches what the Worker accepts.
  var cebu = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  dateInput.min = cebu;
  // Up to 60 days ahead, the same limit the Worker enforces.
  dateInput.max = new Date(Date.now() + 8 * 3600e3 + 60 * 86400e3).toISOString().slice(0, 10);

  function track(name, params) {
    try { if (window.fbq) window.fbq("track", name, params); } catch (e) {}
    var dl = (window.dataLayer = window.dataLayer || []);
    dl.push({ ecommerce: null }); // GA4: clear the previous ecommerce object first
    dl.push({ event: "begin_checkout", ecommerce: { currency: "PHP", value: params.value, items: [{ item_id: params.item_id, item_name: params.content_name, price: params.value, quantity: 1 }] } });
  }
  function show(key) {
    dialog.querySelector("[data-buy-title]").textContent = NAMES[key];
    dialog.querySelector("[data-buy-price]").textContent = PRICES[key];
  }
  function open(key) {
    select.value = NAMES[key] ? key : "day";
    show(select.value);
    if (!dateInput.value) dateInput.value = cebu;
    status.textContent = "";
    dialog.showModal();
  }
  document.querySelectorAll("[data-buy]").forEach(function (b) {
    b.addEventListener("click", function () { open(b.getAttribute("data-buy")); });
  });
  // Deep link from anywhere on the site (menu "Buy a pass", home, stories): coworking.html?buy=day opens checkout straight away.
  var deep = (location.search.match(/[?&]buy=(day|owl|week)\b/) || [])[1];
  if (deep) open(deep);
  select.addEventListener("change", function () { show(select.value); });
  dialog.querySelector("[data-close]").addEventListener("click", function () { dialog.close(); });
  dialog.addEventListener("click", function (e) { if (e.target === dialog) dialog.close(); });
  form.addEventListener("input", function (e) { if (e.target.setCustomValidity) e.target.setCustomValidity(""); });

  if (/[?&]payment=cancelled/.test(location.search)) {
    var note = document.querySelector("[data-online-note]");
    if (note) note.insertAdjacentHTML("beforebegin", '<p class="rates-note" role="status"><strong>Your payment didn\'t go through, so nothing was charged.</strong> You can try again, or message us to save a seat.</p>');
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    var val = function (n) { var el = form.querySelector('[name="' + n + '"]'); return el ? el.value.trim() : ""; };
    var name = form.querySelector('[name="name"]');
    name.setCustomValidity(val("name") && val("name").length < 2 ? "Please enter your name." : "");
    var phone = form.querySelector('[name="phone"]');
    var v = val("phone");
    phone.setCustomValidity(v && (/[^0-9+()\-.\s]/.test(v) || v.replace(/\D/g, "").length < 7) ? "Please enter a mobile number, like 0917 123 4567." : "");
    if (!form.reportValidity()) return;

    button.disabled = true;
    status.textContent = "Opening the secure payment page…";
    var pass = select.value;
    track("InitiateCheckout", { content_name: NAMES[pass], item_id: pass, currency: "PHP", value: Number(PRICES[pass].replace(/\D/g, "")) });
    fetch("/api/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pass: pass, date: val("date"), name: val("name"), email: val("email"), phone: val("phone"),
        source: (function () { try { return typeof window.nestSource === "function" ? window.nestSource() : null; } catch (e) { return null; } })(),
        website: val("website"), agree: form.querySelector('[name="agree"]').checked,
        "cf-turnstile-response": val("cf-turnstile-response")
      })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.invoice_url) throw new Error(data.error || "We couldn't start the payment.");
        window.location.href = data.invoice_url;
      });
    }).catch(function (err) {
      button.disabled = false;
      try { if (window.turnstile) window.turnstile.reset(); } catch (e) {}
      status.textContent = (err && err.message && !/fetch/i.test(err.message) ? err.message : "We couldn't reach the payment page.") +
        " You can also message us on Messenger or call (0945) 451 0789 to save a seat.";
    });
  });
})();
