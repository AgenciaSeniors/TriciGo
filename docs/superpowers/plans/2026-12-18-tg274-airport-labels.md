# TG-274 · Name each airport destination once

On the airport hub, render all four cards with an empty guide feed.
Check each visible destination, URL and distance against the source
record. The current fixed "Al" prefix produces "Al El Vedado" and
"Al La Habana Vieja". Remove only that prefix. The section heading
already explains the origin. Do not edit route records, estimates,
metadata, guide selection, pricing, or other transport pages.

Run airportReflow, cubaPages and untranslatedText, then type check
the web project, lint the touched files and check locale parity.

On 435897fa the hub returned Al El Vedado instead of El Vedado. The
hub case failed and all four detail controls passed. Removing the prefix
made the new assertions pass for all four routes. The three targeted
files passed 58 tests. Type checking, lint and i18n parity also passed.
The check renders the real hub with a stubbed public blog feed. It does
not verify live road distances or device layout.
