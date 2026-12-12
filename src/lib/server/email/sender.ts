/**
 * Outbound email abstraction. Today no live provider exists (no verified
 * sending domain, no provider account), so the only sender is the log/mock
 * sender below. The factory FAILS CLOSED on any other provider value: an
 * unrecognized EMAIL_PROVIDER means a config mistake, and config mistakes
 * must surface loudly instead of silently dropping verification email.
 *
 * Live provider adapters (Resend, Brevo, ...) plug into createEmailSender
 * later. They will need: a provider account (Eric's signup decision), an API
 * key from server env (never the client), and - for Resend - a verified
 * domain we own.
 */

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
  /** Optional HTML body. The plain text above is always kept as the alternative. */
  html?: string;
  /** Where a reply should go. A no-reply From keeps the sending domain clean
   *  while a person still receives what the reader writes back. */
  replyTo?: string;
  /** Extra mail headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
}

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface EmailSender {
  /** True only for a sender that actually delivers. The log sender records
   *  messages in memory and logs recipient and subject; nothing leaves the
   *  server, so any feature that depends on delivery must check this first. */
  readonly deliverable?: boolean;
  send(message: OutboundEmail): Promise<SendResult>;
}

/**
 * Mock sender: records every message in an in-process outbox and logs it.
 * Nothing ever leaves the server. The log line carries recipient and subject
 * ONLY - never the body, so no verification token can land in logs. Used by
 * default (provider unset or 'log'), and by tests, which read `outbox`.
 */
export class LogEmailSender implements EmailSender {
  readonly deliverable = false;
  readonly outbox: OutboundEmail[] = [];

  async send(message: OutboundEmail): Promise<SendResult> {
    this.outbox.push(message);
    console.log(`[email:log] to=${message.to} subject=${message.subject}`);
    return { ok: true, id: `log-${this.outbox.length}` };
  }
}

export interface EmailSenderConfig {
  /** EMAIL_PROVIDER env value. Unset or 'log'/'mock' selects the log sender. */
  provider?: string;
  /** Resend API key (server env only) and the From line on a verified domain. */
  apiKey?: string;
  from?: string;
  fetchImpl?: typeof fetch;
}

/** Resend over HTTPS. The key is read from server env and never logged. */
export class ResendEmailSender implements EmailSender {
  readonly deliverable = true;
  constructor(private apiKey: string, private from: string, private fetchImpl: typeof fetch = fetch) {}

  async send(message: OutboundEmail): Promise<SendResult> {
    try {
      const res = await this.fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: this.from, to: [message.to], subject: message.subject, text: message.text, ...(message.html ? { html: message.html } : {}), ...(message.replyTo ? { reply_to: message.replyTo } : {}), ...(message.headers ? { headers: message.headers } : {}) }),
        signal: AbortSignal.timeout(15_000),
      });
      const body: any = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: `resend ${res.status}` };
      console.log(`[email:resend] to=${message.to} subject=${message.subject}`);
      return { ok: true, id: typeof body.id === 'string' ? body.id : undefined };
    } catch {
      return { ok: false, error: 'resend not reachable' };
    }
  }
}

export function createEmailSender(config: EmailSenderConfig): EmailSender {
  const provider = (config.provider ?? 'log').trim().toLowerCase();
  if (provider === 'log' || provider === 'mock' || provider === '') {
    return new LogEmailSender();
  }
  if (provider === 'resend') {
    if (!config.apiKey || !config.from) {
      throw new Error('EMAIL_PROVIDER=resend is not available without RESEND_API_KEY and EMAIL_FROM. Unset EMAIL_PROVIDER to use the log sender.');
    }
    return new ResendEmailSender(config.apiKey, config.from, config.fetchImpl);
  }
  throw new Error(`EMAIL_PROVIDER=${provider} is not available. Use 'resend' or leave it unset.`);
}

export function verificationEmail(to: string, link: string): OutboundEmail {
  return {
    to,
    subject: 'Confirm your TenderAgent email address',
    text: [
      'Confirm this email address for your TenderAgent account:',
      '',
      link,
      '',
      'If you did not create this account, ignore this email.',
    ].join('\n'),
  };
}

export function passwordResetEmail(to: string, link: string): OutboundEmail {
  return {
    to,
    subject: 'Reset your TenderAgent password',
    text: [
      'A password reset was requested for your TenderAgent account:',
      '',
      link,
      '',
      'If you did not request this, ignore this email; your password is unchanged.',
    ].join('\n'),
  };
}
