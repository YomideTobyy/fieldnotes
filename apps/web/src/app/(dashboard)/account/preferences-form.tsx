'use client';

import {
  DATE_FORMATS,
  DEFAULT_PREFERENCES,
  formatMoment,
  LANGUAGES,
  TEXT_SIZES,
  THEMES,
  TIME_ZONES,
  type Preferences,
  type TextSize,
  type ThemeChoice,
} from '@fieldnotes/shared';
import { useState, useActionState } from 'react';
import { useT } from '../../../i18n/client';
import type { Key } from '../../../i18n/translate';
import { savePreferencesAction, type AccountFormState } from './actions';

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

/** The same choices as the app's Account screen: both read and write the account's own copy. */
export function PreferencesForm({ preferences, deviceTimeZone, now }: { preferences: Preferences; deviceTimeZone: string; now: string }) {
  const t = useT();
  const [state, action, pending] = useActionState<AccountFormState, FormData>(savePreferencesAction, null);
  const [chosen, setChosen] = useState<Preferences>({ ...DEFAULT_PREFERENCES, ...preferences });
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => setChosen((current) => ({ ...current, [key]: value }));

  return (
    <form action={action} className="card narrow" aria-labelledby="preferences-heading">
      <h3 id="preferences-heading">{t('preferences.title')}</h3>
      <p className="muted">{t('preferences.intro')}</p>
      {state && (
        <p className={`notice ${state.ok ? 'info' : 'error'}`} role={state.ok ? 'status' : 'alert'} data-testid="preferences-outcome">
          {state.message}
        </p>
      )}

      <label htmlFor="language">{t('preferences.language')}</label>
      <select id="language" name="language" value={chosen.language} onChange={(e) => set('language', e.target.value as Preferences['language'])}>
        {Object.entries(LANGUAGES).map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>

      <label htmlFor="time-zone">{t('preferences.timeZone')}</label>
      <select id="time-zone" name="timeZone" value={chosen.timeZone ?? ''} onChange={(e) => set('timeZone', e.target.value || null)}>
        <option value="">{t('preferences.deviceTimeZone', { zone: deviceTimeZone })}</option>
        {TIME_ZONES.map((zone) => (
          <option key={zone} value={zone}>
            {zone.replaceAll('_', ' ')}
          </option>
        ))}
      </select>

      <label htmlFor="date-format">{t('preferences.dateFormat')}</label>
      <select id="date-format" name="dateFormat" value={chosen.dateFormat} onChange={(e) => set('dateFormat', e.target.value as Preferences['dateFormat'])}>
        {DATE_FORMATS.map((dateFormat) => (
          <option key={dateFormat} value={dateFormat}>
            {formatMoment(now, { dateFormat, language: chosen.language, timeZone: chosen.timeZone ?? deviceTimeZone })}
          </option>
        ))}
      </select>

      <label htmlFor="theme">{t('preferences.theme')}</label>
      <select id="theme" name="theme" value={chosen.theme} onChange={(e) => set('theme', e.target.value as ThemeChoice)}>
        {THEMES.map((theme) => (
          <option key={theme} value={theme}>
            {t(THEME_LABEL[theme])}
          </option>
        ))}
      </select>

      <label htmlFor="text-size">{t('preferences.textSize')}</label>
      <select id="text-size" name="textSize" value={chosen.textSize} onChange={(e) => set('textSize', e.target.value as TextSize)}>
        {TEXT_SIZES.map((size) => (
          <option key={size} value={size}>
            {t(TEXT_SIZE_LABEL[size])}
          </option>
        ))}
      </select>

      <button className="button" type="submit" disabled={pending}>
        {pending ? t('preferences.saving') : t('preferences.save')}
      </button>
    </form>
  );
}
