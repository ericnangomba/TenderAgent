# TenderAgent paid-release spec

## First buyer and product promise

An owner-operated South African contractor gets a traceable first-pass answer about a specific public opportunity before spending time preparing the bid. TenderAgent assists with review; it does not certify compliance, promise an award, or submit a bid. A public sample must be useful before sign-up.

## Slice 1: shortlist accuracy

**In scope:** Make extracted briefing, subcontracting and other returnable checks visible and unresolved until human review. Never grant a second PE grade uplift when the tender already names the lower grade. An unreadable stated CIDB grade must not pass. Use explicit profile-evidence language in the shortlist and digest. Cover the same result at the API and digest boundary.

**Architecture:** The pure shortlist ranker remains the single decision path used by the API and email. Keep the current verdict enum for compatibility; append evidence and a manual-review flag. No schema migration, new provider, or production test credentials.

**Design:** Preserve the existing layout and palette. An amber "Manual review" status with a specific action belongs above confirmed profile evidence. "Profile matches checks" never implies eligibility or an official approval. Use text plus icon, not color alone.

**Acceptance:** Genuine matches stay ranked; unchecked stays unchecked; known unresolved evidence never shows a green result; notices and closed tenders stay out of the shortlist and digest; the two surfaces agree; no account cross-contamination.

## Not in this slice

- Automated go/no-go or submission, payment activation, changes to user accounts, or deployment.
- Tender-level claims about every annex or addendum. Unknown deadlines, changed attachments, and complex tender wording need a separate source-reconciliation gate against official documents.
- Any new upload, scoring or commercial claim that has not been tested and reviewed on the exact production configuration.

## Public release gates

1. **Bid evidence:** human-reviewed fixture set across one trade; reconcile cancellation/re-advertisement, official addenda and exact SAST cutoffs; every mandatory decision is cited to the official pack with a page/section or says unknown.
2. **Buyer journey:** on a real phone, a synthetic buyer opens a public example, reviews one tender, retains a useful checklist, and understands what the price buys and how to get support. Check an unavailable/stale feed and retry after an interrupted request.
3. **Data and billing:** second-account isolation; upload and model-processing disclosures; support-led deletion scoped to what production actually supports; checkout success, cancellation, duplicate confirmation, and refund/support route in provider test mode. No charge or customer data in release tests.
4. **Operations:** verify both frontend and backend revision, isolate fixtures and mail, run build/typecheck and regression suite, rehearse backup restore and rollback on a disposable database, and confirm an operator can see stale feed and failed digest alerts. Verify the digest against the signed-in shortlist.
5. **Paid pilot:** invite one trade only after the core release gates pass. Record buyer completion, time spent, corrections and repeat payment; no broad launch or ads based on a demo.
