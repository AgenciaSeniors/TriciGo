'use client';

// A pilot business for somebody who works in it and cannot read its account
// (TG-444, 00843): an employee, or anybody while it is on hold. Its name,
// whether it is working and what they may do; the server gives nothing else.

import type { MyBusiness } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { Badge } from '@/components/ui/Badge';
import { List, Row } from '@/components/ui/Group';
import styles from '@/components/ui/ui.module.css';

export function BusinessMember({ business }: { business: MyBusiness }) {
  const { t } = useTranslation('web');
  const works = business.status === 'approved';
  return (
    <section aria-labelledby={`company-${business.id}`} className={styles.group}>
      <div className={`${styles.cardHead} ${styles.companyHead}`}>
        <h2 id={`company-${business.id}`} className={styles.companyName}>{business.name}</h2>
        <Badge tone={works ? 'green' : 'red'}>{t(works ? 'status_active' : 'status_suspended')}</Badge>
      </div>
      <List>
        <Row
          icon="person"
          title={t(business.role === 'admin' ? 'business_people.me_admin' : 'business_people.me_role')}
          detail={t(!works ? 'business_people.me_stopped' : business.can_book ? 'business_people.me_yes' : 'business_people.me_no')}
        />
      </List>
    </section>
  );
}
