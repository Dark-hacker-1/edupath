/** Browser API client. Every failure surfaces as a readable message, never a JSON parse error. */
async function request<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new Error('Cannot reach the server. Check your internet connection and try again.');
  }

  const data = (await res.json().catch(() => null)) as (T & { error?: unknown }) | null;

  if (!res.ok || data === null) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : `The AI server is unavailable (HTTP ${res.status}). Please try again shortly.`,
    );
  }
  return data;
}

export function apiJson<T>(
  url: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  return request<T>(url, {
    method: options.method ?? 'POST',
    headers: options.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });
}

/** Converts DOCX to plain text in the browser, keeping the Worker light. */
async function toUploadable(file: File): Promise<File> {
  if (!/\.docx$/i.test(file.name)) return file;
  let text: string;
  try {
    const { default: mammoth } = await import('mammoth');
    text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value.trim();
  } catch {
    throw new Error('Could not read this DOCX file.');
  }
  if (!text) throw new Error('Could not extract readable text from this DOCX file.');
  return new File([text.slice(0, 20000)], `${file.name}.txt`, { type: 'text/plain' });
}

export async function apiUpload<T>(url: string, formData: FormData): Promise<T> {
  const original = formData.get('file');
  if (!(original instanceof File)) return request<T>(url, { method: 'POST', body: formData });

  if (original.size > 5 * 1024 * 1024) throw new Error('File must be 5 MB or smaller.');
  const body = new FormData();
  body.append('file', await toUploadable(original));
  const result = await request<T>(url, { method: 'POST', body });
  return { ...result, fileName: original.name, mimeType: original.type, sizeBytes: original.size };
}

export async function sendEdupathAIMessage(payload: {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  userContext?: string;
  attachmentText?: string;
  attachmentName?: string;
  voiceMode?: boolean;
}): Promise<string> {
  const data = await apiJson<{ reply: string }>('/api/ai/chat', { body: payload });
  return data.reply;
}
