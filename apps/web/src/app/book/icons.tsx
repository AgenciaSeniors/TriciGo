const line = {
  'aria-hidden': true, width: '1.4em', height: '1.4em', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
  strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round',
} as const;

/** Two people: the seats of a shared ride. */
export function SeatsIcon() {
  return (
    <svg {...line}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
    </svg>
  );
}

/** Two sliders: the preferences of the ride. */
export function PreferencesIcon() {
  return (
    <svg {...line}>
      <path d="M4 8h9M19 8h1M4 16h1M11 16h9" />
      <circle cx="16" cy="8" r="2.5" />
      <circle cx="8" cy="16" r="2.5" />
    </svg>
  );
}
