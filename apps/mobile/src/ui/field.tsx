import { Pressable, Text, TextInput, View, type TextInputProps } from 'react-native';
import { usePalette, useStyles } from './theme';

/**
 * A labelled text box. The label is also what screen readers (and tests) find
 * it by. It is given directly (accessibilityLabel), not by pointing at the
 * label's element id: on the web the previous screen stays in the page,
 * hidden, with the same ids, and the box would be announced with that
 * screen's label (sign-up's "Choose a password" read as sign-in's "Password").
 */
export function Field({ label, ...input }: { label: string; id?: string } & TextInputProps) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={styles.input} placeholderTextColor={palette.muted} accessibilityLabel={label} {...input} />
    </>
  );
}

export type Problem = { title: string; detail: string };

/** What went wrong, and what to do about it. */
export function ProblemBox({ problem, testID }: { problem: Problem; testID: string }) {
  const styles = useStyles();
  return (
    <View style={styles.errorBox} accessibilityRole="alert" testID={testID}>
      <Text style={styles.errorTitle} testID={`${testID}-title`}>
        {problem.title}
      </Text>
      <Text style={styles.errorText}>{problem.detail}</Text>
    </View>
  );
}

/** A tick box: the whole row can be tapped. */
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(next: boolean): void }) {
  const styles = useStyles();
  return (
    <Pressable
      style={[styles.option, checked && styles.optionSelected]}
      onPress={() => onChange(!checked)}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
    >
      <View style={styles.optionMark}>{checked && <Text style={styles.optionMarkText}>✓</Text>}</View>
      <Text style={styles.optionText}>{label}</Text>
    </Pressable>
  );
}

/** One choice of several: a row you tap. `round`: only one can be chosen. */
export function Option({ text, selected, round, onPress }: { text: string; selected: boolean; round?: boolean; onPress: () => void }) {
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
