import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Lock, Moon, Sun, ShieldCheck, CalendarClock, Users } from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { PWAInstallButton } from './PWAInstallButton';

interface Props {
  darkMode: boolean;
  onToggleTheme: () => void;
  pendingInviteCode: string | null;
}

export const SignInScreen: React.FC<Props> = ({
  darkMode,
  onToggleTheme,
  pendingInviteCode,
}) => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Sign-in popup was closed before completing.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen shiftlife-canvas text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full pt-safe">
        <div className="w-full max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img src="/icon.svg" alt="ShiftLife" className="w-8 h-8 rounded-xl shadow-sm" />
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
              ShiftLife
            </span>
          </div>
          <div className="flex items-center gap-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white/90 dark:bg-[#10192D]/90 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 py-10 lg:py-16 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        <div className="lg:col-span-7 space-y-6">
          <p className="text-sm font-semibold text-amber-600 dark:text-amber-400">
            Your life. Your shifts. Your schedule.
          </p>
          <h1
            className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-[1.08]"
            style={{ textWrap: 'balance' }}
          >
            Your shift control centre for work, rest, and life together.
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
            Built for every kind of shift schedule—repeating rotas, irregular hours, split days, or
            overnights. Share only shift times and availability with a linked partner; everything
            else stays database-locked to you.
          </p>

          {pendingInviteCode && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
              Partner invite code{' '}
              <span className="font-mono-tabular font-semibold">{pendingInviteCode}</span> is ready.
              Sign in below to preview and accept it in Together.
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center gap-4">
            <button
              type="button"
              disabled={loading}
              onClick={() => void handleGoogleSignIn()}
              className="min-h-[48px] px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 active:scale-[0.99] text-slate-950 font-bold text-base transition-all inline-flex items-center justify-center gap-3 cursor-pointer disabled:opacity-60"
            >
              <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.47-1.57 4.31-5.27 4.31-3.17 0-5.76-2.62-5.76-5.85s2.59-5.85 5.76-5.85c1.81 0 3.01.77 3.7 1.43l2.52-2.43C16.77 4.18 14.68 3.25 12.17 3.25c-4.97 0-9 4.03-9 9s4.03 9 9 9c5.19 0 8.64-3.65 8.64-8.79 0-.59-.07-1.04-.16-1.36z"
                />
              </svg>
              <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Private by default · Export or delete anytime
            </span>
          </div>

          {errorMsg && (
            <p className="text-sm text-rose-600 dark:text-rose-400" role="alert">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-3xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#111726] p-6 space-y-5">
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
              Enforced at the database level
            </h2>

            <div className="space-y-4 divide-y divide-slate-100 dark:divide-white/[0.06]">
              <div className="flex items-start gap-3.5 pt-1">
                <Lock className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Separate documents for private data
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Pay rates, overtime, bills, sleep logs, fatigue ratings, tasks, habits, goals,
                    and notes never live in partner-readable collections.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 pt-4">
                <CalendarClock className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Read-only partner visibility
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    A linked partner sees only shift times, availability, and explicitly shared
                    events—and can never edit your schedule.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 pt-4">
                <Users className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Invite to link · Unlink instantly
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Linking requires an accepted invitation. Either person can unlink at any time
                    and access stops immediately.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5 pt-4">
                <ShieldCheck className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Full data ownership
                  </p>
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                    Download your full JSON archive or permanently delete your account and every
                    document in one step.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
