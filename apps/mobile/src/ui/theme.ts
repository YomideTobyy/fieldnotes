import { StyleSheet, useColorScheme } from 'react-native';

// Colours for light and dark mode (the phone's setting), and shared styles.

const palettes = {
  light: {
    bg: '#f6f7f5',
    surface: '#ffffff',
    text: '#1d2420',
    muted: '#5d6862',
    border: '#d5dad6',
    accent: '#2f6b4f',
    accentText: '#ffffff',
    danger: '#8a2323',
    dangerBg: '#fbeaea',
  },
  dark: {
    bg: '#141816',
    surface: '#1c211e',
    text: '#e7ebe8',
    muted: '#9aa69f',
    border: '#2f3632',
    accent: '#6fbf95',
    accentText: '#0f1a14',
    danger: '#f3b5b5',
    dangerBg: '#3a1d1d',
  },
};

export type Palette = (typeof palettes)['light'];

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? palettes.dark : palettes.light;
}

export function useStyles() {
  const c = usePalette();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: c.bg },
    content: { padding: 20, gap: 12, maxWidth: 520, width: '100%', alignSelf: 'center' },
    title: { fontSize: 26, fontWeight: '700', color: c.text },
    text: { fontSize: 16, color: c.text },
    muted: { fontSize: 15, color: c.muted },
    label: { fontSize: 15, fontWeight: '600', color: c.text, marginTop: 8 },
    input: {
      borderWidth: 1,
      borderColor: c.border,
      backgroundColor: c.surface,
      color: c.text,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 12,
      fontSize: 16,
    },
    button: {
      backgroundColor: c.accent,
      borderRadius: 8,
      paddingVertical: 14,
      alignItems: 'center',
      marginTop: 12,
    },
    buttonText: { color: c.accentText, fontSize: 16, fontWeight: '700' },
    secondaryButton: {
      borderWidth: 1,
      borderColor: c.accent,
      borderRadius: 8,
      paddingVertical: 12,
      alignItems: 'center',
      marginTop: 12,
    },
    secondaryButtonText: { color: c.accent, fontSize: 16, fontWeight: '600' },
    error: { backgroundColor: c.dangerBg, color: c.danger, padding: 12, borderRadius: 8, fontSize: 15 },
    errorBox: { backgroundColor: c.dangerBg, padding: 12, borderRadius: 8, gap: 4, borderLeftWidth: 4, borderLeftColor: c.danger },
    errorTitle: { color: c.danger, fontSize: 16, fontWeight: '700' },
    errorText: { color: c.danger, fontSize: 15 },
    card: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: 8, padding: 16, gap: 6 },
    cardTitle: { fontSize: 17, fontWeight: '600', color: c.text },
    warning: { fontSize: 15, color: c.danger },
    link: { fontSize: 16, color: c.accent, fontWeight: '600', paddingVertical: 6 },
  });
}
