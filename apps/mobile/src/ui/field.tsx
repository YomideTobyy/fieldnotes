import { Pressable, Text, TextInput, View, type TextInputProps } from 'react-native';
import { Banner, Icon } from './kit';
import { usePalette, useStyles } from './theme';
import { space } from './tokens';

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
    <View style={{ gap: space.xs }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={styles.input} placeholderTextColor={palette.muted} accessibilityLabel={label} {...input} />
    </View>
  );
}

export type Problem = { title: string; detail: string };

/** What went wrong, and what to do about it. */
export function ProblemBox({ problem, testID }: { problem: Problem; testID: string }) {
  return <Banner tone="danger" title={problem.title} text={problem.detail} testID={testID} />;
}

/** A tick box: the whole row can be tapped. */
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange(next: boolean): void }) {
  return <Choice text={label} selected={checked} onPress={() => onChange(!checked)} />;
}

/** One choice of several: a row you tap. `round`: only one can be chosen. */
export function Option({ text, selected, round, onPress }: { text: string; selected: boolean; round?: boolean; onPress: () => void }) {
  return <Choice text={text} selected={selected} round={round} onPress={onPress} />;
}

function Choice({ text, selected, round, onPress }: { text: string; selected: boolean; round?: boolean; onPress: () => void }) {
  const styles = useStyles();
  const palette = usePalette();
  return (
    <Pressable
      style={[styles.option, selected && styles.optionSelected]}
      onPress={onPress}
      accessibilityRole={round ? 'radio' : 'checkbox'}
      aria-checked={selected}
      accessibilityLabel={text}
    >
      <View style={[styles.optionMark, { borderRadius: round ? 12 : 4 }, selected && !round && { backgroundColor: palette.accent }]}>
        {selected &&
          (round ? <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: palette.accent }} /> : <Icon name="check" size={18} color={palette.accentText} />)}
      </View>
      <Text style={styles.optionText}>{text}</Text>
    </Pressable>
  );
}
