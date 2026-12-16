import type { EmailChangeStatus } from '@fieldnotes/shared';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Field, ProblemBox, type Problem } from '../ui/field';
import { Banner, Button, Empty } from '../ui/kit';
import { useStyles } from '../ui/theme';
import { cancelEmailChange, emailChangeStatus, requestEmailChange } from './account';
import { useSession } from './session-context';

/**
 * Changing your email address (Phase 10), while the server can send email.
 * The link is opened in a browser (the dashboard's page).
 */
export function EmailChange() {
  const session = useSession();
  const styles = useStyles();
  const [status, setStatus] = useState<EmailChangeStatus | null | undefined>(undefined);
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ text: string } | Problem | null>(null);

  useEffect(() => {
    void emailChangeStatus(session).then(setStatus);
  }, [session]);

  if (status === undefined) return <Text style={styles.muted}>{t('common.loading')}</Text>;
  if (!status?.available) return <Empty icon="cloud-off" title={t('emailChange.notNow')} text={t('emailChange.notNowText')} />;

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
    if (result.ok) setStatus({ ...status, pending: null });
    setNote(result.ok ? { text: t('emailChange.cancelled') } : result);
  };

  return (
    <View style={{ gap: 12 }} testID="email-change">
      <Text style={styles.muted}>{t('emailChange.intro')}</Text>
      {status.pending && (
        <Banner tone="info" text={t('emailChange.pending', { email: status.pending.newEmail, until: t.when(status.pending.expiresAt) })} testID="email-change-pending">
          <Button kind="secondary" label={t('emailChange.cancel')} onPress={() => void cancel()} disabled={busy} />
        </Banner>
      )}
      <Field label={t('emailChange.newEmail')} value={newEmail} onChangeText={setNewEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" testID="new-email" />
      <Field label={t('emailChange.password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" testID="email-change-password" />
      {note && 'text' in note && <Banner tone="ok" announce text={note.text} testID="email-change-outcome" />}
      {note && 'title' in note && <ProblemBox problem={note} testID="email-change-outcome" />}
      <Button label={t('emailChange.send')} onPress={() => void send()} busy={busy} />
    </View>
  );
}
