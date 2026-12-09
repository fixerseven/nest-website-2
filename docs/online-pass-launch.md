# Online pass sales: launch checklist

Day ₱400, Owl ₱550 and Week ₱1,500 sold on nestworkspaces.com through Xendit.
Code: `worker/` (checkout, webhook, back office at /office), `public/assets/checkout.js`,
`src/pages/coworking.html`, `pass-paid.html`, `terms.html`. POS side: Nest-POS-Project
v1.51.0 (`/api/intake/order`, merged 2026-12-08).

Until `XENDIT_SECRET_KEY` is set, the Buy buttons answer "Online payment isn't switched on
yet. Message us to save a seat." So merging is safe before setup; nothing can be charged.

## Stage 1: test mode (Xendit `xnd_development_` key, no real money)

| # | Who | Step | Where |
|---|-----|------|-------|
| 1 | Nath | Copy the **test** secret key (Money-in write permission) | Xendit → Settings → API keys (Test mode) |
| 2 | Nath | Set Worker secret `XENDIT_SECRET_KEY` = that key | Cloudflare → Workers → nest-website-2 → Settings → Variables and secrets → Add → type Secret |
| 3 | Nath | Copy the **Webhook verification token**; set Worker secret `XENDIT_WEBHOOK_TOKEN` | Xendit → Settings → Webhooks |
| 4 | Nath | Set the Invoices "paid" webhook URL to `https://nestworkspaces.com/api/xendit/webhook` | Xendit → Settings → Webhooks → Invoices |
| 5 | Claude (done 2026-12-09) | `WEB_ORDERS_TOKEN` set on the POS (takes effect on the POS's next deploy) | Railway → nest-pos → Variables |
| 6 | Nath | Set Worker secret `POS_ORDERS_TOKEN` = the same token (Claude sent it in the project thread; copy it from Railway if needed), and variable `POS_ORDERS_URL` = `https://pos.nestworkspaces.com/api/intake/order` | Cloudflare, as step 2 |
| 7 | Nath | POS has no `RESEND_API_KEY` yet, so buyers get Xendit's payment receipt but not the pass-code email. Sign up at resend.com, verify nestworkspaces.com, add the key in Railway. Also check products named "Day Pass…", "Owl Pass…", "Week Pass…" at ₱400/₱550/₱1,500 | Railway Variables; POS → Products |
| 8 | Nath | Merge the launch PR (deploys automatically) | GitHub |
| 9 | Claude + Nath | Test buy each pass with Xendit's test GCash/card; confirm: thank-you page says paid, email arrives with code + receipt, POS Check-ins → Online orders shows it, day report has the ONLINE block, /office lists it | Site, POS |
| 10 | Claude + Nath | Test a refund from /office and a cancelled payment (back to Coworking with "nothing was charged") | Site |

Back office /office (optional for test, needed before live): Cloudflare Zero Trust → Access →
Applications → add self-hosted app for `nestworkspaces.com/office`, one-time PIN, allow Nath's and the
accountant's emails. Then Worker variables `OFFICE_ACCESS_TEAM` (team name), `OFFICE_ACCESS_AUD`
(the app's AUD tag), `OFFICE_USERS` = `owner:<Nath's email>, accounting:<accountant's email>`.

## Stage 2: go live

| # | Who | Step |
|---|-----|------|
| 1 | Nath | Xendit account activated for live payments (business documents approved, GCash/Maya/cards turned on) |
| 2 | Claude (done) | Terms name Nest Creative Inc., TIN 622-803-369-000 (from the BIR 2303) |
| 3 | Nath | Replace `XENDIT_SECRET_KEY` with the **live** key and `XENDIT_WEBHOOK_TOKEN` with the live token; set the live webhook URL (step 4 again, in Live mode) |
| 4 | Nath | One real ₱400 Day Pass purchase, then refund it from /office |
| 5 | Claude | Announce: Stories post, Meta ad deep link `nestworkspaces.com/coworking?buy=day` |

Optional, any time: Cloudflare Turnstile on checkout (site key in `build.py` `TURNSTILE_SITE_KEY`,
secret `TURNSTILE_SECRET`), and more closed days in `worker/passes.js` `CLOSED_DAYS`
(now Dec 25 and Jan 1).

## If the POS is down

Xendit retries a failed payment notice for about 24 hours. If the POS was down longer, resend the
missed events from Xendit Dashboard → Webhooks → Custom Resend. Safe to repeat: the POS ignores an
order it already has (same NEST-… order number). At the door, staff can accept the order number or
look the buyer up by phone or email (POS PR #81).

## Rules already decided (Nath, 2026-12-01)

- Refund in full before the first day; after that, owner's call with a note.
- Day/Owl usable up to 7 days after the chosen day; Week runs 7 days in a row.
- Prices include 12% VAT; receipts stay Acknowledgment Receipts from the POS.
- Student/PWD/senior discounts only at the desk. No daily cap.
