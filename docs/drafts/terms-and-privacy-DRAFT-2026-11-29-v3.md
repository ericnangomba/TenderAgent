# TenderAgent - Terms of Use and Privacy Notice
## DRAFT v3 for Eric's review - NOT for publication. [Bracketed] items are his decisions or facts to confirm before publishing.

Last updated: [publication date]

## 1. What TenderAgent does
TenderAgent analyses tender documents you upload or paste. It produces a compliance checklist and a downloadable bid skeleton (.doc) to help you prepare a response. Analysis is automated. You must check every result against the source tender document before relying on it.

## 2. Documents you may upload
Public or synthetic tender documents only. Do not upload confidential, restricted, or classified documents, or documents you are not permitted to share.

## 3. Accounts and free use
Every signed-in account receives 3 free analyses per calendar month, including accounts whose paid subscription has lapsed. The count resets on the first of each month.

## 4. Paid subscription
A paid subscription costs R250 per month and includes [60] analyses and [30] live tender lookups per month [60/30 provisional - Eric to confirm or adjust; R250 confirmed 27 Nov]. Payments are processed by Paystack. TenderAgent never sees or stores your card number. The subscription renews monthly until cancelled.

You can cancel at any time in either of these ways:
- Yourself, using the "Manage Subscription" link in Paystack's subscription emails (the activation email and the charge-reminder emails Paystack sends before each debit), which leads to a cancel option on your Paystack subscription profile; or
- By contacting [contact address], and we will cancel it for you and confirm by email.

Cancelling stops future charges. Your paid access continues until the end of the paid billing period, and your account then returns to the free 3-analyses tier. Refunds: [Eric's decision - e.g. "considered case by case" or "not offered for partial periods"].

## 5. What we store
- Your sign-in email and a hashed password. Passwords are never stored in readable form.
- Active sign-in sessions (a hashed session token and its expiry).
- Your company profile fields, kept until you delete them. If you supply a Tax Compliance Status (TCS) PIN, that specific field is stored encrypted when encryption is enabled in the deployment [verify PROFILE_FIELD_KEY at launch].
- Bid drafts and evidence notes you save, kept until you delete them. There is no automatic expiry for saved profiles or drafts.
- Monthly usage counters (how many analyses and lookups you used in the month).
- If you subscribe: your plan status and Paystack subscription references, and a record of payment events Paystack sends us (no card details).
- Analysis results are returned to you in the response. We do not keep a browsable history of your analyses on the server.

## 6. Deleting your account
You can ask us to delete your account by contacting [contact address]. Deletion requests are handled manually; there is no self-serve deletion today.

When you ask, we will confirm your request and tell you what will be deleted. An active paid subscription must be cancelled first (section 4). When a deletion is completed we confirm by email; if anything prevents completing it, we will tell you rather than leave the request unanswered.

Backup and recovery copies, and records held by Paystack, are removed on their own retention cycles and are not erased by an account deletion [observed 11 Nov 2026: database keeps a 6-hour point-in-time history; provider documentation describes 30-day managed backup retention - re-verify before publishing]. We do not claim instant or absolute erasure of every copy.

## 7. Who processes your data
- Front-end hosting: Netlify.
- Back end and database: a server operated by the owner; the database is a hosted Postgres service [observed 11 Nov 2026: Neon, US region - re-verify before publishing; do not describe storage as South-Africa-only].
- Analysis: document text is processed by language-model engines from a fixed server-side list. Depending on the deployment and your plan, that is a cloud service (Google Gemini) or local models running on the operator's own server, with automatic failover between them and a rules-based fallback engine. Cloud processing via Google Gemini is used only for subscribed accounts. [Which engines are enabled in the live deployment is unverified - verify at launch.]
- Live tender lookups: SerpApi and the public etenders.gov.za portal. Lookups send search queries, not your documents.
- Payments: Paystack (their own terms and privacy policy apply to the payment step, including their subscription emails).
- Error monitoring: Sentry, only if enabled in the deployment [verify SENTRY_DSN at launch].
- Email: TenderAgent does not currently send its own email. Account emails (verification, password reset) are planned; when enabled, they will be sent through [provider - Eric's decision].

## 8. No professional advice
TenderAgent is a preparation aid. It does not guarantee tender awards and is not legal, financial, or procurement advice.

## 9. Contact
[Eric to supply the contact address he wants customers to use.]

---
Notes for Eric (remove before publishing):
- No compliance certifications (e.g. POPIA) are claimed; the notice only describes actual practice.
- Settled decisions reflected without brackets: R250/month (your 27 Nov instruction), 3 free analyses/month for every sign-in including lapsed paid (27 Nov), public/synthetic-only uploads (standing restriction). Still open: the paid allowances 60/30 (provisional), refund policy, contact address, future email provider.
- Section 6 deliberately promises no completion time or absolute erasure: production self-serve deletion stays disabled and the restore-reconciliation operating procedure is not yet approved, so the published notice must not promise more than the manual request handling described. If you want the published text to promise completed erasure within a fixed period, that capability and its review come first.
- Section 5 wording verified against code on 29 Nov 2026: only the TCS PIN is field-encrypted (when PROFILE_FIELD_KEY is set); drafts/profiles persist until deleted; analysis results are response-only with no stored history.
- Section 4 cancellation wording is grounded in Paystack's support article "Cancelling your subscription to a Paystack business" (https://support.paystack.com/en/articles/2124226, edited 22 Sep 2026): the Manage Subscription link in Paystack's activation and charge-reminder emails leads to a cancel option; cancellation takes effect from the next payment date.
- Section 7 analysis wording reflects source (mastraEngine.ts, 29 Nov 2026): engines are tenant-selectable from a server-side allowlist (local Llama-3.1-8B / Gemma-2-9B, cloud Gemini 2.5 Flash, rules-based statutory engine), local-assigned analyses fail over to cloud and vice versa, and the cloud path is gated to subscribed accounts (allowCloudLlm). The engine noted in an older health check (Llama-3.1-8B-Instruct, local) is a dated observation, not proof of the current live engine.
- Dated observations (Neon region/history, backup windows) come from an 11 Nov 2026 read-only inspection and provider docs; re-verify them before publishing.
