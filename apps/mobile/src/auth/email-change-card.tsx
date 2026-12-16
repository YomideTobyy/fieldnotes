import type { EmailChangeStatus } from '@fieldnotes/shared';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { t } from '../i18n';
import { Field, ProblemBox, type Problem } from '../ui/field';
import { useStyles } from '../ui/theme';
import { cancelEmailChange, emailChangeStatus, requestEmailChange } from './account';
import { useSession } from './session-context';

/**
 * Changing your email address (Phase 10). Shown only while the server says it
 * can send email. The link is opened in a browser (the dashboard's page).
 */
export function EmailChangeCard() {
  const session = useSession();
  const styles = useStyles();
  const [status, setStatus] = useState<EmailChangeStatus | null>(null);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string } | Problem | null>(null);

  useEffect(() => {
    void emailChangeStatus(session).then(setStatus);
  }, [session]);

  if (!status?.available) return null;

  const send = async () => {
    setBusy(true);
    const result = await requestEmailChange(session, { newEmail, currentPassword: password });
    setBusy(false);
    if (result.ok) {
      setStatus(result.value);
      setNewEmail('');
      setPassword('');
      setNote({ text: t('emailChange.sent') });
    } else {
      setNote(result);
    }
  };

  const cancel = async () => {
    setBusy(true);
    const result = await cancelEmailChange(session);
    setBusy(false);
    if (result.ok) setStatus({ available: true, pending: null });
    setNote(result.ok ? { text: t('emailChange.cancelled') } : result);
  };

  return (
    <View style={styles.card} testID="email-change">
      <Text style={styles.cardTitle}>{t('emailChange.title')}</Text>
      <Text style={styles.muted}>{t('emailChange.intro')}</Text>
      {status.pending && (
        <View style={styles.note} testID="email-change-pending">
          <Text style={styles.noteText}>
            {t('emailChange.pending', { email: status.pending.newEmail, until: t.when(status.pending.expiresAt) })}
          </Text>
          <Pressable style={styles.secondaryButton} onPress={() => void cancel()} disabled={busy} accessibilityRole="button" accessibilityLabel={t('emailChange.cancel')}>
            <Text style={styles.secondaryButtonText}>{t('emailChange.cancel')}</Text>
          </Pressable>
        </View>
      )}
      {note && 'text' in note && (
        <Text style={styles.muted} accessibilityRole="alert" testID="email-change-outcome">
          {note.text}
        </Text>
      )}
      {note && 'title' in note && <ProblemBox problem={note} testID="email-change-outcome" />}
      <Field label={t('emailChange.newEmail')} value={newEmail} onChangeText={setNewEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" testID="new-email" />
      <Field label={t('emailChange.password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" testID="email-change-password" />
      <Pressable style={styles.button} onPress={() => void send()} disabled={busy} accessibilityRole="button" accessibilityLabel={t('emailChange.send')}>
        <Text style={styles.buttonText}>{t('emailChange.send')}</Text>
      </Pressable>
    </View>
  );
}
