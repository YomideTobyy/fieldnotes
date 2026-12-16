import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { t } from '../../src/i18n';
import { useInterviews } from '../../src/interviews/interviews-context';
import { workOn } from '../../src/interviews/work';
import { Icon, LoadingScreen, type IconName } from '../../src/ui/kit';
import { usePalette } from '../../src/ui/theme';

const TABS = [
  { name: 'index', title: 'tabs.home', icon: 'home' },
  { name: 'participants', title: 'tabs.participants', icon: 'people' },
  { name: 'sync', title: 'tabs.sync', icon: 'sync' },
  { name: 'account', title: 'tabs.account', icon: 'person' },
] as const satisfies { name: string; title: string; icon: IconName }[];

/** The four main screens, with the tab bar at the bottom. Only for who is signed in. */
export default function TabsLayout() {
  const state = useSessionState();
  const interviews = useInterviews();
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  if (state.status === 'loading') return <LoadingScreen />;
  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  const { waiting, attention } = workOn(interviews, interviews.fieldwork);
  const badge =
    waiting + attention === 0
      ? {}
      : {
          tabBarBadge: waiting + attention,
          // Read aloud as "Sync, 2 waiting".
          tabBarAccessibilityLabel: [
            t('tabs.sync'),
            ...(waiting > 0 ? [t('sync.waiting', { count: waiting })] : []),
            ...(attention > 0 ? [t('sync.needAttention', { count: attention })] : []),
          ].join(', '),
          tabBarBadgeStyle:
            attention > 0 ? { backgroundColor: palette.danger, color: palette.dangerText } : { backgroundColor: palette.accent, color: palette.accentText },
        };
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: palette.accent,
        tabBarInactiveTintColor: palette.muted,
        tabBarStyle: { backgroundColor: palette.surface, borderTopColor: palette.border, height: 64 + insets.bottom },
        tabBarItemStyle: { minHeight: 56, paddingVertical: 4 },
        tabBarLabelStyle: { fontSize: 12, lineHeight: 18, fontWeight: '600' },
        tabBarLabelPosition: 'below-icon',
        tabBarAllowFontScaling: false,
        tabBarHideOnKeyboard: true,
        sceneStyle: { backgroundColor: palette.bg },
      }}
    >
      {TABS.map(({ name, title, icon }) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{ title: t(title), tabBarIcon: ({ color }) => <Icon name={icon} color={String(color)} />, ...(name === 'sync' ? badge : {}) }}
        />
      ))}
    </Tabs>
  );
}
