# Compliance reliability benchmark (isolated, deterministic)
This harness uses the actual `readDocumentText`, `executeRfpPipeline`, shortlist and application-readiness functions. No credentials, paid model, bidder accounts, portal requests or production services are used. The statutory engine is selected; HTTP fetches are blocked. OCR is deliberately disabled for this comparison: unreadable and blank pages remain separate coverage deficits. Raw PDFs are re-parsed, never scored from labels or cached answer text. Document paths must be beneath the supplied manifest directory; SHA-256 and page-count mismatches are reported. This is not a legal/compliance guarantee or a human-validated evaluation.

## Running
```sh
npm ci
node --import tsx benchmark/run.ts --out /tmp/tender-synthetic.json
node --import tsx benchmark/probe-model.ts
# Original engine comparison against a frozen checkout using its locked dependencies:
node --import tsx benchmark/run.ts --engine-root /path/to/frozen-original --out /tmp/tender-original.json
node --import tsx benchmark/run.ts --engine-root /path/to/frozen-original --manifest /path/to/manifest.json --out /tmp/tender-original-draft.json
node --import tsx benchmark/run.ts --manifest /path/to/manifest.json --out /tmp/tender-candidate-draft.json
```
The manifest may be a single pack, a list, or `{"packs":[...]}`. Each pack has `id,ref,issuer,sector,closedAt,packStatus,documents,requirements`; each document has `id,path,pageCount,sha256,url?,textPath?`; each independently drafted label has `id,documentId,page,section,shortEvidence,requirement,effect,condition,reviewStatus`. Effects: mandatory, preference_points, technical_threshold, conditional, optional, unclear. `textPath` is not a substitute for a missing/unreadable original. Supplied corpus quotes are redacted from the exported result by default; the benchmark retains candidate IDs, source IDs/pages, digests and comparison counts, not bidder identities or raw document text. Keep all public-corpus artifacts outside Git and do not use protected payloads.

Metrics are deliberately strict: a scored assertion must agree in effect, have a uniquely verifiable source quote on the same document/page, and overlap the labelled evidence after whitespace normalization. A candidate cannot match two labels. Draft labels are not necessarily exhaustive; unmatched assertions need human review and are not conclusively false positives. Report precision/recall agreement separately from critical mandatory/technical-threshold recall, false-ready scenarios, source citation coverage, unreadable pages and unresolved/abstained claims. 'Unclear' never counts as a correct asserted obligation. The positive readiness control requires explicit synthetic evidence notes; it is not an automated profile match. A zero-known-critical-miss gate cannot establish complete real-world coverage. Independent adjudication plus source/pack coverage remain mandatory promotion gates; no legal accuracy claim follows from any selected draft labels.

The generated synthetic PDFs and authored labels exercise later-page mandatory clauses, non-obligatory references and negation, preference points, technical threshold, conditional alternatives, conflicting addenda, incomplete page text and on-file-only false-readiness. The model probe intercepts the actual local-runner call with synthetic JSON and never contacts a model. The candidate deliberately limits model metadata context to the original 10k characters but independently scans the entire supplied text for evidence. Capacity limits, unknown page numbers, unreadable pages and pack completeness are surfaced; no missing obligation is inferred.

### Frozen candidate review (not release-ready)
The 10-pack development comparison used 22 original PDF files (956 declared
pages; 931 readable with OCR off) and 169 non-exhaustive agent-draft labels.
The strict exact normalized source/document/page/effect metric found 1/169
matches (1/131 critical) on the original engine; both candidate iterations
found 15/169 (12/131 critical). The second candidate retains section heading
context and separately cites the child row; it preserves multiple explicit
technical stages and reports no single controlling percentage. It distinguishes
non-disqualifying points and explicit non-applicability. There are 2,919
candidate rows, all with source citations, including 2,046 unclear rows; 858
assertions did not match draft labels and require adjudication. This is not an
improved real-world accuracy claim. A real, exhaustive adjudicated benchmark,
layout-aware tables/OCR, equivalent-source handling, and independent held-out
evaluation remain essential. The second candidate's scalar threshold was
unconfirmed on nine of ten packs; one emitted 70, not proof that 70 is its
controlling threshold. No false-ready result was observed on the chosen
synthetic profile and these packs, which does not establish general safety.

The offline vetted subset passed 116/116 tests, client typecheck, frontend and
server builds. Synthetic benchmark: 14/14 known labels, 8/8 critical, 22/22
citations, two unmatched assertions, six abstentions and zero false-ready
scenarios. The full suite and authenticated browser journey have not been
verified in this environment. The promotion gate is false and the zero-critical
miss gate fails on the real draft corpus. No corpus documents, quotes, bidder
identities, credentials, production records, or external AI requests are
included in this branch. Do not merge/deploy until the promotion gates and
independent validation are met.
