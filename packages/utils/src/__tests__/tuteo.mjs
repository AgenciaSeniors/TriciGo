// Shared by the app copy tests and scripts/check-docs.mjs.
// The forms are generated from a list of verbs instead of being listed one
// by one, so a verb used in new copy is covered in every voseo shape:
// present ("podés"), imperative ("revisá"), imperative with a pronoun
// ("intentalo", "seguinos") and present without its accent ("tenes").
// Left out on purpose, because they are also valid Spanish:
//   - the -ir imperative ("pedí", "escribí", "abrí"): it is spelled like the
//     first-person preterite ("Pedí por error", "Le escribí"), so only
//     "decí" and "vení", whose preterites are "dije" and "vine", are banned;
//   - forms of estar ("estás" is tuteo too), "tomás" (Tomás) and
//     "tomate" (the vegetable).
// When a new voseo word slips through, add its verb to the list below.
// ============================================================

const AR = [
  'aceptar', 'acercar', 'acordar', 'activar', 'actualizar', 'agregar', 'ajustar', 'anotar',
  'apretar', 'asegurar', 'avisar', 'borrar', 'buscar', 'calificar', 'cambiar', 'cancelar',
  'cargar', 'cerrar', 'chequear', 'completar', 'comprobar', 'conectar', 'confirmar', 'conservar',
  'consultar', 'contactar', 'contar', 'copiar', 'dejar', 'desactivar', 'descargar',
  'desconectar', 'editar', 'encontrar', 'enviar', 'esperar', 'explicar', 'fijar', 'guardar',
  'habilitar', 'ingresar', 'intentar', 'invitar', 'llamar', 'llenar', 'llevar', 'mandar',
  'marcar', 'mirar', 'necesitar', 'olvidar', 'pagar', 'pasar', 'presionar', 'probar',
  'programar', 'quedar', 'recargar', 'recordar', 'regalar', 'registrar', 'reintentar',
  'reportar', 'reservar', 'retirar', 'revisar', 'sentar', 'solicitar', 'sumar', 'tocar',
  'tomar', 'ubicar', 'usar', 'validar', 'verificar',
];
const ER = [
  'aparecer', 'conocer', 'correr', 'creer', 'deber', 'devolver', 'encender', 'entender',
  'escoger', 'establecer', 'hacer', 'leer', 'mantener', 'mover', 'obtener', 'ofrecer',
  'perder', 'poder', 'poner', 'prometer', 'proteger', 'querer', 'recoger', 'reconocer',
  'responder', 'saber', 'tener', 'volver',
];
const IR = [
  'abrir', 'añadir', 'compartir', 'cumplir', 'decir', 'describir', 'elegir', 'escribir',
  'imprimir', 'pedir', 'permitir', 'recibir', 'salir', 'seguir', 'subir', 'venir',
];
// -er verbs whose tú present changes the stem (tienes, puedes, vuelves…), so
// the voseo present without its accent ("tenes", "podes") is not a tú form.
// Not done for mover ("moves" is English) nor for -ar verbs ("contas" is
// Portuguese).
const STEM_CHANGING = new Set([
  'devolver', 'encender', 'entender', 'mantener', 'obtener', 'perder', 'poder', 'querer',
  'tener', 'volver',
]);
const CLITICS = [
  'lo', 'la', 'los', 'las', 'le', 'les', 'me', 'nos', 'te', 'melo', 'mela', 'selo', 'sela', 'telo',
];
// Generated forms that are also real words: a name, a vegetable, "yo creé",
// and English words that copy in English can contain ("validate").
const NOT_VOSEO = new Set([
  'tomás', 'tomate', 'creé', 'activate', 'explicate', 'habilitate', 'mandate', 'probate', 'validate',
]);

function voseoForms() {
  const forms = new Set(['vos', 'acá', 'andá', 'andate', 'decí', 'vení']);
  const add = (verbs, present, imperative, vowel) => {
    for (const verb of verbs) {
      const stem = verb.slice(0, -2);
      forms.add(stem + present);
      if (imperative) forms.add(stem + imperative);
      for (const clitic of CLITICS) forms.add(stem + vowel + clitic);
      if (STEM_CHANGING.has(verb)) forms.add(`${stem}es`); // "tenes", "podes"
    }
  };
  add(AR, 'ás', 'á', 'a');
  add(ER, 'és', 'é', 'e');
  add(IR, 'ís', null, 'i');
  // Every -ir voseo present has a different tú form (escribís / escribes).
  for (const verb of IR) forms.add(`${verb.slice(0, -2)}is`);
  for (const word of NOT_VOSEO) forms.delete(word);
  return forms;
}

export const FORMS = voseoForms();
const WORD = /[\p{L}\p{M}]+/gu;
// "sos" is also the SOS incident type and button; only the verb is voseo:
// "sos" followed by another lowercase word ("si sos conductor").
const SOS_VERB = /(?<![\p{L}\p{N}_])sos\s+\p{Ll}/u;

export function findVoseo(text) {
  const hits = new Set();
  for (const [word] of text.normalize('NFC').matchAll(WORD)) {
    const lower = word.toLowerCase();
    if (FORMS.has(lower)) hits.add(lower);
  }
  if (SOS_VERB.test(text)) hits.add('sos');
  return [...hits];
}
