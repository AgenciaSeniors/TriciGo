'use client';

// The phone and the role of a person: to add an employee, or to invite one (TG-444).

import { useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { CorporateEmployeeRole } from '@tricigo/types';
import { FormButton, FormMessage } from '@/components/FormField';
import { Button } from '@/components/ui/Button';
import { Choices } from '@/components/ui/Choice';
import { Fields, TextField } from '@/components/ui/Field';
import { Card } from '@/components/ui/Group';

/** What to say, and whether it is about the phone. */
export interface PersonFormError { field: boolean; text: string }

export function PersonForm({ id, phoneLabel, phoneHint, submit, submitting, send, errorOf, onCancel }: {
  id: string;
  phoneLabel: string;
  phoneHint?: string;
  submit: string;
  submitting: string;
  /** The form leaves the page when it ends well: whoever shows it takes it away. */
  send: (phone: string, role: CorporateEmployeeRole) => Promise<void>;
  errorOf: (err: unknown) => PersonFormError;
  onCancel: () => void;
}) {
  const { t } = useTranslation('web');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<CorporateEmployeeRole>('employee');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<PersonFormError | null>(null);

  const go = async () => {
    if (sending || !phone.trim()) return;
    setSending(true);
    setError(null);
    try {
      await send(phone.trim(), role);
    } catch (err) {
      setError(errorOf(err));
      setSending(false);
    }
  };

  return (
    <Card padded>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void go(); }}>
        <Fields>
          <TextField
            id={id}
            label={phoneLabel}
            hint={phoneHint}
            type="tel"
            autoComplete="off"
            readOnly={sending}
            value={phone}
            onChange={(e) => { setPhone(e.target.value); setError(null); }}
            placeholder={t('phone_field.placeholder')}
            error={error?.field ? error.text : null}
          />
          <Choices
            label={t('corporate_employee_role')}
            options={(['employee', 'admin'] as const).map((value) => ({ value, label: t(`corporate_role_${value}`) }))}
            value={role}
            onChange={setRole}
            disabled={sending}
          />
          {error && !error.field && <FormMessage tone="error">{error.text}</FormMessage>}
          <FormButton type="submit" disabled={!phone.trim()} busy={sending}>{sending ? submitting : submit}</FormButton>
          <Button wide onClick={onCancel}>{t('corporate_cancel')}</Button>
        </Fields>
      </form>
    </Card>
  );
}
