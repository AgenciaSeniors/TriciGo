# TG-7 · Passenger card colors

The driver suite checks the classes passed to Card and TintedCard against the
compiled NativeWind rules. The passenger app has its own Tailwind config and
different call sites. A passing driver test cannot establish what those produce.

1. Run the existing driver check against passenger sources in an isolated copy.
   Include missing tokens, overridden light and dark colors and inline styles
   as negative controls. Inspect important utilities separately.
2. Share the compiler and scanner through test code only. Run each app's
   check with its own config, routes and components, including shared fleet
   cards. Treat existing failures as findings to verify before changing any UI.
3. Verify both suites, types, lint and locale parity. Check pending UI drafts
   in isolation. Leave device inspection and design approval to the redesign.

The scanner reads source text. It never imports a route or calls a service.
There are no changes to production code, credentials, ride state or money.

## Findings on 0fd088a5

Running the unmodified driver guard in the passenger app reported four
instances of bg-primary-50 losing in dark mode to dark:bg-cuban-dark-elev1.
They are the corporate billing summary, the referral card and two gift cards. The
light rule wins in light mode. The design owner still needs to decide if
these cards should have a separate dark accent. No visual change is implied.
The passenger suite compares the exact multiset of findings, ignoring line
offsets. A new finding or removal requires checking the screen and updating
the expectation. The driver suite still expects zero findings.

The original check also missed undefined important colors. NativeWind stores
those in the important rule list. The shared test reads both lists. In an
isolated copy put the following JSX in a temporary TSX file under the client
src directory and run the passenger test. The original scanner missed the
first pair. The new one reports eight additional findings in total. The
paired important colors on the fifth card are valid.

~~~tsx
<Card className="!bg-unknown-tgseven dark:!border-unknown-tgseven" />
<Card theme="dark" className="bg-primary-50" />
<Card theme="light" className="bg-orange-50" />
<Card className="!bg-orange-50 dark:bg-neutral-800" />
<Card theme="dark" className="!bg-orange-50 dark:!bg-neutral-800" />
<Card variant="filled" className="bg-primary-50" />
~~~

Each app passed again after removing the temporary fixture. Each passed
with the TSX changes from #1728 and #1791 applied separately in a copy.
For #1520, #1578 and #1609 the TSX patches already conflict with master.
Only the changed TSX source snapshots were scanned individually against
the current config. This establishes neither mergeability nor runtime behavior.

The scanner sees literal classes on Card and TintedCard elements. It cannot
evaluate arbitrary variables, resolve which branch of a dynamic expression
runs, or judge contrast on a phone. Check the four cards in both themes on
a small Android phone and iPhone before accepting the redesign.
