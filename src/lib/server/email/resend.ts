/**
 * Resend adapter - prepared DISABLED.
 *
 * Not live anywhere: EMAIL_PROVIDER defaults to the log sender, and selecting
 * 'resend' requires RESEND_API_KEY + EMAIL_FROM in the server env plus a
 * verified sending domain on the Resend account (currently none). The factory
 * fails closed without those, so this adapter cannot send until the
 * deployment wiring is deliberately completed.
 *
 * The API key is read from server env only and is never logged, never sent
 * anywhere but api.resend.com, and never included in error messages.
 */

import type { EmailSender, OutboundEmail, SendResult } from './sender';

const RESEND_API_URL = 'https://api.resend.com/emails';

type FetchLike = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ResendEmailSender implements EmailSender {
  readonly delivers = true;
  private readonly apiKey: string;
  private readonly from: string;
  private readonly fetchImpl: FetchLike;

  constructor(apiKey: string, from: string, fetchImpl?: FetchLike) {
    if (!apiKey || !apiKey.trim()) {
      throw new Error('ResendEmailSender requires a non-empty API key.');
    }
    if (!from || !from.trim()) {
      throw new Error('ResendEmailSender requires a non-empty from address.');
    }
    this.apiKey = apiKey;
    this.from = from.trim();
    this.fetchImpl = fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    if (typeof this.fetchImpl !== 'function') {
      throw new Error('ResendEmailSender needs a fetch implementation (Node 18+ global fetch).');
    }
  }

  async send(message: OutboundEmail): Promise<SendResult> {
    let response: { ok: boolean; status: number; json(): Promise<unknown> };
    try {
      response = await this.fetchImpl(RESEND_API_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
        }),
      });
    } catch {
      // Network/DNS failure. Deliberately generic: never echo request data.
      return { ok: false, error: 'resend request failed (network)' };
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }

    if (response.ok) {
      const id =
        payload && typeof payload === 'object' && typeof (payload as { id?: unknown }).id === 'string'
          ? (payload as { id: string }).id
          : undefined;
      return { ok: true, id };
    }

    // Provider rejected the send. Surface the HTTP status ONLY. Provider
    // response text is never passed through: validation messages can echo
    // request data (recipient address, subject, body fragments, tokens),
    // and this error string lands in logs and can reach client responses.
    return { ok: false, error: `resend send failed (HTTP ${response.status})` };
  }
}
