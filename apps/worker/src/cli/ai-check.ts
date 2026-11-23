// `pnpm ai:check`: one small theme analysis of made-up answers, through the
// real AI service (AI_PROVIDER), to check that the API key and model work.
// It sends only the invented answers below - never data from the database -
// and costs one small request (a fraction of a US cent with gpt-6-luna).
import { AI_PROVIDERS, createThemeModel, type AiProvider } from '../ai/index.js';
import { ThemeModelError } from '../ai/theme-model.js';
import { loadDotEnv } from '../env.js';

const SAMPLE = {
  questionLabel: 'What is the biggest problem your household faces getting water?',
  answers: [
    'The nearest tap is 3 km away and we walk there twice a day.',
    'The water is brown after it rains, the children get sick.',
    'The tap is broken most weeks, nobody comes to fix it.',
    'We queue for an hour every morning at the tap.',
    'Water from the river is dirty but the tap is too far.',
    'The tap was broken for two weeks last month.',
  ],
};

loadDotEnv();
const provider = (process.env.AI_PROVIDER?.trim() || 'openai') as AiProvider;
if (!Object.hasOwn(AI_PROVIDERS, provider)) {
  console.error(`AI_PROVIDER must be openai or anthropic (it is "${provider}").`);
  process.exit(1);
}
const { keyVariable } = AI_PROVIDERS[provider];
if (!process.env[keyVariable]) {
  console.error(`${keyVariable} is not set. Add it to the .env file at the repository root (see .env.example).`);
  process.exit(1);
}
const themeModel = createThemeModel(provider, process.env.AI_MODEL?.trim());
const model = themeModel.model;

console.log(`Asking ${model} to group ${SAMPLE.answers.length} made-up answers...`);
try {
  const result = await themeModel.analyse(SAMPLE, new AbortController().signal);
  console.log(`\nAnswered by ${result.model} (${result.inputTokens} input / ${result.outputTokens} output tokens).`);
  console.log(`Summary: ${result.summary}\n`);
  for (const theme of result.themes) {
    console.log(`- ${theme.title} (answers ${theme.answers.join(', ')}): ${theme.description}`);
  }
  console.log('\nAI analysis works.');
} catch (error) {
  const message = error instanceof ThemeModelError ? error.message : String(error);
  console.error(`AI check failed: ${message}`);
  process.exit(1);
}
