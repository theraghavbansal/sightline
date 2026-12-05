import type { ModelDescriptor, RawModelAdapterOutput } from '../../types/domain.ts';
import {
  buildFairEvaluationPrompt,
  safeTryParseStructuredJson,
  serverKeyVault,
  withBoundedRetry,
  type AdapterEvaluateInput,
  type ModelAdapter,
} from './base.ts';

export class GeminiVisionAdapter implements ModelAdapter {
  readonly descriptor: ModelDescriptor;

  constructor(exactModelIdentifier = 'gemini-2.5-flash', displayName = 'Gemini 2.5 Flash') {
    this.descriptor = {
      modelId: `gemini:${exactModelIdentifier}`,
      provider: 'gemini',
      exactModelIdentifier,
      displayName,
      isLiveApi: true,
      pricingKnown: exactModelIdentifier === 'gemini-2.5-flash',
      inputCostPer1MTokens: exactModelIdentifier === 'gemini-2.5-flash' ? 0.15 : undefined,
      outputCostPer1MTokens: exactModelIdentifier === 'gemini-2.5-flash' ? 0.6 : undefined,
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
            generationConfig: {
              temperature: input.temperature,
              maxOutputTokens:
                this.descriptor.exactModelIdentifier.includes('2.5-pro')
                  ? Math.max(input.maxTokens, 512)
                  : input.maxTokens,
              responseMimeType: 'application/json',
              ...(this.descriptor.exactModelIdentifier.includes('2.5-flash')
                ? { thinkingConfig: { thinkingBudget: 0 } }
                : {}),
            },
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
      const candidates = result.candidates as Array<{ content?: { parts?: Array<{ text?: string }> } }> | undefined;
      const rawText = candidates?.[0]?.content?.parts?.[0]?.text ?? '';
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
          attemptCount: 3,
          evaluatedAt: new Date().toISOString(),
        },
      };
    }
  }
}
