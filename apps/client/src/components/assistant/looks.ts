// The four of La Parada (TG-38), as this app draws them.
import type { ImageSourcePropType } from 'react-native';
import type { RiderAssistantCharacter } from '@tricigo/types';
import type { CharacterFilm, Recording } from '@tricigo/ui/character';

export interface RiderCast {
  /** The four waiting in the street. `ratio`: width over height; `zoom`: as CharacterPicker says. */
  street: { source: ImageSourcePropType; ratio: number; zoom: number };
  /** `spot`: where they stand in that picture, left and width as fractions of its width. */
  looks: Record<RiderAssistantCharacter, CharacterFilm & { spot: readonly [number, number] }>;
  /** Their spoken greetings, in Spanish. One that is not recorded yet is silence. */
  recordings: Partial<Record<RiderAssistantCharacter, Recording>>;
}

export const CAST: RiderCast = {
  street: { source: require('../../../assets/assistant/parada.webp'), ratio: 3, zoom: 1.16 },
  looks: {
    nena: {
      pictures: {
        talk: require('../../../assets/assistant/nena-habla.webp'),
        think: require('../../../assets/assistant/nena-piensa.webp'),
        glad: require('../../../assets/assistant/nena-contento.webp'),
        serious: require('../../../assets/assistant/nena-serio.webp'),
        mouths: [
          require('../../../assets/assistant/nena-boca1.webp'),
          require('../../../assets/assistant/nena-boca2.webp'),
          require('../../../assets/assistant/nena-boca3.webp'),
        ],
        eyes: require('../../../assets/assistant/nena-ojos.webp'),
        arrive: require('../../../assets/assistant/nena-llega.webp'),
        city: require('../../../assets/assistant/nena-ciudad.webp'),
        face: require('../../../assets/assistant/nena-cara.webp'),
      },
      mouth: [0.3154, 0.4217, 0.3936, 0.1333],
      eyes: [0.3945, 0.3357, 0.2949, 0.1295],
      arriveRatio: 0.6111,
      up: -20,
      spot: [0.17, 0.135],
    },
    yoel: {
      pictures: {
        talk: require('../../../assets/assistant/yoel-habla.webp'),
        think: require('../../../assets/assistant/yoel-piensa.webp'),
        glad: require('../../../assets/assistant/yoel-contento.webp'),
        serious: require('../../../assets/assistant/yoel-serio.webp'),
        mouths: [
          require('../../../assets/assistant/yoel-boca1.webp'),
          require('../../../assets/assistant/yoel-boca2.webp'),
          require('../../../assets/assistant/yoel-boca3.webp'),
        ],
        eyes: require('../../../assets/assistant/yoel-ojos.webp'),
        arrive: require('../../../assets/assistant/yoel-llega.webp'),
        city: require('../../../assets/assistant/yoel-ciudad.webp'),
        face: require('../../../assets/assistant/yoel-cara.webp'),
      },
      mouth: [0.3965, 0.3806, 0.2627, 0.1093],
      eyes: [0.4199, 0.3023, 0.2109, 0.0798],
      arriveRatio: 0.6651,
      up: 4,
      spot: [0.32, 0.115],
    },
    keyla: {
      pictures: {
        talk: require('../../../assets/assistant/keyla-habla.webp'),
        think: require('../../../assets/assistant/keyla-piensa.webp'),
        glad: require('../../../assets/assistant/keyla-contento.webp'),
        serious: require('../../../assets/assistant/keyla-serio.webp'),
        mouths: [
          require('../../../assets/assistant/keyla-boca1.webp'),
          require('../../../assets/assistant/keyla-boca2.webp'),
          require('../../../assets/assistant/keyla-boca3.webp'),
        ],
        eyes: require('../../../assets/assistant/keyla-ojos.webp'),
        arrive: require('../../../assets/assistant/keyla-llega.webp'),
        city: require('../../../assets/assistant/keyla-ciudad.webp'),
        face: require('../../../assets/assistant/keyla-cara.webp'),
      },
      mouth: [0.4189, 0.3364, 0.2129, 0.1171],
      eyes: [0.4121, 0.2713, 0.2227, 0.0744],
      arriveRatio: 0.5247,
      up: 28,
      spot: [0.49, 0.13],
    },
    chago: {
      pictures: {
        talk: require('../../../assets/assistant/chago-habla.webp'),
        think: require('../../../assets/assistant/chago-piensa.webp'),
        glad: require('../../../assets/assistant/chago-contento.webp'),
        serious: require('../../../assets/assistant/chago-serio.webp'),
        mouths: [
          require('../../../assets/assistant/chago-boca1.webp'),
          require('../../../assets/assistant/chago-boca2.webp'),
          require('../../../assets/assistant/chago-boca3.webp'),
        ],
        eyes: require('../../../assets/assistant/chago-ojos.webp'),
        arrive: require('../../../assets/assistant/chago-llega.webp'),
        city: require('../../../assets/assistant/chago-ciudad.webp'),
        face: require('../../../assets/assistant/chago-cara.webp'),
      },
      mouth: [0.376, 0.3496, 0.2822, 0.1558],
      eyes: [0.3926, 0.2566, 0.2451, 0.0961],
      arriveRatio: 0.5401,
      up: -6,
      spot: [0.68, 0.125],
    },
  },
  recordings: {},
};

export const WORDS: Record<RiderAssistantCharacter, { aboutKey: string; lineKey: string; helloKey: string; waitKey: string }> = {
  nena: { aboutKey: 'assistant.about_nena', lineKey: 'assistant.line_nena', helloKey: 'assistant.hello_nena', waitKey: 'assistant.wait_nena' },
  yoel: { aboutKey: 'assistant.about_yoel', lineKey: 'assistant.line_yoel', helloKey: 'assistant.hello_yoel', waitKey: 'assistant.wait_yoel' },
  keyla: { aboutKey: 'assistant.about_keyla', lineKey: 'assistant.line_keyla', helloKey: 'assistant.hello_keyla', waitKey: 'assistant.wait_keyla' },
  chago: { aboutKey: 'assistant.about_chago', lineKey: 'assistant.line_chago', helloKey: 'assistant.hello_chago', waitKey: 'assistant.wait_chago' },
};
