import { describe, expect, it } from 'vitest';
import { aiConfig, aiConsentStatement, aiSwitchBlock, updateProjectAiSchema } from './ai.js';
import { DEFAULT_PREFERENCES, formatDay, formatMoment, readPreferences, updatePreferencesSchema, usableTimeZone } from './preferences.js';
import { TIME_ZONES } from './time-zones.js';

describe('preferences', () => {
  const at = '2026-12-31T23:30:00.000Z';
  const style = { timeZone: 'Africa/Johannesburg', dateFormat: 'text', language: 'en' } as const;

  it("shows a moment in the person's time zone and date format", () => {
    expect(formatMoment(at, style)).toBe('1 Jan 2027, 01:30');
    expect(formatMoment(at, { ...style, timeZone: 'America/New_York', dateFormat: 'mdy' })).toBe('12/31/2026, 18:30');
    expect(formatMoment(at, { ...style, timeZone: 'UTC', dateFormat: 'dmy' })).toBe('31/12/2026, 23:30');
    expect(formatMoment(new Date(at), { ...style, timeZone: 'Asia/Kolkata', dateFormat: 'iso' })).toBe('2027-01-01, 05:00');
    // An unknown zone falls back to UTC instead of failing the page.
    expect(formatMoment(at, { ...style, timeZone: 'Mars/Olympus' })).toBe('31 Dec 2026, 23:30');
    expect(formatMoment('nonsense', style)).toBe('-');
  });

  it('a calendar date stays the same day whatever the time zone', () => {
    expect(formatDay('2026-01-05', style)).toBe('5 Jan 2026');
    expect(formatDay('2026-01-05', { dateFormat: 'mdy', language: 'en' })).toBe('01/05/2026');
    expect(formatDay('soon', style)).toBe('soon');
  });

  it('every offered time zone works', () => {
    expect(TIME_ZONES.length).toBeGreaterThan(400);
    expect(new Set(TIME_ZONES).size).toBe(TIME_ZONES.length);
    for (const zone of TIME_ZONES) expect(usableTimeZone(zone), zone).toBe(zone);
  });

  it('reads values from other versions leniently, and changes strictly', () => {
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences({ theme: 'dark', textSize: 'giant', extra: 1 })).toEqual({ ...DEFAULT_PREFERENCES, theme: 'dark' });
    expect(updatePreferencesSchema.safeParse({}).success).toBe(false);
    expect(updatePreferencesSchema.safeParse({ theme: 'dark', extra: 1 }).success).toBe(false);
    expect(updatePreferencesSchema.parse({ timeZone: null })).toEqual({ timeZone: null });
  });
});

describe('AI settings', () => {
  it('says whether a key is set, never what it is', () => {
    const config = aiConfig({ AI_PROVIDER: ' anthropic ', ANTHROPIC_API_KEY: 'sk-secret', OPENAI_API_KEY: '' });
    expect(config).toEqual({ provider: 'anthropic', providerName: 'Anthropic', model: 'claude-opus-5-5', keyConfigured: true, keyVariable: 'ANTHROPIC_API_KEY' });
    expect(JSON.stringify(config)).not.toContain('sk-secret');
    // The other service's key doesn't count.
    expect(aiConfig({ OPENAI_API_KEY: ' ', ANTHROPIC_API_KEY: 'sk' })).toMatchObject({ provider: 'openai', keyConfigured: false });
  });

  it('allows sending only when everything is on, for the confirmed service', () => {
    const config = { provider: 'openai', keyConfigured: true } as const;
    const on = { platformEnabled: true, projectProvider: 'openai' };
    expect(aiSwitchBlock(on, config)).toBeNull();
    expect(aiSwitchBlock(on, { ...config, keyConfigured: false })).toBe('no_key');
    expect(aiSwitchBlock({ ...on, platformEnabled: false }, config)).toBe('platform_off');
    expect(aiSwitchBlock({ ...on, projectProvider: null }, config)).toBe('project_off');
    expect(aiSwitchBlock(on, { ...config, provider: 'anthropic' })).toBe('provider_changed');
  });

  it('turning on needs the tick; the statement names the service', () => {
    expect(updateProjectAiSchema.safeParse({ enabled: true, provider: 'openai' }).success).toBe(false);
    expect(updateProjectAiSchema.safeParse({ enabled: true, provider: 'openai', confirmed: true }).success).toBe(true);
    expect(aiConsentStatement('OpenAI')).toContain('will be sent to OpenAI. My consent forms and ethics approval allow this.');
  });
});
