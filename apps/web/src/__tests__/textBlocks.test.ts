// ============================================================
// Legal and blog text as structured blocks (TG-128, F82, F84, V11).
//
// The /terms and /privacy text lives in cms_content as plain text: titles in
// capitals on their own line, lists with "- ", paragraphs between blank lines.
// The page turned every newline into <br /> and showed it as one block, with
// no headings. Blog posts are plain text too, and the "how to order" guide
// showed its four steps run together in a single paragraph. lib/textBlocks.ts
// reads that text into headings, paragraphs and lists without changing a word.
// ============================================================

import { describe, expect, it } from 'vitest';
import { headingId, looksLikeHtml, parseInline, parseTextBlocks, splitSections } from '../lib/textBlocks';

// A cut of the terms as migration 00275 wrote them.
const TERMS = `Última actualización: 11 de marzo de 2026

ACEPTACIÓN DE LOS TÉRMINOS
Al descargar, instalar o utilizar la aplicación TriciGo, aceptas estos Términos.

CÓDIGO DE CONDUCTA
Todos los usuarios deben:
- Tratar a conductores y pasajeros con respeto y cortesía
- Cumplir con todas las leyes y regulaciones locales aplicables

IDENTIFICACIÓN DEL CARGO
Los cargos aparecerán con la descripción "TRICIGO MOBILITY RO".

CONTACTO
Escríbenos a soporte@tricigo.com o visita https://tricigo.com/contact.`;

describe('parseTextBlocks', () => {
  it('reads capital-letter lines as headings and keeps every word', () => {
    const blocks = parseTextBlocks(TERMS);
    expect(blocks.filter((b) => b.type === 'heading').map((b) => b.type === 'heading' && b.text)).toEqual([
      'ACEPTACIÓN DE LOS TÉRMINOS',
      'CÓDIGO DE CONDUCTA',
      'IDENTIFICACIÓN DEL CARGO',
      'CONTACTO',
    ]);
    const words = (s: string) => s.replace(/^- /gm, '').split(/\s+/).filter(Boolean);
    const out = blocks.flatMap((b) =>
      b.type === 'heading' ? [b.text] : b.type === 'paragraph' ? b.lines : b.items,
    );
    expect(words(out.join('\n'))).toEqual(words(TERMS));
  });

  it('reads "- " lines as a list, apart from the sentence before them', () => {
    const blocks = parseTextBlocks(TERMS);
    const i = blocks.findIndex((b) => b.type === 'list');
    expect(blocks[i - 1]).toEqual({ type: 'paragraph', lines: ['Todos los usuarios deben:'] });
    expect(blocks[i]).toEqual({
      type: 'list',
      ordered: false,
      start: 1,
      items: [
        'Tratar a conductores y pasajeros con respeto y cortesía',
        'Cumplir con todas las leyes y regulaciones locales aplicables',
      ],
      numbers: [],
    });
  });

  it('does not take a sentence in capitals inside a paragraph for a heading', () => {
    const blocks = parseTextBlocks('Primera línea del párrafo.\nEN MAYÚSCULAS PERO DENTRO\nsigue el texto.');
    expect(blocks).toEqual([
      { type: 'paragraph', lines: ['Primera línea del párrafo.', 'EN MAYÚSCULAS PERO DENTRO', 'sigue el texto.'] },
    ]);
  });

  it('reads "## Title" and a numbered title followed by its text as headings', () => {
    expect(parseTextBlocks('## Pagos\nSe paga en efectivo.')[0]).toEqual({ type: 'heading', text: 'Pagos' });
    expect(parseTextBlocks('1. Aceptación\nAl usar TriciGo aceptas.')[0]).toEqual({
      type: 'heading',
      text: '1. Aceptación',
    });
  });

  it('keeps a numbered line that reads as a sentence in its paragraph', () => {
    const blocks = parseTextBlocks('1. Puedes cancelar sin cargo antes de que te asignen un conductor.\nDespués, no.');
    expect(blocks[0].type).toBe('list');
  });

  it('shows the four steps of the how-to guide as one ordered list', () => {
    const guide =
      'Pedir un viaje es fácil.\n\n1. Abre la app.\n2. Escribe a dónde vas.\n3. Elige el vehículo.\n4. Confirma el viaje.';
    expect(parseTextBlocks(guide)).toEqual([
      { type: 'paragraph', lines: ['Pedir un viaje es fácil.'] },
      {
        type: 'list',
        ordered: true,
        start: 1,
        items: ['Abre la app.', 'Escribe a dónde vas.', 'Elige el vehículo.', 'Confirma el viaje.'],
        numbers: [1, 2, 3, 4],
      },
    ]);
  });

  it('joins numbered steps separated by blank lines into one list', () => {
    const blocks = parseTextBlocks('1. Abre la app.\n\n2. Escribe a dónde vas.\n\n3. Confirma.');
    expect(blocks).toEqual([
      { type: 'list', ordered: true, start: 1, items: ['Abre la app.', 'Escribe a dónde vas.', 'Confirma.'], numbers: [1, 2, 3] },
    ]);
  });

  it('splits paragraphs at blank lines and reads <br /> as a line break', () => {
    expect(parseTextBlocks('Uno.<br />Dos.\r\n\r\nTres.')).toEqual([
      { type: 'paragraph', lines: ['Uno.', 'Dos.'] },
      { type: 'paragraph', lines: ['Tres.'] },
    ]);
  });
});

describe('splitSections', () => {
  it('puts what comes before the first heading apart and gives each heading a unique anchor', () => {
    const { intro, sections } = splitSections(parseTextBlocks(`${TERMS}\n\nCONTACTO\nOtra vez.`));
    expect(intro).toEqual([{ type: 'paragraph', lines: ['Última actualización: 11 de marzo de 2026'] }]);
    expect(sections.map((s) => s.id)).toEqual([
      'aceptacion-de-los-terminos',
      'codigo-de-conducta',
      'identificacion-del-cargo',
      'contacto',
      'contacto-2',
    ]);
    expect(sections[1].blocks).toHaveLength(2);
  });
});

describe('headingId', () => {
  it('is plain ASCII without accents', () => {
    expect(headingId('1. Base legal del TRATAMIENTO (RGPD)', new Set())).toBe('1-base-legal-del-tratamiento-rgpd');
    expect(headingId('¿¿??', new Set())).toBe('seccion');
  });
});

describe('parseInline', () => {
  it('links e-mails and web addresses, and leaves the closing dot out of the link', () => {
    expect(parseInline('Escríbenos a soporte@tricigo.com o visita https://tricigo.com/contact.')).toEqual([
      { type: 'text', text: 'Escríbenos a ' },
      { type: 'link', text: 'soporte@tricigo.com', href: 'mailto:soporte@tricigo.com' },
      { type: 'text', text: ' o visita ' },
      { type: 'link', text: 'https://tricigo.com/contact', href: 'https://tricigo.com/contact' },
      { type: 'text', text: '.' },
    ]);
  });

  it('reads **bold** and [text](url), and never makes a javascript: link', () => {
    expect(parseInline('Lee **esto** y [la guía](/blog/guia).')).toEqual([
      { type: 'text', text: 'Lee ' },
      { type: 'strong', text: 'esto' },
      { type: 'text', text: ' y ' },
      { type: 'link', text: 'la guía', href: '/blog/guia' },
      { type: 'text', text: '.' },
    ]);
    expect(parseInline('[clic](javascript:alert(1))')).toEqual([
      { type: 'text', text: '[clic](javascript:alert(1))' },
    ]);
  });
});

describe('looksLikeHtml', () => {
  it('tells HTML from plain text with line breaks', () => {
    expect(looksLikeHtml('<p>Hola</p>')).toBe(true);
    expect(looksLikeHtml('<h2>Título</h2>\n<ul><li>uno</li></ul>')).toBe(true);
    expect(looksLikeHtml('Uno<br />Dos')).toBe(false);
    expect(looksLikeHtml('Si 3 < 5 y 7 > 2')).toBe(false);
  });
});
