import type { ModelDescriptor, RawModelAdapterOutput } from '../../types/domain.ts';
import {
  buildFairEvaluationPrompt,
  safeTryParseStructuredJson,
  serverKeyVault,
  withBoundedRetry,
  type AdapterEvaluateInput,
  type ModelAdapter,
} from './base.ts';

export class AnthropicVisionAdapter implements ModelAdapter {
  readonly descriptor: ModelDescriptor;

  constructor(exactModelIdentifier = 'claude-sonnet-4-20250514', displayName = 'Claude Sonnet 4') {
    this.descriptor = {
      modelId: `anthropic:${exactModelIdentifier}`,
      provider: 'anthropic',
      exactModelIdentifier,
      displayName,
      isLiveApi: true,
      pricingKnown: false,
      notes: 'Anthropic Messages Multimodal REST API',
    };
  }

  isConfigured(): boolean {
    return Boolean(serverKeyVault.getKey('anthropic'));
  }

  async evaluate(input: AdapterEvaluateInput): Promise<RawModelAdapterOutput> {
    const apiKey = serverKeyVault.getKey('anthropic');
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
        errorMessage: 'ANTHROPIC_API_KEY not configured on server',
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

    const content: Array<Record<string, unknown>> = [];
    if (!input.textOnlyMode && input.imagePngBytes) {
      content.push({
        type: 'image',
        source: {
          type: 'base64',
          media_type: 'image/png',
          data: input.imagePngBytes.toString('base64'),
        },
      });
    }
    content.push({ type: 'text', text: promptText });

    try {
      const { result, attempts } = await withBoundedRetry(async () => {
        const resp = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: this.descriptor.exactModelIdentifier,
            max_tokens: input.maxTokens,
            temperature: input.temperature,
            messages: [{ role: 'user', content }],
          }),
          signal: AbortSignal.timeout(45_000),
        });
        if (!resp.ok) {
          const errBody = await resp.text();
          throw new Error(`Anthropic HTTP ${resp.status}: ${errBody.slice(0, 240)}`);
        }
        return (await resp.json()) as Record<string, unknown>;
      });

      const latencyMs = Math.round(performance.now() - start);
      const msgContent = result.content as Array<{ type?: string; text?: string }> | undefined;
      const rawText = msgContent?.find((c) => c.type === 'text')?.text ?? '';
      const usage = result.usage as { input_tokens?: number; output_tokens?: number } | undefined;

      return {
        rawText,
        structuredOutput: safeTryParseStructuredJson(rawText),
        latencyMs,
        usage: {
          inputTokens: usage?.input_tokens,
          outputTokens: usage?.output_tokens,
          totalTokens:
            usage?.input_tokens !== undefined && usage?.output_tokens !== undefined
              ? usage.input_tokens + usage.output_tokens
              : undefined,
        },
        providerRequestId: String(result.id ?? `ant_${Date.now()}`),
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
