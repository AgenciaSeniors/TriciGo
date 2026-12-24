// Whether a driver's question sounds like danger: an assault, a crash, somebody hurt. With it La
// Piquera puts the two safety sentences first, and the app shows the button that dials 106 by itself,
// with no network, no questions left or no assistant. A question it misses can still be seen by the
// model; one it takes for danger by mistake only gets two sentences too many. So it leans to danger.
//
// supabase/functions/driver-assistant/danger.ts is a copy of this file (a test compares them): change both.

const plain = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’']/g, ' ');

/** Ordinary phrases with a word of danger in them. They are taken out first, and the rest is looked at. */
const ORDINARY = new RegExp(`\\b(?:${[
  'por accidente|por acidente|by accident|accidentally|accidentalmente|acidentalmente',
  '(?:contactos?|contatos?|numeros?|telefonos?|telefones?|boton|botao|botones|botoes) de emergencias?|emergency (?:contacts?|numbers?|buttons?)',
  'se me peg\\w*',
].join('|')})\\b`, 'g');

const SOUNDS = new RegExp(`\\b(?:${[
  // In any of the three languages.
  'en peligro|em perigo|in danger|auxilio|socorro|emergencia|emergency|asalt\\w*|assalt\\w*|assault\\w*|secuestr\\w*|sequestr\\w*|kidnap\\w*|agredi\\w*|agresion|agressao',
  'amenaz\\w*|ameac\\w*|threat\\w*|persigu\\w*|persegu\\w*|incendi\\w*|accidente|acidente|accident|sangr\\w*|bleeding|pistola|revolver|cuchillo|navaja|machete',
  '(?:un|una|uma|con|com|la|a|tiene|trae|tem|saco|sacou|llevan?|porta) arma|armas|armad[oa]s?|(?:uma|com|de|na) faca',
  // Spanish.
  'me (?:atac\\w*|golpe\\w*|peg(?:o|aron|aba|aban)|estan pegando|dispar\\w*|chocaron|choco|viol(?:o|aron)|matan|quieren matar|van a matar|apunt(?:o|aron|a|an))',
  'choque|chocamos|me volque|volcamos|matarme|violarme|herid[oa]s?|(?:estan?|vienen?|andan?) siguiendo(?:me)?|me siguieron|en llamas',
  // English.
  'attack\\w*|mugged|mugging|carjack\\w*|weapons?|guns?|knife|armed|stabbed|(?:shot|shooting) at|(?:got|was|been|were) shot|injured',
  '(?:follow|chas)(?:ing|ed) me|(?:am|m|is|are|got|was|were) (?:badly )?hurt|(?:i|we) (?:have |ve |had |just )?crashed|crashed (?:into|my)|car crash|stole my \\w+',
  // Portuguese.
  'me (?:atac\\w*|bateu|bateram|seguiram|esfaque\\w*|atropel\\w*)|me seguindo|ferid[oa]s?|bati (?:o|a|com) (?:carro|moto|triciclo|bicicleta|um|uma|outro)|bateram (?:em mim|no meu|na minha)',
].join('|')})\\b|^\\W*sos\\W*$`);

/** "Me robaron 450 de mi saldo" is a complaint about a charge, not a robbery. */
const ROBBED = /\b(?:me (?:robaron|robo|roban|estan robando|quieren robar)|robbed|robbing me|me roubaram|me roubou|estao me roubando|fui roubad[oa]|roubaram (?:o )?meu|roubaram (?:a )?minha)\b/;
const A_CHARGE = /saldo|comisi|comiss|recarg|tricicoin|balance|commission|top.?up/;

export function soundsLikeDanger(question: string): boolean {
  const said = plain(question).replace(ORDINARY, ' ');
  return SOUNDS.test(said) || (ROBBED.test(said) && !A_CHARGE.test(said));
}
