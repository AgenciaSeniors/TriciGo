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
  // B5 (cross-review of #1578 round 1): an inverted theme condition picks the LIGHT branch,
  // and a value laid over several lines is still a value.
  ['the light branch of !isDark', '<Text style={{ color: !isDark ? colors.neutral[400] : colors.neutral[100] }} />'],
  ["the light branch of mode !== 'dark'", "<Text style={{ color: mode !== 'dark' ? colors.neutral[400] : colors.neutral[100] }} />"],
  ["the light branch of 'dark' !== mode", "<Text style={{ color: 'dark' !== mode ? '#9ca3af' : '#eee' }} />"],
  ["the light branch of mode === 'light'", "<Text style={{ color: mode === 'light' ? colors.neutral[400] : '#fff' }} />"],
  ['the false branch of isDark', '<Text style={{ color: isDark ? colors.neutral[100] : colors.neutral[400] }} />'],
  ['a value on the next line', '<Text style={{ color:\n  colors.neutral[400] }} />'],
  ['a conditional over several lines', '<Text style={{\n  color: active\n    ? colors.neutral[900]\n    : colors.neutral[400],\n}} />'],
  ['a style only for the light sheet', '<Text style={!isDark ? { color: colors.neutral[400] } : undefined} />'],
  ['a class in the light branch', "const hint = !isDark ? 'text-neutral-400' : 'text-neutral-200';"],
  // Round 2 (B5): a comparison with true or false has its own polarity, on either side.
  ['the light branch of isDark === false', '<Text style={{ color: isDark === false ? colors.neutral[400] : colors.neutral[100] }} />'],
  ['the light branch of false === isDark', '<Text style={{ color: false === isDark ? colors.neutral[400] : colors.neutral[100] }} />'],
  ['the light branch of isDark !== true', '<Text style={{ color: isDark !== true ? colors.neutral[400] : colors.neutral[100] }} />'],
  ['the false branch of isDark !== false', '<Text style={{ color: isDark !== false ? colors.neutral[100] : colors.neutral[400] }} />'],
  ['the light branch of isLight === true', '<Text style={{ color: isLight === true ? colors.neutral[400] : colors.neutral[100] }} />'],
  // A name or a value that only contains the word says nothing about the theme: both branches count.
  ["a condition that contains 'light'", "<Text style={{ color: highlighted ? '#333' : '#999' }} />"],
  ["a condition that contains 'dark'", "<Text style={{ color: darkened ? '#999' : '#333' }} />"],
  ["a 'light' that is not a theme", "<Text style={{ color: weight === 'light' ? '#333' : '#999' }} />"],
  ["a 'dark' that is not a theme", "<Text style={{ color: roast === 'dark' ? '#999' : '#333' }} />"],
  ['a theme compared with another variable', "<Text style={{ color: isDark === wanted ? '#999' : '#333' }} />"],
  // Cycle 2 (B4): a preference may be 'system', drawn light: not being 'light' does not make it dark.
  ["mode !== 'light' with a system preference", "<Text style={{ color: mode !== 'light' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ["'light' !== mode", "<Text style={{ color: 'light' !== mode ? colors.neutral[400] : colors.neutral[600] }} />"],
  ["the false branch of mode === 'light'", "<Text style={{ color: mode === 'light' ? colors.neutral[600] : colors.neutral[400] }} />"],
  ["!(mode === 'light')", "<Text style={{ color: !(mode === 'light') ? colors.neutral[400] : colors.neutral[600] }} />"],
  ['a preference read from the store', "<Text style={{ color: useThemeStore((s) => s.mode) !== 'light' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ['a placeholder with a system preference', "<TextInput placeholderTextColor={mode !== 'light' ? colors.neutral[400] : colors.neutral[600]} />"],
  ['a class with a system preference', "const hint = mode !== 'light' ? 'text-neutral-400' : 'text-neutral-500';"],
  ['a colour scheme that may be null', "<Text style={{ color: useColorScheme() !== 'light' ? colors.neutral[400] : colors.neutral[600] }} />"],
  // Not a theme, although the name ends like one.
  ["vehicleMode === 'dark'", "<Text style={{ color: vehicleMode === 'dark' ? '#999' : '#333' }} />"],
  ["buttonVariant === 'dark'", "<Text style={{ color: buttonVariant === 'dark' ? '#999' : '#333' }} />"],
  ["mapTheme.vehicleMode !== 'light'", "<Text style={{ color: mapTheme.vehicleMode !== 'light' ? '#999' : '#333' }} />"],
  // A flag that is only a wish or only forces one side.
  ["the false branch of isLight, false too with the theme in 'auto'", '<Text style={{ color: isLight ? colors.neutral[600] : colors.neutral[400] }} />'],
  ['the false branch of forceLight', '<Text style={{ color: forceLight ? colors.neutral[600] : colors.neutral[400] }} />'],
  ['prefersDark', '<Text style={{ color: prefersDark ? colors.neutral[400] : colors.neutral[600] }} />'],
  // R2: the index written as a string.
  ["colors.neutral['400'] in a style", "<Text style={{ color: colors.neutral['400'] }} />"],
  ["colors.gray['300'] as a placeholder", "<TextInput placeholderTextColor={colors.gray['300']} />"],
  ['colors.neutral["400"] in the light branch', '<Text style={{ color: isDark ? \'#fff\' : colors.neutral["400"] }} />'],
  // Cycle 3 (B3): the palette read with brackets all the way, and the lighter greys written as a hex.
  ['colors["neutral"][400]', '<Text style={{ color: colors["neutral"][400] }} />'],
  ["colors['gray']['300'] as a placeholder", "<TextInput placeholderTextColor={colors['gray']['300']} />"],
  ['neutral[300] written as a hex in a palette', "const c = { text: '#111', textFaint: '#D1D1D1' };"],
  ['the example text the web address field had', "const c = { text: '#111', textFaint: '#d1d5db' };"],
  ['the same as a placeholder', '<TextInput placeholderTextColor="#d1d5db" />'],
  ['a grey nobody listed', "<Text style={{ color: '#8f8f94' }} />"],
  ['a short hex', "<Text style={{ color: '#ccc' }} />"],
  // Cycle 4 (B2): the value counts, not the index: every grey of the palette below 4.5:1, however it is read.
  ['(colors.neutral)[400]', '<Text style={{ color: (colors.neutral)[400] }} />'],
  ['(colors as any).neutral[400]', '<Text style={{ color: (colors as any).neutral[400] }} />'],
  ['colors.neutral![400]', '<Text style={{ color: colors.neutral![400] }} />'],
  ['colors?.neutral?.[400]', '<Text style={{ color: colors?.neutral?.[400] }} />'],
  ['colors.neutral[200]', '<TextInput placeholderTextColor={colors.neutral[200]} />'],
  ['colors.neutral[100]', '<Text style={{ color: colors.neutral[100] }} />'],
  ['colors.neutral[50]', '<Text style={{ color: colors.neutral[50] }} />'],
  ['the subtle grey of the dark theme', '<TextInput placeholderTextColor={subtleText.dark} />'],
  ["subtleText['dark']", "<Text style={{ color: subtleText['dark'] }} />"],
  ['the subtle grey of the dark theme in the light branch', '<Text style={{ color: isDark ? subtleText.light : subtleText.dark }} />'],
  ['the neutral family on its own', '<Text style={{ color: neutral[400] }} />'],
  ['the class of a lighter step', '<Text className="text-neutral-200">x</Text>'],
  ['the class of another grey family', '<Text className="text-slate-400">x</Text>'],
  ['a hex in a class', '<Text className="text-[#9ca3af]">x</Text>'],
  ['a short hex in a class', '<Text className="text-[#999]">x</Text>'],
  ['a class with an opacity', '<Text className="text-neutral-400/80">x</Text>'],
  ['a class behind a variant that is not the dark theme', '<Text className="active:text-neutral-400">x</Text>'],
  // A DOM field paints its example text #9ca3af (Tailwind's base sheet) unless it says otherwise.
  ['the example text of a plain field', '<input type="text" value={v} placeholder={t("promo")} style={{ color: c.text }} />'],
  ['the example text of a plain text area', '<textarea placeholder="Escribe aquí" />'],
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
  ['the dark branch of !isDark', '<Text style={{ color: !isDark ? colors.neutral[600] : colors.neutral[400] }} />'],
  ["the dark branch of mode !== 'dark'", "<Text style={{ color: mode !== 'dark' ? subtleText.light : colors.neutral[400] }} />"],
  ['the dark branch over several lines', '<Text style={{\n  color: isDark\n    ? colors.neutral[400]\n    : subtleText.light,\n}} />'],
  ['an icon over several lines', '<Ionicons\n  name="x"\n  color={colors.neutral[400]}\n/>'],
  ['a border over several lines', '<View style={{\n  borderColor:\n    colors.neutral[400],\n}} />'],
  ['the dark palette compared by name', '<Text style={{ color: tokens === cubanDark ? colors.neutral[400] : colors.neutral[600] }} />'],
  ['a class named in a comment', '// the strip sets colours inline, not text-neutral-300\nconst x = 1;'],
  ['a style only for the dark sheet with &&', '<Text style={isDark && { color: colors.neutral[400] }} />'],
  // Round 2 (B5)
  ['the dark branch of isDark !== false', '<Text style={{ color: isDark !== false ? colors.neutral[400] : colors.neutral[600] }} />'],
  ['the dark branch of true === isDark', '<Text style={{ color: true === isDark ? colors.neutral[400] : colors.neutral[600] }} />'],
  ['the dark branch of isDark === false', '<Text style={{ color: isDark === false ? colors.neutral[600] : colors.neutral[400] }} />'],
  ['the scheme read from a store or a hook', "<Text style={{ color: useThemeStore((s) => s.resolvedScheme) === 'dark' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ['the scheme of a call', "<Text style={{ color: usePageScheme() === 'dark' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ['a surface that is always dark', '<Text style={{ color: forceDark ? colors.neutral[400] : colors.neutral[600] }} />'],
  // Cycle 2 (B4): a scheme already resolved is dark or light, nothing else.
  ["resolvedScheme !== 'light'", "<Text style={{ color: resolvedScheme !== 'light' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ["the false branch of resolvedScheme === 'light'", "<Text style={{ color: resolvedScheme === 'light' ? colors.neutral[600] : colors.neutral[400] }} />"],
  ['the resolved scheme of the store', "<Text style={{ color: useThemeStore((s) => s.resolvedScheme) !== 'light' ? colors.neutral[400] : colors.neutral[600] }} />"],
  ["the dark branch of a string index", "<Text style={{ color: isDark ? colors.neutral['400'] : subtleText.light }} />"],
  ["a darker string index", "<Text style={{ color: colors.neutral['500'] }} />"],
  // Cycle 3 (B3)
  ['the dark branch of colors["neutral"][400]', '<Text style={{ color: isDark ? colors["neutral"][400] : subtleText.light }} />'],
  ["the dark branch of '#D1D1D1'", "const c = { textFaint: isDark ? '#D1D1D1' : '#525252' };"],
  ["the dark branch of '#d1d5db' as a placeholder", "<TextInput placeholderTextColor={isDark ? '#d1d5db' : '#525252'} />"],
  ['another palette with brackets', '<Text style={{ color: colors["primary"][400] }} />'],
  ['white on a coloured button', "<Text style={{ color: '#fff' }} />"],
  ['a colour, not a grey', "<Text style={{ color: '#FFB547' }} />"],
  ['a readable grey', "<Text style={{ color: '#525252' }} />"],
  // Cycle 4 (B2)
  ['the subtle grey of each theme in its own', '<TextInput placeholderTextColor={isDark ? subtleText.dark : subtleText.light} />'],
  ['the dark branch of a lighter step', '<Text style={{ color: isDark ? (colors.neutral)[200] : colors.neutral[600] }} />'],
  ['the light grey as a border', '<View style={{ borderColor: colors.neutral[200] }} />'],
  ['the class of a darker step', '<Text className="text-neutral-500">x</Text>'],
  ['a readable hex in a class', '<Text className="text-[#666666]">x</Text>'],
  ['a colour in a class', '<Text className="text-[#C2410C]">x</Text>'],
  ['white in a class, on a coloured button', '<Text className="text-[#fff]">x</Text>'],
  ['a dark class with a hex', '<Text className="text-neutral-700 dark:text-[#9ca3af]" />'],
  ['a dark placeholder class', '<TextInput className="placeholder:text-neutral-500 dark:placeholder:text-neutral-400" />'],
  ['the background of a class', '<View className="bg-neutral-200 border-neutral-300" />'],
  ['a plain field that takes the readable example ink', '<input data-example-ink="" placeholder={t("promo")} />'],
  ['a plain field with no example text', '<input type="datetime-local" value={v} />'],
];

describe('low-contrast greys detector', () => {
  it.each(CAUGHT)('catches %s', (_, code) => {
    expect(findLowGreys(code)).not.toEqual([]);
  });
  it.each(PASSED)('lets through %s', (_, code) => {
    expect(findLowGreys(code)).toEqual([]);
  });
});
