# Finding the rider and driver entry points

The public home route apps/web/src/app/page.tsx renders HomeClient.tsx. Both registered audiences use this route. At 211848f6 no feature flag or sign-in gates the landing page itself. The page provides navigation and store links. It does not request a ride, activate a driver or establish service availability in a city.

The hero action uses home.hero_cta from the web translations and links to /book. That route has its own sign-in check. HomeStoreButtons appears in the hero and the final download section. Both instances use PLAY_STORE_CLIENT and APP_STORE_CLIENT from apps/web/src/lib/storeLinks.ts. The service cards lead to individual information pages.

The driver section uses PLAY_STORE_DRIVER and APP_STORE_DRIVER from the same module. Its separate information link goes to /conductores. The section label, its heading and the link text remain literal Spanish in HomeClient.tsx in this revision. The English and Portuguese guides retain those visible labels so drivers can locate the correct store links.

For a static check, inspect both HomeStoreButtons instances and compare the two driver destinations with the rider destinations. Check the /book and /conductores links separately. No visit to a store, sign-in or download is needed.
