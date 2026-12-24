import type { AudioSource } from 'expo-audio';
import type { AssistantCharacter } from '@tricigo/types';

/** What the mouth does: closed (the picture itself), or one of the three mouths painted over it. */
export type Mouth = -1 | 0 | 1 | 2;
const [CLOSED, HALF, OPEN, ROUND] = [-1, 0, 1, 2] as const;

/** The recordings say what the mouth does forty times a second. */
export const MOUTH_FPS = 40;
/** The film changes its picture twelve times a second while they speak. */
export const VOICE_TICK_MS = 80;
const PER_TICK = Math.round((VOICE_TICK_MS / 1000) * MOUTH_FPS);

interface Recording {
  source: AudioSource;
  /** What it says, in two parts: together they would cover the mouth on a small phone. */
  words: readonly [string, string];
  /** Second in which the second part starts. */
  second: number;
  mouths: string;
}

/**
 * The greeting of each one (TG-38, package Voces-TriciGo-v2): synthetic voices, always the same words.
 * `mouths` has two letters for each picture: how open the mouth is and how round, from A to Y; ZZ is lips
 * together.
 */
export const VOICES: Record<AssistantCharacter, Recording> = {
  pancho: {
    source: require('../../../assets/assistant/voces/pancho.mp3') as AudioSource,
    words: [
      '¡Qué bolá, asere! Pancho por aquí, de La Habana Vieja.',
      'A ver, ¿qué se te enredó? Que eso lo cuadramos tú y yo.',
    ],
    second: 2.65,
    mouths: 'AAAAAAGCMCLCHAEAZZZZOQQQKHLCTBXATALAKAPAVASAIBECGCMCOCOCNCLCICGCHCJCHBDBAAAABACAZZZZSAXAYASBHCECFCFCHGMQIMEEEAZZZZMPPQKHJCKAIAHAFBGCHBGAFAAAFBICLCIBHCKCPBOAZZZZSAXAYAUBLCKCPBNAHAZZZZGAJBMCLCICGBFBEBEBFBHAFAAAAAAAAAAAAAAAAAAAOAQAOAZZZZLCNCGBAADBICMCNCLBHBFAEBGCICFBEBGCJCLCKBNCMCICHCHCJCMCLCLCJDKHQRTVSVOUIPEGAAAAAABADBICNCOCNCLCGCECHGMLJGHDJHJPGJDDDBGCHHJRMQQFQBJCHCLCUBYAXASAZZZZJOGKCCCADAFCHIJTKYKXJSGGFAFAEAEAFAFAHELLMOJNHKEFAAAAAAAAAA',
  },
  yani: {
    source: require('../../../assets/assistant/voces/yani.mp3') as AudioSource,
    words: [
      '¡Oye, dime! Soy Yani, de Santa Clara.',
      '¿Qué te salió en la pantalla? A ver, léeme eso un momentico.',
    ],
    second: 2.3,
    mouths: 'AAAAAAMQSVTVRVNOJFIBJBMCJCAADAFBHBHBHAHAHAGAZZZZZZIBHCAAAAAAAADAFAFBIGPRSVQQJFFAFAGAHAMAUAYAYAYAUBLCHCEBAAFBICJBGAFAEBJBSAWARBHCECGCJBJAFADAEAFCGCGCKCRBTASAOANAHBEBFBHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGBJCFBFBGCJCLCLBHBEAFBJBSASBLCICKGQQQQLGLCICHBGBGAGAZZZZQARBICDCDCGCLCSBXAXAUAPAOAJAJAOAPAIAAAGAGAGAAAGAEAAAAAAAAADAGAKAQAOAZZZZLCOCOCMCJCGCECAAFAGBJCNCOCPCPCOCLCZZZZJBLCKBMCMCNCKCFCHGMLKKINHGFBZZZZNPNPZZZZKCKCFCDBECFCGBFAEAAACADAEBECFEGJFHEFDDAAAAAAAAAA',
  },
  rafa: {
    source: require('../../../assets/assistant/voces/rafa.mp3') as AudioSource,
    words: [
      '¡Buenas! ¿Cómo va la cosa? Soy Rafa, de Camagüey.',
      'Oye, ponme un ejemplo y lo vemos juntos.',
    ],
    second: 2.85,
    mouths: 'AAAAAAZZZZIRLSOIPDOCNCJCHCLCRBOADBAADBIGPQSVOQZZZZJKIFZZSATALBHCJCKAGADAFBJHQRSVQVQSNOGGECECIBPAPAKAGAEAAAAAAAEAFAFAECHHPRTVTVQQJFGAFAFBHCLCUBWATAOALAKAGADAHAKAAAFBGBFBEAFBGCKCSBRAZZZZZZNANALAIBGCGGHPIOJFJCIBHBEACACAAAAAAAAAAAAAAAAAAAAAAAAAMQTVTWSWPUMPJFIBJBMCJCEBAAAADAZZOQSVSVQRKHHDFCZZZZJCJGJNHHGBHBIBIBICHCJCNCOCOCJCZZZZZZZZZZFCJHPPOPJFGAGAHBHCIHJKGFZZLCOCOCLCZZZZLNMNGFDBDBGHJSJWJWHQEGCBDBEBECFEIMNPLMEFAABABAAAAAAAAA',
  },
  mariela: {
    source: require('../../../assets/assistant/voces/mariela.mp3') as AudioSource,
    words: [
      '¿Cómo tú estás, mi vida? Soy Mariela, de Santiago de Cuba.',
      'Ven acá, cuéntame. ¿Qué te hace falta?',
    ],
    second: 3.35,
    mouths: 'AAAAAAHHQRTVTVOQZZZZKPGKFEGCHHISGUDLCEEBHCLCUBXASAAAEAZZZZFAFAEAZZZZFAGAFAGBGCGCKCQBRALAAAGAAAAAAAAAAAEAAAAAAAEAGAFAECHHPRTVTVQQKFFAZZZZRATBLCHCHBJBNCOCOCNCJCHCKCLBAAFBICJCHBFAEBIBRARBICDCECFCHCIBMATAUAQAPBKCJGJKIFHCGCEBDADAECHHJSIWHTFNZZZZZZJAKAHAGAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAZZZZLCOCOCNCJCHBJAJAHAKAHCHCLCUBXAWAUARANAIAFAAAAAAADBGCIHLNNHODMCHCECECGCHCLCUBXASAZZZZJCFBAAEBICKCHBFBGCICKCLAQAVASAIBECGCICGBEADAEAIARAVAUAOAEBAADCFCFBGBKAMAIAAAGAGAGAEAAAAAAAAAAA',
  },
};

/** The mouth of the picture that is drawn at this second of the recording, for one tick. */
export function mouthAt(mouths: string, seconds: number): Mouth {
  const first = Math.floor(seconds * MOUTH_FPS + 1e-6) * 2;
  const pairs = first >= 0 ? mouths.slice(first, first + PER_TICK * 2).match(/[A-Z]{2}/g) : null;
  // Lips together for an instant are a b or an m: seen, whatever the rest of the picture does.
  if (!pairs || pairs.includes('ZZ')) return CLOSED;
  const mean = (letter: 0 | 1) => pairs.reduce((sum, pair) => sum + pair.charCodeAt(letter) - 65, 0) / pairs.length;
  const [open, round] = [mean(0), mean(1)];
  if (round >= 12) return ROUND;
  return open >= 10 ? OPEN : open >= 4 ? HALF : CLOSED;
}
