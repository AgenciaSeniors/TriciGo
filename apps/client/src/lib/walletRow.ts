// The words of a movement and its amount: side by side while both fit, and the amount under the words
// when they do not (large text left the words one letter wide).
export const ROW_BODY = { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 } as const;
/**
 * The minimum width is what sends the amount under the words. Yoga gives a base of 0 to the only child of
 * a row that grows and shrinks, whatever its `flexBasis`, so without it the amount always "fits" beside
 * them. It holds the longest word of a title, and grows with the text up to where `Text` stops (200 %).
 */
export const rowWords = (fontScale: number) => ({ flex: 1, minWidth: 100 * Math.min(Math.max(fontScale, 1), 2) });
export const ROW_AMOUNT = { marginLeft: 'auto', maxWidth: '100%', alignItems: 'flex-end' } as const;
// A row with a note: the note, and the day after it, go under both, as wide as the row. Beside the
// amount a note was cut at some 45 letters.
export const ROW_WHOLE_LINE = { width: '100%' } as const;

/** The green of what came in: 5.02:1 on the white card (it was 3.30:1) and 10:1 on the dark one. */
export const creditColor = (isDark: boolean) => (isDark ? '#4ADE80' : '#15803D');
