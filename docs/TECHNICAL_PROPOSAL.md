# Technical proposal draft

Thomas's feedback after using the app: after the analysis, a bidder should get a technical proposal written around their confirmed company information, on their own letterhead, with a budget for the tender period.

This is the safe first slice of that. It is deliberately a drafting aid, not a bid writer.

## What it does

- After an analysis, the results page offers **Draft technical proposal** (below the submission pack).
- The draft is built from two sources only:
  - **the tender's own text** - the technical criteria and points the document states, the requirements it states in its own words, and the contents list it suggests;
  - **the bidder's confirmed profile** - company name, registration, contacts, province, declared B-BBEE level, CIDB grading.
- Every section is editable in the app. Bracketed instructions show what to write; they are never filled in for the bidder.
- Anything missing is listed as a **gap** with where to get it (profile field, the tender document, the bidder's own pricing).
- Profile details are labelled as **saved earlier in the account**, not as confirmed in this draft. Saving a profile is not a fresh confirmation, and the draft says so.
- The budget multiplies **the bidder's own quantities and rates**: a per-month line uses the contract period, a once-off line uses the quantity typed in.
- A contract period read from the document is shown **provisional, with the sentence it came from**, and monthly lines are not totalled until the bidder confirms it. A period the bidder types is treated as theirs.
- **No VAT rate is assumed.** The bidder says whether prices include or exclude VAT and enters the percentage; until then the subtotal stands alone with no total.
- The draft can be copied as text or downloaded as a Word-compatible `.doc`.
- Closing with edits asks first: **Keep editing**, **Close, keep draft** (the draft stays in the tab) or **Discard and close**. Running a new check while a draft has edits asks before replacing it, and leaving the page warns.

## What it refuses to do

- It does not write claims about experience, staff, equipment, certifications or capacity. Those are prompts, not sentences the app supplies.
- It does not fill in a rate, a price, a VAT percentage, a contract period or a company detail. A missing value is a gap.
- It does not submit, send or file anything, and it does not replace the tender's official forms, the submission pack or the bid response skeleton.
- It saves nothing on the server. The draft lives in the browser tab until it is downloaded, consistent with the no-server-side-analysis-history rule.

## Letterhead and statutory documents: assessed, not built

- **Letterhead**: the exported document carries an explicit letterhead slot with instructions to paste the text into the bidder's own template. Uploading a letterhead is not available. An upload would put a customer's branded document, and any personal information in it, on the server and into any model path that touches uploaded text; that is the same confidential-upload gate that is still open for statutory documents.
- **Statutory documents** (tax clearance, CSD report, B-BBEE certificate, COIDA letter, bank letter): the draft only points at them. The app still does not accept them, because accepting them would require a retention, deletion and access policy that the product does not yet have.
- Both are behind the same gate. Neither is cleared by this change.

## Remaining gates and decisions

1. **Letterhead and statutory uploads** - needs the file-handling safeguards (storage location, retention, deletion, who can read a file) before any real client document is accepted.
2. **Model-written narrative** - the proposal text is prompts, not prose. Generating prose would need the model path, entitlement checks and an explicit rule set that stops it inventing capabilities. Not attempted here.
3. **Pricing guidance** - deliberately absent. Only arithmetic on the bidder's own numbers.
4. **Saving a draft** - drafts are not stored. If bidders ask to come back to a draft, that needs a storage and deletion decision first.
5. **Tender period extraction** - the contract period is read from the analysed text excerpt, so a period stated deeper in a long document is not seen. It is shown with the sentence it came from, marked unconfirmed, and stays editable.
6. **VAT** - the app neither decides whether VAT applies nor supplies a rate. If a suggested rate is ever added, it needs a dated, authoritative source (SARS) and the bidder's explicit acceptance.
