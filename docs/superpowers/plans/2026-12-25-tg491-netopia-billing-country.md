# TG-491: the real country in NETOPIA's billing block

Date: 2026-12-25. Branch `claude/tg491-netopia-billing-country`. Nothing here is deployed.

## The problem

`create-netopia-payment-intent` and `create-netopia-recharge-intent` filled NETOPIA's billing block with the same placeholder for everybody since the sandbox days: "București, Romania" (642), a Romanian phone when the account had none, and "TriciGo User" when it had no name.

## What is sent now

| Field | Value |
|---|---|
| `country`, `countryName` | The country the person chose. If they did not choose, or the app does not ask yet, the one of the phone their account **confirmed** (`auth.users.phone` + `phone_confirmed_at`), read by the server when the payment starts |
| `phone` | The confirmed phone, or empty. On `/recargar`, the one the payer writes |
| `firstName`, `lastName` | The account's name, or empty. On `/recargar`, the name the payer wrote |
| `city`, `state`, `postalCode` | Empty: nobody is asked for them. `+53` says Cuba, not Havana: TriciGo works in the 16 provinces |
| `email` | The account's real email, or `noreply@tricigo.com` as before. On `/recargar`, the payer's |

- **Nothing is made up.** With no country the payment does not start: 422 `billing_country_required`, before the intent is written and before NETOPIA is called. A code that is not a country is 400 `invalid_billing_country`; it never falls back to the phone.
- **On `/recargar` the country is always asked.** The only phone on the page is of the person who receives.
- **With an empty phone or email, NETOPIA's page stops to ask for both** before the payment (sandbox, 2027-01-02). It takes any country's number. Nobody has a confirmed phone on `/recargar`, so the page asks for the payer's: it goes only to NETOPIA, never to the row, which the recipient can read.
- **The list** is `packages/utils/src/billingCountry.ts` (243 countries, ISO number, calling code, names in the three languages), copied in `supabase/functions/_shared/billing-country.ts`. A test compares the two texts.
- **"País de la tarjeta"** is in the web wallet, the company page, `/recargar`, and the recharges of the rider, the company and the driver in the apps. It starts with the country of the phone the account confirmed (`authService.getConfirmedPhone`, from the session): `users.phone` proves nothing (00599).
- **The screen does not decide it.** The session of a device can keep the phone it had before (`verifyPhoneLink` changes it on the server only). So the screens send `billing_country` only when the person chose it, and otherwise `billing_country_shown`, the one on the screen. If that is not the one of the phone confirmed now, nothing starts: 422 `billing_country_required` with the `country` of now (or null), which the screen shows before the person pays again. The functions of today ignore both fields.
- **Shared calling codes:** Jersey, Guernsey, the Isle of Man, Mayotte and Bonaire are told by the digits that follow; +590 (Guadeloupe, St. Barthélemy, St. Martin) says none and is asked. An installed app with a +590 phone gets the 422 and its text.
- Installed apps (1.8.1) send no country: a `+53` account pays as Cuba, also with a card from another country, until its app is updated. One whose confirmed phone says no country sees "Elige el país de tu tarjeta en tricigo.com.", where the field already is. That is an account with no phone in `auth.users`, one that never confirmed it, or `+383` (Kosovo has no ISO number).
- The payment of the person's own wallet, or of their company, keeps the declared country in `payment_intents.metadata` (`card_country`, `card_country_from`: `form` or `phone`), to tell later whether the payments of one country are declined. On `/recargar` it goes only to the log: the row belongs to the person who receives.

## Before deploying: one payment in NETOPIA's sandbox

NETOPIA's documentation could not be read from the session that wrote this (its hosts do not resolve there), so **which billing fields may be empty is not verified**. If one may not, every payment would fail. With the sandbox key, this has to answer with a `paymentURL`:

```bash
curl -sS https://secure.sandbox.netopia-payments.com/payment/card/start \
  -H "Authorization: $NETOPIA_SANDBOX_API_KEY" -H 'Content-Type: application/json' -d '{
  "config": {"notifyUrl": "https://example.com/n", "redirectUrl": "https://example.com/r", "language": "es"},
  "payment": {"options": {"installments": 0, "bonus": 0}, "instrument": {"type": "card"}, "data": {}},
  "order": {"posSignature": "'"$NETOPIA_SANDBOX_SIGNATURE"'", "dateTime": "2026-12-26T12:00:00.000Z",
    "description": "TG-491 billing check", "orderID": "tg491-check-1", "amount": 20.6, "currency": "USD",
    "billing":  {"email": "test@example.com", "phone": "", "firstName": "", "lastName": "", "city": "", "country": 192, "countryName": "Cuba", "state": "", "postalCode": "", "details": "TriciGo wallet recharge"},
    "shipping": {"email": "test@example.com", "phone": "", "firstName": "", "lastName": "", "city": "", "country": 192, "countryName": "Cuba", "state": "", "postalCode": "", "details": "TriciGo wallet recharge"},
    "products": [{"name": "TriciGo wallet recharge", "code": "WALLET_RECHARGE", "category": "service", "price": 20.6, "vat": 0}], "data": {}}}'
```

**Done on 2027-01-02:** accepted with these empty fields and paid, status 3, with the card without 3-D Secure. The one with 3-D Secure got to the page of the bank (status 15) and was not finished: NETOPIA does not document its code.

**Then finish it:** open the `paymentURL` and pay with a sandbox card, until the notice of a paid order. A start that is accepted does not prove that the bank step takes the empty fields.

If it refuses an empty field, that field has to be asked for on the form, not filled in for the person. Both functions keep which fields were refused in `payment_intents.error_message`, by name.

**Order:**

1. The sandbox payment.
2. The merge, which deploys the web. The functions of today ignore the extra field.
3. The apps, so whoever has a `+53` phone and a card from another country can say so.
4. **The two functions, last, and only with Eduardo's OK:** from then on NETOPIA reads the country of the card in every payment. Before deploying, compare what is deployed with `master`: a deploy uploads everything that changed since.
   1. `create-netopia-recharge-intent` first: there the payer always chooses.
   2. `create-netopia-payment-intent` after its first payments go well.
   3. After each one, start one real payment and check that it answers with a `paymentURL`, without paying it.
5. **Going back** is redeploying the two functions from `c9516bc85`. Do it if a start fails with a refused field, or if the payments of one country begin to be declined:

```sql
select metadata->>'card_country' as country, metadata->>'card_country_from' as from_, status, count(*)
from payment_intents where payment_provider = 'netopia' and metadata ? 'card_country'
group by 1, 2, 3 order by 1, 2, 3;
```

The functions cannot go before the web: `/recargar` as it is today would get a 422. How many people who paid from an app would get the 422 there (read only, to run before step 4):

```sql
select count(distinct p.user_id) from payment_intents p join auth.users a on a.id = p.user_id
where p.payment_provider = 'netopia' and p.metadata->>'source' is distinct from 'diaspora'
  and (coalesce(a.phone, '') = '' or a.phone_confirmed_at is null);
```

## The region rule: not touched

Both functions refuse some countries by reading `cf-ipcountry`. The rule is as it was, and a test per country holds it.

- Supabase documents `cf-ipcountry` as one of the headers its gateway writes in the logs. It does not say whether a function receives it, and offers no country to a function. What a function does receive is the person's address, in `x-forwarded-for` (`rate_limits` keeps keys such as `create-netopia-pi:<ip>`).
- **When reading `function_edge_logs`, look at the method:** the web also sends an OPTIONS, which answers 200 before the rule.
- Each payment that is opened now logs `[netopia] payer`: the intent, the country of the card and where it came from (`form` or `phone`), the `cf-ipcountry` the function got, which headers of a fixed list arrived (the ones that could carry a country) and how many others, never a value nor a name of anybody else. The first payment after the deploy says what arrives:

```sql
select timestamp, event_message from logs
where source = 'function_logs' and event_message like '%[netopia] payer%'
order by timestamp desc limit 5
```

**A payment the rule refuses** gets 451 `region_unsupported`: the app calls the function straight from the phone, so the phone's address is the one that counts. The app and the web have their text for it, and `/recargar` from abroad goes on working. The two Stripe functions read the same header (Stripe is off). Changing the rule is Eduardo's decision.

## Check the tunnel from outside (point 1 built on 2027-01-02, point 2 not built)

The watchdog of the VPS (`ops/squid/healthcheck.sh`) goes through the tunnel at `127.0.0.1:13128`, with a token it signs with the VPS's own secret. It cannot see a port closed to the internet, a different secret in Supabase, or another address in `platform_config`.

The port was closed to the internet by `firewalld`, the second firewall of the VPS, until 2027-01-02. Eduardo decided to keep the tunnel, and it was opened that day.

1. **Built: an outside check in the function that already runs outside.** What changed from the text below: the address comes from where `mint-netopia-proxy-credential` takes it, because the app uses that one over `platform_config`. States, answers and how to close the port: `ops/squid/README.md`. The proposal was: `proxy-health?probe=1` runs every 5 minutes from Supabase and only tries nginx (`/np-proxy/`). Add one more step: read `netopia_proxy_host` and `_port` as the app does, open a TCP connection, and send `CONNECT secure.mobilpay.ro:443` with a token signed with `NETOPIA_PROXY_HMAC_SECRET`, the secret the app's tokens are signed with. `200` is ok, `407` means the two secrets differ, no answer means the port is closed. It is a new layer (`tunnel_public`) with the alert the function already has. No new secret and nothing on the VPS.
2. **What no probe sees: whether phones get through.** Compare, per day, the tokens given (`mint-netopia-proxy-credential` answering 200) with the tunnels squid accepted from other addresses than its own. Tokens and no tunnels means the problem is in the phones. Since point 1, squid also logs the tunnels of the check, from addresses of Supabase: leave them out.
