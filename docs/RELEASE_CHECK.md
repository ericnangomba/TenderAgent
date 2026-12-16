# Release check before a one-SMME pilot

Five checks a person can follow, and the state of each as of 16 December 2026.
The synthetic half runs in the test suite; the live half needs the redeploy that
carries the corrected build, and is not run by the agent.

The tender's own document remains the final authority. Every verdict here is a
first pass over a public feed record, and the product says so in the email and in
the list.

## What the check covers

| # | Check | What passing looks like |
|---|---|---|
| 1 | Known match | A profile that meets every requirement the analysis read reads **Looks ready**, with the evidence for each requirement stated. |
| 2 | CIDB mismatch | A 5GB profile against a 7CE tender is never ready, and the reason names the class of works. An 8CE profile against 7CE is a match. |
| 3 | Recently closed | A tender is off the shortlist from its closing instant, not at the end of that day. A tender closing a minute later is still listed. |
| 4 | Shortlist and morning email agree | For one account, the same tender carries the same verdict in the list and in the 06:00 email, read from the same feed snapshot. |
| 5 | Separate accounts | One account's analysis changes that account's list and email only. The other account still reads "Requirements not read yet", and its email carries no trace of the first account. |

## The synthetic half (automated, passes today)

`test/release-check.test.ts` runs all five against the fixed implementation, with
synthetic tenders and synthetic accounts inside the test app. No live feed, no
real account, and mail goes to the test outbox only.

```
npm test -- test/release-check.test.ts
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
