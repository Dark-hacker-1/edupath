import { useEffect, useMemo, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import {
  Plus,
  Search,
  Trash2,
  Pencil,
  Send,
  RotateCcw,
  Copy,
  Check,
  Paperclip,
  X,
  MessageSquare,
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Radio,
} from 'lucide-react';
import { MarkdownRenderer } from '../MarkdownRenderer';
import { sendEdupathAIMessage } from '../../lib/api';
import {
  createConversation,
  deleteConversation,
  loadMessages,
  renameConversation,
  replaceChatMessages,
  saveChatMessage,
  formatDateTime,
} from '../../lib/db';
import {
  cancelSpeech,
  isRecognitionSupported,
  isSpeechOutputSupported,
  speak,
  startListening,
  type SpeechRecognizerLike,
} from '../../lib/voice';
import type { AIConversation, AIMessage, LearnerWorkspaceData } from '../../types/edupath';

const QUICK_ACTIONS = [
  { label: 'Explain a Concept', prompt: 'Explain how HTTP/HTTPS and TLS handshakes work in simple terms, with a concise technical summary.' },
  { label: 'Analyze My Skills', prompt: 'Review my current skills, assessments, and target role. Point out my biggest gaps and what I should verify next.' },
  { label: 'Create Study Plan', prompt: 'Create a balanced 7-day study plan tailored to my weekly hours and current learning objectives.' },
  { label: 'Review My Roadmap', prompt: 'Review my active learning roadmap and highlight the highest-leverage next steps and prerequisites.' },
  { label: 'Generate Practice Questions', prompt: 'Give me 5 progressive practice questions aligned to my current learning goals, and wait for my answers before revealing solutions.' },
  { label: 'Review My Project', prompt: 'Help me critique and improve one of my current projects—ask me which aspect I want reviewed first.' },
  { label: 'Prepare for Interview', prompt: 'Run a short mock technical interview question tailored to my target role or interests.' },
  { label: 'Explore Career Paths', prompt: 'Based on my interests and current background, help me compare 3 realistic technical career paths without pressuring me to commit yet.' },
];

const FATAL_RECOGNITION_ERRORS = ['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported'];

const RECOGNITION_ERROR_TEXT: Record<string, string> = {
  'not-allowed': 'Microphone access was blocked. Allow the microphone for this site in your browser settings, then turn voice mode on again.',
  'service-not-allowed': 'Speech recognition is not allowed here. Try Chrome or Edge on an HTTPS address.',
  'audio-capture': 'No microphone was found. Connect one and try again.',
  network: 'Speech recognition needs an internet connection in this browser.',
  'language-not-supported': 'Your browser language is not supported for speech recognition.',
};

const shortTitle = (text: string) => text.slice(0, 48) + (text.length > 48 ? '…' : '');

interface EdupathAIChatProps {
  uid: string;
  workspace: LearnerWorkspaceData;
  initialPrompt?: string | null;
  onClearInitialPrompt?: () => void;
  onRefreshWorkspace: () => Promise<void>;
}

export function EdupathAIChat({
  uid,
  workspace,
  initialPrompt,
  onClearInitialPrompt,
  onRefreshWorkspace,
}: EdupathAIChatProps) {
  const [conversations, setConversations] = useState<AIConversation[]>(workspace.conversations);
  const [activeConvId, setActiveConvId] = useState<string | null>(workspace.conversations[0]?.id ?? null);
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [attachment, setAttachment] = useState<{ name: string; text: string } | null>(null);

  // Voice state. Voice mode is not saved, so the microphone never starts on page load.
  const [voiceMode, setVoiceMode] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [listenTick, setListenTick] = useState(0);
  const voiceSupported = useMemo(() => isRecognitionSupported(), []);
  const speechOutSupported = useMemo(() => isSpeechOutputSupported(), []);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const sendingRef = useRef(false);
  const voiceModeRef = useRef(false);
  const recognizerRef = useRef<SpeechRecognizerLike | null>(null);
  const sendRef = useRef<(text: string) => Promise<void>>(async () => undefined);
  const quickEndsRef = useRef(0);
  const speakTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setConversations(workspace.conversations);
  }, [workspace.conversations]);

  useEffect(() => {
    if (!activeConvId) {
      setMessages([]);
      return;
    }
    let mounted = true;
    loadMessages(uid, activeConvId)
      .then((list) => {
        if (mounted) setMessages(list);
      })
      .catch(() => {
        if (mounted) setError('Could not load messages for this conversation.');
      });
    return () => {
      mounted = false;
    };
  }, [uid, activeConvId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading]);

  useEffect(() => {
    if (initialPrompt) {
      setInput(initialPrompt);
      onClearInitialPrompt?.();
    }
  }, [initialPrompt, onClearInitialPrompt]);

  // Keep voice mode in sync with refs, and stop the microphone and speech when voice mode ends.
  useEffect(() => {
    voiceModeRef.current = voiceMode;
    if (!voiceMode) {
      recognizerRef.current?.abort();
      recognizerRef.current = null;
      cancelSpeech();
      window.clearTimeout(speakTimerRef.current);
      setListening(false);
      setSpeaking(false);
      setInterimText('');
    }
  }, [voiceMode]);

  useEffect(() => {
    return () => {
      recognizerRef.current?.abort();
      cancelSpeech();
      window.clearTimeout(speakTimerRef.current);
    };
  }, []);

  const includeContext = workspace.settings?.includeProfileInAI !== false;

  const userContextSummary = useMemo(() => {
    if (!includeContext) return '';
    const p = workspace.profile;
    const activeRoadmap = workspace.roadmaps.find((r) => r.isActive);
    const parts: string[] = [];
    if (p) {
      parts.push(`Name: ${p.displayName}`);
      if (p.educationLevel) parts.push(`Education: ${p.educationLevel}`);
      if (p.currentLevel) parts.push(`Current level: ${p.currentLevel}`);
      if (p.targetRole) parts.push(`Target role: ${p.targetRole}`);
      if (p.careerObjectives) parts.push(`Objectives: ${p.careerObjectives}`);
      if (p.interests?.length) parts.push(`Interests: ${p.interests.join(', ')}`);
      if (p.weeklyHours) parts.push(`Weekly hours: ${p.weeklyHours}`);
      if (p.preferredFormat) parts.push(`Preferred format: ${p.preferredFormat}`);
    }
    if (workspace.skills.length) {
      const s = workspace.skills
        .slice(0, 20)
        .map((sk) => `${sk.name} (${sk.status})`)
        .join(', ');
      parts.push(`Recorded skills: ${s}`);
    }
    if (activeRoadmap) {
      const objs = workspace.objectives.filter((o) => o.roadmapId === activeRoadmap.id);
      const done = objs.filter((o) => o.completed).length;
      parts.push(`Active roadmap: "${activeRoadmap.title}" (${done}/${objs.length} objectives completed)`);
    }
    if (workspace.assessments.length) {
      const recent = workspace.assessments
        .slice(0, 5)
        .map((a) => `${a.topic}: ${a.score}% (${a.difficulty})`)
        .join('; ');
      parts.push(`Recent assessments: ${recent}`);
    }
    if (workspace.projects.length) {
      const proj = workspace.projects
        .slice(0, 5)
        .map((pr) => `${pr.title} [${pr.status}]`)
        .join('; ');
      parts.push(`Projects: ${proj}`);
    }
    return parts.join('\n');
  }, [includeContext, workspace]);

  const filteredConversations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        (c.lastMessagePreview ?? '').toLowerCase().includes(q),
    );
  }, [conversations, searchTerm]);

  const handleNewConversation = async () => {
    setError('');
    const id = await createConversation(uid, 'New conversation');
    await onRefreshWorkspace();
    setActiveConvId(id);
    setMessages([]);
  };

  const handleRenameSubmit = async (convId: string) => {
    const trimmed = editingTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    await renameConversation(uid, convId, trimmed);
    setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, title: trimmed } : c)));
    setEditingId(null);
  };

  const handleDeleteConversation = async (convId: string) => {
    await deleteConversation(uid, convId);
    const nextList = conversations.filter((c) => c.id !== convId);
    setConversations(nextList);
    if (activeConvId === convId) {
      setActiveConvId(nextList[0]?.id ?? null);
      setMessages([]);
    }
    await onRefreshWorkspace();
  };

  const handleFileAttach = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setError('Chat attachments must be 2 MB or smaller.');
      return;
    }
    try {
      const text = await file.text();
      setAttachment({ name: file.name, text: text.slice(0, 9500) });
      setError('');
    } catch {
      setError('Could not read text from that file. For PDF/DOCX deep analysis, use the Document Intelligence tab under Learning Roadmap.');
    } finally {
      e.target.value = '';
    }
  };

  const speakReply = (text: string) => {
    if (!speechOutSupported) return;
    setSpeaking(true);
    // Safety net: some browsers never fire the end event, so release the loop after a generous estimate.
    window.clearTimeout(speakTimerRef.current);
    speakTimerRef.current = window.setTimeout(() => setSpeaking(false), Math.min(120000, 4000 + text.length * 80));
    speak(text, () => {
      window.clearTimeout(speakTimerRef.current);
      setSpeaking(false);
    });
  };

  const stopSpeaking = () => {
    cancelSpeech();
    window.clearTimeout(speakTimerRef.current);
    setSpeaking(false);
  };

  /**
   * Sends one message. `baseMessages` is used by Regenerate: it replaces the stored history
   * so the old reply is dropped instead of being duplicated.
   */
  const sendMessage = async (textOverride?: string, skipSaveUser = false, baseMessages?: AIMessage[]) => {
    const content = (textOverride ?? input).trim();
    if (!content || sendingRef.current) return;
    sendingRef.current = true;

    // A typed or quick-action message takes over from voice input and speech.
    recognizerRef.current?.stop();
    stopSpeaking();
    setError('');
    if (textOverride === undefined) setInput('');
    setIsLoading(true);

    try {
      let convId = activeConvId;
      const currentMessages: AIMessage[] = [...(baseMessages ?? messages)];

      if (!convId) {
        convId = await createConversation(uid, shortTitle(content));
        setActiveConvId(convId);
      }

      const usedAttachment = attachment;
      setAttachment(null);

      if (baseMessages) {
        await replaceChatMessages(uid, convId, currentMessages);
        setMessages(currentMessages);
      }

      if (!skipSaveUser) {
        const isFirst = currentMessages.length === 0;
        const newTitle = isFirst ? shortTitle(content) : undefined;
        const tempUserMsg: AIMessage = {
          id: `tmp_u_${Date.now()}`,
          ownerId: uid,
          role: 'user',
          content,
          attachmentName: usedAttachment?.name,
          createdAt: new Date().toISOString(),
        };
        currentMessages.push(tempUserMsg);
        setMessages([...currentMessages]);
        await saveChatMessage(uid, convId, 'user', content, currentMessages.length, usedAttachment?.name, newTitle);
      }

      const historyPayload = currentMessages
        .slice(-12, -1)
        .map((m) => ({ role: m.role, content: m.content }));

      const voiceReply = voiceModeRef.current;
      const reply = await sendEdupathAIMessage({
        message: content,
        history: historyPayload,
        userContext: userContextSummary || undefined,
        attachmentText: usedAttachment?.text,
        attachmentName: usedAttachment?.name,
        voiceMode: voiceReply,
      });

      if (reply.trim()) {
        const assistantMsg: AIMessage = {
          id: `tmp_a_${Date.now()}`,
          ownerId: uid,
          role: 'assistant',
          content: reply,
          createdAt: new Date().toISOString(),
        };
        const updated = [...currentMessages, assistantMsg];
        setMessages(updated);
        await saveChatMessage(uid, convId, 'assistant', reply, updated.length);
        await onRefreshWorkspace();
        if (voiceModeRef.current) speakReply(reply);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach EDUPATH AI. Please try again.');
    } finally {
      sendingRef.current = false;
      setIsLoading(false);
    }
  };

  // Voice recognition calls this ref, so it always sees the latest conversation state.
  sendRef.current = (text: string) => sendMessage(text);

  const handleRegenerate = () => {
    const lastUserIndex = messages.map((m) => m.role).lastIndexOf('user');
    if (lastUserIndex < 0) return;
    sendMessage(messages[lastUserIndex].content, true, messages.slice(0, lastUserIndex + 1));
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleRecognitionError = (code: string) => {
    if (code === 'aborted' || code === 'no-speech') return;
    setVoiceNotice(RECOGNITION_ERROR_TEXT[code] ?? `Voice input stopped (${code}). Try again.`);
    if (FATAL_RECOGNITION_ERRORS.includes(code)) setVoiceMode(false);
  };

  /**
   * Starts one listening session. In voice mode (autoSend) the final transcript is sent
   * automatically. In dictation mode it is appended to the text box for review.
   */
  const beginRecognition = (autoSend: boolean) => {
    if (recognizerRef.current) return;
    let heard = false;
    const startedAt = Date.now();

    const rec = startListening({
      onInterim: (text) => {
        heard = true;
        setInterimText(text);
      },
      onFinal: (text) => {
        heard = true;
        setInterimText('');
        if (autoSend) {
          void sendRef.current(text);
        } else {
          setInput((prev) => [prev.trimEnd(), text].filter(Boolean).join(' '));
        }
      },
      onError: handleRecognitionError,
      onEnd: () => {
        recognizerRef.current = null;
        setListening(false);
        setInterimText('');
        if (autoSend && voiceModeRef.current) {
          // Browsers that end recognition immediately, over and over, would spin forever. Stop after three.
          quickEndsRef.current = heard || Date.now() - startedAt > 2000 ? 0 : quickEndsRef.current + 1;
          if (quickEndsRef.current >= 3) {
            quickEndsRef.current = 0;
            setVoiceNotice('Voice input keeps stopping. Check your microphone, then turn voice mode on again.');
            setVoiceMode(false);
            return;
          }
          setListenTick((n) => n + 1);
        }
      },
    });

    if (!rec) {
      setVoiceNotice('Voice input is not available in this browser. Try Chrome, Edge, or Safari.');
      if (autoSend) setVoiceMode(false);
      return;
    }
    recognizerRef.current = rec;
    setListening(true);
    setVoiceNotice('');
  };

  // Hands-free loop: listen when idle, then pause while EDUPATH AI is thinking or speaking.
  useEffect(() => {
    if (!voiceMode || isLoading || speaking) return;
    beginRecognition(true);
    // beginRecognition is re-created each render but only reads refs and stable setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voiceMode, isLoading, speaking, listenTick]);

  const startVoiceMode = () => {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setVoiceNotice('Voice needs a secure address. Open EDUPATH at http://localhost:3000 on this computer, or use https://, so the browser allows the microphone.');
      return;
    }
    if (!voiceSupported) {
      setVoiceNotice('Voice input is not available in this browser. Try Chrome, Edge, or Safari.');
      return;
    }
    setVoiceNotice('');
    quickEndsRef.current = 0;
    setVoiceMode(true);
  };

  const endVoiceMode = () => setVoiceMode(false);

  const toggleDictation = () => {
    if (listening) {
      recognizerRef.current?.stop();
      return;
    }
    setVoiceNotice('');
    beginRecognition(false);
  };

  const voiceStatus = listening
    ? 'Listening… speak your question'
    : speaking
      ? 'EDUPATH AI is speaking'
      : isLoading
        ? 'Thinking…'
        : 'Voice mode on';

  return (
    <div className="h-[calc(100vh-8.5rem)] min-h-[540px] flex rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      {/* Conversation Sidebar */}
      <aside className="hidden md:flex w-72 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1526]">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <button
            type="button"
            onClick={handleNewConversation}
            className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-medium transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            New conversation
          </button>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search conversations"
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {filteredConversations.length === 0 ? (
            <p className="px-3 py-6 text-xs text-slate-400 text-center">No saved conversations yet.</p>
          ) : (
            filteredConversations.map((conv) => {
              const isActive = conv.id === activeConvId;
              return (
                <div
                  key={conv.id}
                  className={`group rounded-lg px-2.5 py-2 transition-colors ${
                    isActive
                      ? 'bg-indigo-50 dark:bg-indigo-950/60'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                  }`}
                >
                  {editingId === conv.id ? (
                    <input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onBlur={() => handleRenameSubmit(conv.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameSubmit(conv.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className="w-full px-2 py-1 text-xs rounded border border-indigo-400 bg-white dark:bg-slate-950 focus:outline-none"
                    />
                  ) : (
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveConvId(conv.id)}
                        className="flex-1 text-left min-w-0"
                      >
                        <p className={`text-xs font-medium truncate ${isActive ? 'text-indigo-700 dark:text-indigo-300' : 'text-slate-800 dark:text-slate-200'}`}>
                          {conv.title}
                        </p>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">
                          {formatDateTime(conv.updatedAt) || 'Just now'}
                        </p>
                      </button>
                      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(conv.id);
                            setEditingTitle(conv.title);
                          }}
                          aria-label="Rename conversation"
                          className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteConversation(conv.id)}
                          aria-label="Delete conversation"
                          className="p-1 text-slate-400 hover:text-rose-600"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main Chat Pane */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
              EDUPATH AI
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              Your Personal AI Learning Companion
              {includeContext ? ' · Profile context enabled' : ' · Profile context paused'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={voiceMode ? endVoiceMode : startVoiceMode}
              disabled={!voiceSupported && !voiceMode}
              aria-pressed={voiceMode}
              title={voiceSupported ? 'Talk to EDUPATH AI hands-free; replies are read aloud' : 'Voice needs Chrome, Edge, or Safari'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors disabled:opacity-40 ${
                voiceMode
                  ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                  : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              {voiceMode ? <Radio className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{voiceMode ? 'Voice on' : 'Voice mode'}</span>
            </button>
            <button
              type="button"
              onClick={handleNewConversation}
              className="md:hidden inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
            >
              <Plus className="w-3.5 h-3.5" />
              New
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-6">
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto py-8">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mb-4">
                <MessageSquare className="w-5 h-5" />
              </div>
              <h3 className="font-display text-xl font-semibold text-slate-900 dark:text-white">
                How can I support your learning today?
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                Ask about programming, cybersecurity concepts, networking, cloud fundamentals, study plans, resume feedback, or interview prep.
                Use <span className="font-medium">Voice mode</span> to talk instead of type.
              </p>

              <button
                type="button"
                onClick={startVoiceMode}
                disabled={!voiceSupported}
                className="mt-6 w-full text-left flex items-center gap-4 p-5 rounded-2xl brand-gradient text-white shadow-md hover:opacity-95 transition-opacity disabled:opacity-50"
              >
                <span className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <Mic className="w-6 h-6" />
                </span>
                <span className="min-w-0">
                  <span className="block font-display text-base font-semibold">Talk to EDUPATH AI</span>
                  <span className="block text-sm text-white/85 mt-0.5">
                    {voiceSupported
                      ? 'Ask out loud. Your question is sent when you pause, and the answer is read back to you.'
                      : 'Voice needs Chrome, Edge, or Safari.'}
                  </span>
                </span>
              </button>

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {QUICK_ACTIONS.map((qa) => (
                  <button
                    key={qa.label}
                    type="button"
                    onClick={() => sendMessage(qa.prompt)}
                    className="text-left p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{qa.label}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 mt-0.5">{qa.prompt}</p>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto space-y-6">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1.5">
                    <span className="font-medium text-slate-500 dark:text-slate-400">
                      {msg.role === 'user' ? 'You' : 'EDUPATH AI'}
                    </span>
                    {msg.attachmentName && <span>· {msg.attachmentName}</span>}
                    {msg.createdAt ? <span>· {formatDateTime(msg.createdAt)}</span> : null}
                  </div>
                  {msg.role === 'user' ? (
                    <div className="max-w-[85%] rounded-2xl rounded-tr-sm brand-gradient text-white px-4 py-3 shadow-sm text-sm leading-relaxed whitespace-pre-wrap">
                      {msg.content}
                    </div>
                  ) : (
                    <div className="w-full rounded-2xl rounded-tl-sm bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/70 px-5 py-4">
                      <MarkdownRenderer content={msg.content} />
                      <div className="mt-3 pt-2.5 border-t border-slate-200/70 dark:border-slate-700/60 flex items-center gap-3 text-xs text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                        >
                          {copiedId === msg.id ? <Check className="w-3.5 h-3.5 text-teal-600" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                        </button>
                        {speechOutSupported && (
                          <button
                            type="button"
                            onClick={() => (speaking ? stopSpeaking() : speakReply(msg.content))}
                            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                          >
                            {speaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                            <span>{speaking ? 'Stop' : 'Read aloud'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {isLoading && (
                <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                  <span>Generating response…</span>
                </div>
              )}

              {!isLoading && messages.some((m) => m.role === 'user') && (
                <button
                  type="button"
                  onClick={handleRegenerate}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Regenerate last response
                </button>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </div>

        {/* Input Composer */}
        <div className="border-t border-slate-200 dark:border-slate-800 p-4 bg-white dark:bg-slate-900 shrink-0">
          <div className="max-w-3xl mx-auto space-y-2">
            {error && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900/60 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {voiceNotice && (
              <div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 text-xs text-amber-800 dark:text-amber-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{voiceNotice}</span>
              </div>
            )}

            {voiceMode && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-900/60 text-xs text-teal-800 dark:text-teal-300"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <span className={`w-2 h-2 rounded-full bg-teal-600 ${listening ? 'animate-pulse' : ''}`} />
                  <span className="font-medium">{voiceStatus}</span>
                  {interimText && <span className="italic truncate text-teal-700/80 dark:text-teal-200/80">“{interimText}”</span>}
                </span>
                <span className="inline-flex items-center gap-2 shrink-0">
                  {speaking && (
                    <button type="button" onClick={stopSpeaking} className="px-2.5 py-1 rounded-md border border-teal-300 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50">
                      Stop speaking
                    </button>
                  )}
                  <button type="button" onClick={endVoiceMode} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-teal-300 dark:border-teal-800 hover:bg-teal-100 dark:hover:bg-teal-900/50">
                    <MicOff className="w-3 h-3" />
                    End voice mode
                  </button>
                </span>
              </div>
            )}

            {attachment && (
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs text-slate-700 dark:text-slate-300">
                <Paperclip className="w-3.5 h-3.5" />
                <span className="max-w-[200px] truncate">{attachment.name}</span>
                <button type="button" onClick={() => setAttachment(null)} aria-label="Remove attachment">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-end gap-2">
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.md,.csv,.json,.js,.ts,.py"
                onChange={handleFileAttach}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label="Attach text or code file"
                className="h-11 w-11 shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {!voiceMode && voiceSupported && (
                <button
                  type="button"
                  onClick={toggleDictation}
                  aria-label={listening ? 'Stop dictation' : 'Dictate message'}
                  title="Speak your message into the text box"
                  className={`h-11 w-11 shrink-0 rounded-xl border flex items-center justify-center transition-colors ${
                    listening
                      ? 'border-rose-400 bg-rose-50 dark:bg-rose-950/50 text-rose-600'
                      : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}

              <textarea
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={voiceMode ? 'Voice mode is on. Speak, or type here…' : 'Ask EDUPATH AI anything about your learning…'}
                className="flex-1 min-h-[44px] max-h-36 px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 resize-none focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500"
              />

              <button
                type="button"
                onClick={() => sendMessage()}
                disabled={!input.trim() || isLoading}
                aria-label="Send message"
                className="h-11 w-11 shrink-0 rounded-xl brand-gradient hover:opacity-90 text-white flex items-center justify-center shadow-sm disabled:opacity-40 transition-colors"
              >
                {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
