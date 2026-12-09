// Nest Workspaces site script.
// Motion (smooth scroll, reveals, parallax), the full-screen menu, the live "Open now" line,
// and inquiry forms that compose an email to hello@nestworkspaces.com.
(function () {
  var TO = "hello@nestworkspaces.com";
  var root = document.documentElement;
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var lenis = null;

  // ---------- Smooth scroll ----------
  if (!reduce && typeof window.Lenis === "function") {
    lenis = new window.Lenis({ lerp: 0.1, wheelMultiplier: 1 });
  }

  // Scroll to an element, leaving room for the sticky top bar and "On this page" bar.
  function scrollToEl(el) {
    var bar = document.querySelector(".subnav");
    var top = document.querySelector("[data-topbar]");
    // Also leave room for the top bar, which shows on wide screens and on any scroll up.
    // On phones the top bar hides while scrolling down, so only count it when going up.
    var phoneDown = window.matchMedia("(max-width: 899px)").matches && el.getBoundingClientRect().top > 0;
    var offset = (bar ? -bar.offsetHeight : 0) - (top && !phoneDown ? top.offsetHeight : 0) - 8;
    if (lenis) {
      lenis.scrollTo(el, { offset: offset, duration: 1.4 });
    } else {
      var top = el.getBoundingClientRect().top + window.pageYOffset + offset;
      window.scrollTo({ top: top, behavior: reduce ? "auto" : "smooth" });
    }
  }
  function samePageTarget(a) {
    if (!a.hash || a.classList.contains("skip")) return null;
    if (a.pathname !== location.pathname || a.search !== location.search) return null;
    try { return document.querySelector(decodeURIComponent(a.hash)); } catch (e) { return null; }
  }
  document.addEventListener("click", function (event) {
    var a = event.target.closest && event.target.closest("a[href*='#']");
    if (!a || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey) return;
    var target = samePageTarget(a);
    if (!target) return;
    event.preventDefault();
    // Closing the menu restarts smooth scroll; do that first or the jump is ignored.
    if (menu && menu.open) { closeMenu(false); if (lenis) lenis.start(); }
    scrollToEl(target);
    if (history.pushState) history.pushState(null, "", a.hash);
  });

  // ---------- Menu ----------
  // A <dialog> opened from the "Menu" button. It slides in from the left and slides back out
  // on Close or Escape.
  var menu = document.getElementById("site-menu");
  function closeMenu(animate) {
    if (!menu || !menu.open) return;
    if (!animate || reduce) { menu.classList.remove("closing"); menu.close(); return; }
    if (menu.classList.contains("closing")) return;
    menu.classList.add("closing");
    var done = function () { menu.removeEventListener("animationend", onEnd); menu.classList.remove("closing"); if (menu.open) menu.close(); };
    var onEnd = function (e) { if (e.target === menu) done(); };
    menu.addEventListener("animationend", onEnd);
    setTimeout(done, 800);
  }
  if (menu && typeof menu.showModal === "function") {
    // On a page with an "On this page" bar, list its sections under the current page in the menu.
    var pageNav = document.querySelector(".subnav");
    var here = menu.querySelector('.menu-nav a[aria-current="page"]');
    if (pageNav && here) {
      var list = document.createElement("ul");
      list.className = "menu-here";
      list.setAttribute("aria-label", "On this page");
      pageNav.querySelectorAll("a").forEach(function (a) {
        var li = document.createElement("li");
        li.appendChild(a.cloneNode(true)).removeAttribute("aria-current");
        list.appendChild(li);
      });
      here.parentNode.appendChild(list);
    }
    menu.querySelectorAll(".menu-nav > ul > li").forEach(function (li, i) { li.style.setProperty("--i", i); });
    document.querySelectorAll("[data-menu-open]").forEach(function (btn) {
      btn.setAttribute("aria-expanded", "false");
      btn.addEventListener("click", function () {
        menu.classList.remove("closing");
        menu.showModal();
        btn.setAttribute("aria-expanded", "true");
        if (lenis) lenis.stop();
      });
    });
    menu.querySelectorAll("[data-menu-close]").forEach(function (btn) {
      btn.addEventListener("click", function () { closeMenu(true); });
    });
    menu.addEventListener("cancel", function (event) { event.preventDefault(); closeMenu(true); });
    menu.addEventListener("close", function () {
      menu.classList.remove("closing");
      if (lenis) lenis.start();
      document.querySelectorAll("[data-menu-open]").forEach(function (b) { b.setAttribute("aria-expanded", "false"); });
    });
  }

  // ---------- Top bar and phone action bar ----------
  // The top bar turns solid after the first few pixels of scroll. On phones it slides away while
  // reading down and returns on any scroll up. --hdr-h tells the sticky "On this page" bar where
  // to sit. The phone bar (Book a tour / Message us) shows once the hero is passed, and steps
  // aside for the footer and while typing in a form.
  (function () {
    var bar = document.querySelector("[data-topbar]");
    if (!bar) return;
    var ctaBar = document.querySelector("[data-cta-bar]");
    var footer = document.querySelector(".site-footer");
    var lastY = window.pageYOffset, hidden = false, footerIn = false, typing = false, ticking = false;
    var phone = window.matchMedia("(max-width: 899px)");
    // Booking forms on the page: the bar steps aside while one is on screen, so it never sits on
    // top of a Send button or repeats the form's own action.
    var formsIn = 0;
    if (ctaBar && "IntersectionObserver" in window) {
      if (footer) new IntersectionObserver(function (e) { footerIn = e[0].isIntersecting; update(); }).observe(footer);
      var formWatch = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting !== !!e.target._in) { formsIn += e.isIntersecting ? 1 : -1; e.target._in = e.isIntersecting; }
        });
        update();
      });
      document.querySelectorAll("main form, main .form-wrap").forEach(function (f) { formWatch.observe(f); });
    }
    document.addEventListener("focusin", function (e) { if (e.target.matches("input, textarea, select")) { typing = true; update(); } });
    document.addEventListener("focusout", function () { typing = false; update(); });
    function update() {
      ticking = false;
      if (menu && menu.open) return;
      var y = Math.max(0, window.pageYOffset), dy = y - lastY;
      bar.classList.toggle("is-solid", y > 24);
      if (!phone.matches || y < 160) hidden = false;
      else if (dy > 6) hidden = true;
      else if (dy < -6) hidden = false;
      if (Math.abs(dy) > 6 || y < 160) lastY = y;
      bar.classList.toggle("is-hidden", hidden);
      var stuck = bar.classList.contains("on-photo") ? y > 24 : true;
      root.style.setProperty("--hdr-h", hidden || !stuck ? "0px" : bar.offsetHeight + "px");
      // On phones the bottom bar makes way while the top bar is back (scrolling up), so no more
      // than two bars are ever on screen: top bar + "On this page", or "On this page" + bottom bar.
      var headerBack = phone.matches && !hidden && y > 160;
      if (ctaBar) root.classList.toggle("cta-on", y > window.innerHeight * 0.6 && !footerIn && !typing && formsIn === 0 && !headerBack);
    }
    window.addEventListener("scroll", function () { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("load", update);
    bar.addEventListener("transitionend", update);
    update();

    // "On this page" bar: mark the section in view and keep its link visible in the bar.
    var sub = document.querySelector(".subnav");
    if (sub && "IntersectionObserver" in window) {
      var links = Array.prototype.slice.call(sub.querySelectorAll('a[href^="#"]'));
      var spy = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          links.forEach(function (a) {
            var on = a.getAttribute("href") === "#" + e.target.id;
            if (on) { a.setAttribute("aria-current", "true"); sub.scrollTo({ left: a.offsetLeft - 24, behavior: reduce ? "auto" : "smooth" }); }
            else a.removeAttribute("aria-current");
          });
        });
      }, { rootMargin: "-30% 0px -60% 0px" });
      links.forEach(function (a) { var el = document.getElementById(a.getAttribute("href").slice(1)); if (el) spy.observe(el); });
      var fade = function () { sub.classList.toggle("more-right", sub.scrollLeft + sub.clientWidth < sub.scrollWidth - 4); };
      sub.addEventListener("scroll", fade, { passive: true });
      window.addEventListener("resize", fade);
      fade();
    }
  })();

  // ---------- Reveals ----------
  // Lists match the hidden states in site.css; html.js hides them until they scroll into view.
  var SCOPE = "main, .ways, .site-footer";
  var SPLIT = "h1, h2:not(.sr-only):not(.ways-intro), .giant, .a-serif, .a-caps, .way-name, .hour .t, .card h3, .float-card h3, .price, .big, .story-title, .cta-title";
  var FADE = ".label, .section-head:not(.wide-text) > p, .hero .info-card, .btn-row, .card > p:not(.price), .card .facts, .zones, .notice, .prose > :not(h2), .article-head > p, .ms-body > p, .tcell p, .way, .form, .rates-note, .lost .lead, .pill-tag, .feature-panel p:not(.big), .fw-side > p, .split > div > p:not(.s-big), .hour .d, .info-card > p";
  var LINES = ".rate, .faq-list details, .ticks li, .facts-grid > div, .wordmark, .split, .rates, .faq-list, .ticks:not(.cols), .footer-grid, .footer-base, .facts-grid, .section-head.ruled";
  var PHOTOS = ".ph, .story-ph, .article-hero, .float-card > img, .mark-logo, .hero, .photo-band, .hour";
  var SCRUB = ".wordmark .intro, .split .s-big, .page-intro > p, .ways-intro, .section-head.wide-text > p";

  function inScope(sel) {
    return Array.prototype.filter.call(document.querySelectorAll(sel), function (el) { return el.closest(SCOPE); });
  }

  // Wrap each word of an element's text in spans, keeping inner tags. Non-breaking spaces
  // stay inside a word so "Nest&nbsp;—" never splits.
  function splitWords(el, cls) {
    var words = [];
    (function walk(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 1) { if (!child.matches("svg, br")) walk(child); return; }
        if (child.nodeType !== 3 || !child.nodeValue.trim()) return;
        var frag = document.createDocumentFragment();
        child.nodeValue.split(/([ \t\n\r]+)/).forEach(function (part) {
          if (!part) return;
          if (/^[ \t\n\r]+$/.test(part)) { frag.appendChild(document.createTextNode(part)); return; }
          var w = document.createElement("span");
          w.className = cls;
          if (cls === "w") {
            var inner = document.createElement("span");
            inner.className = "wi";
            inner.textContent = part;
            w.appendChild(inner);
          } else {
            w.textContent = part;
          }
          frag.appendChild(w);
          words.push(w);
        });
        node.replaceChild(frag, child);
      });
    })(el);
    return words;
  }

  // Delay each word by the line it sits on, so a headline rises line by line.
  function staggerLines(el) {
    var base = el.closest(".info-card") ? 0.15 : 0;
    var tops = [];
    el.querySelectorAll(".w").forEach(function (w) {
      var t = Math.round(w.offsetTop);
      var line = tops.indexOf(t);
      if (line === -1) { tops.push(t); line = tops.length - 1; }
      w.style.setProperty("--d", (base + line * 0.08).toFixed(2) + "s");
    });
  }

  // Stagger siblings that reveal together, such as rows of a rate list.
  function staggerSiblings(list) {
    list.forEach(function (el) {
      var parent = el.parentElement, i = 0;
      if (!parent) return;
      for (var c = parent.firstElementChild; c && c !== el; c = c.nextElementSibling) if (list.indexOf(c) !== -1) i++;
      if (i) el.style.setProperty("--d", Math.min(i * 0.07, 0.42).toFixed(2) + "s");
    });
  }

  var scrubs = [];
  var parallax = [];
  if (!reduce) {
    root.classList.add("motion-on");

    inScope(SPLIT).forEach(function (el) {
      if (el.closest(".menu")) return;
      splitWords(el, "w");
      el.classList.add("sp");
      staggerLines(el);
    });
    inScope(SCRUB).forEach(function (el) {
      var words = splitWords(el, "sw");
      words.forEach(function (w) { w.style.opacity = "0.15"; });
      scrubs.push({ el: el, words: words, seen: false });
    });
    var fades = inScope(FADE), lines = inScope(LINES);
    staggerSiblings(fades);
    staggerSiblings(lines);
    staggerSiblings(inScope(".pgrid > .ph, .photo-row .ph, .card.photo > .ph, .story-ph"));

    // Buttons roll their label: the visible copy slides up and an identical copy follows.
    document.querySelectorAll(".btn, .menu-btn").forEach(function (btn) {
      Array.prototype.slice.call(btn.childNodes).forEach(function (n) {
        if (n.nodeType !== 3 || !n.nodeValue.trim()) return;
        var text = n.nodeValue.trim();
        var roll = document.createElement("span");
        roll.className = "roll";
        roll.innerHTML = '<span class="roll-in"><span></span><span aria-hidden="true"></span></span>';
        roll.querySelectorAll(".roll-in > span").forEach(function (s) { s.textContent = text; });
        btn.replaceChild(roll, n);
      });
    });

    // Photos that drift as they cross the screen.
    document.querySelectorAll(".ph > img, .photo-band > img, .hour img, .story-ph img, .article-hero img").forEach(function (img) {
      parallax.push({ img: img, box: img.parentElement, cur: 0, visible: false });
    });
    var heroImg = document.querySelector(".hero > img");

    var revealList = inScope(SPLIT + ", " + FADE + ", " + LINES).concat(Array.prototype.slice.call(document.querySelectorAll(PHOTOS)));
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        io.unobserve(e.target);
      });
    }, { rootMargin: "0px 0px -6% 0px" });

    var watch = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { e.target._visible = e.isIntersecting; });
    }, { rootMargin: "10% 0px 10% 0px" });
    parallax.forEach(function (p) { watch.observe(p.box); });
    scrubs.forEach(function (s) { watch.observe(s.el); });

    // Wait for the intro loader before the first reveals start.
    var startDelay = root.classList.contains("show-loader") ? 1900 : 60;
    setTimeout(function () {
      root.classList.add("ready");
      revealList.forEach(function (el) { io.observe(el); });
    }, startDelay);
    setTimeout(function () { root.classList.remove("show-loader"); }, 3000);

    var vh = window.innerHeight;
    window.addEventListener("resize", function () { vh = window.innerHeight; });

    function frame(time) {
      if (lenis) lenis.raf(time);
      parallax.forEach(function (p) {
        if (!p.box._visible) return;
        var r = p.box.getBoundingClientRect();
        var progress = (vh - r.top) / (vh + r.height);
        var target = (Math.max(0, Math.min(1, progress)) - 0.5) * 12;
        p.cur += (target - p.cur) * 0.12;
        p.img.style.setProperty("--py", p.cur.toFixed(2) + "%");
      });
      if (heroImg) {
        var y = window.pageYOffset;
        if (y < vh * 1.2) heroImg.style.setProperty("--py", (y * 0.3).toFixed(1) + "px");
      }
      scrubs.forEach(function (s) {
        if (!s.el._visible) return;
        var r = s.el.getBoundingClientRect();
        var p = (vh * 0.88 - r.top) / (vh * 0.45 + r.height * 0.5);
        p = Math.max(0, Math.min(1, p));
        var n = s.words.length;
        s.words.forEach(function (w, i) {
          var t = Math.max(0, Math.min(1, (p * (n + 6) - i) / 6));
          var o = (0.15 + 0.85 * t).toFixed(2);
          if (w.style.opacity !== o) w.style.opacity = o;
        });
      });
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    // FAQ answers open and close smoothly instead of jumping.
    document.querySelectorAll(".faq-list details").forEach(function (d) {
      var summary = d.querySelector("summary"), body = d.querySelector("summary + div");
      if (!summary || !body || !body.animate) return;
      var anim = null, closing = false;
      summary.addEventListener("click", function (event) {
        event.preventDefault();
        var from = body.offsetHeight;
        if (anim) anim.cancel();
        if (!d.open || closing) {
          closing = false;
          d.open = true;
          var to = body.scrollHeight;
          anim = body.animate([
            { height: (d.open && from ? from : 0) + "px", opacity: from ? 1 : 0, transform: from ? "none" : "translateY(1rem)" },
            { height: to + "px", opacity: 1, transform: "none" }
          ], { duration: 600, easing: "cubic-bezier(.19, 1, .22, 1)" });
        } else {
          closing = true;
          anim = body.animate([
            { height: from + "px", opacity: 1 },
            { height: "0px", opacity: 0 }
          ], { duration: 400, easing: "cubic-bezier(.645, .045, .355, 1)" });
          anim.onfinish = function () { d.open = false; closing = false; };
        }
      });
    });
  } else {
    root.classList.remove("js");
  }

  // Open now: walk-ins 7 AM to 1 AM, Cebu time (UTC+8, no daylight saving).
  function cebuHour() {
    var now = new Date();
    var utc = now.getTime() + now.getTimezoneOffset() * 60000;
    var cebu = new Date(utc + 8 * 3600000);
    return cebu.getHours() + cebu.getMinutes() / 60;
  }
  var h = cebuHour();
  var open = h >= 7 || h < 1;
  document.querySelectorAll("[data-status]").forEach(function (el) {
    var text = el.querySelector("[data-status-text]");
    if (!text) return;
    if (open) {
      text.textContent = "Open now · until 1 AM";
    } else {
      text.textContent = "Members only · opens 7 AM";
      el.classList.add("is-closed");
    }
  });

  // Preselect a dropdown from ?interest= (for example visit.html?interest=Meeting%20room).
  function preselect(value) {
    if (!value) return;
    document.querySelectorAll('select[name="interest"]').forEach(function (sel) {
      for (var i = 0; i < sel.options.length; i++) {
        if (sel.options[i].value === value || sel.options[i].text === value) { sel.selectedIndex = i; break; }
      }
    });
  }
  try { preselect(new URLSearchParams(window.location.search).get("interest")); } catch (e) {}

  // Number steppers.
  document.querySelectorAll(".stepper").forEach(function (st) {
    var input = st.querySelector("input");
    st.querySelectorAll("button[data-step]").forEach(function (b) {
      b.addEventListener("click", function () {
        var min = Number(input.min || 1), max = Number(input.max || 999);
        var v = Number(input.value || min) + Number(b.getAttribute("data-step"));
        input.value = String(Math.min(max, Math.max(min, v)));
      });
    });
  });

  // Meta Pixel events (fbq is loaded in the page head; skip quietly if it was blocked),
  // mirrored to the dataLayer so Google Tag Manager can send them to GA4 under GA4's
  // recommended names: Lead -> generate_lead, Contact -> contact.
  var GA_EVENT = { Lead: "generate_lead", Contact: "contact" };
  function track(name, params) {
    params = params || {};
    try { if (window.fbq) window.fbq("track", name, params); } catch (e) {}
    if (GA_EVENT[name]) {
      var push = { event: GA_EVENT[name] };
      if (name === "Lead") push.form = params.content_name;
      if (name === "Contact") push.method = params.content_name;
      (window.dataLayer = window.dataLayer || []).push(push);
    }
  }
  document.addEventListener("click", function (event) {
    var a = event.target.closest && event.target.closest('a[href^="https://m.me/"], a[href^="tel:"], a[href^="mailto:"]');
    if (a) track("Contact", { content_name: a.getAttribute("href").split(":")[0] === "https" ? "Messenger" : a.getAttribute("href").split(":")[0] });
  });

  // Booking forms (studios, meeting rooms, events) file the request as a lead
  // in the POS; anything else, or a POS that can't be reached, opens the
  // visitor's email app with the request filled in.
  function checkContact(form) {
    var name = form.querySelector('[name="name"]');
    if (name) name.setCustomValidity(name.value && name.value.trim().length < 2 ? "Please enter your name." : "");
    var phone = form.querySelector('[name="phone"]');
    if (phone) {
      var v = phone.value.trim();
      phone.setCustomValidity(v && (/[^0-9+()\-.\s]/.test(v) || v.replace(/\D/g, "").length < 7)
        ? "Please enter a mobile number, like 0917 123 4567." : "");
    }
  }
  var today = new Date();
  var todayIso = today.getFullYear() + "-" + ("0" + (today.getMonth() + 1)).slice(-2) + "-" + ("0" + today.getDate()).slice(-2);

  document.querySelectorAll("form[data-mailto]").forEach(function (form) {
    form.querySelectorAll('input[type="date"]').forEach(function (d) { d.min = todayIso; });
    form.addEventListener("input", function (e) { if (e.target.setCustomValidity) e.target.setCustomValidity(""); });
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      checkContact(form);
      if (!form.reportValidity()) return;
      var subject = form.getAttribute("data-mailto") || "Inquiry";
      var lines = [];
      var val = function (n) { var el = form.querySelector('[name="' + n + '"]'); return el ? el.value.trim() : ""; };
      form.querySelectorAll("input, select, textarea").forEach(function (el) {
        if (!el.name || !el.value) return;
        if (el.type === "checkbox") { if (!el.checked) return; }
        var label = form.querySelector('label[for="' + el.id + '"]');
        var text = label ? label.textContent.replace(/\(optional\)/i, "").trim() : el.name;
        lines.push(text + ": " + (el.type === "checkbox" ? "Yes" : el.value.trim()));
      });
      if (val("name")) subject += " from " + val("name");
      var status = form.querySelector(".form-status");
      var button = form.querySelector('button[type="submit"]');

      function mailto() {
        if (status) status.textContent = "Your email app should open with this request filled in. If it doesn't, email " + TO + " directly.";
        track("Lead", { content_name: form.getAttribute("data-mailto") || "Inquiry" });
        window.location.href = "mailto:" + TO + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(lines.join("\n") + "\n");
      }
      var pos = form.getAttribute("data-pos");
      if (!pos) return mailto();

      // What they asked for, as the Leads tab shows it: "Studio 1 · Infinity Wall, 4 hours".
      var ask = [val("interest"), val("hours") ? val("hours") + " hours" : "",
        val("people") ? val("people") + " people" : "", val("guests") ? val("guests") + " guests" : ""]
        .filter(Boolean).join(", ");
      if (button) button.disabled = true;
      if (status) status.textContent = "Sending…";
      fetch(pos, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({
          name: val("name"), phone: val("phone"), email: val("email"), goal: form.getAttribute("data-goal"),
          recommendation: ask, date: val("date"), time: val("time"),
          message: subject + "\n" + lines.join("\n")
        })
      }).then(function (res) {
        if (!res.ok) throw new Error(res.status);
        track("Lead", { content_name: form.getAttribute("data-mailto") || "Inquiry" });
        var first = val("name").split(" ")[0];
        form.reset();
        if (status) status.textContent = "Thanks, " + first + ". We got your request and will reply with availability soon. Need it sooner? Call (0945) 451 0789.";
      }).catch(mailto).then(function () { if (button) button.disabled = false; });
    });
  });

  var y = document.querySelector("[data-year]");
  if (y) y.textContent = String(new Date().getFullYear());
})();
