import React, { useEffect, useState } from 'react';
import { Sunrise, ArrowRight, CheckCircle2, AlertTriangle, XCircle, Clock } from 'lucide-react';
import type { ITender } from '../lib/types/tender';

interface ShortlistItem {
  documentCount?: number;
  title: string;
  referenceNumber: string;
  issuingDepartment: string;
  province: string;
  category: string;
  closingDate: string | null;
  daysToClose: number;
  estimatedBudget: string;
  verdict: 'ready' | 'close' | 'unchecked' | 'gaps';
  /** Every profile check met, but something only a person can settle is open. */
  manualReview?: boolean;
  score: number;
  metCount: number;
  gapCount: number;
  gaps: string[];
  met: string[];
  /** What only a person can settle before this tender is really ready. */
  review?: string[];
}

interface MorningShortlistProps {
  signedIn: boolean;
  onSelectTenderForAnalysis: (tender: Partial<ITender> & { documentCount?: number }) => void;
  isDarkMode?: boolean;
}

const VERDICT_STYLE: Record<ShortlistItem['verdict'], { label: string; classes: string; Icon: any }> = {
  ready: { label: 'Profile matches checks', classes: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800', Icon: CheckCircle2 },
  close: { label: 'Close', classes: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800', Icon: AlertTriangle },
  unchecked: { label: 'Not checked', classes: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700', Icon: AlertTriangle },
  gaps: { label: 'Gaps', classes: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800', Icon: XCircle }
};

/** Amber, with the action named: an unresolved mandatory check is never green. */
const MANUAL_REVIEW_STYLE = { label: 'Manual review', classes: 'bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800', Icon: AlertTriangle };

export const MorningShortlist: React.FC<MorningShortlistProps> = ({ signedIn, onSelectTenderForAnalysis, isDarkMode = false }) => {
  const [items, setItems] = useState<ShortlistItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [feedAsOf, setFeedAsOf] = useState<string | null>(null);
  const [storedCount, setStoredCount] = useState(0);

  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/shortlist');
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!cancelled && data?.success && Array.isArray(data.items)) {
          setItems(data.items);
          setFeedAsOf(data.asOf || null);
          setStoredCount(Number(data.storedCount) || 0);
        }
      } catch {
        // Shortlist is additive: a failed fetch hides the panel, never breaks the feed.
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [signedIn]);

  if (!signedIn) return null;
  if (!loaded) return null;
  if (items.length === 0) {
    return (
      <div className={`${isDarkMode ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-200 shadow-sm text-slate-600'} border rounded-xl p-4 sm:p-6 text-xs`}>
        <div className="flex items-center gap-2 mb-1">
          <Sunrise className="w-5 h-5 text-amber-500" />
          <h3 className={`text-sm sm:text-base font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>Morning Shortlist</h3>
        </div>
        <p>
          {feedAsOf
            ? `No open tenders in the stored list from ${new Date(feedAsOf).toLocaleString()}${storedCount ? ` (${storedCount} stored, all past their closing date)` : ''}. Open tenders come back here as soon as the National Treasury feed answers again.`
            : 'Nothing to rank yet. Open tenders will appear here, ranked against your company profile, once a tender sync has run for your account.'}
        </p>
      </div>
    );
  }

  const top = items.slice(0, 5);

  return (
    <div className={`${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-sm'} border rounded-xl p-4 sm:p-6`}>
      <div className="flex items-center gap-2 mb-1 flex-wrap">
        <Sunrise className="w-5 h-5 text-amber-500" />
        <h3 className={`text-sm sm:text-base font-bold ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>
          Morning Shortlist
        </h3>
        <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 font-semibold dark:bg-slate-800 dark:text-amber-300 dark:border-slate-700">
          Ranked against your company profile
        </span>
      </div>
      <p className={`text-xs mb-4 ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
        A first pass against your saved profile. Confirm eligibility, dates and required documents in the official tender pack.
      </p>

      <div className="space-y-3">
        {top.map(item => {
          const style = VERDICT_STYLE[item.verdict] || VERDICT_STYLE.unchecked;
          const manual = item.manualReview === true;
          const label = manual ? MANUAL_REVIEW_STYLE.label : style.label;
          const classes = manual ? MANUAL_REVIEW_STYLE.classes : style.classes;
          const Icon = manual ? MANUAL_REVIEW_STYLE.Icon : style.Icon;
          const review = item.review || [];
          return (
            <div key={item.referenceNumber || item.title} className={`border rounded-lg p-3 ${isDarkMode ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/60'}`}>
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded border ${classes}`}>
                      <Icon className="w-3 h-3" />
                      {label}
                    </span>
                    <span className={`inline-flex items-center gap-1 text-[10px] font-mono ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                      <Clock className="w-3 h-3" />
                      {item.daysToClose === 0 ? 'Closes today' : `Closes in ${item.daysToClose} day${item.daysToClose === 1 ? '' : 's'}`}
                    </span>
                  </div>
                  <p className={`text-xs font-semibold leading-snug ${isDarkMode ? 'text-slate-100' : 'text-slate-800'}`}>
                    {item.title}
                  </p>
                  <p className={`text-[11px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                    {item.issuingDepartment}{item.province ? ` • ${item.province}` : ''}{item.estimatedBudget ? ` • ${item.estimatedBudget}` : ''}
                  </p>
                </div>
                <button
                  onClick={() => onSelectTenderForAnalysis({
                    title: item.title,
                    referenceNumber: item.referenceNumber,
                    issuingDepartment: item.issuingDepartment,
                    closingDate: item.closingDate || undefined,
                    category: item.category as any,
                    province: item.province,
                    documentCount: item.documentCount
                  })}
                  className="flex items-center gap-1 px-3 py-1.5 min-h-[40px] text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded-md transition-colors shadow-2xs shrink-0"
                >
                  <span>Analyze</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
              {(item.gaps.length > 0 || item.met.length > 0 || review.length > 0) && (
                <ul className={`mt-2 space-y-0.5 text-[11px] leading-snug ${isDarkMode ? 'text-slate-400' : 'text-slate-600'}`}>
                  {review.map((r, i) => (
                    <li key={`r${i}`} className="flex items-start gap-1.5">
                      <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0 text-amber-500" />
                      <span>{r}</span>
                    </li>
                  ))}
                  {item.gaps.map((g, i) => (
                    <li key={`g${i}`} className="flex items-start gap-1.5">
                      <XCircle className="w-3 h-3 mt-0.5 shrink-0 text-rose-500" />
                      <span>{g}</span>
                    </li>
                  ))}
                  {item.met.slice(0, 2).map((m, i) => (
                    <li key={`m${i}`} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3 h-3 mt-0.5 shrink-0 text-emerald-500" />
                      <span>{m}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
