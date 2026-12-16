import { Link, Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../../src/auth/session-context';
import { useDb, useForms } from '../../../src/forms/forms-context';
import { useInterviews } from '../../../src/interviews/interviews-context';
import { listParticipants, type Participant } from '../../../src/participants/participant-store';
import { missingPrefixHelp } from '../../../src/participants/prefix-help';
import { useStyles } from '../../../src/ui/theme';
import { t } from '../../../src/i18n';
import { PARTICIPANT_STATUS } from '../../../src/i18n/labels';

/** A project's participants on this phone (the ones this field worker added), and adding one. */
export default function ProjectParticipants() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const db = useDb();
  const state = useSessionState();
  const { projects } = useForms();
  // Changes after each reload (e.g. once the server's list is restored at sign-in).
  const { fieldwork } = useInterviews();
  const styles = useStyles();
  const [participants, setParticipants] = useState<Participant[]>([]);
  const project = projects.find((p) => p.id === projectId);
  const serverUrl = state.status === 'signed_in' ? state.serverUrl : null;
  const userId = state.status === 'signed_in' ? state.user.id : null;

  // Re-read when coming back here (after adding one, for example).
  useFocusEffect(
    useCallback(() => {
      if (!serverUrl || !userId) return;
      void listParticipants(db, { serverUrl, userId, projectId: String(projectId) }).then(setParticipants);
    }, [db, serverUrl, userId, projectId, fieldwork]),
  );

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="link" accessibilityLabel={t('project.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.link}>{t('project.home')}</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          {t('project.participants')}
        </Text>
        {project && <Text style={styles.muted}>{project.name}</Text>}

        {!project ? (
          <Text style={styles.text}>{t('project.thisProjectNotPhoneAny')}</Text>
        ) : project.participantPrefix ? (
          <Link href={{ pathname: '/projects/[projectId]/new-participant', params: { projectId: project.id } }} asChild>
            <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel={t('project.addParticipant')}>
              <Text style={styles.buttonText}>{t('project.addParticipant')}</Text>
            </Pressable>
          </Link>
        ) : (
          <View style={styles.note} testID="no-prefix">
            <Text style={styles.noteText}>{missingPrefixHelp(project.name, project.role)}</Text>
          </View>
        )}

        {participants.length === 0 ? (
          <Text style={styles.muted}>{t('project.noParticipantsThisPhoneYet')}</Text>
        ) : (
          participants.map((p) => (
            <Link key={p.id} href={{ pathname: '/participants/[id]', params: { id: p.id } }} asChild>
              <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={p.code} testID="participant-card">
                <Text style={styles.cardTitle}>{p.code}</Text>
                <Text style={styles.muted}>
                  {t('project.consentConsentdateValueParticipantstatustext', { consentDate: t.day(p.consentDate), value: p.recordingConsent ? t('project.mayBeRecorded') : t('project.noRecording'), participantStatusText: t(PARTICIPANT_STATUS[p.status]) })}
                </Text>
              </Pressable>
            </Link>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
