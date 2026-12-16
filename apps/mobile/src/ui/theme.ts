import { TEXT_SCALE } from '@fieldnotes/shared';
import { StyleSheet, useColorScheme } from 'react-native';
import { usePreferences } from '../preferences/use-preferences';
import { palettes, radius, space, TAP, type Palette } from './tokens';

// Colours for light and dark mode, and shared styles (see DESIGN.md). The
// person's preferences decide: light, dark or the phone's setting, and how big
// text is.

/** Dark or light: the person's choice, or the phone's setting. */
export function useIsDark(): boolean {
  const { theme } = usePreferences();
  const phone = useColorScheme();
  return theme === 'system' ? phone === 'dark' : theme === 'dark';
}

export function usePalette(): Palette {
  return useIsDark() ? palettes.dark : palettes.light;
}

export function useStyles() {
  const c = usePalette();
  const scale = TEXT_SCALE[usePreferences().textSize];
  const size = (points: number) => Math.round(points * scale);
  const type = (points: number) => ({ fontSize: size(points), lineHeight: Math.round(size(points) * 1.4) });
  return StyleSheet.create({
    // --- Screens ---
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: space.l, paddingBottom: space.xxl, gap: space.m, maxWidth: 560, width: '100%', alignSelf: 'center', flexGrow: 1 },
    footer: { paddingHorizontal: space.l, paddingVertical: space.m, backgroundColor: c.bg, borderTopWidth: 1, borderTopColor: c.border },
    footerInner: { maxWidth: 560 - 2 * space.l, width: '100%', alignSelf: 'center' },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.m, padding: space.xl },
    empty: { alignItems: 'center', gap: space.m, paddingHorizontal: space.l, paddingVertical: space.xxl },
    header: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: space.s, gap: space.xs, maxWidth: 560, width: '100%', alignSelf: 'center' },
    headerTitles: { flex: 1, paddingHorizontal: space.s },

    // --- Text ---
    title: { ...type(24), lineHeight: Math.round(size(24) * 1.35), fontWeight: '700', color: c.text },
    headerTitle: { ...type(20), lineHeight: Math.round(size(20) * 1.35), fontWeight: '700', color: c.text },
    sectionTitle: { ...type(18), fontWeight: '700', color: c.text, marginTop: space.m },
    text: { ...type(16), color: c.text },
    strong: { ...type(16), fontWeight: '600', color: c.text },
    muted: { ...type(14), color: c.muted },
    label: { ...type(16), fontWeight: '600', color: c.text },
    warning: { ...type(14), color: c.danger },
    clock: { fontSize: size(36), lineHeight: size(44), fontWeight: '700', color: c.text, fontVariant: ['tabular-nums'] },
    code: { fontSize: size(32), lineHeight: size(40), fontWeight: '700', color: c.text },

    // --- Cards and rows ---
    card: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius, padding: space.l, gap: space.s },
    list: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius, overflow: 'hidden' },
    listRow: { flexDirection: 'row', alignItems: 'center', gap: space.m, minHeight: 56, paddingVertical: space.m, paddingHorizontal: space.l },
    listRowBorder: { borderTopWidth: 1, borderTopColor: c.border },
    row: { flexDirection: 'row', gap: space.s, flexWrap: 'wrap', alignItems: 'center' },
    badge: { borderRadius: 999, paddingHorizontal: space.s, paddingVertical: 2 },
    badgeText: { ...type(14), fontWeight: '600' },

    // --- Buttons ---
    button: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: space.s,
      minHeight: 52,
      borderRadius: radius,
      borderWidth: 1,
      borderColor: 'transparent',
      paddingHorizontal: space.l,
      paddingVertical: space.s,
    },
    buttonText: { ...type(16), fontWeight: '700', textAlign: 'center', flexShrink: 1 },
    iconButton: { width: TAP, height: TAP, borderRadius: TAP / 2, alignItems: 'center', justifyContent: 'center' },

    // --- Boxes to fill in ---
    input: {
      borderWidth: 1,
      borderColor: c.line,
      backgroundColor: c.surface,
      color: c.text,
      borderRadius: radius,
      minHeight: TAP,
      paddingHorizontal: space.m,
      paddingVertical: space.m,
      fontSize: size(16),
    },
    // A choice: a row you tap; chosen ones are filled in.
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.m,
      minHeight: TAP,
      borderWidth: 1,
      borderColor: c.line,
      backgroundColor: c.surface,
      borderRadius: radius,
      paddingVertical: space.s,
      paddingHorizontal: space.m,
    },
    optionSelected: { borderColor: c.accent, backgroundColor: c.accentSoft },
    optionMark: { width: 24, height: 24, borderWidth: 2, borderColor: c.accent, alignItems: 'center', justifyContent: 'center' },
    optionText: { ...type(16), color: c.text, flexShrink: 1 },

    // --- Messages ---
    banner: { flexDirection: 'row', gap: space.m, borderRadius: radius, padding: space.m, alignItems: 'flex-start' },
    bannerTitle: { ...type(16), fontWeight: '700' },
    bannerText: { ...type(14) },

    // --- Sheets (from the bottom) ---
    sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0, 0, 0, 0.5)', justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: c.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: space.xl,
      gap: space.m,
      maxWidth: 560,
      width: '100%',
      maxHeight: '85%',
      alignSelf: 'center',
    },

    // --- The interview ---
    recordingBar: { borderWidth: 1, borderColor: c.border, backgroundColor: c.surface, borderRadius: radius, padding: space.m, gap: space.s },
    recordingBarLive: { borderColor: c.record, borderWidth: 2 },
    question: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius, padding: space.m, gap: space.s },
    questionCurrent: { borderColor: c.accent, borderWidth: 2 },
    questionProblem: { borderColor: c.danger, borderWidth: 2 },
    followUp: { borderLeftWidth: 3, borderLeftColor: c.accentSoft, paddingLeft: space.m, gap: space.s, marginTop: space.s },
  });
}
