# A request can arrive more than once (TG-499)

One tap, one call in the app, two or three requests in the server. This is why it happens, what each
write of the two apps does when it happens, and what is left to decide.

## Why

React Native sends every request on Android through OkHttp (`NetworkingModule`, client built by
`OkHttpClientProvider.createClientBuilder`). It sets no timeouts and leaves
`retryOnConnectionFailure` as it comes: `true`. With it, `RetryAndFollowUpInterceptor` sends the request
again when the connection breaks, even after the request left ("the request may have been sent"): once
more over a new connection if the broken one was already open, and once per address of the server.
The app sees one call and the last answer.

Measured with the version that React Native 0.83.4 carries (OkHttp 4.9.2,
`react-native/gradle/libs.versions.toml`), on a JVM. The server reads the POST and drops the connection:

| Connection | POSTs received | The app sees |
|---|---|---|
| new, 1 address | 1 | `IOException` |
| new, 2 addresses | 2 | `IOException` |
| already open, 1 address | 2 | `IOException` |
| already open, 2 addresses | **3** | `IOException` |
| already open, 4 addresses | 5 | `IOException` |
| HTTP/2 (what the apps speak), already open, 2 addresses | **3** | `IOException` |
| already open, 2 addresses, `retryOnConnectionFailure(false)` | 1 | `IOException` |

If the connection breaks once and the next copy gets through, the app sees the answer to the **second**
copy. Three `add_tip` in the same second on a device were this. The programs are `docs/qa/tg499/*.java`.
They need these jars in `lib/`: okhttp 4.9.2, okio 2.9.0 and kotlin-stdlib 1.4.10, and for `H2`
mockwebserver 4.9.2, junit 4.13 and hamcrest-core 1.3.

```bash
CP="$(ls lib/*.jar | tr '\n' ':')."; javac -cp "$CP" *.java && for p in Resend H2 OneShot; do java -cp "$CP" $p; done
```

A person who gets no answer and taps again does the same, on any phone and on the web. iOS was not
measured.

**The rule for a new write:** the server decides that a repeat is a repeat. Either the app sends an id
or a key that it keeps for that attempt, or the row itself says it. The answer to the repeat is the
answer to the first one, not an error.

## What each write does

### Fixed here: it was double, or it said something false

| Write | Before | Now (00863, unless it says another) |
|---|---|---|
| Scheduled ride | One ride per copy: it does not count as an active ride. Several drivers at the same door | The same ride within 2 minutes is not booked again, and the message says where it is. With the id of the 2.0.0, the app gets its ride |
| Ride for now | One ride (unique index), but the app heard "you already have a ride" | The id goes first, and `createRide` reads its own ride back |
| Stop of a ride (1.8.1, and "add a stop") | The same stop two or three times; the driver has to mark each one | One stop, with its id. The fare and the distance stay the same (checked with the recalc of 00795) |
| Lost item | Several reports, and a push to the driver for each one | One report, one push |
| Safety report, SOS | Several cases for the team | One case. An SOS is never refused |
| `broadcast-emergency` (SMS of an SOS) | The copy got a 429 and the app said that no contact was told, with the SMS already out | It waits for the first one, up to 35 s, and answers with the contacts that were texted (Edge Function). The call to 106 opens before, without waiting |
| Ticket, message on a ticket | Several | One |
| Dispute | The copy failed (one per ride), so the app showed an error and never marked the ride as disputed | The copy answers with the dispute |
| Company from the fleet form, and from the company form of the 1.8.1 (`register_corporate_account`) | Two companies waiting, with the drivers in one of them | The account that is already waiting |
| `link-phone` | "Wrong code", with the phone already linked | Linked: the code that was right less than 3 minutes ago still is (Edge Function) |
| Login (`verify-otp`), with an older code of the number still active | "Wrong code": the check compared with the older one. Without an older code it was already safe | The same rule, whatever the check said (Edge Function) |

### It was already safe

- **Tip:** one per ride (00818). **Gift:** `send_gift` has a key since 00518; the race between two copies
  is PR 2112 (00828).
- **Accept, reject, steps of the trip, "I finished", charge:** they lock the ride and check its state. The
  copy gets an error and the app reads the ride again. Nothing is charged twice.
- **Cancel:** the copy finds the ride closed, and the apps take it as done.
- **"Raise your offer":** the copy gets `too_soon` and the fare goes up once.
- **Split fare:** unique per ride and person. **Review and its tags, referral code, sign-up code:** unique.
- **Trusted contact, employee of a company:** unique per phone and per person.
- **Saved places, profile, preferences, settings, position, push token, read marks:** the whole value is
  written again, the same one.
- **Ask for help, answer the driver, "my vehicle", report a review, block:** one row, or they check first.
- **Company form of the 2.0.0:** it has a key (00793). **Chat, ticket, vehicle and documents of the
  2.0.0:** they send their id.
- **Login code:** one SMS per minute and number.

### Double or wrong, and left as it is

| Write | What happens | Why it is left |
|---|---|---|
| Chat of the 1.8.1 | The message appears two or three times | The 2.0.0 sends `client_key`. The same word twice is also something people write |
| Documents, vehicle and selfie of the 1.8.1 | Two equal files or rows for the reviewer | The 2.0.0 sends ids. Before the approval, a vehicle takes the place of the one before |
| Card top-up (`create-netopia-payment-intent`, `create-stripe-payment-intent`) | One or two unpaid attempts more, that count for the limit of attempts | Nothing is charged until somebody pays, and each payment is credited once |
| Driver cancels before the pickup (since 00753 the ride goes back to the search) | "Could not cancel", and the trip leaves the screen seconds later | One cancellation, one strike. The right answer needs `cancel_ride` to know who left; not worth touching it for a message |
| Code of a delivery, when it is wrong | One typing error counts up to 3 of the 5 tries | They come back in 10 minutes |
| SOS whose copy arrives in the next minute | The contacts get the SMS twice | It is the limit of one a minute, as before. Better two than none |
| Confirmation mail, receipt by mail, new device | A mail may arrive twice | It has a limit, and it is a mail |
| `validation_events`, `app_opens` | A metric counts more | It is a count of taps, not of money |
| Recurring rides | Two equal rules | The function is off. **Give the table the trigger of 00863 before turning it on** |

### Found on the way, outside the two apps

`admin_adjust_wallet` (the panel) has no key. A browser also sends a POST again when an open connection
breaks, and then the money moves twice. It needs a key per attempt, like `send_gift`.

## Turning the retry off in the app

`retryOnConnectionFailure(false)` is not the way: that switch also gives up when the first address does not
answer. An interceptor that marks the body of each request as `isOneShot()` does what is needed: OkHttp
does not send it twice, and still changes address when it could not connect.

| Two addresses | Today | `retryOnConnectionFailure(false)` | One shot |
|---|---|---|---|
| The server drops the connection after reading the POST | 3 arrive | 1 arrives | 1 arrives |
| The first address does not answer | works | **fails** | works |
| The server closed the connection, idle for more than 10 s | works | works | works |
| The server closed the connection just now (under 10 s, HTTP/1.1) | works | **fails** | **fails** |

"Fails" is "Sin conexión" in the app, with nothing received by the server. The last row is the price of the
one shot, and how often it happens in Cuba is not known.

It goes in `OkHttpClientProvider.setOkHttpClientFactory`, from a config plugin, so it is native: 2.0.0 or
later, never an OTA. It is a proposal, not part of this change. It would not remove the need for the rule
above: a person can tap twice, and the installed apps keep the old client.
