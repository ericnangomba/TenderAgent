import React, { useState } from 'react';
import { ArrowUpCircle, Building2, Users, Copy, Check, X, MessageCircle, CreditCard, Loader2 } from 'lucide-react';

interface UpgradeOptionsProps {
  isDarkMode: boolean;
  /** Server-reported: card checkout connected. When false, the Paystack
   *  option is labelled as not switched on BEFORE any click. */
  paymentsAvailable: boolean;
}

interface DialogProps {
  isDarkMode: boolean;
  onClose: () => void;
}

interface StandardDialogProps extends DialogProps {
  paymentsAvailable: boolean;
}

// Canonical WhatsApp composer links (user-initiated only - tapping opens the
// customer's own WhatsApp with this text; nothing is ever sent automatically).
const WHATSAPP_STANDARD =
  'https://wa.me/27798567196?text=Hi%21+I%27m+on+the+TenderAgent+Free+plan+and+I%27d+like+to+ask+about+upgrading+to+Standard+%28R250%2Fmonth%29.';
const WHATSAPP_ENTERPRISE =
  'https://wa.me/27798567196?text=Hi%21+I%27m+on+the+TenderAgent+Free+plan+and+I%27d+like+to+ask+about+the+Enterprise+plan+for+resellers+and+agents.';

const inquiryText = (plan: 'standard' | 'enterprise') =>
  plan === 'standard'
    ? "Hi! I'm on the TenderAgent Free plan and I'd like to ask about upgrading to Standard (R250/month)."
    : "Hi! I'm on the TenderAgent Free plan and I'd like to ask about the Enterprise plan for resellers and agents.";

const shell = (isDarkMode: boolean) =>
  `w-full max-w-md rounded-2xl border p-5 ${isDarkMode ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`;
const titleCls = (isDarkMode: boolean) => `text-sm font-bold ${isDarkMode ? 'text-slate-100' : 'text-slate-800'}`;
const bodyCls = (isDarkMode: boolean) => `text-xs leading-relaxed ${isDarkMode ? 'text-slate-400' : 'text-slate-500'}`;

const DialogFrame: React.FC<DialogProps & { title: string; children: React.ReactNode }> = ({ isDarkMode, onClose, title, children }) => (
  <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" role="dialog" aria-modal="true" aria-label={title}>
    <div className={shell(isDarkMode)}>
      <div className="flex items-center justify-between mb-3">
        <h4 className={titleCls(isDarkMode)}>{title}</h4>
        <button onClick={onClose} aria-label="Close" className={`p-1 rounded-lg ${isDarkMode ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>
          <X className="w-4 h-4" />
        </button>
      </div>
      {children}
    </div>
  </div>
);

const WhatsAppBlock: React.FC<{ isDarkMode: boolean; plan: 'standard' | 'enterprise' }> = ({ isDarkMode, plan }) => {
  const [copied, setCopied] = useState(false);
  const url = plan === 'standard' ? WHATSAPP_STANDARD : WHATSAPP_ENTERPRISE;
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
    <>
      <a
        href={url}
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
    </>
  );
};

type SubscribeState = 'idle' | 'busy' | 'not_configured' | 'error' | 'session' | 'already';

/**
 * Standard plan review: the in-app part of the upgrade. The customer checks
 * the plan, then continues to Paystack's hosted card checkout (card details
 * never touch TenderAgent). The plan activates only after the provider's
 * signed webhook confirms payment - never from the redirect alone. When the
 * operator has not connected Paystack yet, the server says so and the honest
 * fallback is the WhatsApp enquiry.
 */
export const StandardReviewDialog: React.FC<StandardDialogProps> = ({ isDarkMode, onClose, paymentsAvailable }) => {
  const [state, setState] = useState<SubscribeState>(paymentsAvailable ? 'idle' : 'not_configured');

  const subscribe = async () => {
    setState('busy');
    try {
      const r = await fetch('/api/billing/subscribe', { method: 'POST' });
      const d = await r.json().catch(() => null);
      if (r.ok && d?.success && typeof d.authorization_url === 'string') {
        window.location.assign(d.authorization_url);
        return;
      }
      if (r.status === 503 && d?.error === 'payments_not_configured') setState('not_configured');
      else if (r.status === 401) setState('session');
      else if (r.status === 409) setState('already');
      else setState('error');
    } catch {
      setState('error');
    }
  };

  return (
    <DialogFrame isDarkMode={isDarkMode} onClose={onClose} title="Review Standard">
      <div className={`rounded-xl p-3 mb-3 ${isDarkMode ? 'bg-slate-950' : 'bg-slate-50'}`}>
        <div className={`text-lg font-bold ${isDarkMode ? 'text-slate-100' : 'text-slate-900'}`}>
          R250 <span className={`text-xs font-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}>/ month, for one company</span>
        </div>
        <p className={`${bodyCls(isDarkMode)} mt-2`}>
          60 tender analyses and 30 live tender searches every month - far more than the Free plan's
          3 analyses.
        </p>
      </div>
      {state === 'not_configured' ? (
        <>
          <p className={`${bodyCls(isDarkMode)} mb-3`}>
            Card checkout isn't switched on yet, so you can't start Standard right now. Tap below and a
            ready-made message opens in your WhatsApp - we'll note your interest and tell you as soon as
            checkout is available. You check it and send it yourself - nothing is sent automatically.
          </p>
          <WhatsAppBlock isDarkMode={isDarkMode} plan="standard" />
        </>
      ) : (
        <>
          <p className={`${bodyCls(isDarkMode)} mb-3`}>
            Continue to Paystack's secure payment page to pay by card. Your card details are entered on Paystack,
            never in TenderAgent. Standard switches on only after your payment is confirmed.
          </p>
          <button
            onClick={() => { void subscribe(); }}
            disabled={state === 'busy'}
            className="flex items-center justify-center gap-1.5 w-full px-3 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold mb-3"
          >
            {state === 'busy' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CreditCard className="w-3.5 h-3.5" />}
            {state === 'busy' ? 'Contacting checkout...' : 'Continue to Paystack'}
          </button>
          {state === 'session' && (
            <p className={`text-xs mb-3 ${isDarkMode ? 'text-amber-400' : 'text-amber-600'}`}>Please sign in again, then retry.</p>
          )}
          {state === 'already' && (
            <p className={`text-xs mb-3 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`}>This workspace already has an active subscription.</p>
          )}
          {state === 'error' && (
            <p className={`text-xs mb-3 ${isDarkMode ? 'text-amber-400' : 'text-amber-600'}`}>Couldn't reach checkout just now. Please try again, or message us on WhatsApp below.</p>
          )}
          {state === 'error' && <WhatsAppBlock isDarkMode={isDarkMode} plan="standard" />}
        </>
      )}
    </DialogFrame>
  );
};

/**
 * Enterprise enquiry dialog. Multi-client accounts are still being built, so
 * the honest action is a user-initiated WhatsApp message to the TenderAgent
 * team (composer opens with a ready text; the customer reviews and sends it
 * themselves), plus a copy-to-clipboard fallback.
 */
export const EnterpriseDialog: React.FC<DialogProps> = ({ isDarkMode, onClose }) => (
  <DialogFrame isDarkMode={isDarkMode} onClose={onClose} title="Ask about Enterprise">
    <p className={`${bodyCls(isDarkMode)} mb-3`}>
      Multi-client accounts are still being built - the price and client limits will be shared once they're set.
      The quickest way is WhatsApp: tap below and a ready-made message about the Enterprise (for resellers and
      agents) plan opens in your WhatsApp. You check it and send it yourself - nothing is sent automatically.
      We'll confirm the exact terms and timing with you there.
    </p>
    <WhatsAppBlock isDarkMode={isDarkMode} plan="enterprise" />
  </DialogFrame>
);

/**
 * Upgrade path shown to Free-plan workspaces on the Account screen.
 * Standard reviews in-app and continues to Paystack's hosted checkout (when
 * the operator has connected it); Enterprise stays a WhatsApp enquiry.
 * Unsettled plan terms are stated as such - no invented offers or limits.
 */
export const UpgradeOptions: React.FC<UpgradeOptionsProps> = ({ isDarkMode, paymentsAvailable }) => {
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
        Want more than the Free plan? Standard starts right here; Enterprise is a WhatsApp enquiry.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className={planBox}>
          <div className="flex items-center gap-2 mb-1.5">
            <Building2 className={`w-4 h-4 ${isDarkMode ? 'text-emerald-400' : 'text-emerald-600'}`} />
            <span className={`text-sm font-semibold ${isDarkMode ? 'text-slate-200' : 'text-slate-800'}`}>Standard</span>
          </div>
          <div className={price}>R250 <span className={`text-xs font-normal ${isDarkMode ? 'text-slate-500' : 'text-slate-400'}`}> / month</span></div>
          <p className={`${body} mt-2`}>
            For one company. 60 analyses and 30 live tender searches every month. Pay by card on Paystack's
            secure page - your plan switches on once the payment is confirmed.
          </p>
          <button className={btn} onClick={() => setOpenPlan('standard')}>Review Standard plan</button>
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
      {openPlan === 'standard' && <StandardReviewDialog isDarkMode={isDarkMode} paymentsAvailable={paymentsAvailable} onClose={() => setOpenPlan(null)} />}
      {openPlan === 'enterprise' && <EnterpriseDialog isDarkMode={isDarkMode} onClose={() => setOpenPlan(null)} />}
    </div>
  );
};
