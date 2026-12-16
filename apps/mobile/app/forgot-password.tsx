import { useState } from 'react';
import { Text } from 'react-native';
import { forgotPassword, type ForgotOutcome } from '../src/auth/forgot';
import { ServerField } from '../src/config/server-field';
import { useServerAddress } from '../src/config/use-server-address';
import { t } from '../src/i18n';
import { Field, ProblemBox } from '../src/ui/field';
import { Banner, Button, goBack, Screen } from '../src/ui/kit';
import { useStyles } from '../src/ui/theme';

/**
 * "Forgot password?" (Phase 9). If the server sends email, a one-hour link
 * arrives by email (it opens the dashboard's reset page in the browser).
 * Otherwise: ask your research lead for a reset link.
 */
export default function ForgotPassword() {
  const styles = useStyles();
  const [server, setServer] = useServerAddress();
  const [email, setEmail] = useState('');
  const [outcome, setOutcome] = useState<ForgotOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => goBack('/sign-in');

  async function submit() {
    setBusy(true);
    setOutcome(null);
    try {
      setOutcome(await forgotPassword(server, email));
    } finally {
      setBusy(false);
    }
  }

  if (outcome && outcome.kind !== 'problem') {
    return (
      <Screen title={t('forgotPassword.forgotYourPassword')} back={back}>
        <Banner tone="info" announce text={outcome.message} testID={outcome.kind === 'sent' ? 'forgot-sent' : 'forgot-ask-lead'} />
        <Button label={t('forgotPassword.backToSignIn')} onPress={back} />
      </Screen>
    );
  }
  return (
    <Screen title={t('forgotPassword.forgotYourPassword')} back={back}>
      <Text style={styles.muted}>{t('forgotPassword.intro')}</Text>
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
        onSubmitEditing={() => void submit()}
      />
      <ServerField value={server} onChange={setServer} />
      {outcome?.kind === 'problem' && <ProblemBox problem={outcome} testID="forgot-problem" />}
      <Button label={t('forgotPassword.sendMeLink')} onPress={() => void submit()} busy={busy} />
    </Screen>
  );
}
