import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { router } from 'expo-router';
import type { ComponentProps, ReactNode, Ref } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, Text, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { usePalette, useStyles } from './theme';
import { space, type Palette } from './tokens';

// The building blocks every screen is made of (see DESIGN.md).

export type IconName = ComponentProps<typeof MaterialIcons>['name'];

/** Always beside words, or on a button with a label: not read aloud itself. */
export function Icon({ name, size = 24, color }: { name: IconName; size?: number; color?: string }) {
  const palette = usePalette();
  return (
    <View aria-hidden importantForAccessibility="no-hide-descendants">
      <MaterialIcons name={name} size={size} color={color ?? palette.text} />
    </View>
  );
}

/** Back to the screen underneath (never a second copy of it on top), or to `otherwise` when there is none. */
export function goBack(otherwise = '/'): void {
  if (router.canGoBack()) router.back();
  else router.replace(otherwise as '/');
}

export function IconButton({ icon, label, onPress, color, disabled, testID }: { icon: IconName; label: string; onPress(): void; color?: string; disabled?: boolean; testID?: string }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <Pressable
      style={({ pressed }) => [styles.iconButton, pressed && { backgroundColor: palette.accentSoft }, disabled && { opacity: 0.4 }]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
    >
      <Icon name={icon} color={color} />
    </Pressable>
  );
}

type ButtonKind = 'primary' | 'secondary' | 'quiet' | 'danger' | 'dangerQuiet' | 'record';

function buttonColours(kind: ButtonKind, c: Palette): { bg: string; ink: string; edge: string } {
  switch (kind) {
    case 'primary':
      return { bg: c.accent, ink: c.accentText, edge: c.accent };
    case 'danger':
      return { bg: c.danger, ink: c.dangerText, edge: c.danger };
    case 'record':
      return { bg: c.record, ink: c.recordText, edge: c.record };
    case 'secondary':
      return { bg: c.surface, ink: c.accent, edge: c.accent };
    case 'quiet':
      return { bg: 'transparent', ink: c.accent, edge: 'transparent' };
    case 'dangerQuiet':
      return { bg: 'transparent', ink: c.danger, edge: 'transparent' };
  }
}

export function Button({
  label,
  kind = 'primary',
  icon,
  onPress,
  busy = false,
  disabled = false,
  spoken,
  grow,
  link,
  testID,
}: {
  label: string;
  kind?: ButtonKind;
  icon?: IconName;
  onPress(): void;
  busy?: boolean;
  disabled?: boolean;
  /** What a screen reader says, when the label alone is not enough. */
  spoken?: string;
  /** Shares a row with other buttons. */
  grow?: boolean;
  /** It opens another screen. */
  link?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const colours = buttonColours(kind, usePalette());
  const off = disabled || busy;
  return (
    <Pressable
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: colours.bg, borderColor: colours.edge },
        grow && { flexGrow: 1, flexBasis: 130 },
        (pressed || (disabled && !busy)) && { opacity: pressed ? 0.75 : 0.45 },
      ]}
      onPress={onPress}
      disabled={off}
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={spoken ?? label}
      aria-busy={busy}
      aria-disabled={off}
      testID={testID}
    >
      {busy ? <ActivityIndicator color={colours.ink} /> : icon ? <Icon name={icon} size={22} color={colours.ink} /> : null}
      <Text style={[styles.buttonText, { color: colours.ink }]}>{label}</Text>
    </Pressable>
  );
}

export function Header({ title, subtitle, back, right, testID }: { title: string; subtitle?: string | null; back?: (() => void) | undefined; right?: ReactNode; testID?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.header}>
      {back && <IconButton icon="arrow-back" label={t('common.back')} onPress={back} />}
      <View style={styles.headerTitles}>
        <Text style={styles.headerTitle} accessibilityRole="header" numberOfLines={2} testID={testID}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.muted} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

/** A whole screen: header, what scrolls, and (if any) its one main button fixed at the bottom. */
export function Screen({
  title,
  subtitle,
  back,
  right,
  fixed,
  footer,
  onRefresh,
  scrollRef,
  inTabs = false,
  titleTestID,
  children,
}: {
  title?: string;
  subtitle?: string | null;
  back?: () => void;
  right?: ReactNode;
  /** Stays in view under the header while the rest scrolls. */
  fixed?: ReactNode;
  footer?: ReactNode;
  onRefresh?: () => void;
  scrollRef?: Ref<ScrollViewInstance>;
  /** The tab bar below already keeps clear of the phone's bottom edge. */
  inTabs?: boolean;
  titleTestID?: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.screen} edges={inTabs ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {title !== undefined && <Header title={title} subtitle={subtitle} back={back} right={right} testID={titleTestID} />}
        {fixed}
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={onRefresh ? <RefreshControl refreshing={false} onRefresh={onRefresh} /> : undefined}
        >
          {children}
        </ScrollView>
        {footer && (
          <View style={styles.footer}>
            <View style={styles.footerInner}>{footer}</View>
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** Nothing to show yet: the phone is still reading it. */
export function LoadingScreen({ title, back }: { title?: string; back?: () => void }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <SafeAreaView style={styles.screen}>
      {title !== undefined && <Header title={title} back={back} />}
      <View style={styles.center}>
        <ActivityIndicator color={palette.accent} size="large" accessibilityLabel={t('common.loading')} />
      </View>
    </SafeAreaView>
  );
}

/** Nothing here: says why, and what to do next. */
export function Empty({ icon, title, text, children, testID }: { icon: IconName; title: string; text?: string; children?: ReactNode; testID?: string }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <View style={styles.empty} testID={testID}>
      <Icon name={icon} size={48} color={palette.muted} />
      <Text style={[styles.sectionTitle, { textAlign: 'center', marginTop: 0 }]}>{title}</Text>
      {text ? <Text style={[styles.text, { color: palette.muted, textAlign: 'center' }]}>{text}</Text> : null}
      {children ? <View style={{ alignSelf: 'stretch', gap: space.s, marginTop: space.s }}>{children}</View> : null}
    </View>
  );
}

export type Tone = 'info' | 'ok' | 'warn' | 'danger';

function toneColours(tone: Tone, c: Palette): { bg: string; ink: string; icon: IconName } {
  switch (tone) {
    case 'ok':
      return { bg: c.accentSoft, ink: c.accent, icon: 'check-circle' };
    case 'info':
      return { bg: c.accentSoft, ink: c.text, icon: 'info-outline' };
    case 'warn':
      return { bg: c.warnBg, ink: c.warn, icon: 'warning' };
    case 'danger':
      return { bg: c.dangerBg, ink: c.danger, icon: 'error-outline' };
  }
}

/** A message that stays: what happened or needs attention, and (if any) what to tap. */
export function Banner({ tone, icon, title, text, children, testID, announce = tone === 'danger' }: { tone: Tone; icon?: IconName; title?: string; text?: string; children?: ReactNode; testID?: string; announce?: boolean }) {
  const styles = useStyles();
  const colours = toneColours(tone, usePalette());
  return (
    <View style={[styles.banner, { backgroundColor: colours.bg }]} testID={testID} {...(announce ? { accessibilityRole: 'alert' as const } : {})}>
      <Icon name={icon ?? colours.icon} color={colours.ink} />
      <View style={{ flex: 1, gap: space.xs }}>
        {title ? (
          <Text style={[styles.bannerTitle, { color: colours.ink }]} testID={testID && `${testID}-title`}>
            {title}
          </Text>
        ) : null}
        {text ? <Text style={[styles.bannerText, { color: colours.ink }]}>{text}</Text> : null}
        {children}
      </View>
    </View>
  );
}

export function Badge({ tone, text }: { tone: Tone; text: string }) {
  const styles = useStyles();
  const colours = toneColours(tone, usePalette());
  return (
    <View style={[styles.badge, { backgroundColor: colours.bg }]}>
      <Text style={[styles.badgeText, { color: colours.ink }]}>{text}</Text>
    </View>
  );
}

/** Rows in one card, with a line between them. */
export function List({ children }: { children: ReactNode }) {
  return <View style={useStyles().list}>{children}</View>;
}

export function ListRow({
  icon,
  title,
  detail,
  badge,
  onPress,
  first,
  danger,
  spoken,
  link,
  busy,
  testID,
}: {
  icon?: IconName;
  title: string;
  detail?: string | null;
  badge?: ReactNode;
  onPress?: () => void;
  /** The first row of its list has no line above it. */
  first?: boolean;
  danger?: boolean;
  spoken?: string;
  link?: boolean;
  busy?: boolean;
  testID?: string;
}) {
  const styles = useStyles();
  const palette = usePalette();
  const ink = danger ? palette.danger : palette.text;
  const content = (
    <>
      {icon && <Icon name={icon} color={danger ? palette.danger : palette.accent} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.strong, { color: ink }]}>{title}</Text>
        {detail ? <Text style={styles.muted}>{detail}</Text> : null}
        {badge ? <View style={{ flexDirection: 'row' }}>{badge}</View> : null}
      </View>
      {busy ? <ActivityIndicator color={palette.accent} /> : onPress && !danger ? <Icon name="chevron-right" color={palette.muted} /> : null}
    </>
  );
  const style = [styles.listRow, !first && styles.listRowBorder];
  if (!onPress) {
    return (
      <View style={style} testID={testID}>
        {content}
      </View>
    );
  }
  return (
    <Pressable
      style={({ pressed }) => [...style, pressed && { backgroundColor: palette.accentSoft }]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole={link ? 'link' : 'button'}
      accessibilityLabel={spoken ?? title}
      testID={testID}
    >
      {content}
    </Pressable>
  );
}

/** Slides up from the bottom, over the screen. Tapping beside it (or the phone's back button) closes it. */
export function Sheet({ open, onClose, title, children, testID }: { open: boolean; onClose(): void; title: string; children: ReactNode; testID?: string }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.sheetBackdrop}>
        <Pressable style={{ flex: 1 }} onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.close')} />
        <View style={[styles.sheet, { paddingBottom: space.xl + insets.bottom }]} testID={testID}>
          <Text style={[styles.sectionTitle, { marginTop: 0 }]} accessibilityRole="header">
            {title}
          </Text>
          {children}
        </View>
      </View>
    </Modal>
  );
}

/** Asks before something that can't be undone (or stops something running). */
export function ConfirmSheet({
  open,
  title,
  text,
  yes,
  no,
  kind = 'danger',
  busy,
  onYes,
  onNo,
  testID,
}: {
  open: boolean;
  title: string;
  text: string;
  yes: string;
  no: string;
  kind?: ButtonKind;
  busy?: boolean;
  onYes(): void;
  onNo(): void;
  testID?: string;
}) {
  const styles = useStyles();
  return (
    <Sheet open={open} onClose={onNo} title={title} testID={testID}>
      <Text style={styles.text}>{text}</Text>
      <Button label={yes} kind={kind} onPress={onYes} busy={busy} />
      <Button label={no} kind="secondary" onPress={onNo} disabled={busy} />
    </Sheet>
  );
}

/** A longer explanation, for who wants it. */
export function InfoSheet({ open, title, text, onClose, testID }: { open: boolean; title: string; text: string; onClose(): void; testID?: string }) {
  const styles = useStyles();
  return (
    <Sheet open={open} onClose={onClose} title={title} testID={testID}>
      <ScrollView style={{ flexGrow: 0 }}>
        <Text style={styles.text}>{text}</Text>
      </ScrollView>
      <Button label={t('common.ok')} onPress={onClose} />
    </Sheet>
  );
}
