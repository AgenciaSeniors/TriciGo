import React, { useState, useCallback } from 'react';
import { View, Pressable, ScrollView } from 'react-native';
import { Text } from './Text';
import { Ionicons } from '@expo/vector-icons';

// ============================================================
// HistoryFilters — Collapsible filter bar for ride/trip history
// ============================================================

// TG-336: the chips and the toggle were 24 dp tall at 360 dp. The Pressable is
// the 44 dp touch area (a plain style, never a style function, which can lose
// its layout on the phone); the pill keeps its size inside it.
export const HISTORY_FILTER_TOUCH = { minHeight: 44, justifyContent: 'center' } as const;
// The header row spreads its title and chevron to the two ends, so it keeps space-between.
export const HISTORY_FILTER_HEADER = { minHeight: 44, justifyContent: 'space-between' } as const;

export interface HistoryFilterState {
  status?: ('completed' | 'canceled')[];
  serviceType?: string;
  paymentMethod?: string;
  dateFrom?: string; // ISO date string
  dateTo?: string;
}

export interface HistoryFiltersProps {
  /** Current filter state */
  filters: HistoryFilterState;
  /** Callback when any filter changes */
  onFilterChange: (filters: HistoryFilterState) => void;
  /** Available service type options */
  serviceTypes?: { value: string; label: string }[];
  /** Available payment method options */
  paymentMethods?: { value: string; label: string }[];
  /** i18n labels */
  labels: {
    filters: string;
    all: string;
    completed: string;
    canceled: string;
    serviceType: string;
    paymentMethod: string;
    clearFilters: string;
  };
  /** Dark mode: the navy page and, for the chips, elev2 (TG-101). Only the passenger app passes it. */
  dark?: boolean;
}

function Chip({
  label,
  active,
  onPress,
  dark,
}: {
  label: string;
  active: boolean;
  onPress: () => void;
  dark?: boolean;
}) {
  const bgActive = dark ? 'bg-primary-600' : 'bg-primary-500';
  const bgInactive = dark ? 'bg-cuban-dark-elev2' : 'bg-neutral-100';
  const textColor = active ? 'white' : dark ? 'secondary' : 'primary';

  return (
    <Pressable
      onPress={onPress}
      className="mr-2"
      style={HISTORY_FILTER_TOUCH}
      accessibilityRole="radio"
      accessibilityLabel={label}
      aria-checked={active}
    >
      <View className={`px-3 py-1.5 rounded-full ${active ? bgActive : bgInactive}`}>
        <Text
          variant="caption"
          color={textColor as any}
          className={active ? 'font-semibold text-white' : 'font-medium'}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The button of a dropdown filter. Its options render below the row of
 * dropdowns (see HistoryFilters): an absolute menu inside the horizontal
 * ScrollView was clipped to the row and never showed (QA R8-03).
 */
function DropdownChip({
  label,
  options,
  value,
  open,
  onToggle,
  dark,
}: {
  label: string;
  options: { value: string; label: string }[];
  value?: string;
  open: boolean;
  onToggle: () => void;
  dark?: boolean;
}) {
  const active = value != null;
  const selectedLabel = options.find((o) => o.value === value)?.label;

  return (
    <View className="mr-2">
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityLabel={selectedLabel ?? label}
        accessibilityState={{ expanded: open }}
        style={HISTORY_FILTER_TOUCH}
      >
        <View
          className={`px-3 py-1.5 rounded-full flex-row items-center ${
            active
              ? dark
                ? 'bg-primary-600'
                : 'bg-primary-500'
              : dark
                ? 'bg-cuban-dark-elev2'
                : 'bg-neutral-100'
          }`}
        >
        <Text
          variant="caption"
          color={active ? 'inverse' : dark ? 'secondary' : 'primary'}
          className={active ? 'font-semibold text-white' : 'font-medium'}
        >
          {selectedLabel ?? label}
        </Text>
        <Ionicons
          name={open ? 'chevron-up' : 'chevron-down'}
          size={12}
          color={active ? '#fff' : dark ? '#9ca3af' : '#6b7280'}
          style={{ marginLeft: 4 }}
        />
        </View>
      </Pressable>
    </View>
  );
}

export function HistoryFilters({
  filters,
  onFilterChange,
  serviceTypes,
  paymentMethods,
  labels,
  dark = false,
}: HistoryFiltersProps) {
  const [expanded, setExpanded] = useState(false);
  const [openDropdown, setOpenDropdown] = useState<'service' | 'payment' | null>(null);

  const hasActiveFilters =
    (filters.status && filters.status.length > 0 && filters.status.length < 2) ||
    filters.serviceType ||
    filters.paymentMethod;

  const handleStatusChange = useCallback(
    (status?: ('completed' | 'canceled')[]) => {
      onFilterChange({ ...filters, status });
    },
    [filters, onFilterChange],
  );

  const clearFilters = useCallback(() => {
    onFilterChange({});
  }, [onFilterChange]);

  const currentStatuses = filters.status;
  const isAll = !currentStatuses || currentStatuses.length === 0 || currentStatuses.length === 2;
  const isCompleted =
    currentStatuses?.length === 1 && currentStatuses[0] === 'completed';
  const isCanceled =
    currentStatuses?.length === 1 && currentStatuses[0] === 'canceled';

  return (
    <View className={`px-4 py-2 ${dark ? 'bg-cuban-dark-paper' : 'bg-white'}`}>
      {/* Header row */}
      <Pressable
        onPress={() => setExpanded(!expanded)}
        className="flex-row items-center justify-between"
        style={HISTORY_FILTER_HEADER}
        accessibilityRole="button"
        accessibilityLabel={labels.filters}
        accessibilityState={{ expanded }}
      >
        <View className="flex-row items-center gap-2">
          <Ionicons
            name="filter-outline"
            size={16}
            color={dark ? '#d1d5db' : '#374151'}
          />
          <Text
            variant="bodySmall"
            color={dark ? 'inverse' : 'primary'}
            className="font-medium"
          >
            {labels.filters}
          </Text>
          {hasActiveFilters && (
            <View className="w-2 h-2 rounded-full bg-primary-500" />
          )}
        </View>
        <Ionicons
          name={expanded ? 'chevron-up' : 'chevron-down'}
          size={16}
          color={dark ? '#9ca3af' : '#6b7280'}
        />
      </Pressable>

      {/* Filter chips */}
      {expanded && (
        <View className="gap-1">
          {/* Status chips */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <Chip
              label={labels.all}
              active={isAll}
              onPress={() => handleStatusChange(undefined)}
              dark={dark}
            />
            <Chip
              label={labels.completed}
              active={isCompleted}
              onPress={() => handleStatusChange(['completed'])}
              dark={dark}
            />
            <Chip
              label={labels.canceled}
              active={isCanceled}
              onPress={() => handleStatusChange(['canceled'])}
              dark={dark}
            />
          </ScrollView>

          {/* Dropdowns row */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {serviceTypes && serviceTypes.length > 0 && (
              <DropdownChip
                label={labels.serviceType}
                options={serviceTypes}
                value={filters.serviceType}
                open={openDropdown === 'service'}
                onToggle={() => setOpenDropdown(openDropdown === 'service' ? null : 'service')}
                dark={dark}
              />
            )}
            {paymentMethods && paymentMethods.length > 0 && (
              <DropdownChip
                label={labels.paymentMethod}
                options={paymentMethods}
                value={filters.paymentMethod}
                open={openDropdown === 'payment'}
                onToggle={() => setOpenDropdown(openDropdown === 'payment' ? null : 'payment')}
                dark={dark}
              />
            )}
          </ScrollView>

          {/* Options of the open dropdown, wrapped below the row. A second tap
              on the chosen option clears it. */}
          {openDropdown && (
            <View className="flex-row flex-wrap gap-y-2">
              {(openDropdown === 'service' ? serviceTypes : paymentMethods)?.map((opt) => {
                const key = openDropdown === 'service' ? 'serviceType' : 'paymentMethod';
                const selected = filters[key] === opt.value;
                return (
                  <Chip
                    key={opt.value}
                    label={opt.label}
                    active={selected}
                    onPress={() => {
                      onFilterChange({ ...filters, [key]: selected ? undefined : opt.value });
                      setOpenDropdown(null);
                    }}
                    dark={dark}
                  />
                );
              })}
            </View>
          )}

          {/* Clear filters */}
          {hasActiveFilters && (
            <Pressable onPress={clearFilters} className="self-start" style={HISTORY_FILTER_TOUCH} accessibilityRole="button" accessibilityLabel={labels.clearFilters}>
              <Text variant="caption" color="accent" className="font-medium">
                {labels.clearFilters}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}
