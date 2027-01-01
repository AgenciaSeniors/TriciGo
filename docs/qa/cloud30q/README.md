# TriciGo test archive · December 30, 2026

[Download the original evidence bundle](TriciGo-30q.zip) · [Read the Matanzas checklist](TG-33.md)

**Historical evidence only. Do not apply the TG-38 patch.** The patch targets
0637768ab and predates the new report field in [#2185](https://github.com/AgenciaSeniors/TriciGo/pull/2185).
The instructions in the ZIP describe the previous experiment. Use the current
pull requests for implementation and review.

| Task | Source of the December tests | Follow-up checked on January 1, 2027 |
| --- | --- | --- |
| TG-7 | [#2208](https://github.com/AgenciaSeniors/TriciGo/pull/2208) at 8ab5bdaed | Merged after further edits. |
| TG-33 | [#2209](https://github.com/AgenciaSeniors/TriciGo/pull/2209) at 3e8713218 | Merged. The checklist records the earlier pilot state. |
| TG-38 | [#2205](https://github.com/AgenciaSeniors/TriciGo/pull/2205) at 1f18f72fe | Closed. Follow #2185 for the reconciled assistant. |
| TG-446 | [#2207](https://github.com/AgenciaSeniors/TriciGo/pull/2207) at 17567eacb | [#2216](https://github.com/AgenciaSeniors/TriciGo/pull/2216) includes these commits. |

The ZIP preserves the 49 original entries including synthetic fixtures,
screenshots and logs. The early TG-33/stack-driver.log records a missing
test environment dependency. The subsequent mobile runs are in
TG-7/mobile-driver.log and TG-7/mobile-client.log. The UI checks used
synthetic inputs. The assistant checks used scripted responses.

Verify the downloaded ZIP with the following SHA-256 digest.

```
556c6189ce419ad43b0f7084cad686820b5bd95e3098ba99f77ea06c869b2f4c  TriciGo-30q.zip
```
