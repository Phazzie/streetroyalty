# Street Royalty

Street Royalty is a streetwear site with a home page, a design studio, and a rack.

- **Home** (`/`) — the six blanks, the fitting room, how a piece is made, a few deep cuts, and the studio in one scroll.
- **Studio** (`/studio`) — turn a design into a real garment: pick a blank, place art and type, preview a mockup, publish it, and check out. Published customs sit on **the rack** (`/rack`).
- **Cart** (`/cart`) — the only cart. Stripe takes the payment. Printful prints and ships.

The Outfit Lab, Battles, Say it, the Pattern lab, Episodes, the clash machine and Do the math were taken down on 2026-12-02. Their old addresses send people to the rack (`/lab`, `/battles`) or the studio (the rest).

## Fitting room

Every rack piece page has a fitting room. **See it on you** makes one generated picture of the piece worn, and asks before it spends. With no face saved it uses the house model. **Use my face** takes three photos (front, side, half turn) by camera or upload. They are saved only when you press **Use these photos**, stay on that phone, and are sent to xAI only to make a picture. **Change my photos** and **Forget my face** are there once a face is saved.

## Studio

- **Studio** (`/studio`) — product, color, size, placement (front, back, sleeve when the blank allows it), text, upload, drag, scale, rotate, mockup, save, publish, cart. **Write a line** drafts print copy.
- **Make art** — type an idea, pick a style, and the studio draws print art and cuts the white backdrop away.
- **Print it as** — any picture layer can be cut out, turned into one ink, or rebuilt as a halftone. **Original** undoes it. An uploaded PNG keeps its transparency.
- **On a person** — **See it worn** shows the piece on you if you saved your face in a rack piece's fitting room, and on the house model if not. It is a generated picture, not a print proof.
- **Rack search** (`/rack`) — type a product word, or **Find** to turn a vibe into catalog words.
- **Claude** — on a rack piece, **Will this print?** gives placement advice, and **Find** on the rack turns a vibe into catalog words: Claude first, Grok when Claude can't answer, a local answer with no key. **Surprise me** opens a random piece on the rack. **Cosign** is the like; on a piece's page it wears the maker's mark.
- **Gallery** — your saved pieces, grouped by collection.
- **Rack** (`/rack`) — published customs, size picker, add to cart. The header bag icon opens `/cart`.
- **Checkout** — shipping quote, then payment. The print order is created as a draft and confirmed only after payment.
- **Orders** — status, tracking when the printer sends it.

Sign-in is email and password, plus Google or X. Designs, carts, and orders belong to the signed-in account.

## Sandbox

With no Printful or Stripe keys, the app runs in sandbox:

- Catalog, variants, print areas, and prices come from a built-in blank list (tee, hoodie, hat, crewneck).
- Mockups are drawn in the app.
- Checkout shows **Confirm test payment**. That confirms the sandbox draft. No card is charged and nothing is sent to a factory.
- `POD_MODE=live` together with `PAYMENTS_MODE=sandbox` is refused. A test payment cannot confirm a live Printful order.
- `PAYMENTS_MODE=live` together with sandbox printing is refused before Checkout is created. A card cannot be charged while no printer will receive the garment.
- `PAYMENTS_MODE=test` runs real Stripe Checkout with a `sk_test_` key and test cards (4242 4242 4242 4242) while printing stays in sandbox. It refuses a live key and refuses to run with `POD_MODE=live`. Live mode likewise refuses a test key.

Set the variables below to leave sandbox.

## Environment

Copy `.env.example` to the host’s secret store. Do not commit real keys. This workspace does not ship a `.env` file. `DATABASE_URL` and the auth client credentials are injected on deploy. Preview uses an embedded database when `DATABASE_URL` is unset.

| Variable                                                  | Required             | Purpose                                                                                                                                                                                                                                                      |
| --------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PRINTFUL_API_KEY`                                        | Live print           | Private token from [Printful Developers](https://developers.printful.com/).                                                                                                                                                                                  |
| `PRINTFUL_STORE_ID`                                       | Live print           | Store id. Live mode will not start without it. Sent as `X-PF-Store-Id`.                                                                                                                                                                                      |
| `PRINTFUL_WEBHOOK_SECRET`                                 | Live webhooks        | Hex secret from the webhook configuration. The app hex-decodes it, which is how Printful documents the key.                                                                                                                                                  |
| `POD_MODE`                                                | Yes                  | `sandbox` or `live`. A Printful key does not choose the mode. Live also needs `PRINTFUL_API_KEY`, `PRINTFUL_STORE_ID`, and `APP_PUBLIC_URL`.                                                                                                                |
| `STRIPE_SECRET_KEY`                                       | Live payments        | Secret key (`sk_test_...` or `sk_live_...`).                                                                                                                                                                                                                 |
| `STRIPE_WEBHOOK_SECRET`                                   | Live payments        | Signing secret (`whsec_...`) for the Stripe webhook: paid, expired and failed checkouts, refunds and disputes.                                                                                                                                              |
| `PAYMENTS_MODE`                                           | No                   | `test` for Stripe test cards with sandbox printing, `live` to take real cards. Left out, checkout stays in practice even if a Stripe key is present.                                                                                                                                                            |
| `APP_PUBLIC_URL`                                          | Live print           | Public https origin, no trailing slash. Printful downloads print files from `{APP_PUBLIC_URL}/api/print-files/{id}`.                                                                                                                                         |
| `STUDIO_MARKUP`                                           | No                   | Retail = wholesale × markup. Default `2.2`. Clamped between 1 and 5.                                                                                                                                                                                         |
| `PRINT_FILE_SIGNING_SECRET`                               | Live print files     | HMAC key for print-file URLs. Sandbox uses a built-in secret. Live mode will not publish a file URL without it.                                                                                                                                              |
| `STUDIO_ADMIN_EMAILS`                                     | Webhook setup        | Comma-separated sign-in emails allowed to press **Connect webhooks**. Empty means nobody can.                                                                                                                                                                |
| `RESEND_API_KEY` | Order emails | Key from [Resend](https://resend.com), or use a mail server (`SMTP_HOST` below). With `EMAIL_FROM`, buyers get an email when an order is in and when it ships. Left out, no email is sent and orders work as before. It also switches on account emails: new password accounts confirm their email before signing in, and "Forgot password?" appears on Sign in. `EMAIL_VERIFICATION=off` keeps those two off while order emails still send. |
| `EMAIL_FROM` | Order emails | Sender, e.g. `Chey Society <hello@yourdomain>`. With Resend it must be on a domain verified there; with a mail server it must be an address that server lets you send as. |
| `SMTP_HOST` | Order emails | Send through any mail server instead of Resend. Google Workspace: `smtp.gmail.com`. When set, it wins over `RESEND_API_KEY`, and it switches on the same order and account emails. |
| `SMTP_USER` / `SMTP_PASS` | With `SMTP_HOST` | The mailbox's sign-in. For Google Workspace, the Workspace address and an app password (Google account, Security, 2-Step Verification, App passwords); spaces in it are fine. |
| `SMTP_PORT` | No | 465 when left out (TLS from the start). 587 also works and must upgrade to TLS. |
| `SHOP_EMAIL` | No | Where customers write. Shown on `/contact` and used as the reply-to on order emails. Defaults to the shop's inbox, chey@cheysociety.com. |
| `SHOP_ALERT_EMAIL` | No | Who is emailed when a paid order fails to print or is held for a refund (comma-separated). Defaults to `STUDIO_ADMIN_EMAILS`, then `SHOP_EMAIL`. Needs mail set up (SMTP or `RESEND_API_KEY`); the `/shop-orders` page shows stuck orders either way. |
| `DATABASE_URL`                                            | Deploy               | Postgres connection. Injected on deploy. Unset in local preview.                                                                                                                                                                                             |
| `XAI_API_KEY`                                             | AI                   | Server-only key for try-on pictures, print art, print lines, print advice, the studio's design chat, rack search, and pull-request review. When it is missing, the text features use a built-in fallback, pictures say they are unavailable, and review skips. |
| `ANTHROPIC_API_KEY` | AI | Server-only. Claude answers the studio's design chat and writes print lines and advice first; Grok takes over when it is missing, declines, fails, or today's Claude budget is spent. |
| `ANTHROPIC_WORKSPACE_ID` | AI | Only for a Claude key that isn't tied to one workspace (Anthropic then answers "not scoped to a workspace"). `/api/health/claude` says whether the key can use the shop's Claude model (a free token count), without spending anything. |
| `CRON_SECRET` | Catalog | Server-only. Random string of 16+ characters. Vercel sends it on the daily `catalog-sync` schedule that refreshes the All pieces catalog from Printful. Unset, the schedule is refused and the owner refreshes from the button on `/pieces`. |
| `AI_CLAUDE_MONTHLY_USD` | No | Monthly Claude budget in dollars, default 190. Each day may spend a thirtieth of it, tracked in the `ai_spend` table. `0` turns Claude off. |
| `AI_CLAUDE_PERSON_DAILY_USD` | No | Most one person (account, or address when signed out) can spend on Claude in a day, default 1.50. Never more than the site's day. `0` turns Claude off. |
| `AI_CLAUDE_BUDGETS` | No | Per-person daily Claude budgets as `email:dollars` pairs, comma-separated, e.g. `ana@example.com:10, bo@example.com:2.50`. Easier: the **AI budgets** page (`/budgets`, linked from Orders for shop admins), whose budgets win over this setting and need no redeploy. Only counts for a proven email. Never more than the site's day. |
| `AI_CLAUDE_BIGGER_SHARE_EMAILS` | No | Comma-separated sign-in emails that get a bigger daily Claude share. Only counts for an email proven by signing in with Google or X. Default `chey@cheysociety.com` (Cheyenne). Set it empty to give nobody extra. |
| `AI_CLAUDE_BIGGER_SHARE_DAILY_USD` | No | That bigger share in dollars a day, default 4. Never more than the site's day. |
| `AI_GROK_MONTHLY_USD` | No | Monthly budget for Grok, the backup for the studio's text jobs, default 90 ($3 a day). `0` turns Grok text off. |
| `AI_GROK_PERSON_DAILY_USD` | No | Most one person can spend on Grok in a day, default 0.50. |
| `BETTER_AUTH_URL`                                         | Hosting outside Grok | The site's public https origin. Sign-in refuses requests from any other origin.                                                                                                                                                                              |
| `BETTER_AUTH_SECRET`                                      | Hosting outside Grok | Long random string that signs sessions. Without it every server instance invents its own and sign-ins do not stick.                                                                                                                                          |
| `AI_VISITOR_IMAGE`, `AI_VISITOR_VIDEO`, `AI_VISITOR_TEXT` | No                   | Most generations one visitor gets per day. Defaults 30, 5, 80. Nothing makes video any more, so the video caps are unused.                                                                                                                                                                                               |
| `AI_DAILY_IMAGE`, `AI_DAILY_VIDEO`, `AI_DAILY_TEXT`       | No                   | Most generations the whole site makes per day. Defaults 600, 60, 4000. Zero turns a kind off.                                                                                                                                                                |

## Spending caps

Every picture and text call is counted before it reaches xAI: once against the visitor and once against the whole site, per day. A request that could never produce anything is turned away before it is counted, and nothing is counted when the key is missing. Over the cap, the fitting room and the studio say today's limit is used up and the text features fall back to their built-in answers. Counters live in the `ai_usage` table, keyed by a one-day hash of the visitor's address, and rows older than a week are deleted.

## Hosting on Vercel

The build writes Vercel's output format, so a Vercel project linked to this repository deploys with no settings. Three things make it more than a demo:

1. **A database.** Without `DATABASE_URL` the app runs on an in-memory database inside each server instance, so accounts, designs, carts, orders, and the spending counters do not last. Add a Postgres store from the Vercel project's Storage tab and it sets `DATABASE_URL`. Migrations run during the build.
2. **Sign-in.** Set `BETTER_AUTH_URL` to the production origin and `BETTER_AUTH_SECRET` to a long random string. Email and password sign-in then works. The Google and X buttons go through Grok's sign-in broker and only work when the app is published through Grok.
3. **Keys.** `XAI_API_KEY` for the fitting room and the studio's art tools. Stripe and Printful, in the table above, for a real sale.

## Accounts to create

1. **Printful.** Create a store, create a private API token, and note the store id if the token is account-level. Billing on that store pays for fulfillment. Stripe charges the buyer. Printful bills the store wallet when an order is confirmed.
2. **Stripe.** Create a Checkout-enabled account. Use test keys until you are ready to charge cards.
3. **Webhooks.** Put the store owner's sign-in email in `STUDIO_ADMIN_EMAILS`. Signed in as that account, open Orders and choose **Connect webhooks**, or register them yourself. Other accounts cannot rotate the Printful webhook.

   - Printful: `POST https://your-domain/api/webhooks/printful`  
     Events: `order_created`, `order_updated`, `order_failed`, `order_canceled`, `order_put_hold`, `shipment_sent`, `shipment_delivered`, `shipment_canceled`, `mockup_task_finished`.  
     **Connect webhooks** keeps Printful's new key in the database, so nothing needs copying. If you register by hand, put the hex secret in `PRINTFUL_WEBHOOK_SECRET`.  
     After rolling back to a version older than the saved key, press **Connect webhooks** again: older versions only read `PRINTFUL_WEBHOOK_SECRET`.
   - Stripe: `POST https://your-domain/api/webhooks/stripe`  
     Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `checkout.session.async_payment_failed`, `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`.  
     Put the signing secret in `STRIPE_WEBHOOK_SECRET`.

`APP_PUBLIC_URL` must be the same public origin Printful and Stripe can reach. Localhost is not enough for live file fetch.

## How printing is wired

Catalog, files, mockups, shipping rates, draft orders, confirmation, and webhooks use [Printful API v2](https://developers.printful.com/docs/v2-beta/). Store sync products are still [API v1](https://developers.printful.com/docs/) (`/store/products`) because v2 does not manage them yet. The provider interface is `PodProvider` in `src/lib/pod/types.ts`. `createPrintfulProvider` is the live client. `createSandboxProvider` is the stand-in. Another printer (Printify, for example) can implement the same interface and be selected from `getPodProvider`.

Orders are created with v2 `POST /v2/orders`, which leaves them in `draft`. `POST /v2/orders/{id}/confirmation` runs only after Stripe reports a paid Checkout session, or after the sandbox test payment. A bad webhook signature is rejected. Replays are ignored.

## Checks

`npm run ci` runs lint, typecheck, the tests with their coverage floors, and the production build. The same command runs in these places:

- **Vercel**, on every push. `vercel.json` makes `npm run ci` the build command, so a failed lint, type, or test stops the deploy and shows as a failed Vercel check on the pull request. The install asks for the dev tools by name (`--include=dev`), because lint needs them and npm leaves them out when a host sets `NODE_ENV=production`.
- **Bitbucket Pipelines** (`bitbucket-pipelines.yml`), once the Bitbucket mirror is being pushed and Pipelines is switched on there. Neither is done yet. It is set to run on `main` and on pull requests, because the free plan has 50 build minutes a month.
- **GitHub Actions**, for the browser checks, described below. (Depot on Origin is no longer used.)

On a build host the tests never see the real database. `scripts/ci.sh` clears `DATABASE_URL` for the test step, so the integration tests use the in-memory one, and the build step after it still gets the real one for migrations.

| Command | What it runs | Needs |
| --- | --- | --- |
| `npm test` | Unit, integration and component tests | Nothing |
| `npm run test:coverage` | The same, and fails under the coverage floors | Nothing |
| `npm run test:browser` | The print-file exporter in real Chromium | Chromium |
| `npm run e2e` | Journeys against the built app, at phone and laptop sizes | Chromium, and `npm run build` first |
| `npm run test:live` | One real call to each outside service that has a key set | Keys. One tiny xAI completion per run |
| `npm run mutation` | Plants bugs in the money code and counts how many the tests catch | A few minutes |

Tests are found by file name, so a new one runs without being registered anywhere.

- `*.test.ts` is a unit test of plain logic.
- `*.int.test.ts` is an integration test. It uses the app's own database handle on in-memory Postgres with every file in `migrations/` applied, and fails on any network request that has no mock. Set `DATABASE_URL` to run the same tests on a real Postgres, after `npm run db:migrate`. Because these tests empty every table, they refuse to start unless that database's name contains `test`.
- `*.dom.test.tsx` is a component test in happy-dom.
- `*.browser.test.ts` runs in Chromium, for code that draws on a canvas.
- `*.live.test.ts` calls the real services and only runs with `LIVE=1`.

Shared pieces live in `src/test/`: the database and request helpers, a stand-in printer, mocked Stripe, Printful and xAI, and two suites that are run against more than one thing.

- `contracts/order-store.contract.ts` is every rule an order store has to keep. It runs against the in-memory store the unit tests use and the SQL store production uses, so the two cannot drift.
- `contracts/order-lifecycle.model.ts` invents random sequences of payments, replays, printer notices and outages for one order and checks after every step that nothing printed without matching money, no status went backwards, and a charged order always says so.

`e2e/` holds the browser journeys. `E2E_BASE_URL` points them at a deployment instead of the local preview. The journeys that create accounts and orders are skipped there unless `E2E_ALLOW_WRITES=1` is also set, which is only for a disposable deployment in sandbox. They stop on their own if the studio does not show its Sandbox tag.

Coverage floors are in `vitest.config.ts`: 90% of lines and 85% of branches on printing, payments, the studio's server code and the AI caps, and 50% overall.

Where the checks run:

- Vercel runs `npm run ci` (lint, types, unit and integration tests with coverage, build) on every deploy, and a failure stops the deploy.
- `.github/workflows/browser-checks.yml` runs `npm run test:browser` and `npm run e2e` against a fresh build on every pull request and every push to `main`.
- `.github/workflows/live-site-check.yml` runs the same journeys against the live site, read only, after each production deploy of `main`, every morning at 13:00 UTC, and on demand from the Actions tab.

`.depot/workflows/` is from before the move to GitHub Actions and nothing runs it. Its nightly `live.yml` (`npm run test:live` with real keys) has no replacement yet.

## Develop

```bash
npm install
npm run dev
npm test
npm run typecheck
```

The dev server is what the preview uses. Do not start Vite on its own.
