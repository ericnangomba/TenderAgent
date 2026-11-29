/**
 * Outbound email abstraction. Today no live provider exists (no verified
 * sending domain, no provider account), so the only sender is the log/mock
 * sender below. The factory FAILS CLOSED on any other provider value: an
 * unrecognized EMAIL_PROVIDER means a config mistake, and config mistakes
 * must surface loudly instead of silently dropping verification email.
 *
 * A Resend adapter exists (resend.ts) but is prepared DISABLED: selecting
 * EMAIL_PROVIDER=resend requires RESEND_API_KEY and EMAIL_FROM in the server
 * env and a verified sending domain on the provider account, none of which
 * are wired in production. Provider account, sending domain, DNS records and
 * env wiring are Eric's decisions/actions.
 */

import { ResendEmailSender } from './resend';

export interface OutboundEmail {
  to: string;
  subject: string;
  text: string;
}

export interface SendResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface EmailSender {
  /**
   * Whether messages actually leave the server. The log/mock sender is
   * false; real provider adapters are true. Gated journeys (password reset)
   * refuse to mount on a non-delivering sender: a recovery flow that only
   * logs its links recovers nothing, and /api/health must not advertise it.
   */
  readonly delivers: boolean;
  send(message: OutboundEmail): Promise<SendResult>;
}

/**
 * Mock sender: records every message in an in-process outbox and logs it.
 * Nothing ever leaves the server. The log line carries recipient and subject
 * ONLY - never the body, so no verification token can land in logs. Used by
 * default (provider unset or 'log'), and by tests, which read `outbox`.
 */
export class LogEmailSender implements EmailSender {
  readonly delivers = false;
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
  /** RESEND_API_KEY env value, required only when provider is 'resend'. */
  resendApiKey?: string;
  /** EMAIL_FROM env value (verified sender address), required for 'resend'. */
  emailFrom?: string;
}

export function createEmailSender(config: EmailSenderConfig): EmailSender {
  const provider = (config.provider ?? 'log').trim().toLowerCase();
  if (provider === 'log' || provider === 'mock' || provider === '') {
    return new LogEmailSender();
  }
  if (provider === 'resend') {
    // Fail closed: a half-configured live provider must surface loudly at
    // startup instead of silently dropping verification email.
    if (!config.resendApiKey || !config.resendApiKey.trim()) {
      throw new Error('EMAIL_PROVIDER=resend requires RESEND_API_KEY in the server env.');
    }
    if (!config.emailFrom || !config.emailFrom.trim()) {
      throw new Error('EMAIL_PROVIDER=resend requires EMAIL_FROM (a verified sender address) in the server env.');
    }
    // Lazy require avoided: static import keeps the module graph explicit.
    return new ResendEmailSender(config.resendApiKey, config.emailFrom);
  }
  throw new Error(
    `EMAIL_PROVIDER=${provider} is not available: no live email provider is configured. ` +
    `Unset EMAIL_PROVIDER (or set it to 'log') until a provider account and sending domain exist.`,
  );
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
