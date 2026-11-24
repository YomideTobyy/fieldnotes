import type { Question } from '@fieldnotes/shared';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSessionState } from '../../src/auth/session-context';
import { getVersion, type LocalFormVersion } from '../../src/forms/form-store';
import { useDb } from '../../src/forms/forms-context';
import { usePalette, useStyles } from '../../src/ui/theme';

const TYPE_LABELS: Record<Question['type'], string> = {
  short_text: 'Short text',
  long_text: 'Long text',
  number: 'Number',
  single_choice: 'One choice',
  multiple_choice: 'Several choices',
  date: 'Date',
  yes_no: 'Yes / no',
};

/** One form, read from the phone (works offline): its questions. Filling it in comes in the next step. */
export default function FormScreen() {
  const { versionId } = useLocalSearchParams<{ versionId: string }>();
  const db = useDb();
  const state = useSessionState();
  const styles = useStyles();
  const palette = usePalette();
  const [form, setForm] = useState<LocalFormVersion | null | undefined>(undefined);

  useEffect(() => {
    void getVersion(db, String(versionId)).then(setForm);
  }, [db, versionId]);

  if (state.status === 'signed_out') return <Redirect href="/sign-in" />;
  if (form === undefined) {
    return (
      <View style={[styles.screen, { justifyContent: 'center' }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Back to the existing forms screen (not a new copy of it on top). */}
        <Pressable
          accessibilityRole="link"
          accessibilityLabel="Back to forms"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        >
          <Text style={styles.link}>{'‹ Forms'}</Text>
        </Pressable>
        {form === null ? (
          <Text style={styles.text}>This form is not on the phone any more. Go back and update the forms.</Text>
        ) : (
          <>
            <Text style={styles.title} accessibilityRole="header">
              {form.title}
            </Text>
            <Text style={styles.muted}>{`Version ${form.version} · saved on this phone, works offline`}</Text>
            {(form.definition.questions as Question[]).map((q, index) => (
              <View key={q.id} style={styles.card} testID="question-preview">
                <Text style={styles.cardTitle}>{`${index + 1}. ${q.label}`}</Text>
                <Text style={styles.muted}>{`${TYPE_LABELS[q.type]}${q.required ? ' · required' : ''}`}</Text>
              </View>
            ))}
            <Text style={styles.muted}>Filling in interviews comes in the next step.</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
