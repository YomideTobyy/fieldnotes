import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useSessionState } from '../../../src/auth/session-context';
import { useForms } from '../../../src/forms/forms-context';
import { formsText } from '../../../src/forms/forms-text';
import { t } from '../../../src/i18n';
import { Button, Empty, goBack, List, ListRow, Screen } from '../../../src/ui/kit';

/** A project's surveys, to fill in on their own (for who has no participant prefix in it). */
export default function ProjectSurveys() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const state = useSessionState();
  const { projects, forms, status, syncedAt, update } = useForms();
  const project = projects.find((p) => p.id === projectId);
  const surveys = forms.filter((f) => f.projectId === projectId && f.kind === 'SURVEY');

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  return (
    <Screen title={t('surveys.title')} subtitle={project?.name} back={() => goBack()}>
      {surveys.length === 0 ? (
        <Empty icon="assignment" title={t('surveys.none')} text={status.kind === 'idle' ? t('surveys.noneText') : formsText(status, syncedAt)} testID="no-surveys">
          <Button icon="refresh" label={t('menu.updateForms')} onPress={() => void update()} busy={status.kind === 'updating'} />
        </Empty>
      ) : (
        <List>
          {surveys.map((form, index) => (
            <ListRow
              key={form.formId}
              link
              first={index === 0}
              icon="assignment"
              title={form.title}
              detail={t('labels.questions', { count: form.questionCount })}
              onPress={() => router.push({ pathname: '/forms/[versionId]', params: { versionId: form.versionId } })}
              testID="form-card"
            />
          ))}
        </List>
      )}
    </Screen>
  );
}
