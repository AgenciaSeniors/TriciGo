import { describe, expect, it } from 'vitest';
import { codeMailHtml, codeMailSubject } from './code-mail';

describe('code mail', () => {
  it('shows the code and what it is for', () => {
    const recover = codeMailHtml({ code: '012345', purpose: 'recover_account' });
    expect(recover).toContain('012345');
    expect(recover).toContain('recuperar tu cuenta');
    expect(codeMailHtml({ code: '987654', purpose: 'confirm_email' })).toContain('confirmar tu correo');
  });

  it('has a subject per purpose', () => {
    expect(codeMailSubject('confirm_email')).toBe('Tu código para confirmar tu correo en TriciGo');
    expect(codeMailSubject('recover_account')).toBe('Tu código para recuperar tu cuenta de TriciGo');
  });

  it('only ever puts six digits in the mail', () => {
    expect(() => codeMailHtml({ code: '<b>1</b>', purpose: 'confirm_email' })).toThrow();
    expect(() => codeMailHtml({ code: '12345', purpose: 'confirm_email' })).toThrow();
  });
});
