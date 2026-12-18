# TG-12 item 5 — driver offer expiry

Check the boundary between the clock helpers, AppState and the actual offer
card. The existing rejection tests press the decline button. Expiry must
call the separate expiry callback once without accepting or refusing a ride.

1. Use the real IncomingRideCard, a fake clock, simulated AppState events,
   synthetic ride data and the screen-test HTTP harness. Keep device time an
   hour ahead of the server. Observe visible seconds and callback arguments.
2. Advance wall time without interval ticks. Resume before, at and after the
   deadline. Cover a card first mounted in the background, a repeated active
   event, an extended offer for the same ride, cleanup and a pending accept.
3. Run negative controls in disposable test copies. Exercise a tap between
   ticks when the server deadline has already passed separately. Distinguish
   what the card requests from the server's actual decision.
4. Run relevant card, store and clock tests, then the driver suite, type
   checking and targeted lint. Record local evidence and remaining work.

No change to dispatch, ride state or telemetry. No live offers. Android
timer suspension, sound, lock screen, push delivery, opening the app and
the server verdict all require separate verification.
