// The line icons of the account pages, Help and the empty states (TG-17). One
// set, drawn with the same stroke, in the color of the text around it. An icon
// never says anything on its own: it is hidden from screen readers, and the
// text beside it is the name.

const DRAWINGS = {
  alarm: 'M4 13a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M12 9v4l3 2 M3 6l4-4 M17 2l4 4 M7 19l-2 3 M17 19l2 3',
  arrowLeft: 'M19 12H5 M11 6l-6 6 6 6',
  ban: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0 M4.9 4.9l14.2 14.2',
  barrier: 'M2 6h20v8H2z M6 14v6 M18 14v6 M4 20h4 M16 20h4 M4 14l5-8 M11 14l5-8 M18 14l4-6',
  bag: 'M5 8h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M9 8V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3 M8 12v4 M16 12v4',
  bell: 'M6 10a6 6 0 0 1 12 0c0 4 1 5 3 7H3c2-2 3-3 3-7 M12 2v2 M10 20a2.3 2.3 0 0 0 4 0',
  box: 'M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z M3.3 7l8.7 5 8.7-5 M12 22V12',
  briefcase: 'M4 7h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2 M2 13h20',
  building: 'M4 4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v18H4z M9 22v-4h6v4 M8 6h.01 M12 6h.01 M16 6h.01 M8 10h.01 M12 10h.01 M16 10h.01 M8 14h.01 M12 14h.01 M16 14h.01',
  camera: 'M22 18a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3l2-3h6l2 3h3a2 2 0 0 1 2 2z M8 13a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  car: 'M4 10l2-5h12l2 5 M3 10h18v8H3z M5 18v2 M19 18v2 M6 14h2 M16 14h2',
  card: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M2 10h20 M6 15h4',
  chart: 'M4 20V10 M10 20V4 M16 20v-7 M21 20H3',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  clipboard: 'M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3 M9 3h6v4H9z M8 12h8 M8 16h5',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0 M12 7v5l3 2',
  close: 'M6 6l12 12 M18 6L6 18',
  document: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h6',
  external: 'M8 16L18 6 M10 6h8v8',
  gift: 'M20 12v10H4V12 M2 7h20v5H2z M12 22V7 M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z',
  help: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0 M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3 M12 17h.01',
  home: 'M3 9.5L12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M9 21v-8h6v8',
  info: 'M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0 M12 16v-4 M12 8h.01',
  link: 'M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1.5 1.5 M14 10a4.5 4.5 0 0 0-6.4 0l-3 3A4.5 4.5 0 0 0 11 19.4l1.5-1.5',
  mail: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M22 6.5l-10 7-10-7',
  megaphone: 'M3 10.5l17-5.5v14L3 13.5z M11.5 16.3a3 3 0 0 1-5.8-1.8',
  monitor: 'M4 4h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M8 20h8 M12 16v4',
  moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
  pencil: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7 M18.5 2.5a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z',
  people: 'M5 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M2 20a7 6 0 0 1 14 0 M16 5a3.5 3.5 0 0 1 0 7 M18 15q4 1 4 5',
  person: 'M8 8a4 4 0 1 0 8 0 4 4 0 1 0-8 0 M4 21a8 7 0 0 1 16 0',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M12 18h.01',
  phoneCall: 'M21.5 16.9v2.7a2 2 0 0 1-2.2 2A18.9 18.9 0 0 1 2.4 4.7a2 2 0 0 1 2-2.2h2.7a2 2 0 0 1 2 1.7q.2 1.4.7 2.7a2 2 0 0 1-.5 2.1L8.2 10.1a15.5 15.5 0 0 0 5.7 5.7l1.1-1.1a2 2 0 0 1 2.1-.5q1.3.5 2.7.7a2 2 0 0 1 1.7 2z',
  pin: 'M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z M9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  repeat: 'M17 1l4 4-4 4 M3 11V9a4 4 0 0 1 4-4h14 M7 23l-4-4 4-4 M21 13v2a4 4 0 0 1-4 4H3',
  search: 'M3 11a8 8 0 1 0 16 0 8 8 0 1 0-16 0 M21 21l-4.35-4.35',
  send: 'M22 2L11 13 M22 2l-7 20-4-9-9-4z',
  settings: 'M3 6h3m4 0h11 M3 12h11m4 0h3 M3 18h5m4 0h9 M6 6a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M14 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0 M8 18a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  plus: 'M12 5v14 M5 12h14',
  quiet: 'M11 5L6 9H2v6h4l5 4z M22 9l-6 6 M16 9l6 6',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  star: 'M12 2.5l2.9 6.2 6.7.8-5 4.6 1.4 6.7-6-3.4-6 3.4 1.4-6.7-5-4.6 6.7-.8z',
  sun: 'M7 12a5 5 0 1 0 10 0 5 5 0 1 0-10 0 M12 1.5v2 M12 20.5v2 M4.6 4.6L6 6 M18 18l1.4 1.4 M1.5 12h2 M20.5 12h2 M4.6 19.4L6 18 M18 6l1.4-1.4',
  tag: 'M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z M7 7h.01',
  ticket: 'M3 9V7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a3 3 0 0 0 0 6v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a3 3 0 0 0 0-6z M14 5v2 M14 11v2 M14 17v2',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14 M10 11v6 M14 11v6',
  wallet: 'M20 8H5a2 2 0 0 1 0-4h12v4 M3 6v12a2 2 0 0 0 2 2h15V8 M20 12h-4a2 2 0 1 0 0 4h4',
  warning: 'M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9v5 M12 17h.01',
} as const;

export type IconName = keyof typeof DRAWINGS;

export const isIconName = (name: string): name is IconName => Object.prototype.hasOwnProperty.call(DRAWINGS, name);

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className}
      aria-hidden="true"
      focusable="false"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ flexShrink: 0 }}
    >
      <path d={DRAWINGS[name]} />
    </svg>
  );
}
