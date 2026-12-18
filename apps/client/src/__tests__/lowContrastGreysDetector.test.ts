// TG-100 round 2 (R2): what the guard's detector catches and lets through.
// The first three cases are the rider home lines Codex found on de98ec78f,
// copied as they were: the old detector (hex literals only) missed all three.

import { describe, expect, it } from 'vitest';
import { findLowGreys } from './lowContrastGreys';

const CAUGHT: Array<[string, string]> = [
  ['home pickup row (de98ec78f:4583)', "<Text variant=\"body\" numberOfLines={1} style={{ color: draft.pickup?.address ? colors.neutral[900] : pickupMissing ? colors.primary[700] : colors.neutral[400] }}>"],
  ['home destination row (de98ec78f:4623)', "<Text variant=\"body\" numberOfLines={1} style={{ color: draft.dropoff?.address ? colors.neutral[900] : colors.neutral[400] }}>"],
  ['home struck-through fare (de98ec78f:5147)', "<Text style={{ fontSize: 13, color: colors.neutral[400], textDecorationLine: 'line-through' }}>{formatFare(grossCup)}</Text>"],
  ['a hex in a style', "<Text style={{ color: '#9ca3af' }}>x</Text>"],
  ['a palette text key', "const c = { text: '#111', textFaint: '#999' };"],
  ['a token placeholder', '<TextInput placeholderTextColor={colors.neutral[400]} />'],
  ['a hex placeholder string', '<TextInput placeholderTextColor="#9CA3AF" />'],
  ['a branch that is not about the theme', '<Text style={{ color: active ? colors.neutral[400] : colors.neutral[900] }} />'],
  ['a StyleSheet entry', 'const styles = StyleSheet.create({ hint: { color: colors.neutral[300], fontSize: 12 } });'],
  ['a class', '<Text className="text-sm text-neutral-400">x</Text>'],
  ['a gray class', '<Text className="text-gray-300">x</Text>'],
  ['a placeholder class', '<TextInput className="placeholder:text-neutral-400" />'],
];

const PASSED: Array<[string, string]> = [
  ['an icon', '<Ionicons name="chevron-forward" size={16} color={colors.neutral[400]} />'],
  ['an icon hex', '<Ionicons name="car" color="#9CA3AF" />'],
  ['a border', "<View style={{ borderColor: colors.neutral[400], borderWidth: 1 }} />"],
  ['a background', "<View style={{ backgroundColor: '#9ca3af' }} />"],
  ['the dark branch of a token', '<Text style={{ color: isDark ? colors.neutral[400] : subtleText.light }} />'],
  ['the dark branch of a hex', "<Text style={{ color: mode === 'dark' ? '#9CA3AF' : '#666666' }} />"],
  ['a style only for the dark sheet', '<Text style={forceDark ? { color: colors.neutral[400] } : undefined} />'],
  ['a dark class', '<Text className="text-neutral-700 dark:text-neutral-400" />'],
  ['the dark branch of a class', "const hint = isDark ? 'text-neutral-400' : 'text-neutral-500';"],
  ['a darker grey', '<Text style={{ color: colors.neutral[500] }} />'],
  ['the readable token', '<Text style={{ color: subtleText.light }} />'],
];

describe('low-contrast greys detector', () => {
  it.each(CAUGHT)('catches %s', (_, code) => {
    expect(findLowGreys(code)).not.toEqual([]);
  });
  it.each(PASSED)('lets through %s', (_, code) => {
    expect(findLowGreys(code)).toEqual([]);
  });
});
