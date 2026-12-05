import type { ModelDescriptor, RawModelAdapterOutput } from '../../types/domain.ts';
import {
  buildFairEvaluationPrompt,
  safeTryParseStructuredJson,
  serverKeyVault,
  withBoundedRetry,
  type AdapterEvaluateInput,
  type ModelAdapter,
} from './base.ts';

export class OpenAIVisionAdapter implements ModelAdapter {
  readonly descriptor: ModelDescriptor;
  private readonly baseUrlOverride?: string;
  private readonly keyProviderName: string;

  constructor(opts: {
    modelId?: string;
    exactModelIdentifier?: string;
    displayName?: string;
    provider?: ModelDescriptor['provider'];
    baseUrl?: string;
    keyProviderName?: string;
    pricingKnown?: boolean;
    inputCostPer1MTokens?: number;
    outputCostPer1MTokens?: number;
  } = {}) {
    const exactId = opts.exactModelIdentifier ?? 'gpt-4o-mini';
    const provider = opts.provider ?? 'openai';
    this.baseUrlOverride = opts.baseUrl;
    this.keyProviderName = opts.keyProviderName ?? provider;
    this.descriptor = {
      modelId: opts.modelId ?? `${provider}:${exactId}`,
      provider,
      exactModelIdentifier: exactId,
      displayName: opts.displayName ?? `OpenAI ${exactId}`,
      isLiveApi: true,
      pricingKnown: opts.pricingKnown ?? false,
      inputCostPer1MTokens: opts.inputCostPer1MTokens,
      outputCostPer1MTokens: opts.outputCostPer1MTokens,
    };
  }

  isConfigured(): boolean {
    if (this.keyProviderName === 'openai_compatible') {
      return Boolean(serverKeyVault.getKey('openai_compatible')) || Boolean(process.env.OPENAI_COMPAT_BASE_URL);
    }
    return Boolean(serverKeyVault.getKey(this.keyProviderName));
  }

  async evaluate(input: AdapterEvaluateInput): Promise<RawModelAdapterOutput> {
    const apiKey = serverKeyVault.getKey(this.keyProviderName);
    const { promptText, promptHash } = buildFairEvaluationPrompt(
      input.questionText,
      input.answerType,
      input.textOnlyMode,
    );
    const start = performance.now();

    if (!apiKey && this.descriptor.provider !== 'openai_compatible') {
      return {
        rawText: '',
        structuredOutput: null,
        latencyMs: 0,
        usage: {},
        providerRequestId: '',
        status: 'error',
        errorMessage: `${this.keyProviderName.toUpperCase()}_API_KEY not configured on server`,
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

    const baseUrl =
      this.baseUrlOverride ??
      (this.descriptor.provider === 'openai_compatible'
        ? serverKeyVault.getOpenAiCompatBaseUrl()
        : 'https://api.openai.com/v1');

    const content: Array<Record<string, unknown>> = [{ type: 'text', text: promptText }];
    if (!input.textOnlyMode && input.imagePngBytes) {
      content.push({
        type: 'image_url',
        image_url: {
          url: `data:image/png;base64,${input.imagePngBytes.toString('base64')}`,
          detail: input.imageDetail,
        },
      });
    }

    try {
      const { result, attempts } = await withBoundedRetry(async () => {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

        const sendChat = async (useJsonFormat: boolean) => {
          const payload: Record<string, unknown> = {
            model: this.descriptor.exactModelIdentifier,
            temperature: input.temperature,
            max_tokens: input.maxTokens,
            messages: [{ role: 'user', content }],
          };
          if (useJsonFormat) {
            payload.response_format = { type: 'json_object' };
          }
          return fetch(`${baseUrl}/chat/completions`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(45_000),
          });
        };

        let resp = await sendChat(true);
        if (!resp.ok && resp.status === 400) {
          const errText = await resp.text();
          if (/response_format|json_object/i.test(errText)) {
            resp = await sendChat(false);
          } else {
            throw new Error(`OpenAI HTTP 400: ${errText.slice(0, 240)}`);
          }
        }
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(`OpenAI HTTP ${resp.status}: ${errBody.slice(0, 240)}`);
        }
        return (await resp.json()) as Record<string, unknown>;
      });

      const latencyMs = Math.round(performance.now() - start);
      const choices = result.choices as Array<{ message?: { content?: string } }> | undefined;
      const rawText = choices?.[0]?.message?.content ?? '';
      const usage = result.usage as
        | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
        | undefined;

      return {
        rawText,
        structuredOutput: safeTryParseStructuredJson(rawText),
        latencyMs,
        usage: {
          inputTokens: usage?.prompt_tokens,
          outputTokens: usage?.completion_tokens,
          totalTokens: usage?.total_tokens,
        },
        providerRequestId: String(result.id ?? `oai_${Date.now()}`),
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
