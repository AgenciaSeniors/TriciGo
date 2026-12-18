'use client';

import { useTranslation } from '@tricigo/i18n/web';
import { CmsLegalPage } from '@/components/CmsLegalPage';
import { LegalPage } from '@/components/LegalPage';
import { useLegalCmsContent } from '@/lib/useLegalCmsContent';
import type { LegalCmsContent } from '@/lib/cms-server';

export default function TermsContent({ initialContent }: { initialContent: LegalCmsContent | null }) {
  const { t, i18n } = useTranslation('web');
  const { loading, title: cmsTitle, body: cmsBody } = useLegalCmsContent('terms', initialContent, i18n.language);

  if (loading) {
    return (
      <main style={{ maxWidth: 800, margin: '0 auto', padding: '3rem 1.5rem' }}>
        <p style={{ textAlign: 'center', color: 'var(--text-tertiary)' }}>{t('blog.loading')}</p>
      </main>
    );
  }

  // If CMS content is available, render it
  if (cmsBody) {
    return <CmsLegalPage title={cmsTitle ?? t('terms.title')} body={cmsBody} tocLabel={t('legal_page.toc')} />;
  }

  return (
    <LegalPage
      title={t('terms.title')}
      updated={t('terms.last_updated')}
      tocLabel={t('legal_page.toc')}
      sections={[
        {
          title: t('terms.acceptance_title'),
          content: (
            <>
              <p>{t('terms.acceptance_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.service_desc_title'),
          content: (
            <>
              <p>{t('terms.service_desc_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.eligibility_title'),
          content: (
            <>
              <p>{t('terms.eligibility_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.accounts_title'),
          content: (
            <>
              <p>{t('terms.accounts_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.rides_title'),
          content: (
            <>
              <p>{t('terms.rides_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.payments_title'),
          content: (
            <>
              <p>{t('terms.payments_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.tricicoin_nature_title'),
          content: (
            <>
              <p>{t('terms.tricicoin_nature_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.aml_title'),
          content: (
            <>
              <p>{t('terms.aml_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.pci_title'),
          content: (
            <>
              <p>{t('terms.pci_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.descriptor_title'),
          content: (
            <>
              <p>{t('terms.descriptor_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.cancellations_title'),
          content: (
            <>
              <p>{t('terms.cancellations_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.conduct_title'),
          content: (
            <>
              <p>{t('terms.conduct_intro')}</p>
              <ul style={{ paddingLeft: '1.25rem', marginTop: '0.5rem' }}>
                <li>{t('terms.conduct_respectful')}</li>
                <li>{t('terms.conduct_laws')}</li>
                <li>{t('terms.conduct_no_fraud')}</li>
                <li>{t('terms.conduct_no_damage')}</li>
              </ul>
            </>
          ),
        },
        {
          title: t('terms.liability_title'),
          content: (
            <>
              <p>{t('terms.liability_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.ip_title'),
          content: (
            <>
              <p>{t('terms.ip_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.termination_title'),
          content: (
            <>
              <p>{t('terms.termination_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.modifications_title'),
          content: (
            <>
              <p>{t('terms.modifications_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.governing_law_title'),
          content: (
            <>
              <p>{t('terms.governing_law_text')}</p>
            </>
          ),
        },
        {
          title: t('terms.contact_title'),
          content: (
            <>
              <p>{t('terms.contact_text')}</p>
              <p style={{ marginTop: '0.5rem', fontWeight: 600 }}>{t('terms.contact_email')}</p>
            </>
          ),
        },
      ]}
    />
  );
}
