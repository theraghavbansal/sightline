import { createHash } from 'node:crypto';
import type { AnswerType, ModelDescriptor, RawModelAdapterOutput } from '../../types/domain.ts';

export interface AdapterEvaluateInput {
  taskId: string;
  questionText: string;
  answerType: AnswerType;
  imagePngBytes: Buffer | null;
  imageSha256: string;
  textOnlyMode: boolean;
  temperature: number;
  maxTokens: number;
  imageDetail: 'high' | 'low' | 'auto';
  promptTemplateVersion: string;
}

export interface ModelAdapter {
  readonly descriptor: ModelDescriptor;
  isConfigured(): boolean;
  evaluate(input: AdapterEvaluateInput): Promise<RawModelAdapterOutput>;
}

function assembleEvaluationPrompt(
  questionText: string,
  answerFormatHint: string,
  textOnlyMode: boolean,
): {
  promptText: string;
  promptHash: string;
} {
  const modeNote = textOnlyMode
    ? '[TEXT-ONLY CONTROL: No image is provided. If the question cannot be verified without visual evidence, set "abstained": true and "answer": null.]'
    : 'Inspect the attached top-down warehouse CAD image carefully.';

  const promptText = [
    'You are being evaluated on a visual reasoning benchmark (SIGHTLINE).',
    modeNote,
    'Return ONLY a single valid JSON object with exact schema: {"answer": <value_or_null>, "abstained": <boolean>}.',
    `Expected answer type: ${answerFormatHint}.`,
    'Do not include chain-of-thought, markdown fences, or extra keys.',
    'If the target object is completely occluded or visual evidence is missing, set "abstained": true and "answer": null.',
    `Question: ${questionText}`,
  ].join('\n');

  const promptHash = createHash('sha256').update(promptText).digest('hex');
  return { promptText, promptHash };
}

export function buildFairEvaluationPrompt(questionText: string, answerType: AnswerType, textOnlyMode: boolean): {
  promptText: string;
  promptHash: string;
} {
  const answerFormatHint =
    answerType === 'boolean'
      ? 'boolean (`true` or `false`)'
      : answerType === 'integer'
        ? 'integer (e.g., `3`)'
        : answerType === 'abstain'
          ? 'string/boolean OR `null` with `"abstained": true` if visual evidence is insufficient'
          : 'exact short entity label shown on the map (e.g., `"W1"`, `"A"`, `"B"`)';

  return assembleEvaluationPrompt(questionText, answerFormatHint, textOnlyMode);
}

export function buildFairEvaluationPromptTemplate(textOnlyMode = false): {
  promptText: string;
  promptHash: string;
} {
  return assembleEvaluationPrompt(
    '<question>',
    '<dynamic per task answerType: boolean (`true` or `false`) | integer (e.g., `3`) | entity_id (`"W1"`, `"A"`, `"B"`, ...) | abstain>',
    textOnlyMode,
  );
}

/**
 * In-memory + env server-side provider key vault.
 * Keys are NEVER returned to frontend responses, logs, or dataset exports.
 */
class ServerKeyVault {
  private overrides = new Map<string, string>();

  setKey(provider: string, key: string): void {
    const trimmed = key.trim();
    if (!trimmed) {
      this.overrides.delete(provider);
    } else {
      this.overrides.set(provider, trimmed);
    }
  }

  getKey(provider: string): string | undefined {
    const override = this.overrides.get(provider);
    if (override) return override;
    switch (provider) {
      case 'gemini':
        return process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || undefined;
      case 'openai':
        return process.env.OPENAI_API_KEY || undefined;
      case 'anthropic':
        return process.env.ANTHROPIC_API_KEY || undefined;
      case 'openrouter':
        return process.env.OPENROUTER_API_KEY || undefined;
      case 'openai_compatible':
        return process.env.OPENAI_COMPAT_API_KEY || undefined;
      default:
        return undefined;
    }
  }

  getOpenAiCompatBaseUrl(): string {
    return (
      this.overrides.get('openai_compatible_base_url') ||
      process.env.OPENAI_COMPAT_BASE_URL ||
      'http://localhost:11434/v1'
    );
  }

  setOpenAiCompatBaseUrl(url: string): void {
    if (url.trim()) {
      this.overrides.set('openai_compatible_base_url', url.trim().replace(/\/+$/, ''));
    }
  }

  getPublicStatus(): Record<string, { configured: boolean; baseUrl?: string }> {
    return {
      gemini: { configured: Boolean(this.getKey('gemini')) },
      openai: { configured: Boolean(this.getKey('openai')) },
      anthropic: { configured: Boolean(this.getKey('anthropic')) },
      openrouter: { configured: Boolean(this.getKey('openrouter')) },
      openai_compatible: {
        configured: Boolean(this.getKey('openai_compatible')) || Boolean(this.overrides.get('openai_compatible_base_url')),
        baseUrl: this.getOpenAiCompatBaseUrl(),
      },
    };
  }
}

export const serverKeyVault = new ServerKeyVault();

export async function withBoundedRetry<T>(
  fn: (attempt: number) => Promise<T>,
  maxAttempts = 3,
): Promise<{ result: T; attempts: number }> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn(attempt);
      return { result, attempts: attempt };
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRateLimit = /\b429\b|rate.?limit|quota/i.test(msg);
      const retryable = isRateLimit || /\b(500|502|503|504|timeout|ECONNRESET|ETIMEDOUT)\b/i.test(msg);
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      const backoffMs = isRateLimit ? 4000 * attempt : 600 * Math.pow(2, attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
  throw lastError;
}

export function safeTryParseStructuredJson(rawText: string): { answer: unknown; abstained: boolean } | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  let candidate = trimmed;

  // Strip strictly balanced ```json ... ``` markdown fence if present
  const fenceMatch = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  if (fenceMatch?.[1]) {
    candidate = fenceMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) && 'answer' in parsed) {
      const rec = parsed as Record<string, unknown>;
      return {
        answer: rec.answer,
        abstained: Boolean(rec.abstained === true),
      };
    }
  } catch {
    return null;
  }
  return null;
}
