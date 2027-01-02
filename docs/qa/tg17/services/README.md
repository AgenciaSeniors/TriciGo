# TG-17 · Public service pages at larger text sizes

These screenshots show the isolated server content in Chromium on Linux.
The 360px views show the top of the messaging page at twice the usual root
font size. The 390px views show the related services on the motorcycle page
with 50% larger text. In the original version the last label spills outside
its card even though the page itself fits the screen.

| Route | Width | Root size | Theme | Before | After |
| --- | --- | --- | --- | --- | --- |
| /mensajeria | 360px | 32px | Light | [Before](before-mensajeria-360-light.png) | [After](after-mensajeria-360-light.png) |
| /mensajeria | 360px | 32px | Dark | [Before](before-mensajeria-360-dark.png) | [After](after-mensajeria-360-dark.png) |
| /moto | 390px | 24px | Light | [Before](before-moto-390-light.png) | [After](after-moto-390-light.png) |
| /moto | 390px | 24px | Dark | [Before](before-moto-390-dark.png) | [After](after-moto-390-dark.png) |
| /mensajeria | 1366px | 16px | Light | [Before](mensajeria-1366-light.png) | [After](mensajeria-1366-light.png) |
| /mensajeria | 1366px | 16px | Dark | [Before](mensajeria-1366-dark.png) | [After](mensajeria-1366-dark.png) |

Each image was taken once with a matching system theme and once with a
saved preference overriding the opposite system theme. All 12 pairs were
byte-identical. The two desktop controls were also unchanged across versions.
[Scope and verification](../../../superpowers/plans/2026-12-18-tg17-services-reflow.md).
