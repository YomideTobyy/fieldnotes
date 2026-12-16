import {
  DATE_FORMATS,
  formatMoment,
  LANGUAGES,
  LANGUAGE_CODES,
  TEXT_SIZES,
  THEMES,
  TIME_ZONES,
  type TextSize,
  type ThemeChoice,
  type UpdatePreferencesInput,
} from '@fieldnotes/shared';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { deviceTimeZone, styleOf, t } from '../i18n';
import type { Key } from '../i18n/translate';
import { Field, Option, ProblemBox, type Problem } from '../ui/field';
import { useStyles } from '../ui/theme';
import { usePreferencesStore } from './preferences-context';
import { usePreferences } from './use-preferences';

const THEME_LABEL: Record<ThemeChoice, Key> = {
  system: 'preferences.themeSystem',
  light: 'preferences.themeLight',
  dark: 'preferences.themeDark',
};
const TEXT_SIZE_LABEL: Record<TextSize, Key> = {
  normal: 'preferences.textNormal',
  large: 'preferences.textLarge',
  extra_large: 'preferences.textExtraLarge',
};
/** Names shown while searching; more letters narrow it down. */
const SHOWN_ZONES = 8;
const readable = (zone: string) => zone.replaceAll('_', ' ');

/** The same choices as on the dashboard's Account page. Each is saved as soon as it is tapped. */
export function PreferencesCard() {
  const store = usePreferencesStore();
  const preferences = usePreferences();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'saved' | Problem | null>(null);
  const [zones, setZones] = useState(false);
  const [search, setSearch] = useState('');
  const [now] = useState(() => new Date().toISOString());

  // They may have been changed on the dashboard.
  useEffect(() => void store.refresh(), [store]);

  async function save(changes: UpdatePreferencesInput) {
    if (busy) return;
    setBusy(true);
    const result = await store.save(changes);
    setBusy(false);
    setNote(result.ok ? 'saved' : result);
    if (result.ok) setZones(false);
  }

  const wanted = search.trim().toLowerCase();
  const matches = TIME_ZONES.filter((zone) => readable(zone).toLowerCase().includes(wanted));
  const phoneZone = t('preferences.deviceTimeZone', { zone: readable(deviceTimeZone()) });

  return (
    <View style={styles.card} testID="preferences">
      <Text style={styles.cardTitle}>{t('preferences.title')}</Text>
      <Text style={styles.muted}>{t('preferences.intro')}</Text>
      {note === 'saved' && (
        <Text style={styles.muted} accessibilityRole="alert" testID="preferences-outcome">
          {t('preferences.saved')}
        </Text>
      )}
      {note && note !== 'saved' && <ProblemBox problem={note} testID="preferences-outcome" />}

      <Text style={styles.label}>{t('preferences.language')}</Text>
      {LANGUAGE_CODES.map((language) => (
        <Option key={language} round text={LANGUAGES[language]} selected={preferences.language === language} onPress={() => void save({ language })} />
      ))}

      <Text style={styles.label}>{t('preferences.timeZone')}</Text>
      <Text style={styles.text} testID="time-zone">
        {preferences.timeZone ? readable(preferences.timeZone) : phoneZone}
      </Text>
      {zones && (
        <>
          <Option round text={phoneZone} selected={preferences.timeZone === null} onPress={() => void save({ timeZone: null })} />
          <Field label={t('preferences.searchTimeZone')} value={search} onChangeText={setSearch} autoCorrect={false} testID="time-zone-search" />
          {wanted !== '' &&
            matches
              .slice(0, SHOWN_ZONES)
              .map((zone) => (
                <Option key={zone} round text={readable(zone)} selected={preferences.timeZone === zone} onPress={() => void save({ timeZone: zone })} />
              ))}
          {wanted !== '' && matches.length === 0 && <Text style={styles.muted}>{t('preferences.noTimeZone')}</Text>}
          {wanted !== '' && matches.length > SHOWN_ZONES && <Text style={styles.muted}>{t('preferences.moreTimeZones')}</Text>}
        </>
      )}
      <Pressable style={styles.secondaryButton} onPress={() => setZones(!zones)} accessibilityRole="button" accessibilityLabel={t(zones ? 'preferences.closeTimeZones' : 'preferences.changeTimeZone')}>
        <Text style={styles.secondaryButtonText}>{t(zones ? 'preferences.closeTimeZones' : 'preferences.changeTimeZone')}</Text>
      </Pressable>

      <Text style={styles.label}>{t('preferences.dateFormat')}</Text>
      {DATE_FORMATS.map((dateFormat) => (
        <Option
          key={dateFormat}
          round
          text={formatMoment(now, styleOf({ ...preferences, dateFormat }))}
          selected={preferences.dateFormat === dateFormat}
          onPress={() => void save({ dateFormat })}
        />
      ))}

      <Text style={styles.label}>{t('preferences.theme')}</Text>
      {THEMES.map((theme) => (
        <Option key={theme} round text={t(THEME_LABEL[theme])} selected={preferences.theme === theme} onPress={() => void save({ theme })} />
      ))}

      <Text style={styles.label}>{t('preferences.textSize')}</Text>
      {TEXT_SIZES.map((textSize) => (
        <Option key={textSize} round text={t(TEXT_SIZE_LABEL[textSize])} selected={preferences.textSize === textSize} onPress={() => void save({ textSize })} />
      ))}
    </View>
  );
}
