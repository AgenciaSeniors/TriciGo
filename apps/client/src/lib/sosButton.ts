/** The floating SOS button of the active ride: what else floats there stays clear of it. */
export const SOS_BUTTON = { size: 56, margin: 12 } as const;

export const sosButtonTop = (insetTop: number): number => insetTop + SOS_BUTTON.margin;

/** Where the screen is free again under the button. */
export const sosButtonBottom = (insetTop: number): number => sosButtonTop(insetTop) + SOS_BUTTON.size;
