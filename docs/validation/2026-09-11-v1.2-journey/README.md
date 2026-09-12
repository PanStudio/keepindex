# Live validation artifacts

These artifacts support the [journey report](../2026-09-11-v1.2-journey.md).
They are evidence of execution, not a claim that v1.2 passed release validation.

- `runtime-final.json`: final default-model health, exact Lemonade options,
  disabled tier configuration, and zero active synthetic saved items.
- `log.ndjson`: all recorded attempts, the final full traversal, the focused
  organization rerun, and reversible cleanup of 17 synthetic saves. Source
  arrays are reduced to counts; raw paths, stack paths, and private source
  excerpts are omitted. ANSI formatting is removed from errors.
- `corpus-final.json`: final unchanged corpus run on the final implementation
  (`ce1cdde`), with the timestamp guard, original runtime, and no saved fixtures.
- `corpus-final.txt`: the unchanged local-default corpus run at approximately
  00:19–00:21 UTC, before the final ISO timestamp guard.
- `tiers-initial.json`: the explicit local Quick and initial Deep requests.
- `tier-deep-final.json`: the Deep request after increasing its timeout; it
  exhausted its response budget without an answer.
- Numbered PNGs: real browser captures of public/synthetic validation content.
  Filenames are reusable checkpoints and may come from different attempts.
  In particular, the source-preview and include/exclude screenshots include
  earlier runs; consult the log and report rather than inferring a single
  passing run from the images. Full-page captures retain the browser's fixed
  navigation and follow-up controls at their capture position.
- `follow-up-synthetic.png`: mocked answer/source data used to inspect the
  new conversation layout and citation interaction. It is not live-model
  quality evidence.

Raw working logs and failure screenshots were copied outside the repository
before sanitization. The published record retains failures and request IDs
without including hidden model reasoning or unrelated private excerpts.
