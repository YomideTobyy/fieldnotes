import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Text } from 'react-native';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms } from '../src/forms/forms-context';
import { t } from '../src/i18n';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { Button, Empty, goBack, Screen } from '../src/ui/kit';
import { useStyles } from '../src/ui/theme';

/**
 * Join a project with the code its research lead gives out (on the Team page
 * of the dashboard). You join as a field worker; the project's forms are then
 * downloaded. One account can belong to several projects.
 */
export default function JoinProject() {
  const session = useSession();
  const state = useSessionState();
  const { update } = useForms();
  const styles = useStyles();
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<Problem | null>(null);
  const [joined, setJoined] = useState<{ name: string; role: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  async function submit() {
    setBusy(true);
    setProblem(null);
    const result = await session.joinProject(code);
    if (result.ok) {
      await update(); // its forms, now
      setJoined({ name: result.project.name, role: t(result.project.role === 'OWNER' ? 'labels.asResearchLead' : 'labels.asFieldWorker') });
    } else {
      setProblem({ title: result.title, detail: result.detail });
    }
    setBusy(false);
  }

  if (joined) {
    return (
      <Screen title={t('join.joinProject')} back={() => goBack()}>
        <Empty icon="check-circle" title={t('join.joined', { project: joined.name })} text={t('join.joinedText', { role: joined.role })} testID="join-done">
          <Button label={t('join.done')} onPress={() => goBack()} />
        </Empty>
      </Screen>
    );
  }
  return (
    <Screen title={t('join.joinProject')} back={() => goBack()}>
      <Text style={styles.muted}>{t('join.intro')}</Text>
      <Field
        id="code"
        label={t('join.joinCode')}
        value={code}
        onChangeText={setCode}
        placeholder={t('join.eGK7mpQ2xr')}
        autoCapitalize="characters"
        autoCorrect={false}
        onSubmitEditing={() => void submit()}
      />
      {problem && <ProblemBox problem={problem} testID="join-error" />}
      <Button label={t('join.join')} onPress={() => void submit()} busy={busy} />
    </Screen>
  );
}
