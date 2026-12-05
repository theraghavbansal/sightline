import { AnthropicVisionAdapter } from './anthropic.ts';
import type { ModelAdapter } from './base.ts';
import { GeminiVisionAdapter } from './gemini.ts';
import { OpenAIVisionAdapter } from './openai.ts';
import { SyntheticBaselineAdapter } from './simulators.ts';

export function getRegisteredAdapters(): ModelAdapter[] {
  return [
    new SyntheticBaselineAdapter('cv_spatial_alpha'),
    new SyntheticBaselineAdapter('cv_counting_beta'),
    new SyntheticBaselineAdapter('text_only_blind'),
    new GeminiVisionAdapter('gemini-2.5-flash', 'Gemini 2.5 Flash (Live API)'),
    new GeminiVisionAdapter('gemini-2.5-pro', 'Gemini 2.5 Pro (Live API)'),
    new OpenAIVisionAdapter({
      exactModelIdentifier: 'gpt-4o-mini',
      displayName: 'GPT-4o mini (Live API)',
      pricingKnown: true,
      inputCostPer1MTokens: 0.15,
      outputCostPer1MTokens: 0.6,
    }),
    new OpenAIVisionAdapter({
      exactModelIdentifier: 'gpt-4o',
      displayName: 'GPT-4o (Live API)',
      pricingKnown: true,
      inputCostPer1MTokens: 2.5,
      outputCostPer1MTokens: 10.0,
    }),
    new AnthropicVisionAdapter('claude-sonnet-4-20250514', 'Claude Sonnet 4 (Live API)'),
    new OpenAIVisionAdapter({
      modelId: 'openrouter:qwen/qwen2.5-vl-72b-instruct',
      provider: 'openai_compatible',
      exactModelIdentifier: 'qwen/qwen2.5-vl-72b-instruct',
      displayName: 'OpenRouter Qwen 2.5 VL 72B',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyProviderName: 'openrouter',
    }),
    new OpenAIVisionAdapter({
      modelId: 'openrouter:qwen/qwen2.5-vl-32b-instruct:free',
      provider: 'openai_compatible',
      exactModelIdentifier: 'qwen/qwen2.5-vl-32b-instruct:free',
      displayName: 'OpenRouter Qwen 2.5 VL 32B (Free)',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyProviderName: 'openrouter',
    }),
    new OpenAIVisionAdapter({
      modelId: 'openrouter:google/gemini-2.0-flash-001',
      provider: 'openai_compatible',
      exactModelIdentifier: 'google/gemini-2.0-flash-001',
      displayName: 'OpenRouter Gemini 2.0 Flash',
      baseUrl: 'https://openrouter.ai/api/v1',
      keyProviderName: 'openrouter',
    }),
    new OpenAIVisionAdapter({
      modelId: 'openai_compatible:llava',
      provider: 'openai_compatible',
      exactModelIdentifier: 'llava',
      displayName: 'Local VLM (Ollama / vLLM)',
      keyProviderName: 'openai_compatible',
    }),
  ];
}

export function getAdapterById(modelId: string): ModelAdapter | undefined {
  return getRegisteredAdapters().find((a) => a.descriptor.modelId === modelId);
}
