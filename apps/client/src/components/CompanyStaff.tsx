// Who works in one company of "Cuenta Corporativa" (TG-444). Each company has
// its own list and its own form, for the person signed in: the page keys this
// component by person and company, so nothing of one is left for another.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { corporateService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { CorporateAccount, CorporateEmployeeRole, CorporateEmployeeWithUser } from '@tricigo/types';
import { BottomSheet } from '@tricigo/ui/BottomSheet';
import { Button } from '@tricigo/ui/Button';
import { Input } from '@tricigo/ui/Input';
import { StatusBadge } from '@tricigo/ui/StatusBadge';
import { Text } from '@tricigo/ui/Text';
import { formatPhoneForDisplay, getErrorMessage, logger } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';

/** The people it shows first, and how many more each "Ver más" brings: as the web. */
const PEOPLE = 20;

interface Staff { rows: CorporateEmployeeWithUser[]; total: number }
interface NewPerson { id: number; phone: string; role: CorporateEmployeeRole; sending: boolean }

/** The server answered that they do not manage this company: asking again as its admin can only fail. */
const isRefusal = (err: unknown) => (err as { code?: string } | null)?.code === '42501';

export interface CompanyStaffProps {
  account: CorporateAccount;
  userId: string;
  /** undefined: on its way. */
  role: CorporateEmployeeRole | undefined;
  expanded: boolean;
  onToggle: () => void;
  /** Forgets the role and asks for it again. */
  onReadRole: () => void;
}

export function CompanyStaff({ account, userId, role, expanded, onToggle, onReadRole }: CompanyStaffProps) {
  const { t } = useTranslation('rider');
  const isAdmin = role === 'admin';
  /** null: nothing to show yet. */
  const [staff, setStaff] = useState<Staff | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [form, setForm] = useState<NewPerson | null>(null);
  const forms = useRef(0);
  /** The newest read of the list: an older answer is dropped. */
  const read = useRef(0);
  /** How many people were added or removed here: a list asked before one of them is old when it arrives. */
  const changes = useRef(0);
  /** How many lists of the server were shown. */
  const lists = useRef(0);
  /** Who was added here. The server lists somebody who comes back by the day they first came, maybe far down. */
  const added = useRef(new Map<string, CorporateEmployeeWithUser>());
  /** What failed was refused: "Reintentar" asks for the role too. */
  const refused = useRef(false);
  // For the answers that arrive later: what is on the screen by then.
  const open = useRef(false);
  const shown = useRef(staff);
  shown.current = staff;

  const show = useCallback((answer: Staff) => {
    lists.current += 1;
    const ids = new Set(answer.rows.map((e) => e.id));
    // Who was added stays on top until the list reaches them; the whole list needs nobody from here.
    const top = ids.size < answer.total ? [...added.current.values()].reverse().filter((e) => !ids.has(e.id)) : [];
    setStaff({ rows: [...top, ...answer.rows], total: answer.total });
  }, []);

  const load = useCallback(async (people = PEOPLE) => {
    const mine = ++read.current;
    refused.current = false;
    setStaff(null);
    setFailed(false);
    setMore('idle');
    // Without the role nobody knows whose list to read.
    if (!role) return;
    try {
      const answer = await corporateService.readEmployees(account.id, people, role);
      if (mine !== read.current) return;
      if (answer.total > 0) return show(answer);
      // Whoever sees this works there: with nobody in it, the company is no longer theirs.
      refused.current = true;
    } catch (err) {
      if (mine !== read.current) return;
      refused.current = isRefusal(err);
      logger.warn('company_staff_read_failed', { accountId: account.id, error: getErrorMessage(err) });
    }
    setFailed(true);
  }, [account.id, role, show]);

  useEffect(() => {
    if (!expanded) return;
    open.current = true;
    void load();
    const here = added.current;
    return () => {
      open.current = false;
      read.current += 1;
      here.clear();
      setStaff(null);
    };
  }, [expanded, load]);

  // A form opened as admin does not wait for the day they are admin again.
  useEffect(() => { if (!isAdmin) setForm(null); }, [isAdmin]);

  /**
   * Puts a person on top of the list, or takes them out: whoever was there counts
   * once. `since` is lists.current when it was sent to the server.
   */
  const change = (person: CorporateEmployeeWithUser, isIn: boolean, since: number) => {
    changes.current += 1;
    if (isIn) added.current.set(person.id, person);
    else added.current.delete(person.id);
    const now = shown.current;
    // A list on its way may be older than this. One that arrived meanwhile and does not have the
    // person may count them or not. Closed, the next opening reads it.
    if (!now || (since !== lists.current && !now.rows.some((e) => e.id === person.id))) {
      if (open.current) void load(Math.max(PEOPLE, now?.rows.length ?? 0));
      return;
    }
    setStaff((list) => {
      if (!list) return list;
      const others = list.rows.filter((e) => e.id !== person.id);
      const top = isIn ? [person] : [];
      return { rows: [...top, ...others], total: list.total + top.length - (list.rows.length - others.length) };
    });
  };

  const showMore = async () => {
    if (!staff || !role) return;
    const mine = read.current;
    const wanted = staff.rows.length + PEOPLE;
    refused.current = false;
    setMore('busy');
    try {
      let asked: number;
      let answer: Staff;
      do {
        asked = changes.current;
        answer = await corporateService.readEmployees(account.id, wanted, role);
        if (mine !== read.current) return;
      } while (asked !== changes.current);
      show(answer);
      setMore('idle');
    } catch (err) {
      if (mine !== read.current) return;
      refused.current = isRefusal(err);
      logger.warn('company_staff_more_failed', { accountId: account.id, error: getErrorMessage(err) });
      setMore('failed');
    }
  };

  const orReadRole = (again: () => Promise<void>) => () => { if (refused.current) onReadRole(); else void again(); };

  /** The person who asked for this is still the one signed in: nobody else is told, and nothing is done for them. */
  const stillSignedIn = () => useAuthStore.getState().user?.id === userId;
  // By the time it fails another company may be open: the title says which one it was.
  const tell = (message: string) => { if (stillSignedIn()) Alert.alert(account.name, message); };

  const openForm = () => {
    forms.current += 1;
    setForm({ id: forms.current, phone: '', role: 'employee', sending: false });
  };

  const add = async (from: NewPerson) => {
    if (from.sending || !from.phone.trim()) return;
    // The answer is for the form that asked: the person may have closed it and opened another one.
    const updateThisForm = (next: (now: NewPerson) => NewPerson | null) => setForm((now) => (now?.id === from.id ? next(now) : now));
    updateThisForm((now) => ({ ...now, sending: true }));
    const since = lists.current;
    try {
      const person = await corporateService.addEmployee(account.id, from.phone.trim(), from.role, userId);
      change(person, true, since);
      updateThisForm(() => null);
    } catch (err) {
      updateThisForm((now) => ({ ...now, sending: false }));
      const code = err instanceof Error ? err.message : '';
      tell(code === 'USER_NOT_FOUND'
        ? t('corporate.employee_not_found')
        : code === 'EMPLOYEE_ALREADY_EXISTS'
          ? t('corporate.employee_exists')
          : getErrorMessage(err));
    }
  };

  const remove = (person: CorporateEmployeeWithUser, name: string) => {
    Alert.alert(
      t('corporate.remove_employee_title'),
      t('corporate.remove_employee_confirm', { name }),
      [
        { text: t('common:cancel'), style: 'cancel' },
        {
          text: t('common:delete'),
          style: 'destructive',
          onPress: async () => {
            if (!stillSignedIn()) return;
            const since = lists.current;
            try {
              await corporateService.removeEmployee(account.id, person.user_id);
              change(person, false, since);
            } catch (err) {
              tell(getErrorMessage(err));
            }
          },
        },
      ],
    );
  };

  // An employee reads only their own row (RLS): a count of it would say that nobody else works there.
  const title = isAdmin && staff ? t('corporate.employees_count', { total: staff.total }) : t('corporate.employees_section');

  return (
    <>
      <Pressable
        onPress={onToggle}
        className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100"
        accessibilityRole="button"
        accessibilityLabel={title}
      >
        <View className="flex-row items-center gap-2">
          <Ionicons name="people-outline" size={18} color={colors.neutral[500]} />
          <Text variant="body" className="font-medium">{title}</Text>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.neutral[400]} />
      </Pressable>

      {expanded && (
        <View className="mt-2">
          {failed ? (
            <View className="items-center py-3">
              <Text variant="bodySmall" className="text-center mb-3" accessibilityRole="alert">
                {t('corporate.employees_error')}
              </Text>
              <Button title={t('common:retry')} variant="outline" size="sm" onPress={orReadRole(load)} />
            </View>
          ) : !staff ? (
            <Text variant="bodySmall" color="secondary" className="text-center py-3">
              {t('common:loading')}
            </Text>
          ) : (
            staff.rows.map((person) => {
              const phone = formatPhoneForDisplay(person.users?.phone);
              const name = person.users?.full_name || phone;
              return (
                <View key={person.id} className="flex-row items-center justify-between py-2 border-b border-neutral-50">
                  <View className="flex-1 mr-2">
                    <Text variant="bodySmall" className="font-medium">{name || '—'}</Text>
                    <View className="flex-row items-center gap-2">
                      <Text variant="caption" color="secondary">{phone}</Text>
                      <StatusBadge label={person.role} variant={person.role === 'admin' ? 'info' : 'neutral'} />
                    </View>
                  </View>
                  {/* Who created the company pays with their wallet: nobody removes them (00675). */}
                  {isAdmin && person.user_id !== userId && person.user_id !== account.created_by && (
                    <Pressable
                      onPress={() => remove(person, name)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={t('corporate.remove_employee_title')}
                    >
                      <Ionicons name="close-circle-outline" size={22} color={colors.error.DEFAULT} />
                    </Pressable>
                  )}
                </View>
              );
            })
          )}

          {staff && staff.rows.length < staff.total && (
            <>
              {more === 'failed' && (
                <Text variant="bodySmall" className="text-center mt-3" accessibilityRole="alert">
                  {t('corporate.employees_more_error')}
                </Text>
              )}
              <Button
                title={t('corporate.employees_more')}
                variant="ghost"
                size="md"
                fullWidth
                loading={more === 'busy'}
                onPress={orReadRole(showMore)}
                className="mt-3"
              />
            </>
          )}

          {isAdmin && (
            <Button title={t('corporate.add_employee')} variant="outline" size="md" fullWidth onPress={openForm} className="mt-3" />
          )}
        </View>
      )}

      <BottomSheet avoidKeyboard visible={!!form} onClose={() => setForm(null)}>
        <Text className="text-lg font-bold mb-4">{t('corporate.add_employee')}</Text>

        <Input
          label={t('corporate.employee_phone')}
          placeholder={t('common:contact_sheet.phone_placeholder')}
          value={form?.phone ?? ''}
          onChangeText={(phone) => setForm((now) => now && { ...now, phone })}
          keyboardType="phone-pad"
        />

        <Text variant="bodySmall" color="secondary" className="mt-3 mb-2">{t('corporate.employee_role')}</Text>
        <View className="flex-row gap-2">
          {(['employee', 'admin'] as const).map((option) => {
            const selected = (form?.role ?? 'employee') === option;
            return (
              <Pressable
                key={option}
                onPress={() => setForm((now) => now && { ...now, role: option })}
                className={`flex-1 py-2 rounded-lg border items-center ${
                  selected
                    ? 'bg-primary-500/10 border-primary-500'
                    : 'bg-neutral-50 dark:bg-cuban-dark-elev1 border-neutral-200 dark:border-cuban-dark-border'
                }`}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
              >
                <Text variant="bodySmall" color={selected ? 'accent' : 'secondary'}>
                  {option === 'admin' ? t('corporate.role_admin') : t('corporate.role_employee')}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View className="mt-4">
          <Button
            title={t('corporate.add_employee')}
            variant="primary"
            size="lg"
            fullWidth
            loading={form?.sending ?? false}
            disabled={!form?.phone.trim()}
            onPress={() => { if (form) void add(form); }}
          />
        </View>
      </BottomSheet>
    </>
  );
}
