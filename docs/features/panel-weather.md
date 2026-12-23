# Weather surcharge in the panel

The **Operations** menu links to `/settings/weather`. The page is available even
when weather pricing is disabled. Admins, super admins and operators can open
it and use `weather.rain`. Marketing cannot. Only a super admin can change
`weather_surge_enabled` on this page. Operators reach the page directly from
the menu because they do not have access to the settings hub.

## Two clocks and one multiplier

The page refreshes its readings every 30 seconds by default. This does not
trigger a new weather check. The `sync-weather` job runs every 15 minutes
(00056). It samples five locations in Havana and uses the worst available
reading for a single nationwide multiplier (00375). It writes
`weather_last_check` and `weather_surge_multiplier`. A recent panel refresh
alone cannot establish that the automatic reading is fresh.

Migration 00775 adds `set_manual_rain_surge`, guarded by `is_ops_staff()`.
After confirmation, `adminService.setManualRainSurge` sends two hours for rain
or zero to clear it. The RPC accepts whole hours from zero to six and writes
`weather_manual_surge_until`. The page shows the end time in Cuba. The
configured `weather_manual_surge_multiplier` defaults to 1.7. A missing key for
the end time or a missing RPC hides the manual action. An expired declaration
counts as off.

With pricing enabled, `get_weather_surge()` takes the higher of the automatic
multiplier and an unexpired manual multiplier, bounded to 1–3. Clearing manual
rain leaves the automatic reading in force. Disabling weather pricing returns
1 and disables the manual action. It does not erase the manual end time, so
check for an outstanding declaration before enabling pricing again. Existing
requests keep their price.

See [the page](../../apps/admin/src/app/settings/weather/page.tsx),
[panel roles](../../packages/utils/src/adminPanelAccess.ts) and the
[synthetic confirmation and expiry tests](../../apps/admin/src/screens/__tests__/weatherRain.screen.test.tsx).
