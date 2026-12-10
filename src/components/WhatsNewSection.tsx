import React, { useState } from 'react';
import { getLocale, t, useLang } from '../i18n';
import { changelogEntries } from '../services/changelog';

const SHOWN = 5;

/** Profile > What's new: the latest user-visible changes (changelog/). */
export const WhatsNewSection: React.FC = () => {
  const lang = useLang();
  const [expanded, setExpanded] = useState(false);
  const entries = changelogEntries();
  if (entries.length === 0) return null;
  const visible = expanded ? entries : entries.slice(0, SHOWN);
  const dateFormat = new Intl.DateTimeFormat(getLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

  return (
    <section className="pb-8 border-b border-white/10 space-y-3">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.14em] text-v-mint mb-4">{t("What's new")}</h3>
      <ul className="space-y-3">
        {visible.map((entry) => (
          <li key={entry.id} className="flex gap-4 text-sm">
            <time dateTime={entry.date} className="shrink-0 w-24 text-xs text-slate-500 tabular-nums pt-0.5">
              {dateFormat.format(new Date(`${entry.date}T12:00:00Z`))}
            </time>
            <span className="text-slate-200">{lang === 'it' ? entry.it : entry.en}</span>
          </li>
        ))}
      </ul>
      {entries.length > SHOWN && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="text-xs font-bold text-slate-400 hover:text-white"
        >
          {expanded ? t('Show fewer') : t('Show all ({n})', { n: entries.length })}
        </button>
      )}
    </section>
  );
};
