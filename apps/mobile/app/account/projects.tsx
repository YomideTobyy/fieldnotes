import { router } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { leaveProject } from '../../src/auth/account';
import { useSession } from '../../src/auth/session-context';
import { useOutcome } from '../../src/auth/use-outcome';
import { useForms } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { ROLE } from '../../src/i18n/labels';
import { useInterviews } from '../../src/interviews/interviews-context';
import { workOn } from '../../src/interviews/work';
import { Button, ConfirmSheet, Empty, goBack, Screen } from '../../src/ui/kit';
import { useStyles } from '../../src/ui/theme';

/** The projects you are in, and leaving one (only with everything sent: afterwards nothing more can be). */
export default function ProjectsScreen() {
  const session = useSession();
  const { projects, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  const [leaving, setLeaving] = useState<{ id: string; name: string } | null>(null);
  const { busy, outcome, run } = useOutcome('leave-outcome');
  const { unsent } = workOn(interviews, interviews.fieldwork);

  const leave = (id: string) => {
    setLeaving(null);
    void run(async () => {
      const result = await leaveProject(session, id);
      if (!result.ok) return result;
      await update(); // the project and its forms go from this phone
      return { ok: true, text: t('account.youLeftProject') };
    });
  };

  return (
    <Screen title={t('account.yourProjects')} back={() => goBack('/account')}>
      {outcome}
      {projects.length === 0 && (
        <Empty icon="group-add" title={t('home.noProject')} text={t('home.noProjectText')}>
          <Button link label={t('menu.joinProject')} onPress={() => router.push('/join')} />
        </Empty>
      )}
      {projects.map((project) => (
        <View key={project.id} style={styles.card} testID="account-project">
          <Text style={styles.strong}>{project.name}</Text>
          <Text style={styles.muted}>{t(ROLE[project.role])}</Text>
          <View style={{ alignItems: 'flex-start', marginLeft: -16 }}>
            <Button kind="dangerQuiet" label={t('account.leaveThisProject')} spoken={t('account.leaveName', { name: project.name })} onPress={() => setLeaving(project)} disabled={busy} />
          </View>
        </View>
      ))}
      {projects.length > 0 && <Text style={styles.muted}>{t('account.projectAlwaysKeepsAtLeast')}</Text>}

      <ConfirmSheet
        open={leaving !== null && unsent === 0}
        title={t('account.leaveTitle', { name: leaving?.name ?? '' })}
        text={t('account.leaveText')}
        yes={t('account.yesLeave')}
        no={t('account.stay')}
        onYes={() => leaving && leave(leaving.id)}
        onNo={() => setLeaving(null)}
      />
      <ConfirmSheet
        open={leaving !== null && unsent > 0}
        title={t('account.sendFirst')}
        text={t('account.sendYourWorkFirstThis')}
        yes={t('account.openSync')}
        no={t('common.cancel')}
        kind="primary"
        onYes={() => {
          setLeaving(null);
          router.navigate('/sync');
        }}
        onNo={() => setLeaving(null)}
      />
    </Screen>
  );
}
