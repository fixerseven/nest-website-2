# Nest 2.0 website

Static site for Nest Workspaces. Layout and UX follow Crew Collective & Café (crewcollectivecafe.com): full-bleed photo heroes with a small floating info card, a giant serif "nest" wordmark with the street address, photo and text grids with thin dividers, and a "Menu" button that opens a full-screen menu. Type and colour are Nest's own: Roboto Serif for headlines and prices, Poppins for everything else, on the off-white, petrol and orange palette. References are in `docs/references/`.

Page names and URLs are unchanged, plus a new Visit page (`visit.html`) where every "Book a tour" button now leads.

## Editing pages

Pages are generated. Edit the sources, then rebuild:

    python3 build.py

- `src/pages/*.html`: one file per page (home, coworking, meeting rooms, studios, events, stories, FAQ, visit, 404). Each starts with a comment block holding its title and description.
- `src/stories/*.html`: one file per story. The stories page and "More stories" are built from these.
- `build.py`: the shared head, top bar, menu and footer, `public/sitemap.xml` and `public/llms.txt`.
- `src/llms.txt`: the summary of Nest for AI assistants. The build adds the list of stories and writes `public/llms.txt`.
- `public/assets/site.css` and `site.js`: styles and behaviour, edited directly.
- `source-photos/`: original photos (JPG), not published. The build writes WebP copies to `public/img/` at full size and 800 and 1200 px wide, and points every `<img src="img/<name>.jpg">` at them with a `srcset` so phones load a smaller file. Add a photo here and reference it as `img/<name>.jpg`. Needs Pillow (`pip install pillow`); photos that haven't changed are skipped.

## Online pass sales (Xendit)

The Day, Owl and Week Passes can be bought online from the Coworking page. The site is still static, plus a small Worker script (`worker/index.js`, set as `main` in `wrangler.jsonc`) that only answers `/api/*`:

- `POST /api/checkout` makes a Xendit invoice and sends the buyer to Xendit's payment page (GCash, Maya, cards and whatever else is switched on in the Xendit dashboard). Prices come from `worker/passes.js`, never from the browser; change a price there and in `src/pages/coworking.html` together.
- `POST /api/xendit/webhook` is called by Xendit when an invoice is paid. The Worker checks the callback token, reads the invoice back from Xendit, and sends the order to the POS. With `POS_ORDERS_URL` set to `https://pos.nestworkspaces.com/api/intake/order` (and `POS_ORDERS_TOKEN` equal to the POS's `WEB_ORDERS_TOKEN`), the POS records a sale, issues a pass code, emails it to the buyer and lists the order on Check-ins. Without them, the order is filed in the POS Leads tab as "PAID ONLINE".
- `GET /api/order?ref=...` lets the thank-you page (`pass-paid.html`) show the order.

Xendit emails the buyer a receipt. To switch it on, in Cloudflare → Workers → nest-website-2 → Settings → Variables and Secrets, add these as **secrets** (never commit them):

- `XENDIT_SECRET_KEY`: Xendit → Settings → API keys (a `xnd_development_...` key to test, `xnd_production_...` to go live). Money-in write permission is enough.
- `XENDIT_WEBHOOK_TOKEN`: Xendit → Settings → Webhooks → "Webhook verification token".

Then in Xendit → Settings → Webhooks, set the Invoices "paid" URL to `https://nestworkspaces.com/api/xendit/webhook`. Without the key, the Buy buttons show a "message us" note instead of taking payment.

Closed days (holidays, Entire Studio events) go in `CLOSED_DAYS` in `worker/passes.js`; checkout refuses them as a first day. Checkout allows 5 starts a minute per visitor; for a bot check, add a Cloudflare Turnstile widget, put its site key in `TURNSTILE_SITE_KEY` in build.py and its secret in the Worker secret `TURNSTILE_SECRET`. The pass terms, refund rules and privacy notice are `src/pages/terms.html`.

Tests: `npm test` (runs `node --test worker/*.test.mjs`).

## Back office (owner and accounting)

`/office` is a private page for the owner and the accountant: website pass orders with Xendit's fee, net and settlement for each, the Xendit balance, a CSV export for the books, and (owner only) refunds. It keeps no copy of the money: it reads Xendit live, and Nest POS stays the record of what was sold and who checked in. Match the two by the order ref (`NEST-YYMMDD-XXXXXX`). Code: `worker/office.js` and `worker/office-page.js`.

Switching it on (once, in Cloudflare):

1. Zero Trust → Access → Applications → Add a self-hosted application for `nestworkspaces.com/office` (and `nest-website-2.hungryhusky.workers.dev/office` for previews). Policy: Allow, emails = the owner and the accountant. Login method: One-time PIN (a code emailed to them; no Google account needed).
2. Copy the application's "Application Audience (AUD) Tag".
3. Worker `nest-website-2` → Settings → Variables: `OFFICE_ACCESS_TEAM` (the team name in `<team>.cloudflareaccess.com`), `OFFICE_ACCESS_AUD`, and `OFFICE_USERS` like `owner:you@example.com, accounting:books@example.com`.

Rules built in (Nath, 2026-12-01): Nest is VAT-registered, so each order and the CSV split the price into VATable sales and 12% output VAT. Refunds are for passes not yet used: before the first day (Cebu time) the owner can refund straight away; from the first day on, it takes the Override tick and a written reason, and both are recorded with the refund in Xendit. Nest POS stays the accounting record (official receipts, day reports); this CSV is for checking Xendit's fees and settlements against it. Test with Xendit test keys (`xnd_development_...`) first.

The Worker checks Access's signed token itself on every request, so if any of these is missing the page stays closed (403). The Xendit key it uses is `XENDIT_SECRET_KEY`, which needs read access to Invoices, Balance and Transactions, and write access to Refunds for the refund button.

## Search and sharing

build.py writes the SEO parts of every page: title, description, canonical URL, Open Graph and X (Twitter) share tags, and schema.org data (the business with its hours, address and prices, breadcrumbs, FAQ questions on the FAQ page, and article data on stories). Keep the `BUSINESS` facts in build.py in step with the page copy.

- Share images are 1200 by 630 crops in `public/img/og/<page>.jpg`. A page uses its own if it exists, or `og_image:` from its comment block, else `img/og-image.jpg`.
- Internal links are written as clean URLs (`/coworking`), matching what Cloudflare serves.
- `src/llms.txt` is a plain summary of Nest for AI assistants. Update it when prices or hours change; stories are listed automatically.
- `public/robots.txt` allows every crawler and names the AI search crawlers (GPTBot, ClaudeBot, PerplexityBot and others) explicitly.
- `public/_headers` sets browser caching: pages, sitemap and llms.txt rechecked on every visit, images 7 days, CSS and JS an hour, fonts and `assets/vendor/` a year (rename a vendored file when it changes). It also keeps workers.dev and preview URLs out of search results.

Don't edit the `.html` files in `public/` by hand; the next build overwrites them.

## Deploy (after Nath approves the preview)
From this folder, on a computer logged in to Cloudflare:

    npx wrangler deploy

Cloudflare Workers Builds is connected to this repo, so every merge to main publishes the `public/` folder as the Worker `nest-website-2` by itself. The manual command above does the same from a computer logged in to Cloudflare.
Connect nestworkspaces.com and www only after the domain's DNS has moved to Cloudflare. Copy the Google Workspace MX records and the POS records first; the move is described in the Nest 2.0 Relaunch Plan.

## Before going live
- Confirm prices flagged in the plan: Flexi 15-Day Pass, dedicated desks, Flexi validity, Studio 3 minimum, Amphitheater, Podcast Studio.
- Exam Mode (src/pages/meeting-rooms.html) is marked with an HTML comment. Remove it if it's not approved.
- The Meta Pixel (dataset "Nest Walk-In Data") is in the shared head in build.py. It tracks PageView, Lead (an inquiry form is sent) and Contact (Messenger, phone or email link). Add the GA4 ID where the commented placeholder is.
