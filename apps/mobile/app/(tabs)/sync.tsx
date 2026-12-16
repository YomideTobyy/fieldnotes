import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { useSessionState } from '../../src/auth/session-context';
import { useDb, useForms } from '../../src/forms/forms-context';
import { formsText } from '../../src/forms/forms-text';
import { t } from '../../src/i18n';
import { KEEP_SENT_DAYS, type Interview } from '../../src/interviews/interview-store';
import { useInterviews, type SendStatus } from '../../src/interviews/interviews-context';
import { workOn } from '../../src/interviews/work';
import { openInterviews } from '../../src/participants/recorded-interview-store';
import { Banner, Button, Icon, List, ListRow, Screen, type IconName } from '../../src/ui/kit';
import { MenuButton } from '../../src/ui/menu';
import { usePalette, useStyles } from '../../src/ui/theme';
import { space } from '../../src/ui/tokens';

type OpenInterview = Awaited<ReturnType<typeof openInterviews>>[number];

function sendDetail(waiting: number, status: SendStatus): string {
  if (waiting === 0) return status.kind === 'done' && status.sent > 0 ? t('sync.sentJustNow', { count: status.sent }) : t('sync.nothingWaiting');
  switch (status.kind) {
    case 'sending':
      return t('sync.sending');
    case 'offline':
      return t('sync.safeOffline');
    case 'error':
      return t('sync.couldNotSend', { message: status.message });
    default:
      return t('sync.sendsByItself');
  }
}

/** Everything on its way: what waits, what needs fixing, what is not finished, and the forms. */
export default function Sync() {
  const db = useDb();
  const state = useSessionState();
  const { status: formsStatus, syncedAt, update } = useForms();
  const interviews = useInterviews();
  const styles = useStyles();
  const palette = usePalette();
  const { fieldwork, sendStatus, drafts, rejected } = interviews;
  const { waiting, attention } = workOn(interviews, fieldwork);
  const userId = state.status === 'signed_in' ? state.user.id : null;
  const [open, setOpen] = useState<OpenInterview[]>([]);

  // Read again when the counts change.
  useFocusEffect(
    useCallback(() => {
      if (userId) void openInterviews(db, userId).then(setOpen);
    }, [db, userId, fieldwork]),
  );

  const kinds: { icon: IconName; count: number; text: string }[] = [
    { icon: 'people', count: fieldwork.participantsWaiting, text: t('labels.participants', { count: fieldwork.participantsWaiting }) },
    { icon: 'assignment', count: interviews.queued, text: t('labels.surveys', { count: interviews.queued }) },
    { icon: 'mic', count: fieldwork.waiting, text: t('labels.interviews', { count: fieldwork.waiting }) },
    { icon: 'audiotrack', count: fieldwork.audioWaiting, text: t('labels.recordings', { count: fieldwork.audioWaiting }) },
  ];

  return (
    <Screen inTabs title={t('tabs.sync')} right={<MenuButton />} onRefresh={() => void Promise.all([interviews.sendAgain(), update()])}>
      <View style={[styles.card, { gap: space.m }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }}>
          <Icon
            name={waiting > 0 ? (sendStatus.kind === 'offline' ? 'cloud-off' : 'cloud-upload') : attention > 0 ? 'error-outline' : 'cloud-done'}
            size={32}
            color={waiting === 0 && attention > 0 ? palette.danger : palette.accent}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { marginTop: 0 }]} accessibilityRole="header" accessibilityLiveRegion="polite" testID="send-status">
              {waiting > 0 ? t('sync.waiting', { count: waiting }) : attention > 0 ? t('sync.needAttention', { count: attention }) : t('sync.allSent')}
            </Text>
            <Text style={styles.muted} testID="send-detail">
              {waiting === 0 && attention > 0 ? t('sync.seeBelow') : sendDetail(waiting, sendStatus)}
            </Text>
          </View>
        </View>
        {kinds
          .filter((kind) => kind.count > 0)
          .map(({ icon, text }) => (
            <View key={icon} style={{ flexDirection: 'row', alignItems: 'center', gap: space.m }} testID="waiting-kind">
              <Icon name={icon} color={palette.muted} />
              <Text style={styles.text}>{text}</Text>
            </View>
          ))}
        {(waiting > 0 || fieldwork.audioFailed > 0) && (
          <Button icon="sync" label={t('sync.sendNow')} onPress={() => void interviews.sendAgain()} busy={sendStatus.kind === 'sending'} />
        )}
        {interviews.sent > 0 && (
          <Text style={styles.muted} testID="sent-count">
            {t('sync.sentLately', { days: KEEP_SENT_DAYS, count: interviews.sent })}
          </Text>
        )}
      </View>

      {attention > 0 && (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('sync.needsFixing')}
          </Text>
          {fieldwork.audioFailed > 0 && (
            <Banner tone="danger" title={t('sync.audioFailed', { count: fieldwork.audioFailed })} text={t('sync.audioFailedText')} testID="audio-failed" />
          )}
          {fieldwork.rejected > 0 && <Banner tone="danger" title={t('sync.interviewsRefused', { count: fieldwork.rejected })} text={t('sync.interviewsRefusedText')} />}
          <Surveys items={rejected} testID="rejected-interview" />
        </>
      )}

      {(drafts.length > 0 || open.length > 0) && (
        <>
          <Text style={styles.sectionTitle} accessibilityRole="header">
            {t('sync.notFinished')}
          </Text>
          {open.length > 0 && (
            <List>
              {open.map((i, index) => (
                <ListRow
                  key={i.id}
                  link
                  first={index === 0}
                  icon="mic"
                  title={i.guideTitle}
                  detail={[i.participantCode, t.when(i.startedAt)].filter(Boolean).join(' · ')}
                  onPress={() => router.push({ pathname: '/recorded/[id]', params: { id: i.id } })}
                  testID="open-interview"
                />
              ))}
            </List>
          )}
          <Surveys items={drafts} testID="draft-interview" />
        </>
      )}

      {interviews.otherAccounts > 0 && <Banner tone="info" text={t('sync.otherAccounts', { count: interviews.otherAccounts })} />}

      <Text style={styles.sectionTitle} accessibilityRole="header">
        {t('sync.forms')}
      </Text>
      <View style={[styles.card, { gap: space.m }]}>
        <Text style={styles.text} testID="forms-status">
          {formsText(formsStatus, syncedAt)}
        </Text>
        <Button kind="secondary" icon="refresh" label={t('menu.updateForms')} onPress={() => void update()} busy={formsStatus.kind === 'updating'} />
      </View>
    </Screen>
  );
}

function Surveys({ items, testID }: { items: Interview[]; testID: string }) {
  if (items.length === 0) return null;
  const answered = (item: Interview) => Object.values(item.answers).filter((v) => v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)).length;
  return (
    <List>
      {items.map((item, index) => (
        <ListRow
          key={item.id}
          link
          first={index === 0}
          icon="assignment"
          title={item.formTitle}
          detail={t('sync.answersChanged', { answers: t('labels.answers', { count: answered(item) }), when: t.when(item.updatedAt) })}
          onPress={() => router.push({ pathname: '/interviews/[id]', params: { id: item.id } })}
          testID={testID}
        />
      ))}
    </List>
  );
}
