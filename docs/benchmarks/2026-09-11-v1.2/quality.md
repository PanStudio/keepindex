# KeepIndex v1.2 Retrieval and Recall Quality

Deterministic, synthetic quality benchmarks for web retrieval ranking, the
real-shaped fused-evidence regression corpus, and saved-knowledge (Collections)
recall. All three suites run as part of `bun run test` and print their numbers
on every run; nothing here depends on a live model or network access.

## Web retrieval ranking (`server/retrieval.bench.test.ts`)

Six hand-labeled queries against a fixed candidate set that reproduces
SearXNG's raw multi-engine merge: duplicate URLs with different tracking
parameters, content-farm results, and off-topic noise. `rankWebResults` +
`selectDiversePack` is compared against the unranked engine order.

| Metric | Ranked pipeline | Raw engine order (baseline) |
| --- | :---: | :---: |
| Precision@3 | 0.833 | 0.5 |
| Precision@5 | 0.5 | 0.467 |
| MRR | 1.0 | 0.5 |

The suite also asserts, independently of these numbers: every query surfaces
a relevant source first; at least 5 of 56 planted duplicate pairs are
collapsed; no single publisher can own more than 3 of a diverse pack's slots
when the candidate pool supports it; ranking is deterministic and invariant
to candidate arrival order; and named content farms (w3schools,
geeksforgeeks, tutorialspoint, coursehero, scribd, pinterest, quora, csdn,
academia.edu) never reach the top 3.

## Real-shaped fused-evidence regression (`server/retrieval.real-shaped.test.ts`)

Two scrubbed 18-web + 18-vault candidate packs that exactly reproduce the
"18 candidates in, 0 web selected, 18 vault selected" failure shape observed
against a real partial-engine-outage query, with engine health and
provenance preserved and private content removed.

| Case | Candidates | Web selected | Vault selected | Gold sources selected |
| --- | :---: | :---: | :---: | :---: |
| `fictional-person-disambiguation` | 36 | 9 | 5 | 7 |
| `fictional-project-dependencies` | 36 | 12 | 5 | 7 |

Both cases also hold: selection never pads to the candidate count merely to
fill slots; every rejected candidate failed a relevance/coverage floor, never
an arrival-order accident; fusion is invariant under reversed and rotated
candidate order; and every required gold source is retained.

## Saved-knowledge recall (`server/recall-quality.test.ts`)

A labeled 30-item Collections library: 20 items meant to be found (6 saved
web excerpts, 6 saved local excerpts, 4 saved notes, 4 prose-only answers,
each built around one unique invented fact) and 10 items that exercise the
four recall exclusion rules the brief requires. Saved items are built through
the real `library.saveItem`/`createNote` path into an isolated in-memory
SQLite instance; recall runs through the production `library.recall` FTS5
query, not a mock.

| Metric | Value | Sample |
| --- | :---: | :---: |
| Recall@5 | 1.000 | 20 |
| MRR | 1.000 | 20 |

All 20 findable items rank first for their labeled query; none missed.
Recorded gate: Recall@5 ≥ 0.9 and MRR ≥ 0.9. Lowering either number in the
test is a quality regression, not a passing change.

Exclusion rules, each verified against the real `recall()` query rather than
asserted from the implementation:

| Rule | Verified behavior |
| --- | --- |
| Archived | Excluded from recall by default; recalled when `includeArchived: true` is passed explicitly. |
| Trashed | Never recalled, even with `includeArchived: true`. |
| Failed draft | Never recalled, even though the item's `status` stays `active`; a rejected draft cannot feed future synthesis. |
| Pointer-only (`local-pointers` preset) | Never recalled for its own content: no excerpt text was retained to index, so the underlying fact cannot surface through recall. |

## How to reproduce

```bash
bun test server/retrieval.bench.test.ts server/retrieval.real-shaped.test.ts server/recall-quality.test.ts
```

All three suites are deterministic (fixed synthetic fixtures, fixed clock
where relevant, in-memory SQLite) and produce the same numbers on every run.
