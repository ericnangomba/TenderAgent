import React, { useState } from 'react';
import { ArrowUpCircle, Building2, Users, Copy, Check, X, MessageCircle } from 'lucide-react';

interface UpgradeOptionsProps {
  isDarkMode: boolean;
}

interface UpgradeRequestDialogProps {
  isDarkMode: boolean;
  plan: 'standard' | 'enterprise';
  onClose: () => void;
}

const planLabel = (plan: 'standard' | 'enterprise') =>
  plan === 'standard' ? 'Standard (R250/month)' : 'Enterprise (for resellers and agents)';

// Canonical WhatsApp composer links (user-initiated only - tapping opens the
// customer's own WhatsApp with this text; nothing is ever sent automatically).
const whatsappUrl = (plan: 'standard' | 'enterprise') =>
  plan === 'standard'
    ? 'https://wa.me/27798567196?text=Hi%21+I%27m+on+the+TenderAgent+Free+plan+and+I%27d+like+to+ask+about+upgrading+to+Standard+%28R250%2Fmonth%29.'
    : 'https://wa.me/27798567196?text=Hi%21+I%27m+on+the+TenderAgent+Free+plan+and+I%27d+like+to+ask+about+the+Enterprise+plan+for+resellers+and+agents.';

const inquiryText = (plan: 'standard' | 'enterprise') =>
  plan === 'standard'
    ? "Hi! I'm on the TenderAgent Free plan and I'd like to ask about upgrading to Standard (R250/month)."
    : "Hi! I'm on the TenderAgent Free plan and I'd like to ask about the Enterprise plan for resellers and agents.";

/**
 * Upgrade request dialog. Honest by design: the app has no payment channel,
 * so a plan cannot be switched on here. The available action is a
 * user-initiated WhatsApp message to the TenderAgent team (composer opens
 * with a ready text; the customer reviews and sends it themselves), plus a
 * copy-to-clipboard fallback for any other channel.
 */
export const UpgradeRequestDialog: React.FC<UpgradeRequestDialogProps> = ({ isDarkMode, plan, onClose }) => {
  const [copied, setCopied] = useState(false);
  const text = inquiryText(plan);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" role="dialog" aria-modal="true" aria-label="Upgrade request">
      <div className={`w-full max-w-md rounded-2xl border p-5 ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
        <div className="flex items-center justify-between mb-3">
          <h4 className={`text-sm font-bold ${isDarkMode ? 'text-slate-100' : 'text-slate-800'}`}>
            {plan === 'standard' ? 'Request Standard' : 'Ask about Enterprise'}
          </h4>
          <button onClick={onClose} aria-label="Close" className={`p-1 rounded-lg ${isDarkMode ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className={`text-xs leading-relaxed mb-3 ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          Plans can't be switched on inside the app yet. The quickest way is WhatsApp: tap below and a ready-made
          message about the {planLabel(plan)} plan opens in your WhatsApp. You check it and send it yourself -
          nothing is sent automatically. We'll confirm the exact terms and timing with you there.
        </p>
        <a
          href={whatsappUrl(plan)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-center gap-1.5 w-full px-3 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold mb-3"
        >
          <MessageCircle className="w-3.5 h-3.5" />
          Continue in WhatsApp
        </a>
        <details className={`text-xs ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`}>
          <summary className="cursor-pointer font-semibold mb-2">No WhatsApp? Copy the message instead</summary>
          <pre className={`whitespace-pre-wrap rounded-xl p-3 text-xs font-mono my-2 ${isDarkMode ? 'bg-slate-950 text-slate-300' : 'bg-slate-50 text-slate-700'}`}>{text}</pre>
          <button onClick={() => { void copy(); }} className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold ${isDarkMode ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-200 text-slate-700 hover:bg-slate-300'}`}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy message'}
          </button>
        </details>
      </div>
    </div>
  );
};

/**
 * Upgrade path shown to Free-plan workspaces on the Account screen.
 * No checkout, no card collection, no entitlement change: payments are
 * not connected. Unsettled plan terms are stated as such - no invented
 * offers or limits.
 */
export const UpgradeOptions: React.FC<UpgradeOptionsProps> = ({ isDarkMode }) => {
  const [openPlan, setOpenPlan] = useState<'standard' | 'enterprise' | null>(null);
  const card = `rounded-2xl border p-6 ${isDarkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200 shadow-sm'}`;
  const planBox = `rounded-xl p-4 border flex flex-col ${isDarkMode ? 'bg-slate-950 border-slate-800' : 'bg-slate-50 border-slate-200'}`;
  const heading = `text-sm font-bold uppercase tracking-wider ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`;
  const body = `text-xs leading-relaxed ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`;
  const price = `text-lg font-bold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`;
  const btn = 'mt-3 self-start px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white';

  return (
    <div className={card}>
      <div className="flex items-center gap-2.5 mb-4">
        <ArrowUpCircle className={`w-5 h-5 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
        <h3 className={heading}>Upgrade options</h3>
      </div>
      <p className={`${body} mb-4`}>
        Want more than the Free plan? These are the paid options we're setting up. You can't pay here yet - no card details are taken.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className={planBox}>
          <div className="flex items-center gap-2 mb-1.5">
            <Building2 className={`w-4 h-4 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
            <span className={`text-sm font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>Standard</span>
          </div>
          <div className={price}>R250 <span className={`text-xs font-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}> / month</span></div>
          <p className={`${body} mt-2`}>
            For one company. More analyses and live tender searches every month.
            We'll confirm the exact monthly limits with you before you pay anything.
          </p>
          <button className={btn} onClick={() => setOpenPlan('standard')}>Request Standard</button>
        </div>
        <div className={planBox}>
          <div className="flex items-center gap-2 mb-1.5">
            <Users className={`w-4 h-4 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
            <span className={`text-sm font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>Enterprise</span>
          </div>
          <div className={`text-sm font-semibold mt-1 ${isDarkMode ? 'text-slate-300' : 'text-slate-700'}`}>For resellers and agents</div>
          <p className={`${body} mt-2`}>
            Serve multiple client companies from one account. Multi-client accounts are still being built -
            the price and client limits will be shared here once they're set.
          </p>
          <button className={btn} onClick={() => setOpenPlan('enterprise')}>Ask about Enterprise</button>
        </div>
      </div>
      <p className={`${body} mt-4`}>
        Your Free plan stays as it is, with 3 free analyses every month.
      </p>
      {openPlan && (
        <UpgradeRequestDialog isDarkMode={isDarkMode} plan={openPlan} onClose={() => setOpenPlan(null)} />
      )}
    </div>
  );
};
