import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { useForms } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { ROLE } from '../../src/i18n/labels';
import { useInterviews } from '../../src/interviews/interviews-context';
import { workOn } from '../../src/interviews/work';
import { Banner, Button, Empty, Icon, LoadingScreen, Screen, type IconName } from '../../src/ui/kit';
import { MenuButton } from '../../src/ui/menu';
import { usePalette, useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';

/** Home: is my work safe, and where do I go on? Nothing else. */
export default function Home() {
  const state = useSessionState();
  const { projects, syncedAt, status, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  if (state.status !== 'signed_in') return <LoadingScreen />;

  const refresh = () => void Promise.all([update(), interviews.sendNow()]);
  const [interrupted] = interviews.fieldwork.interrupted;

  return (
    <Screen inTabs title={t('home.hello', { name: state.user.name })} right={<MenuButton />} onRefresh={refresh}>
      {interrupted && (
        <Banner
          tone="danger"
          icon="mic"
          title={t('home.cutOff')}
          text={t('home.cutOffText', { participant: interrupted.participantCode ?? '', guide: interrupted.guideTitle })}
          testID="interrupted-recording"
        >
          <View style={{ marginTop: space.s }}>
            <Button label={t('home.recover')} onPress={() => router.push({ pathname: '/recorded/[id]', params: { id: interrupted.id } })} />
          </View>
        </Banner>
      )}
      <SyncCard />

      {projects.length === 0 &&
        (status.kind === 'updating' ? (
          <Text style={[styles.muted, { textAlign: 'center' }]}>{t('home.findingProjects')}</Text>
        ) : !syncedAt && (status.kind === 'offline' || status.kind === 'error') ? (
          <Empty icon="cloud-off" title={t('home.notConnected')} text={t('home.notConnectedText')} testID="no-connection">
            <Button label={t('common.tryAgain')} onPress={refresh} />
          </Empty>
        ) : (
          <Empty icon="group-add" title={t('home.noProject')} text={t('home.noProjectText')} testID="no-projects">
            <Button link label={t('menu.joinProject')} onPress={() => router.push('/join')} />
          </Empty>
        ))}

      {/* With a participant prefix, work is done with a participant (consent
          first). Without one, surveys are filled in on their own. */}
      {projects.map((project) => (
        <View key={project.id} style={[styles.card, { gap: space.m }]} testID="project-card">
          <View>
            <Text style={[styles.sectionTitle, { marginTop: 0 }]} accessibilityRole="header" testID="project-heading">
              {project.name}
            </Text>
            <Text style={styles.muted}>{t(ROLE[project.role])}</Text>
          </View>
          {project.participantPrefix ? (
            <Button
              link
              icon="people"
              label={t('tabs.participants')}
              spoken={t('home.participantsIn', { name: project.name })}
              onPress={() => router.navigate({ pathname: '/participants', params: { projectId: project.id } })}
            />
          ) : (
            <Button
              link
              icon="assignment"
              label={t('surveys.title')}
              spoken={t('home.surveysIn', { name: project.name })}
              onPress={() => router.push({ pathname: '/projects/[projectId]/surveys', params: { projectId: project.id } })}
            />
          )}
        </View>
      ))}
    </Screen>
  );
}

/** Is everything sent? One line, and one more if there is something to say. Opens the Sync tab. */
function SyncCard() {
  const interviews = useInterviews();
  const styles = useStyles();
  const palette = usePalette();
  const { waiting, unfinished, attention } = workOn(interviews, interviews.fieldwork);
  const { sendStatus, lastFinished } = interviews;
  const offline = sendStatus.kind === 'offline';

  let icon: IconName = 'cloud-done';
  let headline = t('sync.allSent');
  if (attention > 0) {
    icon = 'error-outline';
    headline = t('sync.needAttention', { count: attention });
  } else if (waiting > 0) {
    icon = offline ? 'cloud-off' : 'cloud-upload';
    headline = t('sync.waiting', { count: waiting });
  }
  const detail = [
    lastFinished ? t('home.justSaved', { title: lastFinished }) : null,
    waiting > 0 && offline ? t('sync.safeOffline') : null,
    unfinished > 0 ? t('sync.unfinished', { count: unfinished }) : null,
  ].filter((line) => line !== null);
  const ink = attention > 0 ? palette.danger : palette.text;

  return (
    <Pressable
      style={({ pressed }) => [styles.card, { flexDirection: 'row', alignItems: 'center', gap: space.m }, pressed && { backgroundColor: palette.accentSoft }]}
      onPress={() => router.navigate('/sync')}
      accessibilityRole="link"
      accessibilityLabel={[headline, ...detail].join('. ')}
      testID="sync-card"
    >
      <Icon name={icon} size={28} color={attention > 0 ? palette.danger : palette.accent} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.strong, { color: ink }]} testID="sync-headline">
          {headline}
        </Text>
        {detail.map((line) => (
          <Text key={line} style={styles.muted}>
            {line}
          </Text>
        ))}
      </View>
      <Icon name="chevron-right" color={palette.muted} />
    </Pressable>
  );
}
