// The design's numbers and colours (DESIGN.md explains them). Kept apart from
// theme.ts so a test can check that text is readable on every background.

export const space = { xs: 4, s: 8, m: 12, l: 16, xl: 24, xxl: 32 } as const;
export const radius = 12;
/** The smallest thing you may have to tap. */
export const TAP = 48;

export const palettes = {
  light: {
    bg: '#f4f6f3',
    surface: '#ffffff',
    text: '#161c19',
    muted: '#4a554f',
    border: '#d9dfda',
    /** The edge of something you fill in or tap: darker, so it can be seen outdoors. */
    line: '#7c8881',
    accent: '#22603f',
    accentText: '#ffffff',
    accentSoft: '#dfeee5',
    danger: '#9b1c1c',
    dangerText: '#ffffff',
    dangerBg: '#fdecea',
    warn: '#6b4300',
    warnBg: '#fff1d1',
    record: '#b3261e',
    recordText: '#ffffff',
  },
  dark: {
    bg: '#111513',
    surface: '#1c221f',
    text: '#eef2ef',
    muted: '#b0bbb5',
    border: '#333b37',
    line: '#7f8b85',
    accent: '#7fd0a5',
    accentText: '#08160e',
    accentSoft: '#1f3a2c',
    danger: '#ffb4ab',
    dangerText: '#3b0a06',
    dangerBg: '#42201d',
    warn: '#ffd58a',
    warnBg: '#3b2d10',
    record: '#ff8a80',
    recordText: '#2d0603',
  },
};

export type Palette = (typeof palettes)['light'];
