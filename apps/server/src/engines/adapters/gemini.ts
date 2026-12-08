import type { ModelDescriptor, RawModelAdapterOutput } from '../../types/domain.ts';
import {
  buildFairEvaluationPrompt,
  safeTryParseStructuredJson,
  serverKeyVault,
  withBoundedRetry,
  type AdapterEvaluateInput,
  type ModelAdapter,
} from './base.ts';

const GEMINI_PRICING_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-3.8-flash': { input: 0.75, output: 3.75 },
  'gemini-3.5-flash-lite': { input: 0.30, output: 2.50 },
  'gemini-3.1-pro-preview': { input: 2.00, output: 12.00 },
  'gemini-2.5-flash': { input: 0.15, output: 0.60 },
};

export function buildGeminiGenerationConfig(
  exactModelIdentifier: string,
  options: { temperature: number; maxTokens: number },
): Record<string, unknown> {
  const base = {
    temperature: options.temperature,
    responseMimeType: 'application/json',
  };

  if (exactModelIdentifier.includes('2.5-flash')) {
    return {
      ...base,
      maxOutputTokens: options.maxTokens,
      thinkingConfig: { thinkingBudget: 0 },
    };
  }
  if (exactModelIdentifier.includes('2.5-pro')) {
    return {
      ...base,
      maxOutputTokens: Math.max(options.maxTokens, 512),
    };
  }
  if (exactModelIdentifier.includes('3.5-flash-lite')) {
    return {
      ...base,
      maxOutputTokens: Math.max(options.maxTokens, 256),
      thinkingConfig: { thinkingLevel: 'minimal' },
    };
  }

  // Gemini 3.8 Flash / 3.1 Pro / 4.x models use thinkingLevel (minimal unsupported on 3.8-flash)
  return {
    ...base,
    maxOutputTokens: Math.max(options.maxTokens, 512),
    thinkingConfig: { thinkingLevel: 'low' },
  };
}

export function extractGeminiCandidateText(result: Record<string, unknown>): string {
  const candidates = result.candidates as
    | Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
    | undefined;
  const parts = candidates?.[0]?.content?.parts ?? [];
  const answerPart = [...parts]
    .reverse()
    .find((p) => p.thought !== true && typeof p.text === 'string' && p.text.trim().length > 0);
  return answerPart?.text ?? parts[0]?.text ?? '';
}

export class GeminiVisionAdapter implements ModelAdapter {
  readonly descriptor: ModelDescriptor;

  constructor(exactModelIdentifier = 'gemini-3.8-flash', displayName = 'Gemini 3.8 Flash (Live API)') {
    const pricing = GEMINI_PRICING_PER_1M[exactModelIdentifier];
    this.descriptor = {
      modelId: `gemini:${exactModelIdentifier}`,
      provider: 'gemini',
      exactModelIdentifier,
      displayName,
      isLiveApi: true,
      pricingKnown: Boolean(pricing),
      inputCostPer1MTokens: pricing?.input,
      outputCostPer1MTokens: pricing?.output,
      notes: 'Google Gemini Multimodal REST API',
    };
  }

  isConfigured(): boolean {
    return Boolean(serverKeyVault.getKey('gemini'));
  }

  async evaluate(input: AdapterEvaluateInput): Promise<RawModelAdapterOutput> {
    const apiKey = serverKeyVault.getKey('gemini');
    const { promptText, promptHash } = buildFairEvaluationPrompt(
      input.questionText,
      input.answerType,
      input.textOnlyMode,
    );
    const start = performance.now();

    if (!apiKey) {
      return {
        rawText: '',
        structuredOutput: null,
        latencyMs: 0,
        usage: {},
        providerRequestId: '',
        status: 'error',
        errorMessage: 'GEMINI_API_KEY not configured on server',
        requestMetadata: {
          provider: this.descriptor.provider,
          exactModelIdentifier: this.descriptor.exactModelIdentifier,
          temperature: input.temperature,
          maxTokens: input.maxTokens,
          imageDetail: input.imageDetail,
          imageSha256: input.imageSha256,
          promptHash,
          textOnlyMode: input.textOnlyMode,
          attemptCount: 0,
          evaluatedAt: new Date().toISOString(),
        },
      };
    }

    const parts: Array<Record<string, unknown>> = [{ text: promptText }];
    if (!input.textOnlyMode && input.imagePngBytes) {
      parts.push({
        inlineData: {
          mimeType: 'image/png',
          data: input.imagePngBytes.toString('base64'),
        },
      });
    }

    try {
      const { result, attempts } = await withBoundedRetry(async () => {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          this.descriptor.exactModelIdentifier,
        )}:generateContent`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: buildGeminiGenerationConfig(
              this.descriptor.exactModelIdentifier,
              {
                temperature: input.temperature,
                maxTokens: input.maxTokens,
              },
            ),
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(`Gemini HTTP ${resp.status}: ${errBody.slice(0, 240)}`);
        }
        return (await resp.json()) as Record<string, unknown>;
      });

      const latencyMs = Math.round(performance.now() - start);
      const rawText = extractGeminiCandidateText(result);
      const usageMeta = result.usageMetadata as
        | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
        | undefined;

      return {
        rawText,
        structuredOutput: safeTryParseStructuredJson(rawText),
        latencyMs,
        usage: {
          inputTokens: usageMeta?.promptTokenCount,
          outputTokens: usageMeta?.candidatesTokenCount,
          totalTokens: usageMeta?.totalTokenCount,
        },
        providerRequestId: String(result.responseId ?? `gem_${Date.now()}`),
        status: 'ok',
        requestMetadata: {
          provider: this.descriptor.provider,
          exactModelIdentifier: this.descriptor.exactModelIdentifier,
          temperature: input.temperature,
          maxTokens: input.maxTokens,
          imageDetail: input.imageDetail,
          imageSha256: input.imageSha256,
          promptHash,
          textOnlyMode: input.textOnlyMode,
          attemptCount: attempts,
          evaluatedAt: new Date().toISOString(),
        },
      };
    } catch (err) {
      return {
        rawText: '',
        structuredOutput: null,
        latencyMs: Math.round(performance.now() - start),
        usage: {},
        providerRequestId: '',
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
        requestMetadata: {
          provider: this.descriptor.provider,
          exactModelIdentifier: this.descriptor.exactModelIdentifier,
          temperature: input.temperature,
          maxTokens: input.maxTokens,
          imageDetail: input.imageDetail,
          imageSha256: input.imageSha256,
          promptHash,
          textOnlyMode: input.textOnlyMode,
          attemptCount: 1,
          evaluatedAt: new Date().toISOString(),
        },
      };
    }
  }
}
