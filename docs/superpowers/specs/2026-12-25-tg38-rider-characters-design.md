# The characters of the passenger assistant: La Parada (TG-38)

Asked by Luis on 2026-12-25: new characters for the passengers, not the ones of the drivers, and four of them.
He makes the pictures (the prompts are in his page "Personajes de La Parada"). The conversation itself does not
change: [the assistant of the passengers](2026-12-24-tg38-rider-assistant-design.md).

## Who they are

They wait at a stop: they know what it is to need a ride. Nobody real is behind them, and nobody famous.

| Id | Who | Where | On the screen |
| --- | --- | --- | --- |
| `nena` | Nena, 72, grandmother | Matanzas | Lilac cardigan, glasses, a fan, a basket with bread and plantains |
| `yoel` | Yoel, 19, student | Holguín | Orange headphones, a yellow backpack, a phone of cardboard |
| `keyla` | Keyla, 34, baker | Cienfuegos | Turquoise bow and earrings, a flour-stained apron, a cake in its box |
| `chago` | Chago, 55, farmer and musician | Viñales | Straw hat, checked shirt, a tres on his back |

## What a character changes, and what not

- The opening of an answer (`rider/phrases.ts`), the greeting, what is said while it looks, the face and, in
  Spanish, a recorded greeting. The rules, the prices and what is read are the same with any of them.
- Nobody smiles with somebody in danger: the serious face from the question on, without waiting for the answer,
  the neutral text, no voice, and the two numbers (106 and 104).
- It says that they are automatic assistants before the first question, and under the name all the time.

## How it works

- The first time, La Parada: the four in the street, one tap each. The choice stays on the phone, for each account.
  "Cambiar" opens it again; going back without choosing changes nothing.
- What one of them was told is not shown as said to another (`conversation.character`).
- The recorded greeting sounds once, for who has just chosen them, and it is now or never: not with another screen on
  top or the app away, not after waiting for the server, not during a ride (it is somebody else's car).
- The stage, the street, the mouth and the voice are one code for the two apps: `@tricigo/ui/character`. Each app
  brings its pictures, recordings and words.
- The pictures and their measures are `CAST` (`apps/client/src/components/assistant/looks.ts`). The recordings do
  not exist yet: one that is missing is silence, and has no button to listen to.
- `tricigo` is the neutral voice that the function uses when a question comes without a character. The app always
  sends one.

## Approaches

1. **The drivers' four.** Cheaper, but they talk of driving, and a passenger would meet the one who "drives".
2. **One character.** Fewer pictures, and no choice; the drivers already choose, and people like it.
3. **Four new ones (chosen).** 45 pictures and four recordings, made apart.

## To change the pictures

1. The files go to `apps/client/assets/assistant/` as `.webp`, 720 × 907 for the bodies, like the drivers'.
2. Write in `CAST`: the pictures, where the mouth and the eyes are (fractions of the body), how high each one stands
   (`up`), the width over height of the arrival, where each one is in the street (`spot`) and how
   much of its sky stays out (`zoom`). A test compares the mouths and the eyes with the size of their pictures.
3. The recordings, with the letters of the mouth, as in
   [the spoken greetings](2026-12-24-tg38-voice-greetings-design.md).
4. Look at the four on a phone of 360 points, with the letters at 200 %, and in dark mode.
