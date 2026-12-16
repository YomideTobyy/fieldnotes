import { useState } from 'react';
import { useSession, useSessionState } from '../../src/auth/session-context';
import { useOutcome } from '../../src/auth/use-outcome';
import { t } from '../../src/i18n';
import { Field } from '../../src/ui/field';
import { Button, goBack, Screen } from '../../src/ui/kit';

export default function NameScreen() {
  const session = useSession();
  const state = useSessionState();
  const [name, setName] = useState(state.status === 'signed_in' ? state.user.name : '');
  const { busy, outcome, run } = useOutcome('name-outcome');
  const save = () =>
    run(async () => {
      const result = await session.rename(name);
      return result.ok ? { ok: true, text: t('account.saved') } : result;
    });
  return (
    <Screen title={t('account.name')} back={() => goBack('/account')}>
      <Field label={t('account.yourName')} value={name} onChangeText={setName} autoComplete="name" maxLength={100} onSubmitEditing={() => void save()} testID="account-name" />
      {outcome}
      <Button label={t('account.saveName')} onPress={() => void save()} busy={busy} />
    </Screen>
  );
}
