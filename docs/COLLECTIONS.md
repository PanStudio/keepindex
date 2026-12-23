# Collections User Guide

Collections in KeepIndex v1.2 provide a local system for preserving answers, research reports, source cards, and manual notes. Saved items stay on your computer within a dedicated SQLite schema, where they can be organized, edited, exported, and retrieved to ground future questions.

## Saving Knowledge

Whenever you complete a search, ask an AI question, or run a research task, you can save the result directly into Collections.

### Quick Save

Click the **Save** button beside an answer, or press `Ctrl+S` (`Cmd+S` on macOS). Quick save immediately captures the answer using your remembered default preset (which defaults to `complete`). A confirmation badge shows that the item has been stored.

### Save Presets and Component Policies

Clicking the arrow next to the Save button opens the Save Dialog. KeepIndex enforces an explicit save policy: excluding a component removes its data before storage. A component is never hidden through a cosmetic UI toggle; what you exclude is not stored in the database, included in exports, or indexed for recall.

KeepIndex defines eight component flags in `shared/library-policy.ts`:

1. `answer`: controls whether to save the `full` answer prose, only a highlighted `selection`, or `none`.
2. `citations`: boolean flag indicating whether citation markers and the claim-to-source mapping are preserved.
3. `excerpts`: controls whether supporting text excerpts are stored for `cited` sources, `all` retrieved candidates, or `none`.
4. `links`: boolean flag indicating whether public web URLs, browser-history URLs, and document titles are recorded.
5. `localPointers`: boolean flag indicating whether references to your local files (file path, resource root, start and end line coordinates) are retained. Local file contents are never copied under this flag.
6. `trail`: boolean flag indicating whether the research execution record (sub-queries, phases, source candidate counts, and query timings) is retained.
7. `runtime`: boolean flag indicating whether the model identifier, inference endpoint location, and token metrics are preserved.
8. `snapshots`: boolean flag indicating whether full fetched webpage text is preserved when KeepIndex retrieved an external page during deep research.

Seven presets configure these components automatically:

| Preset | Label | Description | Components Kept |
| :--- | :--- | :--- | :--- |
| `complete` | Complete response | Answer, citations, supporting excerpts, source links, local pointers, and the research record. | `answer: 'full'`, `citations: true`, `excerpts: 'cited'`, `links: true`, `localPointers: true`, `trail: true`, `runtime: true`, `snapshots: false` |
| `selection` | Selected passage | The highlighted answer text with the sources it cites. | `answer: 'selection'`, `citations: true`, `excerpts: 'cited'`, `links: true`, `localPointers: true`, `trail: false`, `runtime: false`, `snapshots: false` |
| `prose` | Prose only | Answer text without citations, links, or source excerpts. | `answer: 'full'`, `citations: false`, `excerpts: 'none'`, `links: false`, `localPointers: false`, `trail: false`, `runtime: false`, `snapshots: false` |
| `links` | Links only | Source URLs and titles without answer prose or source text. | `answer: 'none'`, `citations: false`, `excerpts: 'none'`, `links: true`, `localPointers: false`, `trail: false`, `runtime: false`, `snapshots: false` |
| `local-pointers` | Local pointers only | References to local files and line ranges. No file contents are copied. | `answer: 'none'`, `citations: false`, `excerpts: 'none'`, `links: false`, `localPointers: true`, `trail: false`, `runtime: false`, `snapshots: false` |
| `evidence` | Evidence only | The retrieved source text and attribution without the generated AI answer. | `answer: 'none'`, `citations: false`, `excerpts: 'all'`, `links: true`, `localPointers: true`, `trail: false`, `runtime: false`, `snapshots: false` |
| `trail` | Research trail | Queries, providers, selection counts, and claim-to-source mapping. | `answer: 'none'`, `citations: true`, `excerpts: 'none'`, `links: true`, `localPointers: true`, `trail: true`, `runtime: true`, `snapshots: false` |
| `custom` | Custom | Manually select any combination of the eight components. | Custom combination chosen by the user in the dialog. |

### Note Creation

You can create standalone notes directly in the workspace by clicking **New note** or via `POST /api/library/notes`. Notes support Markdown, manual tags, and collection memberships.

## The Collections Workspace

Open the Collections workspace by clicking **Collections** in the top navigation bar. The workspace is divided into three functional columns:

1. **Sidebar Navigation**: quick access to system views, user collections, saved views, and tags.
2. **Item List**: filterable and searchable list of saved cards.
3. **Item Detail**: viewer and editor for the selected saved item.

### System Navigation

The sidebar provides built-in filters for managing item states:

* **All saved**: active items across all collections.
* **Pinned**: items explicitly pinned to the top of list views.
* **Failed drafts**: generated answers that failed evidence grounding checks during retrieval. They are marked with an alert badge and excluded from recall until edited.
* **Archive**: items removed from active views but preserved for reference. Archived items are excluded from recall queries by default.
* **Trash**: items queued for permanent deletion.

### Collections and Tagging

Collections are flat, flexible groupings. An item can belong to multiple collections simultaneously or remain unassigned:

* **Create and Rename**: add a collection from the sidebar, or rename it inline.
* **Tags**: apply arbitrary case-insensitive tags to any item. The sidebar indexes all active tags with item counts.
* **Saved Views**: save your current combination of query text, kind filters, and status criteria as a named view via `POST /api/library/views`. Saved views appear in the sidebar for one-click access.

### List Filtering and Search

The list view supports multi-criteria filtering:

* **Search**: full-text search across titles, notes, and retained excerpts.
* **Item Kind**: filter by `answer`, `research`, `search`, `passage`, `source`, `sources`, or `note`.
* **Source Type**: filter by evidence origin (`web`, `history`, or `local`).
* **Answer Status**: filter by how the answer was checked (`accepted`, `extractive`, `unverified`, `failed_draft`, or `legacy`).
* **Date Range**: filter items captured before or after specific dates.

### Bulk Actions

Selecting multiple items in the list enables batch operations via `POST /api/library/bulk`:

* **Archive and Restore**: move selected items between active and archived states.
* **Trash and Untrash**: move items to trash or restore them to active status.
* **Add or Remove Collection**: assign or remove collection memberships for all selected items.
* **Add or Remove Tags**: update tags in batch.
* **Permanent Delete**: permanently delete selected trashed items.

## Item Detail View

Selecting an item displays its complete record in the detail panel.

### Metadata and Notes

* **Title**: editable title for the saved card.
* **User Note**: Markdown-capable note field for your thoughts, syntheses, or follow-ups.
* **Tags**: add, view, or remove tags.
* **Collection Memberships**: assign or remove collections from an inline picker.
* **Status Badges**: visual indicators show how an answer was checked: Citations checked (`accepted`; its citations resolve, but KeepIndex did not check that the sources answer the question), Source excerpts (`extractive`), Unverified answer (`unverified`), Failed draft (`failed_draft`), and Saved before v1.2 (`legacy`).

### Version History

Every edit to an item's body text creates a new version in `library_item_versions`:

* The version selector displays the history of revisions with timestamps and change reasons (`capture`, `edit`, `refresh`, `import`, `legacy`).
* Selecting an older version displays the exact markdown and citation graph from that point in time.
* Adding an edit saves version `N + 1` without modifying or deleting earlier versions.

### Evidence Ledger and Compare to Current File

The evidence ledger lists every source record associated with the item:

* **Evidence Metadata**: displays the title, URL, publication date, provider, and line coordinates.
* **Retained Excerpts**: displays the exact text preserved during save according to the component policy.
* **Compare to Current File**: for local files, KeepIndex queries `GET /api/library/evidence/:id/current` to verify the state of the original file on disk:
  * `unchanged`: the local file on disk still matches the saved content hash.
  * `changed`: the file on disk has been edited since the item was saved, displaying a side-by-side diff between the saved excerpt and current disk text.
  * `missing`: the file no longer exists at the recorded path.
  * `unauthorized`: the path is outside currently configured knowledge resource roots.

### Links and Related Suggestions

* **Explicit Links**: link items to other saved records with relationships such as `related`, `suggested`, or `derived`.
* **Topic Suggestions**: the engine analyzes semantic and term overlap across saved knowledge to suggest relevant connections via `GET /api/library/items/:id/related`.

### Ask Again

Clicking **Ask again** re-populates the main query box with the item's original question and retrieval mode. This allows you to re-run research over fresh web data or an updated local index without re-typing complex prompts.

## Recall Scopes and Retrieval Grounding

Saved knowledge can ground new search queries and AI answers.

### Configuring Recall Scopes

The **Collections scope control** beside the search bar provides three retrieval modes:

1. **Include saved** (`include`): the default setting. Searches your Collections alongside local files and web sources.
2. **Exclude saved** (`exclude`): disables recall from Collections, searching only files, history, or web.
3. **Only saved** (`only`): restricts search strictly to your saved Collections (equivalent to target `saved`).

You can also restrict recall to specific collections by selecting them in the scope dropdown.

### How Saved Evidence Appears in Answers

When saved knowledge satisfies a query:

* **Citation Notation**: saved passages receive `[S n]` citation markers (such as `[S1]` or `[S2]`), distinguishing them from web sources (`[n]`) and local files (`[L n]`).
* **Provenance**: the evidence card displays the item title, date saved, and `savedIn` collection names.
* **Prior-Answer Scoring**: when a saved item represents a previous AI-generated answer rather than a primary excerpt, KeepIndex applies a conservative score adjustment. This ensures that original primary evidence outranks secondary model-generated text.

## Lifecycle: Active, Archive, Trash, and Delete

KeepIndex defines clear transitions between lifecycle states:

```text
[Active] ──(archive)──> [Archived] ──(restore)──> [Active]
   │                         │
(trash)                   (trash)
   │                         │
   v                         v
[Trashed] ───────────────(restore)───────────────> [Active]
   │
(empty trash / permanent delete)
   │
   v
[Permanently Removed]
```

### Technical Semantics

1. **Active**: items are indexed in `library_fts`, appear in standard workspace views, and participate in recall queries.
2. **Archive**: items are marked `status = 'archived'`. They are removed from standard list views and excluded from default recall, but their citations, versions, and evidence remain untouched.
3. **Trash**: items are marked `status = 'trashed'`. They are immediately excluded from recall and standard views.
4. **Permanent Delete**: removes the item row, its version records, citation mappings, and membership rows:
   * **Shared Evidence Protection**: evidence records in `library_evidence` are content-addressed and shared across items. If an evidence record is referenced by other saved items, it is preserved. Only orphaned evidence records with zero remaining references are removed.
   * **Local File Safety**: deleting a saved item never deletes, moves, or alters the original local files on your computer.

## Export and Import

Collections data can be exported and imported without data loss.

### Exporting Knowledge

Navigate to the export dialog from the workspace sidebar:

* **Formats**: export as Markdown documents (packaged in a zip archive) or as a single structured JSON archive.
* **Privacy Preview**: before downloading, the preview screen (`GET /api/library/export/preview`) displays item counts, collection counts, and total byte sizes.
* **Omit Private Fields**: you can choose to strip personal notes, execution trails, and local file paths from the exported file.

### Importing Knowledge

Upload an exported JSON archive via `POST /api/library/import`:

* **Validation**: the server validates version compatibility, collection schemas, and evidence structures.
* **Conflict Handling**: if an imported item matches an existing item identifier, KeepIndex preserves both variants by allocating a new unique identifier to the incoming record and labeling it as an import.

## Upgrading from v1.1 to v1.2

KeepIndex v1.2 automatically migrates older saved answers from v1.1 installations:

1. **Server Rows Migration**: database migration `v8` renames the existing `collections` table to `legacy_collections_v1`. That table is never dropped and serves as a permanent recovery copy. On first server launch, the library service converts rows from `legacy_collections_v1` into normalized `library_items` and `library_evidence` records.
2. **Browser Saves Migration**: if you saved answers in earlier releases that resided in browser local storage, the frontend detects them on first load and imports them via `POST /api/library/import-legacy`.
3. **Preservation of Legacy Status**: all migrated records receive the `origin: 'legacy-server'` or `origin: 'legacy-browser'` flag and display the `Saved before v1.2` badge.
