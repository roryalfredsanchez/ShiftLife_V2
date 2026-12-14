import React, { useState } from 'react';
import { Download, Trash2, LogOut, X, ShieldCheck } from 'lucide-react';
import type { CurrencyCode, ThemePreference, UserAccount } from '../types';
import {
  deleteAccountAndAllData,
  exportAllUserData,
  updateUserAccount,
} from '../services/firestoreService';

interface Props {
  account: UserAccount;
  onClose: () => void;
  onSignOut: () => void;
  onThemePreferenceChanged: (pref: ThemePreference) => void;
}

export const AccountModal: React.FC<Props> = ({
  account,
  onClose,
  onSignOut,
  onThemePreferenceChanged,
}) => {
  const [displayName, setDisplayName] = useState(account.displayName);
  const [workPattern, setWorkPattern] = useState(account.workPattern);
  const [currency, setCurrency] = useState<CurrencyCode>(account.currency);
  const [defaultHourlyRate, setDefaultHourlyRate] = useState(String(account.defaultHourlyRate));
  const [overtimeMultiplier, setOvertimeMultiplier] = useState(
    String(account.overtimeMultiplier)
  );
  const [themePreference, setThemePreference] = useState<ThemePreference>(
    account.themePreference
  );

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleteStep, setDeleteStep] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    try {
      await updateUserAccount(account.uid, {
        displayName,
        workPattern,
        currency,
        defaultHourlyRate: parseFloat(defaultHourlyRate) || 0,
        overtimeMultiplier: parseFloat(overtimeMultiplier) || 1.5,
        themePreference,
      });
      onThemePreferenceChanged(themePreference);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportJson = async () => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const payload = await exportAllUserData(account.uid);
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `shiftlife-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to export data.');
    } finally {
      setExporting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await deleteAccountAndAllData(account.uid);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to delete account right now.'
      );
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#111726] p-6 space-y-6">
        <div className="flex items-center justify-between pb-4 border-b border-slate-200/70 dark:border-white/[0.07]">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
              Account &amp; privacy
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">{account.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close account settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Profile & Preferences */}
        <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Display name (shown to linked partner)
            </label>
            <input
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Schedule label
              </label>
              <input
                maxLength={60}
                value={workPattern}
                onChange={(e) => setWorkPattern(e.target.value)}
                placeholder="e.g. Flexible shifts, Rota"
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3.5 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Theme
              </label>
              <select
                value={themePreference}
                onChange={(e) => setThemePreference(e.target.value as ThemePreference)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="dark">Dark</option>
                <option value="light">Light</option>
                <option value="system">System</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Currency
              </label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="GBP">GBP</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="AUD">AUD</option>
                <option value="CAD">CAD</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                Default rate
              </label>
              <input
                type="number"
                min="0"
                max="10000"
                step="0.5"
                value={defaultHourlyRate}
                onChange={(e) => setDefaultHourlyRate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">
                OT mult
              </label>
              <input
                type="number"
                min="1"
                max="5"
                step="0.25"
                value={overtimeMultiplier}
                onChange={(e) => setOvertimeMultiplier(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-slate-200 dark:border-white/[0.1] bg-slate-50 dark:bg-[#0B0F1A] px-3 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-amber-600 dark:text-amber-400 font-medium">
              {savedNotice ? 'Preferences saved' : ''}
            </span>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save preferences'}
            </button>
          </div>
        </form>

        {/* Data Export & Sign Out */}
        <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-amber-500" />
            <span>Your data</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleExportJson()}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            >
              <Download className="w-4 h-4" />
              <span>{exporting ? 'Exporting...' : 'Export data (JSON)'}</span>
            </button>

            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign out</span>
            </button>
          </div>
        </div>

        {/* Account Deletion */}
        <div className="pt-4 border-t border-slate-200/70 dark:border-white/[0.07] space-y-3">
          {!deleteStep ? (
            <button
              type="button"
              onClick={() => setDeleteStep(true)}
              className="min-h-[44px] px-4 rounded-xl border border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete account and all data</span>
            </button>
          ) : (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 p-4 space-y-3">
              <p className="text-sm font-semibold text-rose-950 dark:text-rose-200">
                Permanently delete your ShiftLife account?
              </p>
              <p className="text-xs text-rose-900/80 dark:text-rose-300/80 leading-relaxed">
                This immediately unlinks any partner, deletes all shifts, patterns, overrides, and
                private records, and removes your ShiftLife account. Type <strong>DELETE</strong>{' '}
                to confirm.
              </p>
              <input
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="Type DELETE"
                className="w-full min-h-[44px] rounded-xl border border-rose-300 dark:border-rose-500/40 bg-white dark:bg-[#0B0F1A] px-3.5 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
              />
              <div className="flex items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setDeleteStep(false);
                    setDeleteConfirmText('');
                  }}
                  className="min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-white/[0.1] text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting || deleteConfirmText.trim().toUpperCase() !== 'DELETE'}
                  onClick={() => void handleDeleteAccount()}
                  className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                >
                  {deleting ? 'Deleting...' : 'Confirm delete'}
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="text-xs text-rose-600 dark:text-rose-400" role="alert">
              {errorMsg}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
