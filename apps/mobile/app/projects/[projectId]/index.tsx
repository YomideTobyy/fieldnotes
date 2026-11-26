import { Link, Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../../src/auth/session-context';
import { useDb, useForms } from '../../../src/forms/forms-context';
import { useInterviews } from '../../../src/interviews/interviews-context';
import { listParticipants, PARTICIPANT_STATUS_TEXT, type Participant } from '../../../src/participants/participant-store';
import { useStyles } from '../../../src/ui/theme';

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
        <Pressable accessibilityRole="link" accessibilityLabel="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
          <Text style={styles.link}>{'‹ Home'}</Text>
        </Pressable>
        <Text style={styles.title} accessibilityRole="header">
          Participants
        </Text>
        {project && <Text style={styles.muted}>{project.name}</Text>}

        {!project ? (
          <Text style={styles.text}>This project is not on the phone any more.</Text>
        ) : project.participantPrefix ? (
          <Link href={{ pathname: '/projects/[projectId]/new-participant', params: { projectId: project.id } }} asChild>
            <Pressable style={styles.button} accessibilityRole="button" accessibilityLabel="Add participant">
              <Text style={styles.buttonText}>Add participant</Text>
            </Pressable>
          </Link>
        ) : (
          <View style={styles.note} testID="no-prefix">
            <Text style={styles.noteText}>
              You don't have a participant prefix in this project yet (like "TO", so your participants are TO-001,
              TO-002...). Ask your research lead to set one on the Team page, then tap "Update forms" on the home
              screen.
            </Text>
          </View>
        )}

        {participants.length === 0 ? (
          <Text style={styles.muted}>No participants on this phone yet.</Text>
        ) : (
          participants.map((p) => (
            <Link key={p.id} href={{ pathname: '/participants/[id]', params: { id: p.id } }} asChild>
              <Pressable style={styles.card} accessibilityRole="button" accessibilityLabel={p.code} testID="participant-card">
                <Text style={styles.cardTitle}>{p.code}</Text>
                <Text style={styles.muted}>
                  {`Consent ${p.consentDate} · ${p.recordingConsent ? 'may be recorded' : 'no recording'} · ${PARTICIPANT_STATUS_TEXT[p.status]}`}
                </Text>
              </Pressable>
            </Link>
          ))
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
