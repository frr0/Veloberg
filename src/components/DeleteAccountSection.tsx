import { Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { useAuth } from '../context/AppContext';
import { t } from '../i18n';

/**
 * Permanent account deletion. The user types their own email to confirm, which
 * also shows which account is about to go.
 */
export const DeleteAccountSection: React.FC = () => {
  const { authUser, deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  if (!authUser) return null;
  const expected = authUser.email || 'DELETE';
  const matches = typed.trim().toLowerCase() === expected.toLowerCase();

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      // On success the app signs out and this component goes away.
      await deleteAccount();
    } catch (err) {
      setFailure(err instanceof Error ? err.message : t('Could not delete the account.'));
      setBusy(false);
    }
  };

  return (
    <section className="pt-6 border-t border-white/10 space-y-4">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-red-400">{t('Delete account')}</h3>
      <p className="text-xs text-slate-400">
        {t('Permanently deletes your account, activities, wellness data and stored connections, and revokes access on Strava. Your data on Strava and Intervals.icu is not touched. This cannot be undone.')}
      </p>

      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-red-500/30 text-xs font-bold text-red-400 hover:bg-red-500/10 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{t('Delete my account')}</span>
        </button>
      ) : (
        <form onSubmit={handleDelete} className="space-y-3">
          <label className="block text-xs text-slate-300">
            {t('Type {text} to confirm', { text: expected })}
            <input
              type="text"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="mt-2 w-full rounded-lg bg-white/[0.04] border border-white/10 px-3 py-2 text-sm text-white focus:outline-none focus:border-red-400"
            />
          </label>
          {failure && <p className="text-xs text-red-400" role="alert">{failure}</p>}
          <div className="flex gap-3">
            <button
              type="submit"
              disabled={!matches || busy}
              className="px-3.5 py-1.5 rounded-full bg-red-500 text-xs font-bold text-on-accent disabled:opacity-40"
            >
              {busy ? t('Deleting...') : t('Delete permanently')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setTyped('');
                setFailure(null);
              }}
              className="px-3.5 py-1.5 rounded-full border border-white/10 text-xs font-bold text-slate-300"
            >
              {t('Cancel')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
};
