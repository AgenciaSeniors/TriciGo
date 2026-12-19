'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Wordmark } from '@/components/ui/Wordmark';
import { useTranslation } from '@tricigo/i18n/web';
import { useFeatureFlag } from '@tricigo/api';
import { PLAY_STORE_CLIENT, APP_STORE_CLIENT } from '@/lib/storeLinks';

const currentPageStyle = {
  color: 'var(--text)',
  textDecoration: 'underline',
  textDecorationThickness: '0.125em',
  textUnderlineOffset: '0.2em',
};

export function WebFooter() {
  const { t } = useTranslation('web');
  const rechargeOn = useFeatureFlag('diaspora_recharge_enabled');
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);

  // Keep the server and first browser render neutral, as in the header.
  useEffect(() => { setMounted(true); }, []);
  const currentPath = mounted ? pathname?.replace(/\/$/, '') : null;

  // Keep document navigation when leaving the camera-enabled gift scanner.
  function publicLink(href: string) {
    const current = currentPath === href;
    return {
      href,
      className: 'footer-link',
      'aria-current': current ? 'page' as const : undefined,
      style: current ? currentPageStyle : undefined,
    };
  }

  return (
    <footer className="footer-enhanced">
      <div className="footer-grid">
        <div>
          <div className="footer-brand-name">
            <Wordmark />
          </div>
          <p className="footer-brand-desc">
            {t('footer.location')}
          </p>
          {/* No Instagram or Facebook (TG-135): the account tricigo_app does not
              exist (D60) and the Facebook page is abandoned (D61). */}
          <div className="footer-social-label">{t('footer.write_us')}</div>
          <div className="footer-social">
            <a
              href="mailto:soporte@tricigo.com"
              aria-label={t('footer.email_aria', { defaultValue: 'Escríbenos a {{email}}', email: 'soporte@tricigo.com' })}
              className="footer-social-icon"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M1.5 8.67v8.58a3 3 0 0 0 3 3h15a3 3 0 0 0 3-3V8.67l-8.928 5.493a3 3 0 0 1-3.144 0L1.5 8.67Z" /><path d="M22.5 6.908V6.75a3 3 0 0 0-3-3h-15a3 3 0 0 0-3 3v.158l9.714 5.978a1.5 1.5 0 0 0 1.572 0L22.5 6.908Z" /></svg>
            </a>
          </div>
        </div>

        <div>
          <div className="footer-section-title">{t('footer.quick_links')}</div>
          {rechargeOn && <a href="/recargar" className="footer-link">{t('recharge.nav')}</a>}
          <a {...publicLink('/conductores')}>{t('footer.drivers', { defaultValue: 'Conductores' })}</a>
          <a {...publicLink('/blog')}>{t('footer.blog')}</a>
          <a {...publicLink('/empresas')}>{t('footer.empresas', { defaultValue: 'Empresas' })}</a>
        </div>

        <div>
          <div className="footer-section-title">{t('footer.services', { defaultValue: 'Servicios' })}</div>
          <a {...publicLink('/triciclo')}>{t('home.service_triciclo', { defaultValue: 'Triciclo' })}</a>
          <a {...publicLink('/moto')}>{t('home.service_moto', { defaultValue: 'Moto' })}</a>
          <a {...publicLink('/auto')}>{t('home.service_auto', { defaultValue: 'Auto' })}</a>
          <a {...publicLink('/mensajeria')}>{t('home.service_mensajeria', { defaultValue: 'Mensajería' })}</a>
        </div>

        <div>
          <div className="footer-section-title">{t('footer.legal', { defaultValue: 'Legal' })}</div>
          <a {...publicLink('/privacy')}>{t('footer.privacy')}</a>
          <a {...publicLink('/terms')}>{t('footer.terms')}</a>
          <a href="/refunds" className="footer-link">{t('footer.refunds', { defaultValue: 'Reembolsos' })}</a>
          <a {...publicLink('/delivery-policy')}>{t('footer.delivery_policy', { defaultValue: 'Prestación del servicio' })}</a>
          <a href="/account/delete" className="footer-link">{t('footer.delete_account', { defaultValue: 'Eliminar cuenta' })}</a>
          <a {...publicLink('/aml')}>{t('footer.aml', { defaultValue: 'Política AML' })}</a>
          <a {...publicLink('/cookies')}>{t('footer.cookies', { defaultValue: 'Cookies' })}</a>
          <a {...publicLink('/contact')}>{t('footer.contact', { defaultValue: 'Contacto' })}</a>
        </div>
      </div>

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

      <div className="footer-copy">
        TriciGo &copy; {new Date().getFullYear()} &middot; {t('footer.download')}:{' '}
        {/* Keep the names together. When they must stack, hide the divider
            instead of giving it a third line (TG-135 V40, TG-314). */}
        <span className="footer-stores">
          <a
            href={PLAY_STORE_CLIENT}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            Google Play
          </a>
          <span className="footer-store-separator" aria-hidden="true">{' '}&middot;{' '}</span>
          {/* iPhone users need a direct link: App Store search autocorrects
              "TriciGo" to "trivago" in many storefronts. */}
          <a
            href={APP_STORE_CLIENT}
            target="_blank"
            rel="noopener noreferrer"
            className="footer-link"
          >
            App Store
          </a>
        </span>
      </div>
      {/* No opacity: on top of --text-tertiary it fell below 4.5:1 (TG-57). */}
      <div className="footer-copy" style={{ marginTop: '0.5rem', fontSize: '0.75rem' }}>
        {t('profile.about_operator', { defaultValue: 'TriciGo es un servicio operado por MACH DIGITAL TECH S.R.L.' })} &middot; CUI 54552055 &middot; Nr. Reg. Com. J2026027319006 &middot; Str. Lungă nr. 149, Ap. P3, Brașov, {t('profile.about_country', { defaultValue: 'Rumanía' })}
      </div>
    </footer>
  );
}
