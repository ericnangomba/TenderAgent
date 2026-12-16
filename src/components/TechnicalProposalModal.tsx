import React, { useEffect, useMemo, useRef, useState } from 'react';
import { X, Download, Copy, Check, FileText, Plus, Trash2, AlertTriangle, ShieldQuestion } from 'lucide-react';
import type { IUserProfile } from '../lib/types/tender';
import {
  buildProposalDoc,
  buildProposalText,
  buildTechnicalProposalDraft,
  money,
  type BudgetBasis,
  type BudgetLineInput,
  type ProposalTenderInput,
  type VatTreatment
} from '../lib/utils/technicalProposal';

interface TechnicalProposalModalProps {
  open: boolean;
  onClose: () => void;
  tender: ProposalTenderInput;
  profile: IUserProfile;
  isDarkMode?: boolean;
  /** Told when the draft has edits, so the page can warn before replacing it. */
  onDirtyChange?: (dirty: boolean) => void;
}

interface LineState {
  id: string;
  description: string;
  unit: string;
  basis: BudgetBasis;
  quantity: string;
  rate: string;
}

const toNumber = (v: string): number | null => {
  const trimmed = v.replace(/\s/g, '').replace(/,/g, '.');
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
};

const inputClass = (dark: boolean) =>
  `w-full rounded-md border px-2 py-1.5 text-xs ${dark ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'}`;

/**
 * Editable technical-proposal draft. Everything it shows comes from the tender
 * text plus the bidder's saved profile, and the budget is the bidder's own
 * quantities and rates multiplied out. A contract period read from the document
 * stays provisional until the bidder confirms it, and no VAT rate is assumed.
 * Nothing is sent anywhere or saved to the account: the draft lives in this tab
 * until it is downloaded, and closing with edits asks first.
 */
export const TechnicalProposalModal: React.FC<TechnicalProposalModalProps> = ({ open, onClose, tender, profile, isDarkMode = false, onDirtyChange }) => {
  const [tab, setTab] = useState<string>('cover');
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [monthsValue, setMonthsValue] = useState<string>('');
  const [monthsConfirmed, setMonthsConfirmed] = useState<boolean>(false);
  const [monthsFromTender, setMonthsFromTender] = useState<boolean>(false);
  const [vat, setVat] = useState<VatTreatment>('not_stated');
  const [vatRate, setVatRate] = useState<string>('');
  const [lines, setLines] = useState<LineState[]>([]);
  const [copied, setCopied] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const monthsTouched = useRef(false);
  const lineSeq = useRef(0);

  const parsedMonths = toNumber(monthsValue);
  const parsedVatRate = toNumber(vatRate);
  const budgetLines: BudgetLineInput[] = useMemo(
    () => lines.map(l => ({
      id: l.id,
      description: l.description,
      unit: l.unit,
      basis: l.basis,
      quantity: toNumber(l.quantity),
      rate: toNumber(l.rate)
    })),
    [lines]
  );

  const base = useMemo(
    () => buildTechnicalProposalDraft({
      tender,
      profile,
      months: parsedMonths,
      monthsConfirmed,
      vat,
      vatRate: parsedVatRate,
      lines: budgetLines
    }),
    [tender, profile, parsedMonths, monthsConfirmed, vat, parsedVatRate, budgetLines]
  );

  // A contract period the document itself states is offered as a starting value
  // and is marked unconfirmed until the bidder accepts it. Nothing is assumed
  // when the document is silent.
  useEffect(() => {
    if (monthsTouched.current) return;
    if (base.budget.months !== null && monthsValue === '') {
      setMonthsValue(String(base.budget.months));
      setMonthsFromTender(true);
      setMonthsConfirmed(false);
    }
  }, [base.budget.months, monthsValue]);

  const dirty = Object.keys(edits).length > 0 || lines.length > 0 || monthsTouched.current || monthsConfirmed || vat !== 'not_stated' || vatRate !== '';

  useEffect(() => {
    if (!open || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [open, dirty]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const draft = useMemo(
    () => ({ ...base, sections: base.sections.map(s => (edits[s.id] !== undefined ? { ...s, body: edits[s.id] } : s)) }),
    [base, edits]
  );

  if (!open) return null;

  const activeSection = draft.sections.find(s => s.id === tab);
  const totalsWithheld = draft.budget.lines.length > 0 && !draft.budget.totalsComplete;
  const card = `rounded-lg border p-3 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`;
  const label = `text-[10px] uppercase tracking-wide font-semibold ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`;

  const addLine = () => {
    lineSeq.current += 1;
    setLines(prev => [...prev, { id: `line-${lineSeq.current}`, description: '', unit: '', basis: 'per_month', quantity: '', rate: '' }]);
  };
  const updateLine = (id: string, patch: Partial<LineState>) => setLines(prev => prev.map(l => (l.id === id ? { ...l, ...patch } : l)));
  const removeLine = (id: string) => setLines(prev => prev.filter(l => l.id !== id));

  const requestClose = () => {
    if (dirty) setConfirmClose(true);
    else onClose();
  };

  // Closing keeps the draft in this tab, so nothing is lost by accident. Discarding
  // is a separate, explicit choice.
  const keepAndClose = () => { setConfirmClose(false); onClose(); };
  const discardAndClose = () => {
    setEdits({});
    setLines([]);
    setMonthsValue('');
    setMonthsConfirmed(false);
    setMonthsFromTender(false);
    monthsTouched.current = false;
    setVat('not_stated');
    setVatRate('');
    setTab('cover');
    setConfirmClose(false);
    onClose();
  };

  const download = () => {
    const blob = new Blob([buildProposalDoc(draft)], { type: 'application/msword' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Technical_Proposal_${(draft.tender.reference || 'tender').replace(/[^a-zA-Z0-9_-]/g, '_')}.doc`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const copy = () => {
    void navigator.clipboard.writeText(buildProposalText(draft));
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs" role="dialog" aria-modal="true" aria-label="Technical proposal draft">
      <div className={`border rounded-xl shadow-2xl max-w-5xl w-full max-h-[92vh] flex flex-col overflow-hidden ${isDarkMode ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-800'}`} data-testid="proposal-modal">
        <div className={`px-4 sm:px-6 py-4 border-b flex flex-wrap items-center justify-between gap-3 ${isDarkMode ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="shrink-0 p-2 rounded-lg bg-emerald-100 text-emerald-800">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className={`font-semibold text-base ${isDarkMode ? 'text-white' : 'text-slate-900'}`}>Technical proposal draft</h3>
                <span className="text-[10px] uppercase bg-amber-100 text-amber-900 border border-amber-300 px-1.5 py-0.5 rounded font-semibold">Draft</span>
                {dirty && <span className="text-[10px] bg-slate-200 text-slate-700 border border-slate-300 px-1.5 py-0.5 rounded" data-testid="dirty-indicator">Unsaved edits</span>}
              </div>
              <p className={`text-xs truncate max-w-xl ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>{draft.tender.reference} · {draft.tender.title}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={copy} className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border ${isDarkMode ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'}`}>
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy text'}</span>
            </button>
            <button onClick={download} data-testid="download-proposal" className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white rounded-md">
              <Download className="w-3.5 h-3.5" />
              <span>Download Word (.doc)</span>
            </button>
            <button onClick={requestClose} aria-label="Close proposal draft" data-testid="close-proposal" className={`p-1.5 rounded-md ${isDarkMode ? 'text-slate-400 hover:text-white hover:bg-slate-800' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}>
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {confirmClose && (
          <div className={`px-4 sm:px-6 py-3 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${isDarkMode ? 'bg-rose-950/40 border-slate-800 text-rose-200' : 'bg-rose-50 border-rose-200 text-rose-900'}`} data-testid="close-confirm">
            <span className="flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0" />You have edits in this draft. Closing keeps them in this tab; discarding throws them away.</span>
            <span className="flex items-center gap-2">
              <button onClick={() => setConfirmClose(false)} data-testid="close-cancel" className={`px-2.5 py-1.5 rounded-md border font-medium ${isDarkMode ? 'border-slate-600 text-slate-200' : 'border-slate-300 bg-white text-slate-700'}`}>Keep editing</button>
              <button onClick={keepAndClose} data-testid="close-keep" className={`px-2.5 py-1.5 rounded-md border font-medium ${isDarkMode ? 'border-slate-600 text-slate-200' : 'border-slate-300 bg-white text-slate-700'}`}>Close, keep draft</button>
              <button onClick={discardAndClose} data-testid="close-discard" className="px-2.5 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-medium">Discard and close</button>
            </span>
          </div>
        )}

        <div className={`px-4 sm:px-6 py-2 border-b flex items-start gap-2 text-[11px] ${isDarkMode ? 'bg-amber-950/30 border-slate-800 text-amber-200' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <p>Not ready for submission. Built from the tender text and the company profile saved in your account, which is not re-checked here. It submits nothing and proves nothing. This draft stays in this browser tab; nothing is saved to your account.</p>
        </div>

        <div className={`px-4 sm:px-6 py-2 border-b flex items-center gap-2 overflow-x-auto text-xs ${isDarkMode ? 'bg-slate-950/40 border-slate-800' : 'bg-slate-100/60 border-slate-200'}`}>
          {draft.sections.map(s => (
            <button key={s.id} onClick={() => setTab(s.id)} className={`shrink-0 px-3 py-1.5 rounded-md whitespace-nowrap border ${tab === s.id ? (isDarkMode ? 'bg-slate-800 text-emerald-400 border-slate-700 font-medium' : 'bg-white text-emerald-800 border-emerald-300 font-semibold') : (isDarkMode ? 'text-slate-400 border-transparent hover:text-slate-200' : 'text-slate-600 border-transparent hover:text-slate-900')}`}>
              {s.title}
            </button>
          ))}
          <button onClick={() => setTab('budget')} data-testid="tab-budget" className={`shrink-0 px-3 py-1.5 rounded-md whitespace-nowrap border ${tab === 'budget' ? (isDarkMode ? 'bg-slate-800 text-emerald-400 border-slate-700 font-medium' : 'bg-white text-emerald-800 border-emerald-300 font-semibold') : (isDarkMode ? 'text-slate-400 border-transparent hover:text-slate-200' : 'text-slate-600 border-transparent hover:text-slate-900')}`}>
            Budget ({draft.budget.completeLines}/{draft.budget.lines.length})
          </button>
          <button onClick={() => setTab('gaps')} data-testid="tab-gaps" className={`shrink-0 px-3 py-1.5 rounded-md whitespace-nowrap border ${tab === 'gaps' ? (isDarkMode ? 'bg-slate-800 text-amber-300 border-slate-700 font-medium' : 'bg-white text-amber-800 border-amber-300 font-semibold') : (isDarkMode ? 'text-slate-400 border-transparent hover:text-slate-200' : 'text-slate-600 border-transparent hover:text-slate-900')}`}>
            Gaps ({draft.gaps.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4">
          {activeSection && (
            <div className="space-y-3">
              {activeSection.sourceText && (
                <div className={`${card} text-[11px] italic ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                  From the tender: "{activeSection.sourceText}"
                </div>
              )}
              <div>
                <div className={label}>Your text (editable)</div>
                <textarea
                  data-testid={`section-body-${activeSection.id}`}
                  aria-label={`${activeSection.title} text`}
                  value={activeSection.body}
                  onChange={e => setEdits(prev => ({ ...prev, [activeSection.id]: e.target.value }))}
                  rows={14}
                  className={`mt-1 w-full rounded-lg border p-3 text-xs leading-relaxed font-mono ${isDarkMode ? 'bg-slate-950 border-slate-800 text-slate-100' : 'bg-white border-slate-300 text-slate-800'}`}
                />
              </div>
              <p className={`text-[11px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
                Replace every [bracketed instruction] with your own words. Do not claim experience, staff, equipment or certificates you cannot support with evidence.
              </p>
              {activeSection.gaps.length > 0 && (
                <div className={`rounded-lg border p-3 text-[11px] ${isDarkMode ? 'border-amber-900 bg-amber-950/30 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'}`}>
                  <div className="font-semibold">Still missing in this section</div>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5">{activeSection.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
                </div>
              )}
              {activeSection.id === 'declarations' && (
                <div className={`${card} text-[11px] ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>
                  <div className="font-semibold mb-1">Letterhead and statutory documents</div>
                  <p>{draft.letterhead.note}</p>
                </div>
              )}
            </div>
          )}

          {tab === 'budget' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={label} htmlFor="proposal-months">Contract period (months)</label>
                  <input
                    id="proposal-months"
                    data-testid="proposal-months"
                    inputMode="numeric"
                    value={monthsValue}
                    onChange={e => {
                      monthsTouched.current = true;
                      setMonthsFromTender(false);
                      setMonthsValue(e.target.value);
                      setMonthsConfirmed(true);
                    }}
                    placeholder="Enter from the tender"
                    className={`mt-1 ${inputClass(isDarkMode)}`}
                  />
                  {monthsFromTender && !monthsConfirmed ? (
                    <div className={`mt-1.5 rounded-md border p-2 text-[10px] ${isDarkMode ? 'border-amber-800 bg-amber-950/30 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'}`} data-testid="months-provisional">
                      <div className="font-semibold">Read from the document - not confirmed</div>
                      {base.budget.monthsSource && <div className="italic mt-0.5">"{base.budget.monthsSource}"</div>}
                      <div className="mt-1">Monthly lines are not totalled until you confirm it.</div>
                      <button
                        type="button"
                        data-testid="proposal-months-confirm"
                        onClick={() => { setMonthsConfirmed(true); monthsTouched.current = true; }}
                        className={`mt-1.5 px-2 py-1 rounded border font-semibold ${isDarkMode ? 'border-amber-700 text-amber-200 hover:bg-amber-950' : 'border-amber-500 bg-white text-amber-900 hover:bg-amber-100'}`}
                      >
                        Confirm {monthsValue} months
                      </button>
                    </div>
                  ) : (
                    <p className={`text-[10px] mt-1 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                      {monthsValue
                        ? (monthsFromTender ? 'Confirmed from the document. Change it if the tender says otherwise.' : 'Entered by you. Check it against the tender document.')
                        : base.budget.periodChoices.length
                          ? 'The document states more than one period. Choose the one the tender means below.'
                          : 'The document text did not state a period. Enter it from the tender.'}
                    </p>
                  )}
                  {base.budget.periodChoices.length > 0 && (
                    <div className={`mt-1.5 rounded-md border p-2 text-[10px] ${isDarkMode ? 'border-amber-800 bg-amber-950/30 text-amber-200' : 'border-amber-300 bg-amber-50 text-amber-900'}`} data-testid="months-choices">
                      <div className="font-semibold">The document states more than one period</div>
                      <div className="mt-0.5">It does not say which one is the contract period. Pick the one the tender means:</div>
                      <div className="mt-1 flex flex-wrap gap-1.5">
                        {base.budget.periodChoices.map(c => (
                          <button
                            key={`${c.at}-${c.months}`}
                            type="button"
                            data-testid={`choose-months-${c.months}`}
                            onClick={() => {
                              monthsTouched.current = true;
                              setMonthsFromTender(true);
                              setMonthsValue(String(c.months));
                              setMonthsConfirmed(true);
                            }}
                            className={`px-2 py-1 rounded border font-semibold ${isDarkMode ? 'border-amber-700 text-amber-200 hover:bg-amber-950' : 'border-amber-500 bg-white text-amber-900 hover:bg-amber-100'}`}
                          >
                            Use {c.months} months
                          </button>
                        ))}
                      </div>
                      <ul className="mt-1 space-y-0.5 italic">
                        {base.budget.periodChoices.map(c => <li key={`${c.at}-${c.months}-phrase`}>"{c.phrase}"</li>)}
                      </ul>
                    </div>
                  )}
                  {base.budget.otherPeriods.length > 0 && (
                    <p className={`text-[10px] mt-1 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`} data-testid="other-periods">
                      Not used as the contract period: {base.budget.otherPeriods.map(c => `${c.months} months (${c.kind.replace('_', ' ')})`).join(', ')}.
                    </p>
                  )}
                </div>
                <div>
                  <label className={label} htmlFor="proposal-vat">VAT</label>
                  <select
                    id="proposal-vat"
                    data-testid="proposal-vat"
                    value={vat}
                    onChange={e => setVat(e.target.value as VatTreatment)}
                    className={`mt-1 ${inputClass(isDarkMode)}`}
                  >
                    <option value="not_stated">Not decided yet</option>
                    <option value="excluded">My prices exclude VAT</option>
                    <option value="included">My prices include VAT</option>
                  </select>
                  {vat !== 'not_stated' && (
                    <div className="mt-1.5">
                      <label className={label} htmlFor="proposal-vat-rate">VAT rate (%)</label>
                      <input
                        id="proposal-vat-rate"
                        data-testid="proposal-vat-rate"
                        inputMode="decimal"
                        value={vatRate}
                        onChange={e => setVatRate(e.target.value)}
                        placeholder="Enter your rate"
                        className={`mt-0.5 ${inputClass(isDarkMode)}`}
                      />
                      <p className={`text-[10px] mt-1 ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>No rate is assumed. Enter the rate that applies to you, and check it with SARS or your accountant.</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className={label}>Priced lines (your own rates)</div>
                  <button onClick={addLine} data-testid="add-budget-line" className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-semibold border whitespace-nowrap ${isDarkMode ? 'border-emerald-700 text-emerald-300 hover:bg-emerald-950' : 'border-emerald-600 text-emerald-700 hover:bg-emerald-50'}`}>
                    <Plus className="w-3.5 h-3.5" /> Add line
                  </button>
                </div>
                <p className={`text-[10px] ${isDarkMode ? 'text-slate-500' : 'text-slate-500'}`}>
                  A per-month line is multiplied by the contract period above, so it has no quantity box of its own. A once-off line takes the quantity you enter.
                </p>
                {draft.budget.lines.length === 0 && (
                  <p className={`text-[11px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>No lines yet. Add one line per item in the tender's pricing schedule. The app fills in no rates.</p>
                )}
                {lines.map(state => {
                  const line = draft.budget.lines.find(l => l.id === state.id);
                  if (!line) return null;
                  return (
                  <div key={line.id} className={`${card} space-y-2`} data-testid={`budget-line-${line.id}`}>
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                      <div className="sm:col-span-5">
                        <label className={label} htmlFor={`desc-${line.id}`}>What it covers</label>
                        <input id={`desc-${line.id}`} value={state.description} onChange={e => updateLine(line.id, { description: e.target.value })} placeholder="From the tender's pricing schedule" className={`mt-0.5 ${inputClass(isDarkMode)}`} />
                      </div>
                      <div className="sm:col-span-3">
                        <label className={label} htmlFor={`basis-${line.id}`}>Charged</label>
                        <select id={`basis-${line.id}`} value={state.basis} onChange={e => updateLine(line.id, { basis: e.target.value as BudgetBasis })} className={`mt-0.5 ${inputClass(isDarkMode)}`}>
                          <option value="per_month">Per month</option>
                          <option value="once">Once off</option>
                        </select>
                      </div>
                      {state.basis === 'once' && (
                        <div className="sm:col-span-2">
                          <label className={label} htmlFor={`qty-${line.id}`}>Quantity</label>
                          <input id={`qty-${line.id}`} inputMode="decimal" value={state.quantity} onChange={e => updateLine(line.id, { quantity: e.target.value })} placeholder="e.g. 3" className={`mt-0.5 ${inputClass(isDarkMode)}`} />
                        </div>
                      )}
                      <div className={state.basis === 'once' ? 'sm:col-span-2' : 'sm:col-span-4'}>
                        <label className={label} htmlFor={`rate-${line.id}`}>Your rate (ZAR)</label>
                        <input id={`rate-${line.id}`} inputMode="decimal" value={state.rate} onChange={e => updateLine(line.id, { rate: e.target.value })} placeholder="e.g. 1200" className={`mt-0.5 ${inputClass(isDarkMode)}`} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className={isDarkMode ? 'text-slate-300' : 'text-slate-600'}>
                        {line.complete ? `Amount: ${money(line.amount!)}` : line.problem || 'Not totalled yet'}
                      </span>
                      <button onClick={() => removeLine(line.id)} aria-label="Remove line" className={`p-1 rounded ${isDarkMode ? 'text-slate-400 hover:text-rose-400' : 'text-slate-500 hover:text-rose-600'}`}>
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </div>

              <div className={`${card} text-xs space-y-1`} data-testid="budget-totals">
                <div className="flex justify-between"><span>Subtotal{draft.budget.subtotalPartial ? ` (partial - ${draft.budget.completeLines} of ${draft.budget.lines.length} lines priced)` : ''}</span><strong>{draft.budget.subtotal !== null ? money(draft.budget.subtotal) : 'Not totalled'}</strong></div>
                <div className="flex justify-between"><span>{draft.budget.vat === 'included' ? 'VAT included' : 'VAT'}{draft.budget.vatRate !== null ? ` (${draft.budget.vatRate}%)` : ''}</span><strong>{draft.budget.vatAmount !== null ? money(draft.budget.vatAmount) : totalsWithheld ? 'Withheld' : 'Not calculated'}</strong></div>
                <div className="flex justify-between" data-testid="budget-total"><span>Total</span><strong>{draft.budget.total !== null ? money(draft.budget.total) : totalsWithheld ? 'Withheld until every line has a price' : 'Not totalled'}</strong></div>
                <ul className={`list-disc pl-4 pt-1 text-[10px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>{draft.budget.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </div>
            </div>
          )}

          {tab === 'gaps' && (
            <div className="space-y-3" data-testid="proposal-gaps">
              <p className={`text-xs ${isDarkMode ? 'text-slate-300' : 'text-slate-600'}`}>Everything still missing, and where to get it. The draft keeps these visible on purpose instead of filling them in.</p>
              {draft.gaps.length === 0 && <p className="text-xs text-emerald-700">No gaps recorded. Still check every line against the original tender.</p>}
              {(['header', 'technical', 'budget'] as const).map(area => {
                const items = draft.gaps.filter(g => g.area === area);
                if (!items.length) return null;
                return (
                  <div key={area} className={card}>
                    <div className={label}>{area === 'header' ? 'Your details' : area === 'technical' ? 'Technical content' : 'Budget'}</div>
                    <ul className="mt-1 space-y-1.5 text-xs">
                      {items.map(g => (
                        <li key={g.id}>
                          <span className={isDarkMode ? 'text-slate-100' : 'text-slate-900'}>{g.what}</span>
                          <span className={`block text-[10px] ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>Where: {g.where}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={`px-4 sm:px-6 py-2.5 border-t text-[11px] flex items-center gap-2 ${isDarkMode ? 'border-slate-800 bg-slate-950/60 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-500'}`}>
          <ShieldQuestion className="w-3.5 h-3.5 shrink-0" />
          <span>Your profile details are shown as saved, not as confirmed here. A closed draft stays in this tab until you discard it or run a new check, and this tab holds the only copy.</span>
        </div>
      </div>
    </div>
  );
};

export default TechnicalProposalModal;
