import { AI_PROVIDERS as shared, resolveModel, type AIProviderConfig } from '../../core/domain/constants/model-configs';
import { requestUrl, RequestUrlParam } from 'obsidian';

export type { AIProviderConfig };
export type AIProviderType = 'claude' | 'openai' | 'gemini';

export interface AIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIRequestOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
}

export interface AIProviderResponse {
  success: boolean;
  content: string;
  tokensUsed?: number;
  error?: string;
  errorCode?: string;
}

export interface AIProvider {
  readonly id: AIProviderType;
  readonly name: string;
  readonly config: AIProviderConfig;
  testApiKey(apiKey: string): Promise<boolean>;
  generateText(
    messages: AIMessage[],
    apiKey: string,
    options?: AIRequestOptions,
  ): Promise<AIProviderResponse>;
}

// Only expose providers with an installed classifier adapter.
export const AI_PROVIDERS: Record<AIProviderType, AIProviderConfig> = {
  claude: shared.claude,
  gemini: shared.gemini,
  openai: shared.openai,
};

export abstract class BaseProvider implements AIProvider {
  abstract readonly id: AIProviderType;
  abstract readonly name: string;

  get config(): AIProviderConfig {
    return AI_PROVIDERS[this.id];
  }

  protected resolveModel(model?: string): string {
    return resolveModel(this.id, model);
  }

  protected async makeRequest<T>(options: RequestUrlParam): Promise<T> {
    const response = await requestUrl(options);
    return response.json as T;
  }

  protected handleError(error: unknown): AIProviderResponse {
    const normalized = this.normalizeError(error);
    return {
      success: false,
      content: '',
      error: normalized.message,
      errorCode: normalized.code,
    };
  }

  private normalizeError(error: unknown): { message: string; code: string } {
    if (error instanceof Error) {
      if (error.message.includes('429') || error.message.includes('rate')) {
        return { message: 'Rate limit exceeded. Please try again later.', code: 'RATE_LIMIT' };
      }
      if (error.message.includes('401') || error.message.includes('403')) {
        return { message: 'Invalid API key or unauthorized access.', code: 'AUTH_ERROR' };
      }
      if (error.message.includes('timeout') || error.message.includes('ETIMEDOUT')) {
        return { message: 'Request timed out. Please try again.', code: 'TIMEOUT' };
      }
      return { message: error.message, code: 'UNKNOWN' };
    }
    return { message: 'An unknown error occurred', code: 'UNKNOWN' };
  }

  abstract testApiKey(apiKey: string): Promise<boolean>;
  abstract generateText(
    messages: AIMessage[],
    apiKey: string,
    options?: AIRequestOptions,
  ): Promise<AIProviderResponse>;
}
