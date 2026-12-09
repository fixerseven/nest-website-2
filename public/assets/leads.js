/* Lead attribution and conversion tracking for nestworkspaces.com.
   - Remembers where a visitor came from (ad click ids, utm_* tags, the referring site and the first page they
     landed on), so every lead sent to the POS says which ad, post or search brought it in.
     First touch is kept for 90 days; last touch is updated whenever a visit arrives from a campaign or another site.
   - Sends button clicks to the dataLayer as cta_click, so Tag Manager / GA4 can show which buttons start leads.
   Loaded on every page before site.js and fit.js, which read window.nestSource() when they send a lead. */
(function () {
  "use strict";
  var KEY = "nest-src";
  var DAYS = 90;
  var PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "gclid", "gbraid", "wbraid", "fbclid", "msclkid"];

  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function write(data) {
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }

  // A plain-words channel name for the Leads tab: "Google Ads", "Facebook / Instagram", "Google search"...
  function channel(t) {
    var src = (t.utm_source || "").toLowerCase();
    var med = (t.utm_medium || "").toLowerCase();
    var ref = (t.referrer || "").toLowerCase();
    if (t.gclid || t.gbraid || t.wbraid) return "Google Ads";
    if (t.msclkid) return "Bing Ads";
    if (/facebook|instagram|meta|^fb$|^ig$/.test(src)) return med && /cpc|paid|ads?$/.test(med) ? "Meta ads" : "Facebook / Instagram";
    if (t.fbclid) return "Facebook / Instagram";
    if (src) return src + (med ? " / " + med : "");
    if (/google\./.test(ref)) return /maps|business\.google|g\.page/.test(ref) ? "Google Maps" : "Google search";
    if (/bing\.|duckduckgo|yahoo\.|ecosia|brave/.test(ref)) return "Other search";
    if (/chatgpt|openai|perplexity|claude\.ai|gemini|copilot/.test(ref)) return "AI assistant";
    if (/facebook|instagram|fb\.|messenger|threads/.test(ref)) return "Facebook / Instagram";
    if (/tiktok/.test(ref)) return "TikTok";
    if (ref) return ref.replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
    return "Direct";
  }

  var now = Date.now();
  var data = read();
  if (data.first && now - data.first.at > DAYS * 864e5) data = {};

  var touch = { at: now, landing: location.pathname };
  var tagged = false;
  try {
    var q = new URLSearchParams(location.search);
    PARAMS.forEach(function (p) { var v = q.get(p); if (v) { touch[p] = v.slice(0, 120); tagged = true; } });
  } catch (e) {}
  var ref = document.referrer || "";
  var external = ref && ref.indexOf(location.origin) !== 0;
  if (external) touch.referrer = ref.slice(0, 200);
  touch.channel = channel(touch);

  if (!data.first) data.first = touch;
  if (!data.last || tagged || external) data.last = touch;
  write(data);

  // What site.js and fit.js send with a lead: a one-line summary plus the raw fields.
  window.nestSource = function () {
    var d = read();
    var f = d.first || touch, l = d.last || touch;
    var line = function (t) {
      return t.channel + (t.utm_campaign ? " · " + t.utm_campaign : "") + " (landed on " + t.landing + ")";
    };
    return {
      summary: f === l || (f.at === l.at) ? line(f) : "First: " + line(f) + ". Latest: " + line(l),
      channel: l.channel,
      first: f,
      last: l
    };
  };

  // Lead and contact events for Meta and GA4 (through Tag Manager), shared by site.js and fit.js.
  // Lead -> generate_lead, Contact -> contact. value/currency let GA4 and Meta weigh leads by what they're worth.
  window.nestTrack = function (name, params) {
    params = params || {};
    var src = window.nestSource();
    try { if (window.fbq) window.fbq("track", name, params); } catch (e) {}
    var push = { event: { Lead: "generate_lead", Contact: "contact" }[name] || name, lead_channel: src.channel };
    if (name === "Lead") {
      push.form = params.content_name;
      if (params.value) { push.value = params.value; push.currency = "PHP"; }
    } else if (name === "Contact") {
      push.method = params.content_name;
    } else {
      for (var k in params) push[k] = params[k];
    }
    (window.dataLayer = window.dataLayer || []).push(push);
  };

  // Which buttons people press on the way to a lead.
  document.addEventListener("click", function (event) {
    var a = event.target.closest && event.target.closest("a.btn, a.text-link, [data-cta]");
    if (!a) return;
    (window.dataLayer = window.dataLayer || []).push({
      event: "cta_click",
      cta_id: a.getAttribute("data-cta") || "",
      cta_text: (a.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
      cta_href: a.getAttribute("href") || ""
    });
  });
})();
