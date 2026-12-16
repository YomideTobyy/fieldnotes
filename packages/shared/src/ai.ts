import { z } from 'zod';

// The AI switches (Phase 10). Nothing is sent to an AI service unless ALL of
// these hold, checked by the API when an analysis is asked for and again by
// the worker just before it sends anything:
//
//   1. a key for the chosen service is set on the server;
//   2. the platform owner turned AI themes on for the server;
//   3. a research lead turned them on for the project, confirming that this
//      service may receive the project's answers;
//   4. (API only) the project is within its daily limit.

/** The AI services theme analysis can use (AI_PROVIDER in .env). */
export const AI_PROVIDERS = {
  openai: { name: 'OpenAI', defaultModel: 'gpt-6-luna', keyVariable: 'OPENAI_API_KEY' },
  anthropic: { name: 'Anthropic', defaultModel: 'claude-opus-5-5', keyVariable: 'ANTHROPIC_API_KEY' },
} as const;
export type AiProvider = keyof typeof AI_PROVIDERS;
export const aiProviderSchema = z.enum(['openai', 'anthropic'], { error: 'Must be openai or anthropic' });

export interface AiConfig {
  provider: AiProvider;
  providerName: string;
  model: string;
  /** Whether a key is set. The key itself is never part of this. */
  keyConfigured: boolean;
  /** The NAME of the setting that holds the key (never its value). */
  keyVariable: string;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/**
 * Which AI service this server is set up for. Says whether a key exists, never
 * what it is. In production the API container doesn't even get the key: only
 * a stand-in saying that one is set (docker-compose.prod.yml).
 */
export function aiConfig(env: Record<string, unknown>): AiConfig {
  const provider = aiProviderSchema.catch('openai').parse(text(env.AI_PROVIDER) || 'openai');
  const { name, defaultModel, keyVariable } = AI_PROVIDERS[provider];
  return {
    provider,
    providerName: name,
    model: text(env.AI_MODEL) || defaultModel,
    keyConfigured: text(env[keyVariable]) !== '',
    keyVariable,
  };
}

export const AI_DAILY_LIMIT_MIN = 1;
export const AI_DAILY_LIMIT_MAX = 100;

/** What a research lead confirms when turning AI themes on (kept word for word in the record). */
export function aiConsentStatement(providerName: string): string {
  return (
    `Participant answers, notes and transcripts, with recognised personal details removed, will be sent to ${providerName}. ` +
    'My consent forms and ethics approval allow this.'
  );
}

/** Why a project can't start an analysis right now (the first that applies). */
export const AI_BLOCKS = ['no_key', 'platform_off', 'project_off', 'provider_changed', 'daily_limit'] as const;
export type AiBlock = (typeof AI_BLOCKS)[number];

/** The switches as stored, for one project. */
export interface AiSwitches {
  platformEnabled: boolean;
  /** The service a research lead confirmed for the project; null: off. */
  projectProvider: string | null;
}

/** Whether the switches allow sending this project's answers to this service; null when they do. */
export function aiSwitchBlock(switches: AiSwitches, config: Pick<AiConfig, 'provider' | 'keyConfigured'>): Exclude<AiBlock, 'daily_limit'> | null {
  if (!config.keyConfigured) return 'no_key';
  if (!switches.platformEnabled) return 'platform_off';
  if (switches.projectProvider === null) return 'project_off';
  if (switches.projectProvider !== config.provider) return 'provider_changed';
  return null;
}

/** The message for each, as the API answers it and the worker records it. */
export function aiBlockMessage(block: AiBlock, details: { providerName: string; dailyLimit: number }): string {
  switch (block) {
    case 'no_key':
      return 'AI themes are not set up on this server (no AI key), so nothing was sent.';
    case 'platform_off':
      return 'AI themes are turned off on this server by the platform owner, so nothing was sent.';
    case 'project_off':
      return 'AI themes are turned off for this project, so nothing was sent. A research lead can turn them on in the project settings.';
    case 'provider_changed':
      return `This server now uses ${details.providerName} for AI themes, which nobody has confirmed for this project, so nothing was sent. A research lead must turn AI themes on again in the project settings.`;
    case 'daily_limit':
      return `This project has reached its limit of ${details.dailyLimit} AI ${details.dailyLimit === 1 ? 'analysis' : 'analyses'} in 24 hours, so nothing was sent. Try again later, or ask the platform owner to raise the limit.`;
  }
}

// ---------------------------------------------------------------------------
// The platform owner's panel: GET and PATCH /admin/ai
// ---------------------------------------------------------------------------

export const platformAiSchema = z.object({
  /** The platform switch. Analyses also need a key and the project's own switch. */
  enabled: z.boolean(),
  provider: aiProviderSchema,
  providerName: z.string(),
  model: z.string(),
  keyConfigured: z.boolean(),
  /** The name of the setting that holds the key, for "add OPENAI_API_KEY". Never the key. */
  keyVariable: z.string(),
  dailyLimit: z.int(),
  updatedAt: z.iso.datetime(),
});
export type PlatformAi = z.infer<typeof platformAiSchema>;

export const updatePlatformAiSchema = z
  .strictObject({
    enabled: z.boolean().optional(),
    dailyLimit: z
      .int('Must be a whole number')
      .min(AI_DAILY_LIMIT_MIN, `Must be at least ${AI_DAILY_LIMIT_MIN}`)
      .max(AI_DAILY_LIMIT_MAX, `Must be at most ${AI_DAILY_LIMIT_MAX}`)
      .optional(),
  })
  .refine((body) => body.enabled !== undefined || body.dailyLimit !== undefined, { message: 'Send enabled and/or dailyLimit' });
export type UpdatePlatformAiInput = z.infer<typeof updatePlatformAiSchema>;

// ---------------------------------------------------------------------------
// A project's switch: GET /projects/:projectId/ai (members), PUT (research leads)
// ---------------------------------------------------------------------------

export const projectAiRecordSchema = z.object({
  id: z.uuid(),
  enabled: z.boolean(),
  providerName: z.string(),
  /** What was confirmed, word for word; null when it was turned off. */
  statement: z.string().nullable(),
  by: z.object({ id: z.uuid(), name: z.string() }),
  at: z.iso.datetime(),
});
export type ProjectAiRecord = z.infer<typeof projectAiRecordSchema>;

export const projectAiSchema = z.object({
  /** null: an analysis can start now. Otherwise the first reason why not. */
  block: z.enum(AI_BLOCKS).nullable(),
  /** The server side is ready (a key, and the platform switch is on). */
  serverReady: z.boolean(),
  /** The project's own switch. */
  enabled: z.boolean(),
  provider: aiProviderSchema,
  providerName: z.string(),
  model: z.string(),
  dailyLimit: z.int(),
  usedToday: z.int(),
  /** Who turned it on or off, when, and for which service. Newest first. */
  record: z.array(projectAiRecordSchema),
});
export type ProjectAi = z.infer<typeof projectAiSchema>;

/**
 * Turning on needs the tick (`confirmed: true`) and the service the page named,
 * so nobody confirms one service and gets another.
 */
export const updateProjectAiSchema = z.discriminatedUnion('enabled', [
  z.strictObject({
    enabled: z.literal(true),
    provider: aiProviderSchema,
    confirmed: z.literal(true, { error: 'Tick the confirmation first.' }),
  }),
  z.strictObject({ enabled: z.literal(false) }),
]);
export type UpdateProjectAiInput = z.infer<typeof updateProjectAiSchema>;
