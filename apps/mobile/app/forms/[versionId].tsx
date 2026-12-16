import type { Question } from '@fieldnotes/shared';
import * as Crypto from 'expo-crypto';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { QUESTION_TYPE } from '../../src/i18n/labels';
import { startInterview } from '../../src/interviews/interview-store';
import { useInterviews } from '../../src/interviews/interviews-context';
import { Banner, Button, Empty, goBack, List, ListRow, LoadingScreen, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';

/** One survey, read from the phone (works offline): start it, or look through its questions first. */
export default function FormScreen() {
  const { versionId } = useLocalSearchParams<{ versionId: string }>();
  const db = useDb();
  const state = useSessionState();
  const styles = useStyles();
  const interviews = useInterviews();
  const [form, setForm] = useState<LocalFormVersion | null | undefined>(undefined);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    void getVersion(db, String(versionId)).then(setForm);
  }, [db, versionId]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (form === undefined) return <LoadingScreen title={t('surveys.title')} back={() => goBack()} />;
  if (form === null) {
    return (
      <Screen title={t('surveys.title')} back={() => goBack()}>
        <Empty icon="folder-open" title={t('form.gone')} text={t('form.goneText')} />
      </Screen>
    );
  }

  async function start() {
    if (!form || state.status !== 'signed_in') return;
    setStarting(true);
    const interview = await startInterview(db, { userId: state.user.id, version: form, newId: Crypto.randomUUID });
    interviews.setLastFinished(null);
    await interviews.reload();
    // Replaces this screen: "back" from the survey goes to the list.
    router.replace({ pathname: '/interviews/[id]', params: { id: interview.id } });
  }

  return (
    <Screen
      title={form.title}
      subtitle={form.projectName || null}
      back={() => goBack()}
      footer={form.kind === 'SURVEY' ? <Button label={t('form.start')} onPress={() => void start()} busy={starting} /> : undefined}
    >
      <Text style={styles.muted} testID="form-version">
        {t('form.version', { version: form.version })}
      </Text>
      {form.kind === 'INTERVIEW_GUIDE' && <Banner tone="info" text={t('form.guideText')} />}
      <List>
        {(form.definition.questions as Question[]).map((q, index) => (
          <ListRow
            key={q.id}
            first={index === 0}
            title={`${index + 1}. ${q.label}`}
            detail={`${t(QUESTION_TYPE[q.type])}${q.required ? ` · ${t('form.required')}` : ''}`}
            testID="question-preview"
          />
        ))}
      </List>
    </Screen>
  );
}
