# TenderAgent - Terms of Use and Privacy Notice
## DRAFT v4 for Eric's review - NOT for publication. [Bracketed] items are his decisions or facts to confirm before publishing.

Last updated: [publication date]

## 1. What TenderAgent does
TenderAgent analyses tender documents you upload or paste. It produces a compliance checklist and a downloadable bid skeleton (.doc) to help you prepare a response. Analysis is automated. You must check every result against the source tender document before relying on it.

## 2. Documents you may upload
Public or synthetic tender documents only. Do not upload confidential, restricted, or classified documents, or documents you are not permitted to share.

## 3. Accounts and free use
Every signed-in account receives 3 free analyses per calendar month, including accounts whose paid subscription has lapsed. The count resets on the first of each month.

## 4. Paid subscription
A paid subscription costs R250 per month and includes [60] analyses and [30] live tender lookups per month [60/30 provisional - Eric to confirm or adjust; R250 confirmed 27 Nov]. Payments are processed by [payment gateway - Eric's choice still open; Paystack is a candidate, not chosen]. TenderAgent never sees or stores your card number. The subscription renews monthly until cancelled.

You can cancel at any time in either of these ways:
- Yourself, using the gateway's self-serve cancellation. [If Paystack is chosen: the "Manage Subscription" link in its subscription emails (the activation email and the charge-reminder emails sent before each debit) leads to a cancel option on your Paystack subscription profile.] If a different gateway is chosen, its self-serve cancellation route replaces this paragraph before publication; or
- By contacting [contact address], and we will cancel it for you and confirm by email.

Cancelling stops future charges. Your paid access continues until the end of the paid billing period, and your account then returns to the free 3-analyses tier.

Refunds: South African law gives you a cooling-off right on online service agreements: if you have not used TenderAgent within 7 days of first subscribing, you may cancel for a full refund, paid within 30 days (section 44 of the Electronic Communications and Transactions Act 25 of 2002). [Whether this cooling-off right still applies once you have run an analysis within those 7 days depends on an unsettled interpretation of section 42(2)(d) of the same Act - legal review before publication is recommended; the conservative option is to honour the 7-day cooling-off even after use, which is Eric's discretionary policy choice, not a legal requirement.] After that, amounts already paid for the current billing period [are not refunded - Eric's decision; this is a policy choice within the legal baseline, not a legal requirement].

## 5. What we store
- Your sign-in email and a hashed password. Passwords are never stored in readable form.
- Active sign-in sessions (a hashed session token and its expiry).
- Your company profile fields, kept until you delete them. If you supply a Tax Compliance Status (TCS) PIN, that specific field is stored encrypted when encryption is enabled in the deployment [verify PROFILE_FIELD_KEY at launch].
- Bid drafts and evidence notes you save, kept until you delete them. There is no automatic expiry for saved profiles or drafts.
- Monthly usage counters (how many analyses and lookups you used in the month).
- If you subscribe: your plan status and payment-gateway subscription references, and a record of payment events the gateway sends us (no card details).
- Analysis results are returned to you in the response. We do not keep a browsable history of your analyses on the server.

## 6. Deleting your account
You can ask us to delete your account by contacting [contact address]. We record and acknowledge every request. There is no self-serve deletion today, and the procedure that completes a request is still being finalized: requests are completed in the order received once that procedure is operational, and we confirm completion by email. We do not promise a completion timeframe today. An active paid subscription must be cancelled first (section 4).

Backup and recovery copies, and records held by the payment gateway, are removed on their own retention cycles and are not erased by an account deletion [observed 11 Nov 2026: database keeps a 6-hour point-in-time history; provider documentation describes 30-day managed backup retention - re-verify before publishing]. We do not claim instant or absolute erasure of every copy.

## 7. Who processes your data
- Front-end hosting: Netlify.
- Back end and database: a server operated by the owner; the database is a hosted Postgres service [observed 11 Nov 2026: Neon, US region - re-verify before publishing; do not describe storage as South-Africa-only].
- Analysis: document text is processed by language-model engines from a fixed server-side list. Depending on the deployment and your plan, that is a cloud service (Google Gemini) or local models running on the operator's own server, with automatic failover between them and a rules-based fallback engine. Cloud processing via Google Gemini is used only for subscribed accounts. [Which engines are enabled in the live deployment is unverified - verify at launch.]
- Live tender lookups: SerpApi and the public etenders.gov.za portal. Lookups send search queries, not your documents.
- Payments: [payment gateway - Eric's choice still open; Paystack is a candidate]. The chosen gateway's own terms and privacy policy apply to the payment step, including its subscription emails.
- Error monitoring: Sentry, only if enabled in the deployment [verify SENTRY_DSN at launch].
- Email: TenderAgent does not currently send its own email. Account emails (verification, password reset) are planned; when enabled, they will be sent through [provider - Eric's decision; research recommendation in the notes: Resend free tier].

## 8. No professional advice
TenderAgent is a preparation aid. It does not guarantee tender awards and is not legal, financial, or procurement advice.

## 9. Contact
[Eric to supply the contact address he wants customers to use.]

---
Notes for Eric (remove before publishing):
- No compliance certifications (e.g. POPIA) are claimed; the notice only describes actual practice.
- Settled decisions reflected without brackets: R250/month (your 27 Nov instruction), 3 free analyses/month for every sign-in including lapsed paid (27 Nov), public/synthetic-only uploads (standing restriction). Still open: the paid allowances 60/30 (provisional), contact address, payment gateway choice (Paystack is a candidate), email provider (Resend recommended), and the partial-period refund policy choice (the statutory cooling-off wording is settled).
- Section 6 deliberately promises no completion route or timeframe: production self-serve deletion stays disabled and no manual erase procedure is approved yet, so the published notice must not imply a working deletion route. It describes intake and acknowledgement only. Publication of this section stays blocked until either the erasure capability exists or Eric approves intake-only wording as-is.
- Section 5 wording verified against code on 29 Nov 2026: only the TCS PIN is field-encrypted (when PROFILE_FIELD_KEY is set); drafts/profiles persist until deleted; analysis results are response-only with no stored history.
- Section 4 refund wording is grounded in the official Gazette texts fetched 29 Nov 2026 from gov.za: ECTA s44 (https://www.gov.za/sites/default/files/gcis_document/201409/a25-02.pdf, Government Gazette 23708) - cancel a services e-transaction without reason or penalty within 7 days of concluding the agreement, full refund within 30 days; and ECTA s42(2)(d) (same PDF) - s44 does not apply to services that began with the consumer's consent before the 7 days end. CPA s14 (https://www.gov.za/sites/default/files/gcis_document/201409/321864670.pdf) - natural-person consumers may cancel fixed-term agreements on 20 business days' notice with a reasonable cancellation penalty; it does not apply between juristic persons. Scope qualifications, verified in the same texts: ECTA defines "consumer" as a NATURAL PERSON end user (s1), so the statutory cooling-off covers sole proprietors but not company (juristic-person) customers; and whether running one analysis counts as the service "beginning with consent" under s42(2)(d) is an interpretation question, not settled text. The draft offers the cooling-off baseline to all customers as drafted - whether to extend it beyond the statutory natural-person scope is Eric's discretionary policy choice, not a legal requirement. The statutory baseline itself (7-day cooling-off where the service hasn't begun, for natural-person customers) is grounded; anything beyond it, and the partial-period refund, stays bracketed as Eric's choice. Both remain unpublished until Eric signs off; a legal review before publication is recommended for the s42(2)(d) interpretation.
- Section 4 cancellation wording is grounded in Paystack's support article "Cancelling your subscription to a Paystack business" (https://support.paystack.com/en/articles/2124226, edited 22 Sep 2026): the Manage Subscription link in Paystack's activation and charge-reminder emails leads to a cancel option; cancellation takes effect from the next payment date. This paragraph applies only if Eric chooses Paystack; it is bracketed as conditional, and Paystack remains a candidate, not a choice, until he decides.
- Email sender research (fetched 29 Nov 2026, for Eric's decision): RECOMMEND Resend free tier - $0, 3,000 emails/month with a 100/day cap and 1 sending domain (resend.com/pricing); Eric already has a Resend account, and the reset/verification code names Resend as the intended first adapter. Alternative: Brevo free - 300 emails/day (~9,000/month), no credit card, but sending requires their account approval and the product is marketing-oriented (brevo.com/pricing). Launch volume (verification + reset emails) is tens per day, so either fits; Resend is the better shape for transactional mail. Either provider needs a sending domain Eric owns - the Netlify subdomain cannot send; Resend's resend.dev test domain only delivers to the account owner's own address. If Eric does not own a suitable domain, registering one is a small cost and his decision.
- Section 7 analysis wording reflects source (mastraEngine.ts, 29 Nov 2026): engines are tenant-selectable from a server-side allowlist (local Llama-3.1-8B / Gemma-2-9B, cloud Gemini 2.5 Flash, rules-based statutory engine), local-assigned analyses fail over to cloud and vice versa, and the cloud path is gated to subscribed accounts (allowCloudLlm). The engine noted in an older health check (Llama-3.1-8B-Instruct, local) is a dated observation, not proof of the current live engine.
- Paystack is named as a candidate throughout, not the chosen processor: the gateway choice is still Eric's (29 Nov comparison delivered; his "Sure proceed" confirmed the comparison work only).
- Dated observations (Neon region/history, backup windows) come from an 11 Nov 2026 read-only inspection and provider docs; re-verify them before publishing.
