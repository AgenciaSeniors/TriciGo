import type { ImageSourcePropType } from 'react-native';
import type { AssistantAction, AssistantCharacter, AssistantScreen } from '@tricigo/types';
import type { AssistantHeadlineKind, AssistantQuestionKey } from '@tricigo/utils';

/** Left, top, width and height of a patch, as fractions of the body picture. */
type Box = readonly [number, number, number, number];

export interface CharacterLook {
  pictures: {
    talk: ImageSourcePropType;
    think: ImageSourcePropType;
    glad: ImageSourcePropType;
    serious: ImageSourcePropType;
    /** Three mouths and the closed eyes, painted over `talk`. */
    mouths: readonly [ImageSourcePropType, ImageSourcePropType, ImageSourcePropType];
    eyes: ImageSourcePropType;
    arrive: ImageSourcePropType;
    city: ImageSourcePropType;
    face: ImageSourcePropType;
  };
  mouth: Box;
  eyes: Box;
  /** Width over height of `arrive`. */
  arriveRatio: number;
  /** How much the body goes up on a 360-point phone, so the four heads start at the same height. */
  up: number;
  /** Where they stand in the picture of the four, as fractions of its width. */
  spot: readonly [number, number];
  vehicleKey: string;
  lineKey: string;
  helloKey: string;
  waitKey: string;
}

/** Width over height of the body pictures, and of the picture of the four. */
export const BODY_RATIO = 720 / 907;
/** How much of the end of the picture is under the sheet with the words. */
export const SHEET_OVER = 22;
/** Where the four heads start, on a 360-point phone. */
const CROWN = 47;
/**
 * Where the body goes. With big letters the picture is low: the body gets smaller from the top of the head, and the
 * sheet does not hide the mouth.
 */
export function bodyBox({ up, mouth }: CharacterLook, width: number, height: number) {
  const point = width / 360;
  const chin = ((mouth[1] + mouth[3]) * width) / BODY_RATIO + up * point;
  const scale = Math.max(0.4, Math.min(1, (height - SHEET_OVER - 8 - CROWN * point) / (chin - CROWN * point)));
  return { left: (width * (1 - scale)) / 2, top: (CROWN - (CROWN - up) * scale) * point, width: width * scale };
}
export const STREET = { source: require('../../../assets/assistant/piquera.webp') as ImageSourcePropType, ratio: 3 };

export const LOOKS: Record<AssistantCharacter, CharacterLook> = {
  pancho: {
    pictures: {
      talk: require('../../../assets/assistant/pancho-habla.webp'),
      think: require('../../../assets/assistant/pancho-piensa.webp'),
      glad: require('../../../assets/assistant/pancho-contento.webp'),
      serious: require('../../../assets/assistant/pancho-serio.webp'),
      mouths: [
        require('../../../assets/assistant/pancho-boca1.webp'),
        require('../../../assets/assistant/pancho-boca2.webp'),
        require('../../../assets/assistant/pancho-boca3.webp'),
      ],
      eyes: require('../../../assets/assistant/pancho-ojos.webp'),
      arrive: require('../../../assets/assistant/pancho-llega.webp'),
      city: require('../../../assets/assistant/pancho-ciudad.webp'),
      face: require('../../../assets/assistant/pancho-cara.webp'),
    },
    mouth: [0.3682, 0.4256, 0.292, 0.1566],
    eyes: [0.2695, 0.3124, 0.4531, 0.145],
    arriveRatio: 1.1753,
    up: -30,
    spot: [0.025, 0.23],
    vehicleKey: 'assistant.vehicle_pancho',
    lineKey: 'assistant.line_pancho',
    helloKey: 'assistant.hello_pancho',
    waitKey: 'assistant.wait_pancho',
  },
  yani: {
    pictures: {
      talk: require('../../../assets/assistant/yani-habla.webp'),
      think: require('../../../assets/assistant/yani-piensa.webp'),
      glad: require('../../../assets/assistant/yani-contento.webp'),
      serious: require('../../../assets/assistant/yani-serio.webp'),
      mouths: [
        require('../../../assets/assistant/yani-boca1.webp'),
        require('../../../assets/assistant/yani-boca2.webp'),
        require('../../../assets/assistant/yani-boca3.webp'),
      ],
      eyes: require('../../../assets/assistant/yani-ojos.webp'),
      arrive: require('../../../assets/assistant/yani-llega.webp'),
      city: require('../../../assets/assistant/yani-ciudad.webp'),
      face: require('../../../assets/assistant/yani-cara.webp'),
    },
    mouth: [0.417, 0.3891, 0.1846, 0.0868],
    eyes: [0.376, 0.2705, 0.2588, 0.1047],
    arriveRatio: 0.912,
    up: -6,
    spot: [0.29, 0.18],
    vehicleKey: 'assistant.vehicle_yani',
    lineKey: 'assistant.line_yani',
    helloKey: 'assistant.hello_yani',
    waitKey: 'assistant.wait_yani',
  },
  rafa: {
    pictures: {
      talk: require('../../../assets/assistant/rafa-habla.webp'),
      think: require('../../../assets/assistant/rafa-piensa.webp'),
      glad: require('../../../assets/assistant/rafa-contento.webp'),
      serious: require('../../../assets/assistant/rafa-serio.webp'),
      mouths: [
        require('../../../assets/assistant/rafa-boca1.webp'),
        require('../../../assets/assistant/rafa-boca2.webp'),
        require('../../../assets/assistant/rafa-boca3.webp'),
      ],
      eyes: require('../../../assets/assistant/rafa-ojos.webp'),
      arrive: require('../../../assets/assistant/rafa-llega.webp'),
      city: require('../../../assets/assistant/rafa-ciudad.webp'),
      face: require('../../../assets/assistant/rafa-cara.webp'),
    },
    mouth: [0.375, 0.3419, 0.2432, 0.1419],
    eyes: [0.377, 0.2194, 0.2383, 0.1047],
    arriveRatio: 1.6482,
    up: -16,
    spot: [0.525, 0.21],
    vehicleKey: 'assistant.vehicle_rafa',
    lineKey: 'assistant.line_rafa',
    helloKey: 'assistant.hello_rafa',
    waitKey: 'assistant.wait_rafa',
  },
  mariela: {
    pictures: {
      talk: require('../../../assets/assistant/mariela-habla.webp'),
      think: require('../../../assets/assistant/mariela-piensa.webp'),
      glad: require('../../../assets/assistant/mariela-contento.webp'),
      serious: require('../../../assets/assistant/mariela-serio.webp'),
      mouths: [
        require('../../../assets/assistant/mariela-boca1.webp'),
        require('../../../assets/assistant/mariela-boca2.webp'),
        require('../../../assets/assistant/mariela-boca3.webp'),
      ],
      eyes: require('../../../assets/assistant/mariela-ojos.webp'),
      arrive: require('../../../assets/assistant/mariela-llega.webp'),
      city: require('../../../assets/assistant/mariela-ciudad.webp'),
      face: require('../../../assets/assistant/mariela-cara.webp'),
    },
    mouth: [0.3564, 0.4636, 0.2324, 0.0992],
    eyes: [0.3877, 0.3651, 0.2393, 0.0814],
    arriveRatio: 1.4805,
    up: -30,
    spot: [0.77, 0.215],
    vehicleKey: 'assistant.vehicle_mariela',
    lineKey: 'assistant.line_mariela',
    helloKey: 'assistant.hello_mariela',
    waitKey: 'assistant.wait_mariela',
  },
};

// The texts of the greeting. A new kind or question does not compile without its own.
export const HEADLINE_KEYS: Record<AssistantHeadlineKind, string> = {
  suspended: 'assistant.headline_suspended',
  rejected: 'assistant.headline_rejected',
  not_sent: 'assistant.headline_not_sent',
  not_sent_ready: 'assistant.headline_not_sent_ready',
  document_rejected: 'assistant.headline_document_rejected',
  document_missing: 'assistant.headline_document_missing',
  under_review: 'assistant.headline_under_review',
  vehicle_rejected: 'assistant.headline_vehicle_rejected',
  vehicle_in_review: 'assistant.headline_vehicle_in_review',
  wallet_frozen: 'assistant.headline_wallet_frozen',
  balance_short: 'assistant.headline_balance_short',
  paused: 'assistant.headline_paused',
  offline: 'assistant.headline_offline',
  no_alerts: 'assistant.headline_no_alerts',
  last_trip: 'assistant.headline_last_trip',
  ready: 'assistant.headline_ready',
  unknown: 'assistant.headline_unknown',
};
export const QUESTION_KEYS: Record<AssistantQuestionKey, string> = {
  why_suspended: 'assistant.ask_why_suspended',
  why_rejected: 'assistant.ask_why_rejected',
  which_documents: 'assistant.ask_which_documents',
  how_photo: 'assistant.ask_how_photo',
  how_long: 'assistant.ask_how_long',
  how_commission: 'assistant.ask_how_commission',
  why_no_trips: 'assistant.ask_why_no_trips',
  how_recharge: 'assistant.ask_how_recharge',
  how_pause: 'assistant.ask_how_pause',
  last_movement: 'assistant.ask_last_movement',
  my_rating: 'assistant.ask_my_rating',
  charge_problem: 'assistant.ask_charge_problem',
};
export const SCREEN_KEYS: Record<AssistantScreen, string> = {
  recharge: 'assistant.go_recharge',
  documents: 'assistant.go_documents',
  vehicles: 'assistant.go_vehicles',
  connect: 'assistant.go_connect',
};
const CARD_KEYS: Record<Exclude<AssistantAction['type'], 'navigate'>, string> = {
  ticket: 'assistant.go_ticket',
  review: 'assistant.go_review',
  incident: 'common:web.report_problem',
};
/** What an answer offered, for when its button is no longer there. */
export const offeredKey = (action: AssistantAction) => (action.type === 'navigate' ? SCREEN_KEYS[action.screen] : CARD_KEYS[action.type]);
