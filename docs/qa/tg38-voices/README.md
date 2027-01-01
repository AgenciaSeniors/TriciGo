# TG-38 · Assistant media

## La Parada · Riders

[The rider artwork](../../../apps/client/assets/assistant) contains the group
scene and eleven original WebP files per character for Nena, Yoel, Keyla and
Chago. Source commit 67a88b186ef5d34fb97a3ac0a6e86223230b5c3d.

[Placement data](../../../apps/client/assets/assistant/placement.json) comes
from [the art handoff](https://edua56621636.atlassian.net/browse/TG-38?focusedCommentId=15157).
Each mouth and eye box gives left, top, width and height as fractions of
the 720 × 907 talking picture. The arrival ratio is width divided by height.
The four characters walk to the right. The group scene has a 3:1 aspect ratio.

Keep the rider greetings separate from the driver pilot. The rider recordings
and the other workstation's unpushed application changes were unavailable in
this workspace.

## La Piquera · Drivers

[The Spanish pilot greetings](../../../apps/driver/assets/assistant/greetings)
are the four original MP3 and JSON pairs from TG-38-Saludos-v2.zip.
Each JSON contains the transcript, motion track and timing. Each frame
uses two characters at 40 frames per second. Use elapsed audio time for
the frame index. These synthetic regional accents are pilot references.

| Character | Seconds | Frames |
| --- | ---: | ---: |
| Pancho | 5.475 | 219 |
| Yani | 5.650 | 226 |
| Rafa | 5.275 | 211 |
| Mariela | 5.775 | 231 |

Download [the offline comparison](comparison.html) and open it locally.
Select **Saludo** and **Nueva** for the pilot versions. **Primer día**
and **Anterior** are comparison samples. The preview uses system fonts
and its original prototype graphics. It includes 16 clips and needs no
network connection. The motion toggle respects reduced motion.

This delivery adds assets only. It does not enable an assistant, add an
audio dependency or change application behavior.
