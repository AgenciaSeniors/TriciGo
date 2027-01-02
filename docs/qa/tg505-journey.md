# TG-505 | La Parada to the Malecón

## Review build

This variant is for local review. The default opening is unchanged by the journey switch. On a configured development machine, start the web app from the workspace root in PowerShell.

```powershell
$env:TG505_JOURNEY = '1'
pnpm --filter @tricigo/web dev
```

Open http://localhost:3001/ locally. Restart with `$env:TG505_JOURNEY = '0'` to compare the earlier street pickup. The page only imports JourneyHome when NODE_ENV is development and the switch is 1. The production branch always renders HomeClient. No public preview URL or database change is needed. The structured data stays in page.tsx.

The separate portable review uses the same React components with local navigation fixtures and Spanish copy. TriciGo-Viaje.html embeds all media and selects immersive quality for automatic mode unless the browser requests data saving. The mobile recording shows a scripted 35-second scroll with audio off. TriciGo-Guion.html has the desktop and mobile frames and the original app gallery. The relative-file preview in Paseo-TriciGo uses the normal quality policy. Its index.html must stay next to media. Neither preview performs booking or payment. Some links can open external destinations.

## Art and interaction

* The source of La Parada is apps/client/assets/assistant at 67a88b186. The main checkout used for TG-505 does not contain that complete passenger set. The reference for La Piquera is apps/driver/assets/assistant at e0dba4fb3. The contact sheets list 11 resources per character plus the two group images. The four drivers cycle in the cast. Pancho is the only driver of the continuous story.
* New illustrated views adapt the app references. The opening and pickup each have two separate compositions. The phone is based on apps/web/public/images/screenshots/02-home.png with sample content layered over it. Its sample balance and exchange value should be reviewed before release. Short explanations of sharing and paying use AppExample with no personal data.
* The ride is a 2D composition. The Malecón uses independent layers, contact shadows, a fork occlusion mask, wheel rotation from distance, procedural gulls and lamps. In balanced and immersive modes, sea.ts projects the original illustrated water onto a moving mesh. Movement fades at the skyline. Keep the top of the water at 63.2% of the source artwork. Changing the crop requires checking that the lighthouse and buildings stay still. Breakers rise from behind the masonry, using a cached spray brush and gravity for individual drops. Muted motion follows the local animation clock. When sound is on, impacts follow the audio position, normalized for decoder padding. No second ocean image or video is fetched. The sky, water and landmarks are an illustration of Havana. Character performances and exact geography still need art review. The scroll does not lock the page or intercept input.
* Audio starts off. Sound generated the coastal ambience for this preview. The 19-second mix has a soft loop, bass roll-off and a 40% initial volume. Only chapters 5 and 6 play orilla.mp3 (114047 bytes). Sound also generated three short effects. Chapters 1, 4 and 9 play pasos.mp3, asiento.mp3 and puerta.mp3 once per sound session (35565 bytes total). Chapters 2, 3, 7 and 8 are silent. A cue is requested only after opt-in and on entering the corresponding chapter. The standalone review embeds the four MP3s. In the split file:// preview, HTMLAudioElement handles local media because file URLs cannot be fetched by Web Audio. Website and embedded playback use a gain node. The ambient volume control lives under journey options. Sound turns off when the page is hidden or the journey leaves the viewport. A late result from a previous session cannot stop a new session.
* The farewell now places Pancho on the ground beside the empty vehicle so his head and torso face the two passengers naturally. The lower caption is separate from the art on mobile.
* A motion preference takes precedence over immersive quality. A pause freezes the active canvas. A full-quality image failure falls back to the light set. The static scene is available before the canvas is active. Avoid calling decode on distant lazy images at mount since this would start the downloads early.

## Fare source and guide

* The web handler at /api/fare-bands reuses getPublicFaresServer and buildFareTable. The hook shares the table for ten minutes and selects the vehicle minimum using America/Havana each minute and on visibility changes. A missing or invalid band suppresses the amount. Never substitute the published minimum for a route quote. The booking link opens /book. No booking or payment request is made by the illustration.
* The separate offline review embeds the published minimums from https://tricigo.com/transporte and https://tricigo.com/triciclo, retrieved on 29 December 2026 in Havana (30 December 03:42 UTC). The day shown is the snapshot date. The time band still follows Havana time. The preview cannot refresh these amounts from the service.
* Below the story, the guide uses original La Parada and La Piquera portraits. The four views show pickup, vehicle choice, search and acceptance using the original TG-8 sheets from docs/qa/tg8-rider/captures (pick, ask, search and accepted). These are React Native Web renders of the passenger components with QA fixtures, not recordings from a current physical phone. HowItWorks loads only the current sheet. CSS frames the second column of each sheet, excluding the fixture amounts and driver profile. Check framing again if the source sheets change. Manual selection stops automatic advancement. Check reduced motion, data saving, the end of the sequence and replay.

## Local evidence

TypeScript with no emit, the changed web files against tools/lint-rules.config.mjs, pnpm check:i18n and git diff --check were checked. The browser run used isolated local Chrome with outside requests blocked. It covered all nine scenes, examples, keyboard dismissal, the skip link, audio activation, canvas movement and pause. Screens included 320 × 680 at 200% root font size, 360 × 740 with dark theme and reduced motion, 390 × 844, 768 × 1024, 1280 × 760 and 1440 × 900. In the portable review, the highlighted portraits went through Pancho, Yani, Rafa and Mariela without a reload. Track changes to data-lit after entering the chapter. A sample taken exactly 3.42 s after scrolling can still see Pancho because the 3.4 s interval starts when the chapter becomes active. The four-step explainer advanced automatically on desktop and allowed manual selection at 390 and 320 px. Reduced motion kept the first scene still. The visual guide loaded all 18 chapter views and all eight character sets.

The split preview was opened from file URLs. Sizes are sums of unique requested media file sizes from disk, in bytes. They include nearby images loaded speculatively by Chrome and exclude the HTML, browser protocol overhead and any server compression. The initial column is before manually selecting the indicated quality. The last column includes some common homepage assets just below the journey. This is a local request inventory, not a timing measurement on a Cuban mobile network.

| Viewport | Mode during scroll | Initial media | Through chapter 9, muted |
| --- | --- | ---: | ---: |
| 360 × 740 | Light | 324211 | 925560 |
| 390 × 844 | Immersive | 324211 | 2423761 |
| 1440 × 900 | Immersive | 217041 | 2983633 |

The standalone file has all resources and is unsuitable for measuring network demand. The split HTML includes the review shell and example routes and is about 900 KB uncompressed. The light portrait opening is 77,354 bytes. Under simulated data saving, only 622,276 bytes were specific to the paseo directory across the nine scenes. The user can turn sound on separately. Split mode keeps the MP3s separate until sound is enabled. A separate Chrome audio capture of the master bus verified the transitions from the street through the Malecón to the farewell. Both manual mute and leaving the journey closed the context.

## Reproduction

Use the web workspace test runner outside the sandbox with local fixtures and no production services. The earlier baseline used the 23 focused files below with two workers (305 cases before adding Explore). The local review ran Vitest via the shared Node installation. In a provisioned pnpm workspace the equivalent command is given below. The journey cases include the development switch, production exclusion and structured data.

```text
pnpm --filter @tricigo/web exec vitest run --maxWorkers=2 rideDemo.test homeStoreButtons.test serviceLinkNames.test serviceReflow.test publicSections.test airportFares.test airportReflow.test transporteReflow.test publicFaresReflow.test uberCubaReflow.test supportPage.test helpPromises.test blogPagination.test legalReflow.test untranslatedText.test login-otp-wait.test publicCopy.test hydrationLanguage.test publicFares.test publicFaresServer.test habanaJourney.test journeyFares.test textContrast.test
```

For a browser check, start with no saved quality, make a slow connection report 0.35 Mbps, then 5 and 15 Mbps with eight cores and six GB. The expected modes are light, balanced and immersive. Marking the same fast connection as cellular caps automatic quality at balanced. Turning data saving on forces light, even over a saved immersive choice. A browser without a connection hint or usable measurements starts in light mode. Cached and tiny responses do not qualify as throughput samples. Block the high-resolution vertical image and confirm the smaller portrait still loads. Enable sound at chapter 1. Expect footsteps, silence, one seat sound at 4, waves in 5 and 6, silence again, then a door at 9. Going back to 4 must not replay the seat sound. Mute and verify that the audio context closes. Restart, test the volume control, skip to services and confirm the new audio context also closes.

## Feature guide and sound pass

Explore follows the same characters through travel questions, five groups of examples, the three-step guest trip and four chapters for safety, balance, company accounts and drivers. See [release scope](tg505-2.0.0.md). The small portraits use the same assets as the main figures. Keep data-reason tied to the subject so reordering the questions preserves the portrait background.

The focused pass covered 125 cases across rideDemo, homeStoreButtons, publicSections, habanaJourney, journeyFares, serviceLinkNames, publicCopy, helpPromises, untranslatedText and textContrast. The contrast and translation failures were fixed and their suites rerun. Local Chrome exercised the controls at 1366, 390, 320 (200% text and reduced motion) and 1024 (dark) with external requests blocked. The earlier gallery contained 33 captures. With sound disabled the split review requested no audio. With sound on it requested only the four scene files in order. The embedded recording decoded all four clips and closed the context on mute and on leaving the story.

## Character and feature review

Nena, Pancho, Yoel and Keyla greet the visitor once in order and respond to a tap. In the split preview the extra poses load on demand. Data saving, 2G, a reported downlink below 2 Mbps or reduced motion prevent automatic playback. The self-contained HTML already includes all media. The five choices cover travel, requesting for someone else, deliveries, payment and help. The second choice contains the three steps for Yoel and Nena. Safety links to the existing support page below the contacts. The version number belongs in the editorial draft under docs/editorial. The listing and article use local data for review and leave the CMS untouched.

The expanded pass covered 190 cases in 14 files. The three initial support failures concerned expected English and Portuguese payment copy. After updating the fixtures, all 16 support cases passed on rerun. TypeScript, ESLint, translation parity and git diff --check passed. Chrome covered 1366, 390, 320 with enlarged text and reduced motion, and 1024 with dark mode and data saving. With external requests blocked, the gallery decoded 48 captures and all 16 destinations opened in the standalone build. The five feature links selected their corresponding choices. This pass did not change the opening, Malecón, How it works or audio.

## Still to check before release

Review the character likeness and story with the product owner. Check touch scrolling, audio unlock, memory, data consumption and frame pacing on physical iOS and Android devices with real mobile service. Run a fresh Next production build and a staging check with sufficient disk space. These checks have not been performed on this variant. Do not infer them from the historical results in tg505.md.
