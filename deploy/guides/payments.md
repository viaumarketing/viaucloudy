# Payments with Stripe

ViauCloudy sells subscriptions through [Stripe](https://stripe.com). Customers pick a plan on your storefront,
pay on Stripe's secure checkout page, and manage their card, invoices and cancellation in Stripe's customer
portal. ViauCloudy creates the products and prices in your Stripe account by itself, and learns about payments
through a **webhook**: a message Stripe sends to your server after every payment, renewal or cancellation.

You do not need Stripe for family and friends: give them a free plan (price 0) or a complimentary
subscription in **Admin → Users**.

Stripe dashboard links below are as of 2025/2026. Stripe moves menus around, but the direct links keep working.

[1. Test mode first](#1-start-in-test-mode) · [2. Keys](#2-api-keys) · [3. Webhook](#3-the-webhook) ·
[4. Customer portal](#4-customer-portal) · [5. Plans](#5-plans-prices-trials-and-coupons) · [6. Test](#6-test-a-purchase) ·
[7. Going live](#7-going-live) · [Before you sell](#before-you-sell) · [Troubleshooting](#troubleshooting)

## What you need first

- A Stripe account (free to create; Stripe charges a fee per payment).
- ViauCloudy reachable from the internet over **HTTPS** at its `PUBLIC_URL`, because Stripe must be able to
  deliver the webhook ([remote-access.md](remote-access.md)). Only testing on your home network? See
  [Testing without internet access](#testing-without-internet-access).
- E-mail set up in **Admin → Settings → Email** is recommended, so customers get account e-mails.

## 1. Start in test mode

Stripe has a **test mode** (newer accounts: a **sandbox**) where nothing is charged and the test card
`4242 4242 4242 4242` always works. Switch to it with the *Test mode* / sandbox switch in the dashboard.
Keys that start with `pk_test_` / `sk_test_` belong to test mode. Do the steps below in test mode first, then
repeat them for live mode ([step 7](#7-going-live)).

## 2. API keys

1. Stripe dashboard → **Developers → API keys** (<https://dashboard.stripe.com/test/apikeys>).
2. Copy the **Publishable key** (`pk_test_...`) and the **Secret key** (`sk_test_...`; click *Reveal*).
3. In ViauCloudy: **Admin → Settings → Payments**, paste both keys and set the **currency** you sell in
   (for example `eur`). Save. Only the owner account can change secret keys.

The secret key gives full access to your Stripe account: never share it. You can also put the keys in `.env`
(`STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`). They then win over the dashboard and are shown read-only there.

<details>
<summary>Advanced: a restricted key instead of the secret key</summary>

Under **Developers → API keys → Create restricted key** you can limit what the key may do. ViauCloudy uses:
Customers (write), Products (write), Prices (write), Checkout Sessions (write), Customer portal (write),
Subscriptions (write) and Invoices (read). If a feature fails with a permission error from Stripe, the server log
names the missing permission.

</details>

## 3. The webhook

1. Stripe dashboard → **Developers → Webhooks** (<https://dashboard.stripe.com/test/webhooks>) →
   **Add endpoint** (newer dashboards: **Add destination**, then choose *Your account* and *Webhook endpoint*).
2. **Endpoint URL:** your `PUBLIC_URL` followed by `/api/v1/billing/webhook`, for example
   `https://watch.example.com/api/v1/billing/webhook`.
3. **Events to send.** Select exactly these six:

   | Event | What ViauCloudy does with it |
   |---|---|
   | `checkout.session.completed` | activates the subscription right after payment |
   | `customer.subscription.created` | records a new subscription |
   | `customer.subscription.updated` | plan changes, renewals, scheduled cancellations, payment problems |
   | `customer.subscription.deleted` | ends the subscription |
   | `invoice.paid` | keeps the paid-until date current |
   | `invoice.payment_failed` | marks the subscription as past due |

   Other events are accepted and ignored. Any API version is fine: ViauCloudy reads the current state of the
   subscription from Stripe for every event.
4. Save, open the new endpoint and reveal its **Signing secret** (`whsec_...`).
5. In ViauCloudy: **Admin → Settings → Payments → Webhook signing secret**: paste it and save (or set
   `STRIPE_WEBHOOK_SECRET` in `.env`).

Each webhook endpoint has its own signing secret, and test and live mode are separate endpoints.

## 4. Customer portal

Customers change their card, see invoices and cancel in Stripe's customer portal (the **Manage billing** button
on their account page). Stripe only opens it after you saved its settings once, separately in test and live mode:

1. Stripe dashboard → **Settings → Billing → Customer portal** (<https://dashboard.stripe.com/test/settings/billing/portal>).
2. Choose what customers may do (update payment methods, view invoices, cancel subscriptions). Leave
   **switching plans** off: customers switch plans on your ViauCloudy account page, which applies each plan's
   screens and quality limits.
3. **Save**.

## 5. Plans, prices, trials and coupons

Plans are managed in **Admin → Plans & pricing**: name, description, monthly or yearly price, number of screens and
profiles, maximum quality (480p to 4K) and which libraries are included. ViauCloudy creates a matching Product
and Price in Stripe the first time a plan is sold. Do not edit those prices in Stripe.

- **Changing a price** creates a new Stripe Price for new subscribers. Existing subscribers keep paying their old
  price.
- **Currency:** each plan has its own currency. The three starter plans are created in US dollars: change the
  currency on each plan if you sell in another one.
- **Free trial:** set the plan's trial days. Checkout then starts with a free trial period (Checkout still asks
  for a card, which is charged when the trial ends). Each account and each card get **one** free trial: see
  [One free trial per card](#one-free-trial-per-card).
- **Coupons:** promotion codes you create in Stripe (**Product catalog → Coupons**, then add a promotion code)
  can be entered on the checkout page.
- **Free plans** (price 0) are activated right away, without Stripe.
- A plan with subscribers cannot be deleted. Deactivate it instead: it disappears from the storefront, and
  existing subscribers keep it.

### One free trial per card

Anyone can open a new account (unless you close sign-up), so trials are also limited per **card**: ViauCloudy
remembers Stripe's fingerprint of the card (or bank account) that started a trial, which is the same in every
Stripe customer.

- A new account that pays with a card that already had a trial on another account still sees the trial on
  Stripe's checkout page: which card will be used is only known after paying. Nothing is charged.
- A few seconds later Stripe's webhook reports the new subscription, and ViauCloudy **cancels it at once**. The
  audit log (**Admin → Audit log**) gets a `billing.trial_reused` entry that names both accounts: the new one and
  the one whose trial that card started.
- What the customer sees: the return page cannot confirm the plan (it keeps "Confirming your subscription…", and
  after about 45 seconds says it is still confirming; rarely the plan shows for a moment first); the account page
  shows no plan and offers the plans again. ViauCloudy sends no e-mail about it. Choosing a plan again opens Checkout **without** a trial: the
  first payment is taken right away, and the plan starts as usual.
- The account that had the trial first keeps it. Payment methods without a fingerprint (some wallets) are not
  checked.
- A customer asks why their trial disappeared: the card already had one. If that is fine with you (say, two
  family members with one card), give the second account a complimentary period (**Admin → Users →** the
  member **→ Grant complimentary plan**, with an end date); otherwise they subscribe again without the trial.

## 6. Test a purchase

1. Sign out, or use a private browser window, and create a customer account on your storefront.
2. Choose a plan. On Stripe's checkout page pay with card `4242 4242 4242 4242`, any future expiry date, any CVC.
3. You return to the account page. The subscription is active within seconds, and the plan's limits apply.
4. In Stripe: **Developers → Webhooks →** your endpoint shows the events as delivered (HTTP 200).
5. Try **Manage billing**, and cancel the test subscription there.

## 7. Going live

1. Complete your Stripe account (**Activate payments**: business details, bank account).
2. Switch the dashboard to **live mode** and repeat steps 2–4 with the live keys (`pk_live_...`, `sk_live_...`):
   a **new** webhook endpoint with its own signing secret, and the customer portal settings for live mode.
3. Replace the three values in **Admin → Settings → Payments**.
4. **Before switching**, end test subscriptions on test customer accounts (**Admin → Users → the user →
   subscription → revoke**) or delete those accounts. Plans are linked to new live Products and Prices
   automatically at the first live sale.
5. Make one real purchase with your own card and refund it in Stripe.

## Before you sell

- **Content rights.** You need a streaming licence for every title you sell access to, in every country you
  sell to. Stripe's terms forbid selling access to content without the rights holder's permission, and Stripe
  can close such accounts and hold back payouts.
- **Metadata licences.** A paid service needs commercial licences from TMDB and TheTVDB ([metadata.md](metadata.md)).
- **Terms and privacy.** Your storefront links to **Terms of use** (`PUBLIC_URL/legal/terms`) and **Privacy**
  (`PUBLIC_URL/legal/privacy`). Their content must be yours: subscription and cancellation terms, refunds, who
  runs the service, and what personal data you keep (accounts, watch history, payments via Stripe). Enter them in
  **Admin → Settings → Legal**: your name or company (`legal.operatorName`), a contact e-mail address, and each
  text either written there (Markdown, e.g. `# Heading`, `**bold**`, lists) or as a link to where you already
  publish it (`https://...`). The apps read them from `PUBLIC_URL/api/v1/system/legal`.
- **Taxes.** By default ViauCloudy charges exactly the plan price: include any VAT or sales tax in your prices.
  Selling subscriptions to consumers can create tax obligations in the customer's country (for example EU VAT on
  digital services). Get advice for your situation. To let Stripe work out the tax instead, use
  [Stripe Tax](#automatic-tax-with-stripe-tax).

### Automatic tax with Stripe Tax

With **Admin → Settings → Payments → Automatic tax** (`billing.automaticTax`) switched on, every new Checkout
uses [Stripe Tax](https://stripe.com/tax): Stripe calculates sales tax / VAT from the customer's billing
address, which Checkout then asks for (and saves on the Stripe customer). Stripe charges a fee for each
transaction it calculates tax for.

1. In Stripe, open **Tax** ([dashboard.stripe.com/tax](https://dashboard.stripe.com/tax)) and set it up: your
   business address (head office), and the **registrations** for the countries / states where you collect tax.
   Stripe only adds tax where you have a registration.
2. In the Tax settings, set the **default tax behavior**: whether your plan prices **include** tax (the customer
   pays the plan price, tax is part of it) or tax is **added** on top. ViauCloudy's prices do not say this
   themselves, so Stripe needs the default, otherwise Checkout is refused.
3. Also in the Tax settings, choose a **default product tax code** that fits streamed video subscriptions; Stripe
   uses it for the products ViauCloudy creates.
4. Switch on **Automatic tax** in ViauCloudy (test mode first, [step 6](#6-test-a-purchase)): Checkout now asks
   for the billing address and shows a tax line.

It applies to new Checkouts only. Subscriptions that already exist keep being billed as before; change them in
the Stripe dashboard if they should be taxed too. Switching it off again stops tax on new Checkouts.

## Testing without internet access

To test payments before ViauCloudy is reachable from the internet, forward Stripe's test webhooks with the
[Stripe CLI](https://docs.stripe.com/stripe-cli) on any computer in your network:

```bash
stripe login
stripe listen --forward-to http://192.168.1.10:8080/api/v1/billing/webhook
```

`stripe listen` prints a signing secret (`whsec_...`) that is valid while it runs: put it in **Admin → Settings →
Payments → Webhook signing secret**. Checkout and the return to `PUBLIC_URL` work on your network as long as
`PUBLIC_URL` is an address your browser can open.

## Troubleshooting

Look at the endpoint in **Stripe → Developers → Webhooks**: each delivery shows the HTTP status and ViauCloudy's
answer. The server log (`sudo docker compose logs server | grep -i stripe`) shows each processed event as
`stripe webhook`.

| What Stripe shows | Meaning and fix |
|---|---|
| Timed out / could not connect | Stripe cannot reach `PUBLIC_URL` from the internet: check [remote access](remote-access.md), and that the URL is HTTPS for live mode. |
| `400` with `Invalid Stripe webhook signature` | The signing secret in ViauCloudy does not belong to this endpoint (test vs live, or an old endpoint). Copy it again. |
| `400` with `Missing Stripe-Signature header` | Something between Stripe and ViauCloudy changed the request: the endpoint URL points at another proxy or page. |
| `503` with `billing_not_configured` | The secret key or the webhook signing secret is missing in **Admin → Settings → Payments**. |
| `404` | Wrong endpoint URL. It must end in `/api/v1/billing/webhook`. |
| Checkout says the plan is not available / Stripe error in the log | Wrong or test/live-mixed keys. Check that publishable and secret key are from the same mode. |
| Customer paid but is not active | Webhook deliveries failed (see above). Stripe retries failed deliveries for several days; once fixed, use **Resend** on the failed event. |
| A new customer's free trial was canceled right after Checkout | Their card already had a trial on another account: see [One free trial per card](#one-free-trial-per-card) (audit log entry `billing.trial_reused`). They can subscribe again without the trial. |
| "Manage billing" fails | Save the customer portal settings in Stripe ([step 4](#4-customer-portal)) for this mode. |
| Checkout fails after switching on **Automatic tax** (log: `Stripe Tax has not been activated`, `tax_behavior`, `origin address`) | Finish the Stripe Tax setup ([Automatic tax](#automatic-tax-with-stripe-tax)): head office address and a default tax behavior, in the same mode (test / live) as your keys. Or switch **Automatic tax** off again. |
