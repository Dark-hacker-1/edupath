import { useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { EdupathLogo } from './Logo';
import { registerAccount, signIn, type SessionUser } from '../lib/auth';

interface AuthPageProps {
  onAuthenticated: (user: SessionUser) => Promise<void>;
  onBack: () => void;
  notice?: string;
}

const inputClass =
  'w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';

export function AuthPage({ onAuthenticated, onBack, notice }: AuthPageProps) {
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRegister = mode === 'register';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (isRegister && password.length < 8) {
      setError('Use a password of at least 8 characters.');
      return;
    }
    if (isRegister && password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const user = isRegister
        ? await registerAccount(email.trim(), password)
        : await signIn(email.trim(), password);
      await onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      setBusy(false);
    }
  };

  const switchMode = (next: 'signin' | 'register') => {
    setMode(next);
    setError(null);
    setConfirm('');
  };

  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-slate-50 dark:bg-[#0B1120]">
      <div className="w-full max-w-md">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-2 mb-8 text-slate-700 dark:text-slate-200"
        >
          <EdupathLogo size={28} />
          <span className="font-semibold">EDUPATH</span>
        </button>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
            {isRegister ? 'Create your account' : 'Sign in to EDUPATH'}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
            {isRegister
              ? 'Your skills, roadmaps and progress are saved to your account, so you can pick them up on any device.'
              : 'Welcome back. Sign in to continue where you left off.'}
          </p>

          {notice && !error && (
            <div className="mt-4 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 px-3.5 py-2.5 text-sm text-amber-800 dark:text-amber-200">
              {notice}
            </div>
          )}

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className={inputClass}
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                minLength={isRegister ? 8 : undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputClass}
                placeholder={isRegister ? 'At least 8 characters' : ''}
              />
            </div>
            {isRegister && (
              <div>
                <label htmlFor="auth-confirm" className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Confirm password
                </label>
                <input
                  id="auth-confirm"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className={inputClass}
                />
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-3.5 py-2.5 text-sm text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-sm font-medium transition-colors"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              {isRegister ? 'Create account' : 'Sign in'}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
            {isRegister ? 'Already have an account?' : 'New to EDUPATH?'}{' '}
            <button
              type="button"
              onClick={() => switchMode(isRegister ? 'signin' : 'register')}
              className="font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {isRegister ? 'Sign in' : 'Create an account'}
            </button>
          </p>
        </div>
      </div>
    </div>
  );
}
