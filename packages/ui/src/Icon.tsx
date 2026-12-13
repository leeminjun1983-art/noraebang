import type { SVGProps } from 'react';

/** Stroke icons on a 24×24 grid. Self-drawn simple shapes — no external icon set needed. */
const PATHS = {
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-3.8-3.8',
  play: 'M7 4.5v15l12-7.5z',
  pause: 'M8 5v14M16 5v14',
  next: 'M5 5v14l10-7zM19 5v14',
  restart: 'M4 12a8 8 0 1 0 2.6-5.9M4 4v5h5',
  close: 'M6 6l12 12M18 6L6 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  up: 'M12 19V5M6 11l6-6l6 6',
  down: 'M12 5v14M6 13l6 6l6-6',
  top: 'M5 5h14M12 20V9M7 13l5-5l5 5',
  star: 'M12 3.5l2.6 5.4l5.9.8l-4.3 4.1l1 5.9L12 17l-5.2 2.7l1-5.9L3.5 9.7l5.9-.8z',
  tv: 'M3 6h18v11H3zM8 21h8M12 17v4',
  music: 'M9 18V6l10-2v12M9 18a3 3 0 1 1-6 0a3 3 0 0 1 6 0zM19 16a3 3 0 1 1-6 0a3 3 0 0 1 6 0z',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M8 21h8',
  micOff: 'M4 4l16 16M9 9v2a3 3 0 0 0 4.6 2.5M15 10.5V6a3 3 0 0 0-5.7-1.3M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.5 2.6M12 18v3M8 21h8',
  car: 'M4 16v3M20 16v3M3 16h18v-4l-2.2-5.2a2 2 0 0 0-1.8-1.3H7a2 2 0 0 0-1.8 1.3L3 12zM3 12h18M7 14.2h.01M17 14.2h.01',
  dance: 'M13 4.5a1.5 1.5 0 1 0 0 .01zM7 9l4-1.5l3 2l3-2.5M11 7.5v5.5l-3.5 3l-.5 4M11 13l3.5 2.5V20',
  settings:
    'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5l-2-3.4l-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14 2.5h-4l-.5 2.6a7.6 7.6 0 0 0-2.6 1.5l-2.3-1l-2 3.4l2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5l2 3.4l2.3-1a7.6 7.6 0 0 0 2.6 1.5l.5 2.6h4l.5-2.6a7.6 7.6 0 0 0 2.6-1.5l2.3 1l2-3.4z',
  globe: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.300 6.500-3.800 9c-2.500-2.500-3.800-5.500-3.800-9s1.300-6.500 3.800-9z',
  palette:
    'M12 3a9 9 0 0 0 0 18c1.400 0 2-.800 2-1.800c0-1.400-1-1.700-1-2.900c0-1 .800-1.800 1.800-1.800H17a4 4 0 0 0 4-4c0-4.100-4-7.500-9-7.500zM7.500 12h.010M9.500 8h.010M14.500 7.500h.010',
  queue: 'M4 6h11M4 12h11M4 18h7M17 14v6l4.500-3z',
  link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
  check: 'M5 12.5l4.500 4.500L19 7.500',
  alert: 'M12 4l9 16H3zM12 10v4.500M12 17.500h.010',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 11v6M12 7.500h.010',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2.500v2.500H14zM18 14h2v2M14 18.500h2M18.500 18v2.500',
  users: 'M9 11a3.500 3.500 0 1 0 0-7a3.500 3.500 0 0 0 0 7zM2.500 20a6.500 6.500 0 0 1 13 0M16 4.300a3.500 3.500 0 0 1 0 6.500M18 14.300a6.500 6.500 0 0 1 3.500 5.700',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  more: 'M5 12h.010M12 12h.010M19 12h.010',
  external: 'M14 4h6v6M20 4l-9 9M18 13.500V20H4V6h6.500',
  camera: 'M3 8h3.500l1.500-2.500h8L17.500 8H21v11H3zM12 10.500a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
  mirror: 'M12 3v18M8 7l-4.500 5L8 17zM16 7l4.500 5L16 17z',
  repeat: 'M4 12V9a2 2 0 0 1 2-2h12l-2.500-2.500M20 12v3a2 2 0 0 1-2 2H6l2.500 2.500',
  history: 'M4 12a8 8 0 1 0 2.600-5.900M4 4v5h5M12 8v4.500l3 1.800',
  lyrics: 'M4 6h12M4 11h16M4 16h9M17 15.500v4.500M15 18h4',
  home: 'M4 11l8-7l8 7v9h-5.500v-5.500h-5V20H4z',
  chevronRight: 'M9 5l7 7l-7 7',
  chevronDown: 'M5 9l7 7l7-7',
  volume: 'M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.500 4.500 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11',
  phone: 'M7 3h10v18H7zM11 18h2',
  bolt: 'M13 3L5 13.500h6L10 21l8-10.500h-6z',
  shield: 'M12 3l7.500 3v5.500c0 4.500-3 8-7.500 9.500c-4.500-1.500-7.500-5-7.500-9.500V6z',
} as const;

export type IconName = keyof typeof PATHS;
export const ICON_NAMES = Object.keys(PATHS) as IconName[];

const FILLED: ReadonlySet<IconName> = new Set<IconName>(['play']);
/** Icons that point "forward" in reading order; mirrored in right-to-left languages. Media icons are not. */
const MIRRORED_IN_RTL: ReadonlySet<IconName> = new Set<IconName>(['chevronRight']);

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  size?: number | string;
  filled?: boolean;
}

export function Icon({ name, size = '1.25em', filled, className, ...rest }: IconProps) {
  const fill = filled ?? FILLED.has(name);
  const classes = [MIRRORED_IN_RTL.has(name) ? 'rtl:-scale-x-100' : '', className ?? ''].filter(Boolean).join(' ');
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill={fill ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={fill ? 1.5 : 1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={classes || undefined}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
