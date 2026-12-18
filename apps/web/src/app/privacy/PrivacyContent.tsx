'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { CmsLegalPage } from '@/components/CmsLegalPage';
import { LegalPage } from '@/components/LegalPage';
import { useLegalCmsContent } from '@/lib/useLegalCmsContent';
import type { LegalCmsContent } from '@/lib/cms-server';

export default function PrivacyContent({ initialContent }: { initialContent: LegalCmsContent | null }) {
  const { t, i18n } = useTranslation('web');
  const { loading, title: cmsTitle, body: cmsBody } = useLegalCmsContent('privacy', initialContent, i18n.language);

  if (loading) {
    return (
      <main style={{ maxWidth: 800, margin: '0 auto', padding: '3rem 1.5rem' }}>
        <p style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>{t('blog.loading')}</p>
      </main>
    );
  }

  if (cmsBody) {
    return <CmsLegalPage title={cmsTitle ?? t('privacy.title')} body={cmsBody} tocLabel={t('legal_page.toc')} />;
  }

  return (
    <LegalPage
      title={t('privacy.title')}
      updated={t('privacy.last_updated')}
      tocLabel={t('legal_page.toc')}
      sections={[
        {
          title: t('privacy.intro_title'),
          content: (
            <>
              <p>{t('privacy.intro_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.controller_title'),
          content: (
            <>
              <p>{t('privacy.controller_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.legal_basis_title'),
          content: (
            <>
              <p>{t('privacy.legal_basis_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.data_collected_title'),
          content: (
            <>
              <p>{t('privacy.data_collected_intro')}</p>
              <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
                <li>{t('privacy.data_name_phone')}</li>
                <li>{t('privacy.data_location')}</li>
                <li>{t('privacy.data_ride_history')}</li>
                <li>{t('privacy.data_payment')}</li>
                <li>{t('privacy.data_device')}</li>
              </ul>
            </>
          ),
        },
        {
          title: t('privacy.data_use_title'),
          content: (
            <>
              <p>{t('privacy.data_use_intro')}</p>
              <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
                <li>{t('privacy.use_provide_service')}</li>
                <li>{t('privacy.use_improve')}</li>
                <li>{t('privacy.use_safety')}</li>
                <li>{t('privacy.use_communications')}</li>
                <li>{t('privacy.use_legal')}</li>
              </ul>
            </>
          ),
        },
        {
          title: t('privacy.sharing_title'),
          content: (
            <>
              <p>{t('privacy.sharing_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.processors_title'),
          content: (
            <>
              <p>{t('privacy.processors_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.retention_title'),
          content: (
            <>
              <p>{t('privacy.retention_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.rights_title'),
          content: (
            <>
              <p>{t('privacy.rights_intro')}</p>
              <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
                <li>{t('privacy.right_access')}</li>
                <li>{t('privacy.right_correction')}</li>
                <li>{t('privacy.right_deletion')}</li>
                <li>{t('privacy.right_portability')}</li>
              </ul>
            </>
          ),
        },
        {
          title: t('privacy.authority_title'),
          content: (
            <>
              <p>{t('privacy.authority_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.security_title'),
          content: (
            <>
              <p>{t('privacy.security_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.children_title'),
          content: (
            <>
              <p>{t('privacy.children_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.changes_title'),
          content: (
            <>
              <p>{t('privacy.changes_text')}</p>
            </>
          ),
        },
        {
          title: t('privacy.contact_title'),
          content: (
            <>
              <p>{t('privacy.contact_text')}</p>
              <p style={{ marginTop: '0.5rem', fontWeight: 600 }}>{t('privacy.contact_email')}</p>
            </>
          ),
        },
      ]}
    />
  );
}
