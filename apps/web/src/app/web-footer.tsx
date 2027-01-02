'use client';

import { useEffect, useState, type ReactNode } from 'react';
import s from './home-close.module.css';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Wordmark } from '@/components/ui/Wordmark';
import { useTranslation } from '@tricigo/i18n/web';
import { useFeatureFlag } from '@tricigo/api';
import { PLAY_STORE_CLIENT, APP_STORE_CLIENT } from '@/lib/storeLinks';

export function WebFooter() {
  const { t } = useTranslation('web');
  const rechargeOn = useFeatureFlag('diaspora_recharge_enabled');
  const pathname = usePathname();
  const supportEmail = 'soporte@tricigo.com';
  const home = pathname === '/';
  // Not marked in the server HTML, like the header: a blog address with nothing to show is
  // rendered under another path (middleware.ts).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /** A page of the site. The one the reader is on says so (TG-14). */
  const page = (href: string, name: ReactNode) => (
    <a href={href} className="footer-link" aria-current={mounted && pathname === href ? 'page' : undefined}>
      {name}
    </a>
  );

  return (
    <footer className={home ? 'footer-enhanced ' + s.footer : 'footer-enhanced'}>
      {home ? (
        <div className={s.bottom}>
          <div className={s.grid}>
            <div className={s.address}>
              <Wordmark />
              <a href={'mailto:' + supportEmail}>{supportEmail}</a>
            </div>
            <div>
              <strong>{t('footer.services')}</strong>
              {['triciclo', 'moto', 'auto', 'mensajeria'].map((id) => (
                <span key={id}>{page('/' + id, t('home.service_' + id))}</span>
              ))}
            </div>
            <div>
              <strong>{t('landing.brand')}</strong>
              {page('/conductores', t('footer.drivers'))}
              {page('/empresas', t('footer.empresas'))}
              {rechargeOn && page('/recargar', t('recharge.nav'))}
              {page('/blog', t('footer.blog'))}
            </div>
            <div>
              <strong>{t('landing.problemShort')}</strong>
              {page('/support', t('landing.help'))}
              {page('/transporte', t('footer.coverage'))}
              {page('/contact', t('footer.contact'))}
              {page('/login', t('footer.login'))}
            </div>
          </div>
          <div className={s.legal}>
            <span>
              © {t('landing.brand')} {new Date().getFullYear()}
            </span>
            {page('/privacy', t('footer.privacy'))}
            {page('/terms', t('footer.terms'))}
            {page('/cookies', t('footer.cookies'))}
            <details>
              <summary>{t('landing.legal')}</summary>
              {page('/refunds', t('footer.refunds'))}
              {page('/delivery-policy', t('footer.delivery_policy'))}
              {page('/account/delete', t('footer.delete_account'))}
              {page('/aml', t('footer.aml'))}
            </details>
          </div>
        </div>
      ) : (
        <div className="footer-grid">
          <div>
            <div className="footer-brand-name">
              <Wordmark />
            </div>
            <p className="footer-brand-desc">{t('footer.location')}</p>
            {/* No Instagram or Facebook (TG-135): the account tricigo_app does not
              exist (D60) and the Facebook page is abandoned (D61). */}
            <div className="footer-social-label">{t('footer.write_us')}</div>
            <div className="footer-social">
              <a
                href="mailto:soporte@tricigo.com"
                aria-label={t('footer.email_aria', {
                  defaultValue: 'Escríbenos a {{email}}',
                  email: 'soporte@tricigo.com',
                })}
                className="footer-social-icon"
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M1.5 8.67v8.58a3 3 0 0 0 3 3h15a3 3 0 0 0 3-3V8.67l-8.928 5.493a3 3 0 0 1-3.144 0L1.5 8.67Z" />
                  <path d="M22.5 6.908V6.75a3 3 0 0 0-3-3h-15a3 3 0 0 0-3 3v.158l9.714 5.978a1.5 1.5 0 0 0 1.572 0L22.5 6.908Z" />
                </svg>
              </a>
            </div>
          </div>

          <div>
            <div className="footer-section-title">{t('footer.quick_links')}</div>
            <div className="footer-links">
              {rechargeOn && page('/recargar', t('recharge.nav'))}
              {page('/transporte', t('footer.coverage'))}
              {page('/conductores', t('footer.drivers', { defaultValue: 'Conductores' }))}
              {page('/blog', t('footer.blog'))}
              {page('/empresas', t('footer.empresas', { defaultValue: 'Empresas' }))}
            </div>
          </div>

          <div>
            <div className="footer-section-title">{t('footer.services', { defaultValue: 'Servicios' })}</div>
            <div className="footer-links">
              {page('/triciclo', t('home.service_triciclo', { defaultValue: 'Triciclo' }))}
              {page('/moto', t('home.service_moto', { defaultValue: 'Moto' }))}
              {page('/auto', t('home.service_auto', { defaultValue: 'Auto' }))}
              {page('/mensajeria', t('home.service_mensajeria', { defaultValue: 'Mensajería' }))}
            </div>
          </div>

          <div>
            <div className="footer-section-title">{t('footer.legal', { defaultValue: 'Legal' })}</div>
            <div className="footer-links">
              {page('/privacy', t('footer.privacy'))}
              {page('/terms', t('footer.terms'))}
              {page('/refunds', t('footer.refunds', { defaultValue: 'Reembolsos' }))}
              {page(
                '/delivery-policy',
                t('footer.delivery_policy', { defaultValue: 'Prestación del servicio' }),
              )}
              {page('/account/delete', t('footer.delete_account', { defaultValue: 'Eliminar cuenta' }))}
              {page('/aml', t('footer.aml', { defaultValue: 'Política AML' }))}
              {page('/cookies', t('footer.cookies', { defaultValue: 'Cookies' }))}
              {page('/contact', t('footer.contact', { defaultValue: 'Contacto' }))}
            </div>
          </div>
        </div>
      )}

      {/* Payment processor + Romanian consumer-protection compliance row.
          Required by NETOPIA's POS enrollment checklist: the NETOPIA badge
          (official assets of their mediakit, POS id 165079) and the ANPC
          SAL/SOL dispute-resolution links (MACH DIGITAL TECH S.R.L. is a
          Romanian company).
          The badge is a copy served by the site (public/images/netopia/):
          loaded from mny.ro, it sent NETOPIA the IP of every visitor of every
          page (TG-135, D50). The link texts are in Spanish; ANPC, SAL and SOL
          are the legal names and stay (V26). */}
      <div className="footer-compliance">
        <a
          href="https://netopia-payments.com"
          target="_blank"
          rel="noopener noreferrer"
          title="NETOPIA Payments"
          aria-label="NETOPIA Payments"
        >
          <img
            src="/images/netopia/np-black-0.svg"
            alt="NETOPIA Payments"
            className="netopia-badge netopia-badge-light"
            loading="lazy"
          />
          <img
            src="/images/netopia/np-white-0.svg"
            alt="NETOPIA Payments"
            className="netopia-badge netopia-badge-dark"
            loading="lazy"
          />
        </a>
        <div className="footer-compliance-links">
          <a
            href="https://anpc.ro/ce-este-sal/"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            {t('footer.anpc_sal')}
          </a>
          <a
            href="https://ec.europa.eu/consumers/odr"
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            {t('footer.sol')}
          </a>
        </div>
      </div>

      {!home && (
        <div className="footer-copy">
          TriciGo &copy; {new Date().getFullYear()} &middot; {t('footer.download')}:{' '}
          {/* Keep the names together. When they must stack, hide the divider
            instead of giving it a third line (TG-135 V40, TG-314). */}
          <span className="footer-stores">
            <a href={PLAY_STORE_CLIENT} target="_blank" rel="noopener noreferrer" className="footer-link">
              Google Play
            </a>
            <span className="footer-store-separator" aria-hidden="true">
              {' '}
              &middot;{' '}
            </span>
            {/* iPhone users need a direct link: App Store search autocorrects
              "TriciGo" to "trivago" in many storefronts. */}
            <a href={APP_STORE_CLIENT} target="_blank" rel="noopener noreferrer" className="footer-link">
              App Store
            </a>
          </span>
        </div>
      )}
      {/* No opacity: on top of --text-tertiary it fell below 4.5:1 (TG-57). */}
      <div className="footer-copy" style={{ marginTop: '0.5rem', fontSize: '0.75rem' }}>
        {t('profile.about_operator', {
          defaultValue: 'TriciGo es un servicio operado por MACH DIGITAL TECH S.R.L.',
        })}{' '}
        &middot; CUI 54552055 &middot; Nr. Reg. Com. J2026027319006 &middot; Str. Lungă nr. 149, Ap. P3,
        Brașov, {t('profile.about_country', { defaultValue: 'Rumanía' })}
      </div>
      {home && (
        <div className={s.goodbye}>
          <Image src="/images/paseo/parada-lite.webp" alt="" fill unoptimized />
          <strong>
            {t('landing.bye')} <em>{t('landing.stop')}</em>
          </strong>
        </div>
      )}
    </footer>
  );
}
