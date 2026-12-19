import {
  AI_PROVIDERS as shared,
  getProviderConfig as getSharedProvider,
  migrateModelId,
  type AIProviderType,
} from 'obsidian-llm-shared';

/**
 * Model Configs — Re-exports from shared package (obsidian-llm-shared)
 *
 * All model data is centralized in the shared package.
 * To update models: modify obsidian-llm-shared, then `npm update` here.
 */
export {
  type AIProviderType,
  type AIProviderConfig,
  type ModelConfig,
  MODEL_CONFIGS,
  getModelsByProvider,
  getModelConfig,
  isReasoningModel,
  getEffectiveMaxTokens,
  getThinkingConfig,
  calculateCost,
} from 'obsidian-llm-shared';

// Keep the original Inbox Sonnet tier while following the shared migration map.
export const AI_PROVIDERS = {
  ...shared,
  claude: { ...shared.claude, defaultModel: migrateModelId('claude', 'claude-sonnet-4-6') },
};

export function getProviderConfig(provider: string) {
  const config = getSharedProvider(provider);
  return config ? AI_PROVIDERS[config.id] : undefined;
}

export function resolveModel(provider: AIProviderType, saved?: string): string {
  return saved ? migrateModelId(provider, saved) : AI_PROVIDERS[provider].defaultModel;
}
