import type { RuntimeConfig } from '../types';

/**
 * Centralized Workers AI configuration.
 * Default model uses an instruction-tuned model verified in @cloudflare/workers-types.
 */
export const DEFAULT_WORKERS_AI_MODEL = '@cf/google/gemma-4-26b-a4b-it';

export const ALLOWED_WORKERS_AI_MODELS = new Set<string>([
  '@cf/google/gemma-4-26b-a4b-it',
  '@cf/meta/llama-3.1-8b-instruct-awq',
  '@cf/meta/llama-3.2-3b-instruct',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/mistral/mistral-small-3.1-24b-instruct',
  '@cf/qwen/qwen2.5-coder-32b-instruct',
]);

export interface WorkersAiSettings {
  model: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

export function resolveWorkersAiSettings(config: RuntimeConfig): WorkersAiSettings {
  const configuredModel = config.workersAiModel.trim();
  const model = ALLOWED_WORKERS_AI_MODELS.has(configuredModel)
    ? configuredModel
    : DEFAULT_WORKERS_AI_MODEL;

  return {
    model,
    timeoutMs: config.aiTimeoutMs,
    maxTokens: config.aiMaxTokens,
    temperature: 0.1,
  };
}
