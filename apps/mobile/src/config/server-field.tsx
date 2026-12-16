import { useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '../i18n';
import { Field } from '../ui/field';
import { Button } from '../ui/kit';
import { useStyles } from '../ui/theme';

/**
 * Which server to use. An app built for a server already knows it, so then
 * it is one small line; tap "Change" to type another.
 */
export function ServerField({ value, onChange }: { value: string; onChange(next: string): void }) {
  const styles = useStyles();
  const [open, setOpen] = useState(value === '');
  if (!open) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={[styles.muted, { flex: 1 }]} numberOfLines={1} testID="server">
          {t('signIn.server', { server: value.replace(/^https?:\/\//, '') })}
        </Text>
        <Button kind="quiet" label={t('signIn.change')} spoken={t('signIn.changeServer')} onPress={() => setOpen(true)} />
      </View>
    );
  }
  return (
    <Field
      label={t('signIn.serverAddress')}
      value={value}
      onChangeText={onChange}
      placeholder={t('signIn.eG1921681')}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="url"
    />
  );
}
