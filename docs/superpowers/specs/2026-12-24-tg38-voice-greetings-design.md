# The spoken greeting of the four characters (TG-38, second delivery, first part)

**Status:** approved by the owner of the reviewers' PC on 2026-12-24. Eduardo accepted the voices for the pilot on
2026-12-22 (Jira 14379). It is a branch of its own on top of `claude/tg38-assistant` and does not change what Codex reviews there.

**Why.** The mouth moves today without a sound. With the voice, each character is somebody, and choosing one means something.

**What it does**

- When the driver taps "Hablar con Pancho", he arrives and says his greeting once, with the mouth following the sound. A round
  button on the picture says it again, or stops it.
- What he says is written on the picture while he says it, in two parts, below the mouth: all of it at once would cover it. On a short
  phone the character stands up to 16 points higher for that. The written greeting below, with the driver's name and what matters of
  the account, stays: the recording is always the same and knows nothing of the account.

**It does not sound by itself** when the news is serious (rejected, suspended, a document rejected, and also a balance that does not
reach, a frozen wallet or a pause: whatever the character says with a serious face), when the account could not be read, with a screen reader on, with an
offer on the way, or when the assistant is opened again without choosing. With serious news there is no button either.
**It stops** at a question, at the keyboard, when leaving the screen or the app, with an offer, and when the phone takes the sound away
(a call).

**Only in Spanish.** There are no recordings in English or Portuguese: there, nothing changes.

**Not a goal:** speaking the answers, voice questions, new pictures, a setting to turn it off.

**Constraints**

- The recordings are the v2 package (SHA-256 `1497b686…`): four MP3, 120 KB, and for each one the mouth at 40 pictures a second (two
  letters: how open and how round, `ZZ` is lips together).
- The mouths that exist: closed (the picture itself), half open, open and round. They are enough.
- `expo-audio` is already in the app since June (#665): no native change, so it can go by update.
- On an iPhone the switch of silence silences it. **On Android it does not:** the greeting is as loud as the volume of the media, like
  the voice of the navigation. Knowing about silence there needs native code, which is another build.
- "Reduce motion" keeps the picture still; the sound does not depend on it.
- It is not merged until people of each province have listened to the voices and somebody has confirmed that they can be used in a
  product. It is off in any case while the assistant is off.

**Approaches.** When does it sound: (1) when the character is chosen, and a button later; (2) only with a button; (3) every time the
assistant opens. (2) is discreet and few would find it; (3) tires, and can sound with a passenger near. The owner chose (1).
How the mouth follows: from the time of the player and the letters of the recording, twelve pictures a second, as the rest of the film.
Measuring the sound on the phone (`useAudioSampleListener`) needs the permission of the microphone on Android: no.
