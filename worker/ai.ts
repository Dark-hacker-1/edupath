/** Cloudflare Workers AI client: timeout, one retry, PDF to text and structured JSON. */
export interface Env {
  AI?: {
    run(model: string, input: Record<string, unknown>): Promise<unknown>;
    toMarkdown(file: { name: string; blob: Blob }): Promise<{ format: string; data?: string }>;
  };
  AI_MODEL?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  AI_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Part = { text: string } | { inlineData: { mimeType: string; data: string } };

interface GenerateOptions {
  parts: Part[];
  system?: string;
  schema?: unknown;
  /** Output-token budget. Smaller budgets reply faster. */
  maxTokens?: number;
  /** Top-level array the reply must contain with at least one item. Missing or empty replies are retried. */
  requiredList?: string;
}

const DEFAULT_MODEL = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const TIMEOUT_MS = 90_000;
const MAX_PROMPT_CHARS = 50_000; // keeps prompt + reply inside the model's context window
const MAX_DOC_CHARS = 20_000;
const MAX_ATTEMPTS = 2;
const INCOMPLETE_MESSAGE = 'The AI answer was incomplete. Please try again.';

function hasRequiredList(value: unknown, key: string | undefined): boolean {
  if (!key) return true;
  const list = (value as Record<string, unknown> | null)?.[key];
  return Array.isArray(list) && list.length > 0;
}

function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('AI request timed out')), TIMEOUT_MS);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function partToText(ai: NonNullable<Env['AI']>, part: Part): Promise<string> {
  if ('text' in part) return part.text;
  const bytes = Uint8Array.from(atob(part.inlineData.data), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: part.inlineData.mimeType });
  const result = await withTimeout(ai.toMarkdown({ name: 'document.pdf', blob })).catch(() => null);
  const text = result && result.format !== 'error' ? result.data?.trim() : '';
  if (!text) throw new HttpError(422, 'Could not read this PDF. Try a DOCX or TXT file.');
  return `Document text:\n${text.slice(0, MAX_DOC_CHARS)}`;
}

/** Workers AI models reply as { response } or in the OpenAI { choices } shape. */
function readReply(data: unknown): unknown {
  const reply = data as { response?: unknown; choices?: Array<{ message?: { content?: unknown } }> };
  return reply?.response ?? reply?.choices?.[0]?.message?.content;
}

function parseJson(raw: string): unknown {
  try {
    // Ignores code fences or chatter around the JSON object.
    return JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
  } catch {
    return undefined;
  }
}

export async function generate(env: Env, options: GenerateOptions): Promise<unknown> {
  const ai = env.AI;
  if (!ai) throw new HttpError(503, 'AI is not configured. Add the Workers AI binding named "AI".');

  const texts = await Promise.all(options.parts.map((part) => partToText(ai, part)));
  // Trim from the start, so the newest chat message is always kept.
  const prompt = texts.join('\n\n').slice(-MAX_PROMPT_CHARS);
  const model = env.AI_MODEL?.trim() || DEFAULT_MODEL;
  const input = {
    messages: [
      ...(options.system ? [{ role: 'system', content: options.system }] : []),
      { role: 'user', content: prompt },
    ],
    max_tokens: options.maxTokens ?? 8192,
    ...(options.schema ? { response_format: { type: 'json_schema', json_schema: options.schema } } : {}),
  };

  let failure = new HttpError(502, 'The AI service did not respond. Please try again.');
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      // If strict JSON mode failed or returned an empty list, the retry asks for the same JSON in plain words.
      const request =
        attempt > 0 && options.schema
          ? {
              max_tokens: input.max_tokens,
              messages: [
                {
                  role: 'system',
                  content: `Reply with one JSON object only, matching this JSON Schema: ${JSON.stringify(options.schema)}. Every required list must contain at least one item.`,
                },
                ...input.messages,
              ],
            }
          : input;
      const reply = readReply(await withTimeout(ai.run(model, request)));
      if (!options.schema) {
        if (typeof reply === 'string' && reply.trim()) return reply.trim();
        console.error(`[ai] ${model} returned an empty text reply (type ${typeof reply}).`);
      } else {
        const parsed = typeof reply === 'string' ? parseJson(reply) : reply;
        if (parsed && typeof parsed === 'object' && hasRequiredList(parsed, options.requiredList)) return parsed;
        const preview = typeof reply === 'string' ? reply.slice(0, 300) : JSON.stringify(reply)?.slice(0, 300);
        console.error(
          `[ai] ${model} attempt ${attempt + 1} gave an unusable structured reply (${options.requiredList ?? 'object'} missing or empty): ${preview}`,
        );
      }
      failure = new HttpError(502, INCOMPLETE_MESSAGE);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[ai] ${model} failed:`, detail);
      if (/daily free allocation|neurons/i.test(detail)) {
        throw new HttpError(429, 'The daily AI limit has been reached. Please try again tomorrow.');
      }
      failure = new HttpError(503, `The AI request failed: ${detail.slice(0, 200)}`);
    }
  }
  throw failure;
}
