import type { AnswerValue, Question } from '@fieldnotes/shared';
import { Pressable, Text, TextInput, View } from 'react-native';
import { usePalette, useStyles } from '../ui/theme';
import { numberAnswer, todayIso } from './answer-text';

// One question's answer box, by question type. Answers are stored as the
// server expects them (see packages/shared/src/answers.ts):
//   text -> string, number -> number, one choice -> choice id,
//   several choices -> list of ids, date -> "YYYY-MM-DD", yes/no -> true/false.

type Value = AnswerValue | null | undefined;

export function QuestionInput({
  question,
  value,
  onChange,
}: {
  question: Question;
  value: Value;
  onChange: (value: Value) => void;
}) {
  const styles = useStyles();
  const palette = usePalette();
  const label = question.label;

  switch (question.type) {
    case 'short_text':
    case 'long_text': {
      const long = question.type === 'long_text';
      return (
        <TextInput
          style={[styles.input, long && { minHeight: 110, textAlignVertical: 'top' }]}
          value={typeof value === 'string' ? value : ''}
          onChangeText={onChange}
          multiline={long}
          accessibilityLabel={label}
          placeholderTextColor={palette.muted}
        />
      );
    }

    case 'number':
      return (
        <TextInput
          style={styles.input}
          // A number box keeps what was typed (e.g. "2." while typing "2.5").
          value={value === null || value === undefined ? '' : String(value)}
          onChangeText={(text) => onChange(numberAnswer(text) ?? null)}
          keyboardType="numbers-and-punctuation"
          accessibilityLabel={label}
          placeholder={rangeHint(question.min, question.max)}
          placeholderTextColor={palette.muted}
        />
      );

    case 'date':
      return (
        <View style={styles.row}>
          <TextInput
            style={[styles.input, { flexGrow: 1, minWidth: 150 }]}
            value={typeof value === 'string' ? value : ''}
            onChangeText={onChange}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={palette.muted}
            keyboardType="numbers-and-punctuation"
            accessibilityLabel={label}
          />
          <Pressable
            style={[styles.secondaryButton, { marginTop: 0, paddingHorizontal: 16 }]}
            onPress={() => onChange(todayIso())}
            accessibilityRole="button"
            accessibilityLabel={`Today, for ${label}`}
          >
            <Text style={styles.secondaryButtonText}>Today</Text>
          </Pressable>
        </View>
      );

    case 'yes_no':
      return (
        <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
          {([true, false] as const).map((option) => (
            <Option
              key={String(option)}
              text={option ? 'Yes' : 'No'}
              selected={value === option}
              round
              // Tapping the chosen answer again clears it.
              onPress={() => onChange(value === option ? null : option)}
            />
          ))}
        </View>
      );

    case 'single_choice':
      return (
        <View style={{ gap: 8 }} accessibilityRole="radiogroup" accessibilityLabel={label}>
          {question.choices.map((choice) => (
            <Option
              key={choice.id}
              text={choice.label}
              selected={value === choice.id}
              round
              onPress={() => onChange(value === choice.id ? null : choice.id)}
            />
          ))}
        </View>
      );

    case 'multiple_choice': {
      const picked = Array.isArray(value) ? value : [];
      return (
        <View style={{ gap: 8 }} accessibilityLabel={label}>
          {question.choices.map((choice) => {
            const selected = picked.includes(choice.id);
            return (
              <Option
                key={choice.id}
                text={choice.label}
                selected={selected}
                onPress={() =>
                  onChange(
                    selected
                      ? picked.filter((id) => id !== choice.id)
                      : // Kept in the form's order, whatever order they were tapped in.
                        question.choices.map((c) => c.id).filter((id) => id === choice.id || picked.includes(id)),
                  )
                }
              />
            );
          })}
        </View>
      );
    }
  }
}

function rangeHint(min?: number, max?: number): string {
  if (min !== undefined && max !== undefined) return `${min} to ${max}`;
  if (min !== undefined) return `At least ${min}`;
  if (max !== undefined) return `At most ${max}`;
  return 'A number';
}

/** A tappable choice: round mark for "pick one", square for "pick any". */
function Option({ text, selected, round, onPress }: { text: string; selected: boolean; round?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <Pressable
      style={[styles.option, selected && styles.optionSelected]}
      onPress={onPress}
      accessibilityRole={round ? 'radio' : 'checkbox'}
      accessibilityState={round ? { selected } : { checked: selected }}
      accessibilityLabel={text}
    >
      <View style={[styles.optionMark, { borderRadius: round ? 11 : 4 }]}>
        {selected && <Text style={styles.optionMarkText}>{round ? '●' : '✓'}</Text>}
      </View>
      <Text style={styles.optionText}>{text}</Text>
    </Pressable>
  );
}
