import { memo, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { t } from '../i18n';
import type { RecordedEntry } from '../participants/recorded-interview-store';
import { Badge, Button, Icon } from '../ui/kit';
import { usePalette, useStyles } from '../ui/theme';
import { space, TAP } from '../ui/tokens';
import { clock } from '@fieldnotes/shared';

export interface QuestionActions {
  choose(key: string): void;
  tick(key: string): void;
  note(key: string, notes: string): void;
  addFollowUp(parentKey: string, prompt: string): void;
  /** Listens from this time on; null while that can't be done. */
  listenFrom: ((ms: number) => void) | null;
}

interface Props {
  entry: RecordedEntry;
  /** "1" for a guide question, null for a follow-up. */
  number: number | null;
  text: string;
  current: boolean;
  editable: boolean;
  actions: QuestionActions;
}

/** One question with its follow-ups under it. */
export function QuestionCard({ followUps, ...question }: Props & { followUps: { entry: RecordedEntry; text: string; current: boolean }[] }) {
  const styles = useStyles();
  const palette = usePalette();
  const { editable, actions, entry } = question;
  const [asked, setAsked] = useState<string | null>(null);
  const anyCurrent = question.current || followUps.some((f) => f.current);

  const add = () => {
    if (!asked?.trim()) return;
    actions.addFollowUp(entry.key, asked);
    setAsked(null);
  };

  return (
    <View style={[styles.question, editable && anyCurrent && styles.questionCurrent]} testID="question">
      <Item {...question} />
      {followUps.map((f) => (
        <View key={f.entry.key} style={styles.followUp} testID="follow-up">
          <Item entry={f.entry} text={f.text} current={f.current} number={null} editable={editable} actions={actions} />
        </View>
      ))}
      {editable &&
        (asked === null ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Button kind="quiet" icon="add" label={t('interview.addFollowUpQuestion')} spoken={t('interview.addFollowUpTo', { question: question.text })} onPress={() => setAsked('')} />
          </View>
        ) : (
          <View style={styles.followUp}>
            <TextInput
              style={styles.input}
              value={asked}
              onChangeText={setAsked}
              onSubmitEditing={add}
              placeholder={t('interview.whatDidYouAsk')}
              placeholderTextColor={palette.muted}
              accessibilityLabel={t('interview.followUpQuestion')}
              maxLength={1000}
              autoFocus
            />
            <View style={styles.row}>
              <Button grow kind="secondary" label={t('common.cancel')} onPress={() => setAsked(null)} />
              <Button grow label={t('interview.addFollowUp')} onPress={add} disabled={!asked.trim()} />
            </View>
          </View>
        ))}
    </View>
  );
}

const Item = memo(function Item({ entry, number, text, current, editable, actions }: Props) {
  const styles = useStyles();
  const palette = usePalette();
  const { done = false, startMs } = entry;
  return (
    <View style={{ gap: space.xs }} testID="question-item">
      <View style={{ flexDirection: 'row', gap: space.xs, alignItems: 'flex-start' }}>
        <Pressable
          style={[styles.iconButton, { marginLeft: -space.s }]}
          onPress={() => actions.tick(entry.key)}
          disabled={!editable}
          accessibilityRole="checkbox"
          aria-checked={done}
          aria-disabled={!editable}
          accessibilityLabel={t('interview.doneWith', { question: text })}
        >
          <Icon name={done ? 'check-circle' : 'radio-button-unchecked'} size={30} color={done ? palette.accent : palette.line} />
        </Pressable>
        <Pressable
          style={{ flex: 1, minHeight: TAP, justifyContent: 'center', paddingVertical: space.s }}
          onPress={() => actions.choose(entry.key)}
          disabled={!editable}
          accessibilityRole="button"
          aria-selected={current}
          aria-disabled={!editable}
          accessibilityLabel={t('interview.askNow', { question: text })}
        >
          <Text style={[styles.text, current && editable && { fontWeight: '700' }]} testID="question-text">
            {number === null ? text : `${number}. ${text}`}
          </Text>
        </Pressable>
      </View>
      {(startMs != null || (current && editable)) && (
        <View style={[styles.row, { minHeight: 28 }]}>
          {current && editable && <Badge tone="ok" text={t('interview.now')} />}
          {startMs != null &&
            (actions.listenFrom ? (
              <Button kind="quiet" icon="play-arrow" label={clock(startMs)} spoken={t('interview.listenFrom', { time: clock(startMs), question: text })} onPress={() => actions.listenFrom!(startMs)} testID="question-time" />
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
                <Icon name="schedule" size={16} color={palette.muted} />
                <Text style={styles.muted} testID="question-time">
                  {clock(startMs)}
                </Text>
              </View>
            ))}
        </View>
      )}
      {editable ? (
        <TextInput
          style={[styles.input, { textAlignVertical: 'top' }]}
          multiline
          value={entry.notes}
          placeholder={t('interview.notes')}
          placeholderTextColor={palette.muted}
          accessibilityLabel={t('interview.notesFor', { question: text })}
          maxLength={5000}
          onChangeText={(notes) => actions.note(entry.key, notes)}
        />
      ) : entry.notes ? (
        <Text style={styles.text}>{entry.notes}</Text>
      ) : null}
    </View>
  );
});
