import { claudeThemeModel } from './claude-theme-model.js';
import { openAiThemeModel } from './openai-theme-model.js';
import type { ThemeModel } from './theme-model.js';

/** The AI providers theme analysis can use (AI_PROVIDER in .env). */
export const AI_PROVIDERS = {
  openai: { defaultModel: 'gpt-6-luna', keyVariable: 'OPENAI_API_KEY' },
  anthropic: { defaultModel: 'claude-opus-5-5', keyVariable: 'ANTHROPIC_API_KEY' },
} as const;
export type AiProvider = keyof typeof AI_PROVIDERS;

/** The ThemeModel for the configured provider; `model` defaults per provider. */
export function createThemeModel(provider: AiProvider, model?: string): ThemeModel & { model: string } {
  const chosen = model || AI_PROVIDERS[provider].defaultModel;
  const themeModel = provider === 'openai' ? openAiThemeModel({ model: chosen }) : claudeThemeModel({ model: chosen });
  return { ...themeModel, model: chosen };
}
