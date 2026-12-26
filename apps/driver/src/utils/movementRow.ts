/**
 * The row of a movement, in the two histories of the driver. The amount goes beside the title while
 * both fit, and under it when they do not: with large text the title was left one letter wide.
 */
export const MOVEMENT_ROW = { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8, rowGap: 2 } as const;
// `minWidth` is what breaks the row on a phone: React Native takes the basis of the only flexible child
// as 0, and the amount stayed beside a title 50 points wide.
export const MOVEMENT_ROW_WORDS = { flexGrow: 1, flexShrink: 1, flexBasis: 100, minWidth: 100 } as const;
export const MOVEMENT_ROW_AMOUNT = { marginLeft: 'auto', maxWidth: '100%', textAlign: 'right' } as const;
/** The note, and what follows it, go under both, as wide as the row. */
export const MOVEMENT_ROW_WHOLE_LINE = { width: '100%' } as const;
