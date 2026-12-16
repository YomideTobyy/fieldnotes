import { useState } from 'react';
import { Text } from 'react-native';
import { signedOutText, signOutOthers } from '../../src/auth/account';
import { useSession } from '../../src/auth/session-context';
import { useOutcome } from '../../src/auth/use-outcome';
import { t } from '../../src/i18n';
import { Button, ConfirmSheet, goBack, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';

export default function DevicesScreen() {
  const session = useSession();
  const styles = useStyles();
  const [asking, setAsking] = useState(false);
  const { busy, outcome, run } = useOutcome('devices-outcome');
  const end = () => {
    setAsking(false);
    void run(async () => {
      const result = await signOutOthers(session);
      return result.ok ? { ok: true, text: signedOutText(result.value.signedOut) } : result;
    });
  };
  return (
    <Screen title={t('account.otherDevices')} back={() => goBack('/account')}>
      <Text style={styles.text}>{t('account.endsEverySignYoursExcept')}</Text>
      {outcome}
      <Button label={t('account.signOutAllOtherDevices')} onPress={() => setAsking(true)} busy={busy} />
      <ConfirmSheet
        open={asking}
        title={t('account.signOutOthersTitle')}
        text={t('account.signOutOthersText')}
        yes={t('account.signOutOthersYes')}
        no={t('common.cancel')}
        onYes={end}
        onNo={() => setAsking(false)}
      />
    </Screen>
  );
}
