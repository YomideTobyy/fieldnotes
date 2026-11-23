// `pnpm ai:check`: one small theme analysis of made-up answers, through the
// real AI service, to check that ANTHROPIC_API_KEY (and the model) work.
// It sends only the invented answers below - never data from the database -
// and costs one small request (a few US cents at most).
import { claudeThemeModel, ThemeModelError } from '../ai/theme-model.js';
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
const model = process.env.AI_MODEL?.trim() || 'claude-opus-5-5';
if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set. Add it to the .env file at the repository root (see .env.example).');
  process.exit(1);
}

console.log(`Asking ${model} to group ${SAMPLE.answers.length} made-up answers...`);
try {
  const result = await claudeThemeModel({ model }).analyse(SAMPLE, new AbortController().signal);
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
