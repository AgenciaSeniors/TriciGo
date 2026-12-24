// "Reportes por empleado" of one company of "Cuenta Corporativa": what each
// person of its staff rode and spent in a month. Each company has its own
// report and its own month, for the person signed in: the page keys this
// component by person and company, so nothing of one is left for another.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { corporateService } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { EmployeeReport } from '@tricigo/types';
import { Button } from '@tricigo/ui/Button';
import { Card } from '@tricigo/ui/Card';
import { Text } from '@tricigo/ui/Text';
import { formatPhoneForDisplay, formatTRC, getErrorMessage, logger } from '@tricigo/utils';

const MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export interface CompanyReportProps {
  accountId: string;
  expanded: boolean;
  onToggle: () => void;
}

export function CompanyReport({ accountId, expanded, onToggle }: CompanyReportProps) {
  const { t } = useTranslation('rider');
  /** The first day of the month that is shown. */
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  /** The newest answer and the month it is of. `rows` is null when that read failed. */
  const [answer, setAnswer] = useState<{ of: Date; rows: EmployeeReport[] | null } | null>(null);
  /** The newest read: the answer of an older one is dropped. */
  const read = useRef(0);

  const load = useCallback(async () => {
    const mine = ++read.current;
    setAnswer(null);
    let rows: EmployeeReport[] | null = null;
    try {
      rows = await corporateService.getEmployeeReport(accountId, month.getFullYear(), month.getMonth() + 1);
    } catch (err) {
      logger.warn('company_report_read_failed', { accountId, error: getErrorMessage(err) });
    }
    if (mine === read.current) setAnswer({ of: month, rows });
  }, [accountId, month]);

  // The only place that reads on its own: when it is opened and when its month changes.
  useEffect(() => {
    if (expanded) void load();
  }, [expanded, load]);

  const moveMonth = (by: number) => setMonth((now) => new Date(now.getFullYear(), now.getMonth() + by, 1));

  // The render that changes the month comes before its read: what is there is still of the month before.
  const shown = answer?.of === month ? answer : null;

  return (
    <>
      <Pressable
        onPress={onToggle}
        className="flex-row items-center justify-between py-2 mt-1 border-t border-neutral-100"
        accessibilityRole="button"
        accessibilityLabel={t('corporate.reports_section')}
      >
        <View className="flex-row items-center gap-2">
          <Ionicons name="bar-chart-outline" size={18} color={colors.neutral[500]} />
          <Text variant="body" className="font-medium">{t('corporate.reports_section')}</Text>
        </View>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.neutral[400]} />
      </Pressable>

      {expanded && (
        <View className="mt-2">
          <View className="flex-row items-center gap-2 mb-3">
            <Pressable onPress={() => moveMonth(-1)} hitSlop={8}>
              <Ionicons name="chevron-back" size={20} color={colors.neutral[500]} />
            </Pressable>
            <Text variant="body" className="font-medium flex-1 text-center">
              {MONTHS[month.getMonth()]} {month.getFullYear()}
            </Text>
            <Pressable onPress={() => moveMonth(1)} hitSlop={8}>
              <Ionicons name="chevron-forward" size={20} color={colors.neutral[500]} />
            </Pressable>
          </View>

          {!shown ? (
            <Text variant="bodySmall" color="secondary" className="text-center py-3">
              {t('common:loading')}
            </Text>
          ) : !shown.rows ? (
            <View className="items-center py-3">
              <Text variant="bodySmall" className="text-center mb-3" accessibilityRole="alert">
                {t('corporate.reports_error')}
              </Text>
              <Button title={t('common:retry')} variant="outline" size="sm" onPress={() => { void load(); }} />
            </View>
          ) : shown.rows.length === 0 ? (
            <Text variant="bodySmall" color="secondary" className="text-center py-3">
              {t('corporate.no_reports')}
            </Text>
          ) : (
            shown.rows.map((person) => (
              <Card key={person.user_id} variant="filled" padding="sm" className="mb-2 bg-neutral-50 dark:bg-neutral-800">
                <View className="flex-row justify-between items-center mb-1">
                  <Text variant="bodySmall" className="font-semibold">{person.name}</Text>
                  <Text variant="caption" color="secondary">{formatPhoneForDisplay(person.phone)}</Text>
                </View>
                <View className="flex-row justify-between">
                  <View>
                    <Text variant="caption" color="secondary">{t('corporate.report_rides')}</Text>
                    <Text variant="bodySmall">{person.total_rides}</Text>
                  </View>
                  <View className="items-center">
                    <Text variant="caption" color="secondary">{t('corporate.report_total')}</Text>
                    <Text variant="bodySmall" className="font-medium">{formatTRC(person.total_spent_trc)}</Text>
                  </View>
                  <View className="items-end">
                    <Text variant="caption" color="secondary">{t('corporate.report_avg')}</Text>
                    <Text variant="bodySmall">{formatTRC(person.avg_fare_trc)}</Text>
                  </View>
                </View>
              </Card>
            ))
          )}
        </View>
      )}
    </>
  );
}
