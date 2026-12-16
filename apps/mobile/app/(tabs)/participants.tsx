import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { useDb, useForms } from '../../src/forms/forms-context';
import { t } from '../../src/i18n';
import { PARTICIPANT_STATUS } from '../../src/i18n/labels';
import { useInterviews } from '../../src/interviews/interviews-context';
import { listParticipants, type Participant } from '../../src/participants/participant-store';
import { missingPrefixHelp } from '../../src/participants/prefix-help';
import { Badge, Button, Empty, InfoSheet, List, ListRow, LoadingScreen, Screen } from '../../src/ui/kit';
import { MenuButton } from '../../src/ui/menu';
import { usePalette, useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';

/** A project's participants on this phone (the ones this field worker added), and adding one. */
export default function Participants() {
  const { projectId } = useLocalSearchParams<{ projectId?: string }>();
  const db = useDb();
  const state = useSessionState();
  const { projects } = useForms();
  // Changes after each reload (e.g. once the server's list is restored at sign-in).
  const { fieldwork } = useInterviews();
  const [read, setRead] = useState<{ projectId: string; participants: Participant[] } | null>(null);
  const [help, setHelp] = useState(false);
  const project = projects.find((p) => p.id === projectId) ?? projects[0];
  const serverUrl = state.status === 'signed_in' ? state.serverUrl : null;
  const userId = state.status === 'signed_in' ? state.user.id : null;
  const chosen = project?.id;

  // Re-read when coming back here (after adding one, for example).
  useFocusEffect(
    useCallback(() => {
      if (!serverUrl || !userId || !chosen) return;
      void listParticipants(db, { serverUrl, userId, projectId: chosen }).then((participants) => setRead({ projectId: chosen, participants }));
    }, [db, serverUrl, userId, chosen, fieldwork]),
  );

  if (!project) {
    return (
      <Screen inTabs title={t('tabs.participants')} right={<MenuButton />}>
        <Empty icon="group-add" title={t('home.noProject')} text={t('home.noProjectText')}>
          <Button link label={t('menu.joinProject')} onPress={() => router.push('/join')} />
        </Empty>
      </Screen>
    );
  }
  if (!read) return <LoadingScreen title={t('tabs.participants')} />;
  const participants = read.projectId === project.id ? read.participants : [];
  const { participantPrefix } = project;

  return (
    <Screen
      inTabs
      title={t('tabs.participants')}
      subtitle={projects.length === 1 ? project.name : null}
      right={<MenuButton />}
      footer={
        participantPrefix ? (
          <Button
            link
            icon="add"
            label={t('participants.add')}
            onPress={() => router.push({ pathname: '/projects/[projectId]/new-participant', params: { projectId: project.id } })}
          />
        ) : undefined
      }
    >
      {projects.length > 1 && <ProjectChips projects={projects} chosen={project.id} />}

      {!participantPrefix ? (
        <Empty icon="people" title={t('participants.noPrefix')} text={t(project.role === 'OWNER' ? 'participants.noPrefixLead' : 'participants.noPrefixWorker')} testID="no-prefix">
          <Button kind="secondary" icon="info-outline" label={t('participants.howItWorks')} onPress={() => setHelp(true)} />
          <InfoSheet open={help} onClose={() => setHelp(false)} title={t('participants.howItWorks')} text={missingPrefixHelp(project.name, project.role)} testID="prefix-help" />
        </Empty>
      ) : (
        participants.length === 0 && (
          <Empty icon="people" title={t('participants.none')} text={t('participants.noneText', { code: `${participantPrefix}-001` })} testID="no-participants" />
        )
      )}

      {participants.length > 0 && (
        <List>
          {participants.map((p, index) => (
            <ListRow
              key={p.id}
              link
              first={index === 0}
              icon="person"
              title={p.code}
              detail={t('participants.consent', { date: t.day(p.consentDate), recording: t(p.recordingConsent ? 'participants.mayRecord' : 'participants.noRecording') })}
              badge={p.status === 'sent' ? undefined : <Badge tone={p.status === 'rejected' ? 'danger' : 'info'} text={t(PARTICIPANT_STATUS[p.status])} />}
              onPress={() => router.push({ pathname: '/participants/[id]', params: { id: p.id } })}
              testID="participant-card"
            />
          ))}
        </List>
      )}
    </Screen>
  );
}

function ProjectChips({ projects, chosen }: { projects: { id: string; name: string }[]; chosen: string }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: space.s }}
      style={{ flexGrow: 0 }}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('participants.chooseProject')}
    >
      {projects.map((p) => {
        const selected = p.id === chosen;
        return (
          <Pressable
            key={p.id}
            style={[styles.option, { borderRadius: 24, maxWidth: 260 }, selected && { backgroundColor: palette.accent, borderColor: palette.accent }]}
            onPress={() => router.setParams({ projectId: p.id })}
            accessibilityRole="radio"
            aria-checked={selected}
            accessibilityLabel={p.name}
          >
            <Text style={[styles.optionText, { fontWeight: '600' }, selected && { color: palette.accentText }]} numberOfLines={1}>
              {p.name}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
