# Moto Deportiva availability in the panel

The inventory groups the guide under panel/admin. Only super_admin can open /moto-deportiva in packages/utils/src/adminPanelAccess.ts. The admin RPCs in migrations 00679 and 00680 check is_super_admin too. The guide explicitly names the required role. This is the behavior at a1a0f070.

The page in apps/admin/src/app/moto-deportiva/page.tsx calls motoDeportivaService.overview and subscribers together. The overview reports the underlying status separately from card visibility. Migration 00679 controls service_type_configs.is_active for moto_deportiva. Availability requires an eligible free pilot and accounts for requests already searching. The pilot list's online flag alone cannot establish availability. Migration 00680 adds moto_deportiva_card_visible to platform_config. A hidden card blocks requests and notices while retaining subscriptions. When the overview lacks the visibility field the page omits that switch.

Activation and showing the card use different confirmations. Both preview the Spanish push text and the subscriber count. A notice is conditional. The send path checks the service and visibility and applies moto_deportiva_waitlist_cooldown_h. The count shown before confirmation does not prove delivery. The pilot form calls addPilot directly on submit. It requires a verified phone linked to an approved driver with an active motorcycle. Migration 00745 adds vehicle consistency checks. The pilot list restricts the driver's offers to this service.

The metrics request is separate from the overview and subscriber list. It starts at 30 days and offers 7, 30 and 90. Pilot hours rely on retained heartbeat data covering up to 30 days. The subscriber search filters the visible rows by name or phone. It does not narrow the notice audience.

For a synthetic check, combine an available status and a hidden card. The badge must still explain why riders cannot request a ride. Compare the two confirmation previews with a filtered subscriber list and cancel both. See apps/admin/src/screens/__tests__/riskyActions.screen.test.tsx and motoDeportiva.screen.test.tsx. No live switch, pilot change or notice is needed.
