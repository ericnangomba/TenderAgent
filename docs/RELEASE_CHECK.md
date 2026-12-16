# Release check before a one-SMME pilot

Six checks a person can follow, and the state of each as of 16 December 2026.
The synthetic half runs in the test suite; the live half needs the redeploy that
carries the corrected build, and is not run by the agent.

The tender's own document remains the final authority. Every verdict here is a
first pass over a public feed record, and the product says so in the email and in
the list.

## What the check covers

| # | Check | What passing looks like |
|---|---|---|
| 1 | Known match | A profile that meets every requirement the analysis read reads **Profile matches checks**, with the evidence for each requirement stated. |
| 2 | CIDB mismatch | A 5GB profile against a 7CE tender is never ready, and the reason names the class of works. An 8CE profile against 7CE is a match. |
| 3 | Recently closed | A tender is off the shortlist from its closing instant, not at the end of that day. A tender closing a minute later is still listed. |
| 4 | Shortlist and morning email agree | For one account, the same tender carries the same verdict in the list and in the 06:00 email, read from the same feed snapshot. Mandatory briefing, subcontracting, or other unverified returnables show **Manual review**, not a green match. |
| 5 | Separate accounts | One account's analysis changes that account's list and email only. The other account still reads "Requirements not read yet", and its email carries no trace of the first account. |
| 6 | Notices are not leads | A cancellation, regret letter, award notice or bidder list never appears in the shortlist or the 06:00 email and is never counted as open, while a genuine tender and an ordinary addendum stay eligible. The notice itself stays visible in Discovery, labelled. |

## Why check 6 exists

On 16 December an Eskom cancellation notice (E0526BMSERIC, "Cancellation of
Supply and delivery of Capex Modular Building and facilities at various Power
Stations") was one of the eight open tenders in a real 06:00 digest, marked
"closes today". Eskom's own addendum said the tender's validity had expired and
it would be re-advertised, so it was never an invitation to bid. The notice type
is now read from the record's own words, and a notice is excluded from the open
count, the shortlist and the email while staying visible in Discovery.

## The synthetic half (automated, passes today)

`test/release-check.test.ts` covers the six checks against the fixed implementation, with
synthetic tenders and synthetic accounts inside the test app. No live feed, no
real account, and mail goes to the test outbox only.

```
node --import tsx --test test/release-check.test.ts test/morning-shortlist.test.ts test/notice-types.test.ts
```

Both sides of check 4 read the same store with no sync between them, and the
seeded tenders close in 2099, so no closing instant can fall between the two
reads and turn a real match into an apparent mismatch. The test also asserts that
the list and the email cover exactly the same tenders.

## The live half (needs the redeploy, then approval)

Run only after the backend build changes, and only with the verification account
(`deploy-check@instinct.example`), never a customer or SMME account:

1. Read `https://apphosting.tail1cb332.ts.net:8443/version.json` and confirm the
   build stamp has moved off `local-1797107567693`.
2. Sign in as the verification account, pick a public tender from Discovery, and
   press Analyze. Its shortlist verdict must leave "Requirements not read yet".
3. A second account must still read "Requirements not read yet" for that tender.
4. A tender that closes during the check must disappear from the shortlist at its
   closing time, not at midnight.
5. The next 06:00 email for each account must repeat that account's own verdicts.
   This one waits for the following morning.

Anything that needs a real SMME, a real customer account, or a real tender
document is outside this check and outside the agent's authority.

## Official-source test cases

- [Kopanong Municipality, Bethulie sewer-works notice](https://kopanonglm.gov.za/tenders-posted/) (historical reference KLM/BET/SEWR/02/25-26): both a civil and a mechanical grade group are stated. Slash-form PE markers must be kept, not treated as plain grades. `test/cidb-compound-regression.test.ts` checks the grade clause through feed and document extraction, saved requirements, and the shortlist. This slice deliberately routes compound or unclear criteria to manual review, even when both classes appear on the profile; it does not decide briefing attendance or adjudication.
- **Pending fixture:** [eThekwini 1M-36458 Addendum 1, §§1–5](https://www.etenders.gov.za/home/Download/?blobName=76d4e4c3-28b9-411a-a4dc-f403b9f80859.pdf&downloadedFileName=1M-36458_Addendum_1__27-07-2026+Bidders.pdf#page=1). Verify changed closing and grade against the latest issuer pages without dropping the preserved briefing or acknowledgement requirement.
- **Pending fixture:** [Stellenbosch B/SM 28/27 bid notice, p. 2](https://stellenbosch.gov.za/wp-content/uploads/library/2026/Tender-BSM-28-27-Construction-of-basic-services-Enkanini-Informal-Settlements-Kayamandi.pdf#page=2). Verify that exact closing and compulsory attendance are independent gates.
