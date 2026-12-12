import { describe, expect, it } from 'vitest';
import { driverApprovedHtml, driverApprovedSubject } from './driver_approved.ts';
import { renderTemplate } from './index.ts';

// The approval e-mail (TG-3). Since 00724 send_driver_approved_email sends, at the commit of the
// approval, first_approval (false on a re-approval) and bonus_cup (the bonus that approval paid,
// from its ledger entry; 0 when none).

/**
 * The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;),
 * no space before punctuation ("<strong>Ana</strong>." reads "Ana.").
 */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!?:;])/g, '$1');
}

describe('driver_approved: first approval', () => {
  it('confirms the review and gives the next steps', () => {
    const body = text(driverApprovedHtml({ full_name: 'Ana', first_approval: true, bonus_cup: 0 }));
    expect(body).toContain('¡Felicitaciones, Ana!');
    expect(body).toContain('Terminamos de revisar tu solicitud');
    expect(body).toContain('Próximos pasos');
    expect(body).toContain('toca «Conectarme»');
    expect(body).toContain('crédito de comisión');
    expect(body).toContain('recárgalo desde la billetera de la app');
  });

  it('names the bonus this approval paid, with the amount it gets, and nothing when none was paid', () => {
    for (const [amount, shown] of [
      [1000, '1,000 CUP'],
      [5000, '5,000 CUP'],
      [2500, '2,500 CUP'],
    ] as const) {
      const html = driverApprovedHtml({ full_name: 'Ana', first_approval: true, bonus_cup: amount });
      expect(text(html)).toContain(`te acreditamos un bono de ${shown} en tu crédito de comisión`);
      expect(html).toContain(`te acreditamos ${shown} de bono`); // the preheader
    }
    for (const bonus_cup of [0, undefined, -500, Number.NaN, 0.4]) {
      const body = text(driverApprovedHtml({ full_name: 'Ana', first_approval: true, bonus_cup }));
      expect(body).not.toContain('bono');
      expect(body).toContain('Ya puedes conectarte.'); // the preheader without a bonus
    }
  });

  it('keeps the first-approval e-mail when first_approval is missing (the trigger before 00724)', () => {
    const data = { full_name: 'Ana', reason: '' };
    expect(driverApprovedSubject(data)).toBe('¡Tu cuenta TriciGo Conductor fue aprobada!');
    expect(text(driverApprovedHtml(data))).toContain('Terminamos de revisar tu solicitud');
  });

  it('greets without a name as "¡Felicitaciones!"', () => {
    const body = text(driverApprovedHtml({ full_name: '', first_approval: true }));
    expect(body).toContain('¡Felicitaciones!');
    expect(body).not.toContain('conductor!');
  });
});

describe('driver_approved: re-approval', () => {
  it('does not congratulate again (inventory problem 19)', () => {
    const data = { full_name: 'Ana', first_approval: false, bonus_cup: 0 };
    const body = text(driverApprovedHtml(data));
    expect(driverApprovedSubject(data)).toBe('Tu cuenta TriciGo Conductor está aprobada de nuevo');
    expect(body).toContain('Hola, Ana.');
    expect(body).toContain('Revisamos tu cuenta de conductor en TriciGo y está aprobada de nuevo');
    expect(body).toContain('toca «Conectarme» para volver a recibir viajes');
    expect(body).not.toContain('Felicitaciones');
    expect(body).not.toContain('Próximos pasos');
    expect(body).not.toContain('bono');
  });

  it('the registry picks the subject from the data', () => {
    expect(renderTemplate('driver_approved', { full_name: 'Ana', first_approval: false }).subject).toBe(
      'Tu cuenta TriciGo Conductor está aprobada de nuevo',
    );
    expect(renderTemplate('driver_approved', { full_name: 'Ana', first_approval: true }).subject).toBe(
      '¡Tu cuenta TriciGo Conductor fue aprobada!',
    );
  });
});
