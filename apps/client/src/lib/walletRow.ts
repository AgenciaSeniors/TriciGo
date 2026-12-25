// The words of a movement and its amount: side by side while both fit, and the amount under the words
// when they do not (large text left the words one letter wide).
export const ROW_BODY = { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 } as const;
export const ROW_WORDS = { flexGrow: 1, flexShrink: 1, flexBasis: 100 } as const;
export const ROW_AMOUNT = { marginLeft: 'auto', maxWidth: '100%', alignItems: 'flex-end' } as const;

/** The green of what came in: 5.02:1 on the white card (it was 3.30:1) and 10:1 on the dark one. */
export const creditColor = (isDark: boolean) => (isDark ? '#4ADE80' : '#15803D');
