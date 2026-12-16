import { AI_PROVIDERS, type AiProvider } from '@fieldnotes/shared';
import { claudeThemeModel } from './claude-theme-model.js';
import { openAiThemeModel } from './openai-theme-model.js';
import type { ThemeModel } from './theme-model.js';

// The providers (names, default models, key settings) are in packages/shared/src/ai.ts.
export { AI_PROVIDERS, type AiProvider };

/** The ThemeModel for the configured provider; `model` defaults per provider. */
export function createThemeModel(provider: AiProvider, model?: string): ThemeModel & { model: string } {
  const chosen = model || AI_PROVIDERS[provider].defaultModel;
  const themeModel = provider === 'openai' ? openAiThemeModel({ model: chosen }) : claudeThemeModel({ model: chosen });
  return { ...themeModel, model: chosen };
}
