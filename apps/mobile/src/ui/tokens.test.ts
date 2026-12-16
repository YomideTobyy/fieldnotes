import { describe, expect, it } from 'vitest';
import { palettes, type Palette } from './tokens';

// WCAG contrast: 4.5 for text, 3 for the edge of something you tap.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

const TEXT_ON: [keyof Palette, keyof Palette][] = [
  ...(['text', 'muted', 'accent', 'danger', 'record'] as const).flatMap((ink) => [[ink, 'bg'], [ink, 'surface']] as [keyof Palette, keyof Palette][]),
  ['accentText', 'accent'],
  ['dangerText', 'danger'],
  ['recordText', 'record'],
  ['text', 'accentSoft'],
  ['accent', 'accentSoft'],
  ['danger', 'dangerBg'],
  ['warn', 'warnBg'],
];

describe.each(Object.entries(palettes))('the %s colours', (_name, palette) => {
  it.each(TEXT_ON)('%s can be read on %s', (ink, paper) => {
    expect(contrast(palette[ink], palette[paper])).toBeGreaterThanOrEqual(4.5);
  });
  it('the edges of boxes and choices can be seen', () => {
    for (const paper of ['bg', 'surface'] as const) expect(contrast(palette.line, palette[paper])).toBeGreaterThanOrEqual(3);
  });
});
