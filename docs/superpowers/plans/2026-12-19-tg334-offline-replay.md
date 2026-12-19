# TG-334 Offline delivery and final failure

## Plan for independent review

Decision [13097](https://edua56621636.atlassian.net/browse/TG-334?focusedCommentId=13097) calls for one offline action queue and a visible final failure. Keep driver trip progress on its independent path.

1. Characterize the shared API queue with synthetic tickets, reviews, an in-memory adapter and a fake clock. Observe persistence, reconnect, backoff, a restart and a successful last attempt.
2. Compare the public listener's final events after a failed and successful replay. Check whether a transport failure reported by the installed Supabase client consumes server rejection attempts. Do not call a live endpoint.
3. Review recovery, ownership and delivery guarantees before connecting any screen or retiring an existing queue. No app or service changes in this PR.

## Findings on 0fd088a5

Both providers initialize the API queue. Both OfflineBanner components consume pending mutations and processing status. The rider also mounts useOfflineSync for the separate utility queue. Searches found no app call to executeOrQueue or offlineQueue.enqueue. The Help forms call supportService.createTicket directly. The following reproductions exercise the underlying queue before any screen integration.

Run from packages/api without application credentials. The Supabase client uses a local fetch stub, a reserved invalid hostname and synthetic data only.

```sh
pnpm exec vitest run --maxWorkers=1 offlineDelivery.test.ts offlineQueue.test.ts offlineMutations.test.ts
TG334_REPRO=1 pnpm exec vitest run --maxWorkers=1 offlineDelivery.test.ts
```

The first command passed 25 checks, with the two diagnostic cases disabled. Both new restart checks failed when the simulated new app instance received empty storage and passed after restoring its own adapter. A later review could still complete after a rejected ticket exhausted its attempts.

The second command passed four controls and exposed two failures.

1. With a queued ticket and a connected device, reject attempts at seconds 0 and 30. At second 90, compare successful delivery with another rejection. Both sequences emitted identical action, retry count and processing status to the listener. Both ended idle with no pending work. A console warning cannot inform the person who wrote the ticket.
2. Keep the device connected but fail fetch before the test server receives any request. The installed Supabase client returns response status 0 and a plain error object with an empty code and the message `TypeError: Network request failed`. The ticket service throws this object. The queue checks network messages only on Error instances. The third attempt removes the ticket, so restoring connectivity at second 120 delivers nothing. In the control, throwing a network TypeError retained the ticket through the outage and the fake server accepted it once on recovery.

## Proposed implementation order

1. Review access, dispatch and money boundaries with the independent reviewer before editing the shared registration, providers or callers. Use the API queue as the proposed single owner for review and support work. Keep existing driver trip storage, quarantine of legacy ride completions and SOS behavior outside this change.
2. Bind work to the submitting account, wait for session and storage restoration before replay, and isolate notices across sign-out and account changes. Keep payloads and free text out of logs and notices. Inspect legacy `@tricigo/offline_queue` entries before retiring the utility hook. Never replay entries with unverified ownership or blindly copy them into `@tricigo/offline-queue`.
3. Separate a transport outage from a confirmed rejection. A missing response can follow an accepted request. Preserve the review service's existing duplicate checks. Establish idempotent ticket creation or explicit reconciliation before any automatic ticket replay. The direct ticket insert has no client request identifier. The outage test simulates failure before delivery only.
4. Keep a final failure distinguishable from success after the pending list empties. Show a localized notice for the right action in both apps, including while online and after restart until acknowledged. Preserve an unsent draft if storage fails. Do not promise successful delivery when queuing. Replace the diagnostic comparison with explicit success, retry and terminal failure assertions once the interface is agreed.
5. Verify the Help and rating callers with synthetic data, including existing reports, retries, storage failure, restart, account change, late responses and connection flapping. Run the existing driver trip recovery and banner tests. Check both apps on Android and iPhone in Spanish, English and Portuguese before release. No device checks or live writes were performed here.
