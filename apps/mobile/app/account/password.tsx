import { useState } from 'react';
import { Text } from 'react-native';
import { changePassword, signedOutText } from '../../src/auth/account';
import { useSession } from '../../src/auth/session-context';
import { useOutcome } from '../../src/auth/use-outcome';
import { t } from '../../src/i18n';
import { Field } from '../../src/ui/field';
import { Button, goBack, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';

export default function PasswordScreen() {
  const session = useSession();
  const styles = useStyles();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const { busy, outcome, run } = useOutcome('password-outcome');
  const save = () =>
    run(async () => {
      const result = await changePassword(session, { currentPassword: current, newPassword: next, repeatPassword: repeat });
      if (!result.ok) return result;
      setCurrent('');
      setNext('');
      setRepeat('');
      return { ok: true, text: t('account.passwordChangedSignedoutThisPhone', { signedOut: signedOutText(result.value.signedOut) }) };
    });
  return (
    <Screen title={t('account.password')} back={() => goBack('/account')}>
      <Text style={styles.muted}>{t('account.atLeast8CharactersYour')}</Text>
      <Field label={t('account.currentPassword')} value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" testID="current-password" />
      <Field label={t('account.newPassword')} value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" testID="new-password" />
      <Field label={t('account.newPasswordAgain')} value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" testID="repeat-password" />
      {outcome}
      <Button label={t('account.changePassword')} onPress={() => void save()} busy={busy} />
    </Screen>
  );
}
