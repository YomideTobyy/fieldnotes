import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { forgotPassword, type ForgotOutcome } from '../src/auth/forgot';
import { useServerAddress } from '../src/config/use-server-address';
import { Field, ProblemBox } from '../src/ui/field';
import { usePalette, useStyles } from '../src/ui/theme';
import { t } from '../src/i18n';

/**
 * "Forgot password?" (Phase 9). If the server sends email, a one-hour link
 * arrives by email (it opens the dashboard's reset page in the browser).
 * Otherwise: ask your research lead for a reset link.
 */
export default function ForgotPassword() {
  const styles = useStyles();
  const palette = usePalette();
  const [server, setServer] = useServerAddress();
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState<ForgotOutcome | null>(null);
  const [busy, setBusy] = useState(false);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/sign-in'));

  async function submit() {
    setBusy(true);
    setOutcome(null);
    try {
      setOutcome(await forgotPassword(server, email));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={t('forgotPassword.back')}>
            <Text style={styles.link}>{t('forgotPassword.back2')}</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            {t('forgotPassword.forgotYourPassword')}
          </Text>

          {outcome?.kind === 'problem' && <ProblemBox problem={outcome} testID="forgot-problem" />}
          {outcome && outcome.kind !== 'problem' ? (
            <View style={styles.note} testID={outcome.kind === 'sent' ? 'forgot-sent' : 'forgot-ask-lead'}>
              <Text style={styles.noteText}>{outcome.message}</Text>
            </View>
          ) : (
            <>
              <Field
                id="server"
                label={t('forgotPassword.serverAddress')}
                value={server}
                onChangeText={setServer}
                placeholder={t('forgotPassword.eG1921681')}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <Field
                id="email"
                label={t('forgotPassword.yourEmail')}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="email"
                keyboardType="email-address"
                textContentType="username"
                onSubmitEditing={submit}
              />
              <Pressable style={styles.button} onPress={submit} disabled={busy} accessibilityRole="button" accessibilityLabel={t('forgotPassword.sendMeLink')}>
                {busy ? <ActivityIndicator color={palette.accentText} /> : <Text style={styles.buttonText}>{t('forgotPassword.sendMeLink')}</Text>}
              </Pressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
