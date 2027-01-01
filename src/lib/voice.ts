/**
 * Browser speech helpers for EDUPATH AI voice conversations.
 * Uses the Web Speech API (speech recognition + speech synthesis) that runs in the
 * learner's browser. Audio is processed by the browser's own speech service, never by EDUPATH's Worker.
 */

interface RecognitionAlternativeLike {
  transcript: string;
}

interface RecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: RecognitionAlternativeLike;
}

interface RecognitionEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: RecognitionResultLike };
}

export interface SpeechRecognizerLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognizerConstructor = new () => SpeechRecognizerLike;

function getRecognizerConstructor(): RecognizerConstructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognizerConstructor;
    webkitSpeechRecognition?: RecognizerConstructor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isRecognitionSupported(): boolean {
  return getRecognizerConstructor() !== null;
}

export function isSpeechOutputSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function getSpeechLanguage(): string {
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language;
  return 'en-US';
}

export interface ListenHandlers {
  /** Partial transcript while the learner is still speaking. */
  onInterim: (text: string) => void;
  /** Final transcript for the utterance, delivered right before onEnd. */
  onFinal: (text: string) => void;
  /** Recognition error code, for example "not-allowed" or "network". */
  onError: (code: string) => void;
  /** Recognition stopped (silence, final result, error, or abort). */
  onEnd: () => void;
}

/** Starts one utterance of recognition. Returns null when the browser lacks support. */
export function startListening(handlers: ListenHandlers): SpeechRecognizerLike | null {
  const Ctor = getRecognizerConstructor();
  if (!Ctor) return null;

  const recognizer = new Ctor();
  recognizer.lang = getSpeechLanguage();
  recognizer.continuous = false;
  recognizer.interimResults = true;
  recognizer.maxAlternatives = 1;

  let finalText = '';
  let interimText = '';

  recognizer.onresult = (event) => {
    interimText = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result[0]?.transcript ?? '';
      if (result.isFinal) {
        finalText = `${finalText} ${transcript}`.trim();
      } else {
        interimText = `${interimText} ${transcript}`.trim();
      }
    }
    handlers.onInterim(`${finalText} ${interimText}`.trim());
  };

  recognizer.onerror = (event) => {
    handlers.onError(event.error);
  };

  recognizer.onend = () => {
    if (finalText) handlers.onFinal(finalText);
    finalText = '';
    handlers.onEnd();
  };

  try {
    recognizer.start();
  } catch {
    return null;
  }
  return recognizer;
}

/** Turns Markdown into plain sentences that read well aloud. */
export function cleanForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' (a code example is shown on screen) ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, 'link')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+[.)]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*\|?[-:| ]{3,}\|?\s*$/gm, '')
    .replace(/\|/g, ' ')
    .replace(/\*\*|__|\*|~~/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits text into sentence-sized chunks. Chrome stops long utterances, so chunks keep playback reliable. */
export function splitForSpeech(text: string, maxChars = 220): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const grouped: string[] = [];
  let current = '';
  for (const sentence of sentences) {
    const candidate = `${current} ${sentence}`.trim();
    if (candidate.length > maxChars && current) {
      grouped.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) grouped.push(current.trim());

  const out: string[] = [];
  for (const chunk of grouped) {
    for (let i = 0; i < chunk.length; i += maxChars) out.push(chunk.slice(i, i + maxChars));
  }
  return out;
}

const MAX_SPOKEN_CHARS = 3000;
let speakToken = 0;

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices();
  const wanted = lang.toLowerCase();
  const base = wanted.split('-')[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === wanted) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ??
    null
  );
}

/** Stops any speech in progress. Callbacks from the cancelled speech are ignored. */
export function cancelSpeech(): void {
  speakToken++;
  if (isSpeechOutputSupported()) window.speechSynthesis.cancel();
}

/** Reads Markdown text aloud. onEnd runs once, when the whole reply has finished or failed. */
export function speak(markdown: string, onEnd: () => void): void {
  cancelSpeech();
  if (!isSpeechOutputSupported()) {
    onEnd();
    return;
  }

  let text = cleanForSpeech(markdown);
  if (text.length > MAX_SPOKEN_CHARS) {
    text = `${text.slice(0, MAX_SPOKEN_CHARS)}. The rest of the answer is on screen.`;
  }
  const chunks = splitForSpeech(text);
  if (chunks.length === 0) {
    onEnd();
    return;
  }

  const token = speakToken;
  const lang = getSpeechLanguage();
  const voice = pickVoice(lang);

  chunks.forEach((chunk, index) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = lang;
    if (voice) utterance.voice = voice;
    utterance.rate = 1;
    utterance.pitch = 1;
    if (index === chunks.length - 1) {
      const finish = () => {
        if (token === speakToken) onEnd();
      };
      utterance.onend = finish;
      utterance.onerror = finish;
    }
    window.speechSynthesis.speak(utterance);
  });
}
