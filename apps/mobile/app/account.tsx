import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { changePassword, leaveProject, signedOutText, signOutOthers } from '../src/auth/account';
import { useSession, useSessionState } from '../src/auth/session-context';
import { useForms } from '../src/forms/forms-context';
import { useInterviews } from '../src/interviews/interviews-context';
import { EmailChangeCard } from '../src/auth/email-change-card';
import { PreferencesCard } from '../src/preferences/preferences-card';
import { Field, ProblemBox, type Problem } from '../src/ui/field';
import { useStyles } from '../src/ui/theme';
import { t } from '../src/i18n';
import { ROLE } from '../src/i18n/labels';

type Note = { kind: 'done'; text: string } | { kind: 'problem'; problem: Problem } | null;

/**
 * Your account (Phase 9): your preferences, your name, email address and
 * password, signing out other devices, and leaving a project. Each needs a connection.
 */
export default function Account() {
  const session = useSession();
  const state = useSessionState();
  const { projects, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();

  const [name, setName] = useState(state.status === 'signed_in' ? state.user.name : '');
  const [nameNote, setNameNote] = useState<Note>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [passwordNote, setPasswordNote] = useState<Note>(null);
  const [devicesNote, setDevicesNote] = useState<Note>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [leaveNote, setLeaveNote] = useState<Note>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;

  const fieldwork = interviews.fieldwork;
  const unsent =
    interviews.drafts.length +
    interviews.rejected.length +
    interviews.queued +
    fieldwork.participantsWaiting +
    fieldwork.inProgress +
    fieldwork.waiting +
    fieldwork.audioWaiting;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  async function run<T>(work: () => Promise<T>) {
    setBusy(true);
    try {
      return await work();
    } finally {
      setBusy(false);
    }
  }

  const saveName = () =>
    run(async () => {
      const result = await session.rename(name);
      setNameNote(result.ok ? { kind: 'done', text: t('account.saved') } : { kind: 'problem', problem: result });
    });

  const savePassword = () =>
    run(async () => {
      const result = await changePassword(session, { currentPassword: current, newPassword: next, repeatPassword: repeat });
      if (result.ok) {
        setCurrent('');
        setNext('');
        setRepeat('');
        setPasswordNote({ kind: 'done', text: t('account.passwordChangedSignedoutThisPhone', { signedOut: signedOutText(result.value.signedOut) }) });
      } else {
        setPasswordNote({ kind: 'problem', problem: result });
      }
    });

  const endOthers = () =>
    run(async () => {
      const result = await signOutOthers(session);
      setDevicesNote(result.ok ? { kind: 'done', text: signedOutText(result.value.signedOut) } : { kind: 'problem', problem: result });
    });

  const leave = (projectId: string) =>
    run(async () => {
      const result = await leaveProject(session, projectId);
      setLeaving(null);
      if (result.ok) {
        setLeaveNote({ kind: 'done', text: t('account.youLeftProject') });
        await update(); // the project and its forms go from this phone
      } else {
        setLeaveNote({ kind: 'problem', problem: result });
      }
    });

  function Outcome({ note, testID }: { note: Note; testID: string }) {
    if (!note) return null;
    if (note.kind === 'problem') return <ProblemBox problem={note.problem} testID={testID} />;
    return (
      <Text style={styles.muted} accessibilityRole="alert" testID={testID}>
        {note.text}
      </Text>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Pressable onPress={back} accessibilityRole="button" accessibilityLabel={t('account.back')}>
            <Text style={styles.link}>{t('account.back2')}</Text>
          </Pressable>
          <Text style={styles.title} accessibilityRole="header">
            {t('account.yourAccount')}
          </Text>
          <Text style={styles.muted}>{state.status === 'signed_in' ? state.user.email : ''}</Text>

          <PreferencesCard />

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('account.yourName')}</Text>
            <Field label={t('account.name')} value={name} onChangeText={setName} autoComplete="name" maxLength={100} testID="account-name" />
            <Outcome note={nameNote} testID="name-outcome" />
            <Pressable style={styles.button} onPress={() => void saveName()} disabled={busy} accessibilityRole="button" accessibilityLabel={t('account.saveName')}>
              <Text style={styles.buttonText}>{t('account.saveName')}</Text>
            </Pressable>
          </View>

          <EmailChangeCard />

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('account.changeYourPassword')}</Text>
            <Text style={styles.muted}>{t('account.atLeast8CharactersYour')}</Text>
            <Field label={t('account.currentPassword')} value={current} onChangeText={setCurrent} secureTextEntry autoComplete="current-password" testID="current-password" />
            <Field label={t('account.newPassword')} value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" testID="new-password" />
            <Field label={t('account.newPasswordAgain')} value={repeat} onChangeText={setRepeat} secureTextEntry autoComplete="new-password" testID="repeat-password" />
            <Outcome note={passwordNote} testID="password-outcome" />
            <Pressable style={styles.button} onPress={() => void savePassword()} disabled={busy} accessibilityRole="button" accessibilityLabel={t('account.changePassword')}>
              <Text style={styles.buttonText}>{t('account.changePassword')}</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('account.otherDevices')}</Text>
            <Text style={styles.muted}>
              {t('account.endsEverySignYoursExcept')}
            </Text>
            <Outcome note={devicesNote} testID="devices-outcome" />
            <Pressable style={styles.secondaryButton} onPress={() => void endOthers()} disabled={busy} accessibilityRole="button" accessibilityLabel={t('account.signOutAllOtherDevices')}>
              <Text style={styles.secondaryButtonText}>{t('account.signOutAllOtherDevices')}</Text>
            </Pressable>
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>{t('account.yourProjects')}</Text>
            <Outcome note={leaveNote} testID="leave-outcome" />
            {projects.length === 0 && <Text style={styles.muted}>{t('account.youNotAnyProject')}</Text>}
            {projects.map((project) => (
              <View key={project.id} style={{ gap: 6 }} testID="account-project">
                <Text style={styles.text}>{`${project.name} · ${t(ROLE[project.role])}`}</Text>
                {leaving === project.id ? (
                  unsent > 0 ? (
                    <View style={styles.note}>
                      <Text style={styles.noteText}>
                        {t('account.sendYourWorkFirstThis')}
                      </Text>
                      <Pressable style={styles.secondaryButton} onPress={() => setLeaving(null)} accessibilityRole="button" accessibilityLabel={t('account.cancel')}>
                        <Text style={styles.secondaryButtonText}>{t('account.cancel')}</Text>
                      </Pressable>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Pressable style={[styles.button, { flexGrow: 1 }]} onPress={() => void leave(project.id)} disabled={busy} accessibilityRole="button" accessibilityLabel={t('account.yesLeaveName', { name: project.name })}>
                        <Text style={styles.buttonText}>{t('account.yesLeave')}</Text>
                      </Pressable>
                      <Pressable style={[styles.secondaryButton, { flexGrow: 1 }]} onPress={() => setLeaving(null)} accessibilityRole="button" accessibilityLabel={t('account.stay')}>
                        <Text style={styles.secondaryButtonText}>{t('account.stay')}</Text>
                      </Pressable>
                    </View>
                  )
                ) : (
                  <Pressable style={styles.secondaryButton} onPress={() => setLeaving(project.id)} accessibilityRole="button" accessibilityLabel={t('account.leaveName', { name: project.name })}>
                    <Text style={styles.secondaryButtonText}>{t('account.leaveThisProject')}</Text>
                  </Pressable>
                )}
              </View>
            ))}
            <Text style={styles.muted}>
              {t('account.projectAlwaysKeepsAtLeast')}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
