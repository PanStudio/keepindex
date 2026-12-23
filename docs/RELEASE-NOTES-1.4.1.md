# KeepIndex v1.4.1 Release Notes

KeepIndex v1.4.1 fixes local search. Questions in plain words now find the right note, and short terms such as `I/O` and `C++` count.

## Search your notes

* **Short technical terms are searchable**: `C`, `R`, `C++`, `C#` and `I/O` were dropped from every local search. They now find the notes that use them, and `I/O` and `IO` find each other.
* **Plain questions work**: words such as "my", "say" and "make" could reject the right note, most often in a small folder. "What do my notes say about sourdough?" now finds the sourdough note.
* **One unfamiliar word no longer hides a note**: a short question can include an ordinary word your notes do not use, as long as a note covers enough of the rest.
* **Finding nothing still means nothing**: when a name, a number or a term such as `F#` is not in your notes, KeepIndex says so and does not cite other notes.

## Clearer wording about citations

* **No more "strong" answers**: the details under an answer called its citations strong, mixed or weak. That measured how many claims carry a citation, not whether the cited notes are about your question. The details now give the percentage and say that KeepIndex did not check this.
* **"Citations checked"** replaces "Evidence checks passed" under an answer, and "Checked answer" on saved answers.
* The API fields keep their names and values, including `status`.

## Search providers

* **No search starts after the deadline**: a search that was still waiting for its turn when time ran out could start anyway and count as a failed attempt. It no longer starts.

## For developers

* **Separate development stack**: `bun run dev:setup` gives a development checkout its own containers, data and ports, so it cannot replace the KeepIndex you use.
* **Panmorphic**: the repository is now `panmorphic/keepindex`.

## Known limitations

* **Two-word searches**: when your notes use only one of the two words, the note is found only if that word is its whole title.
* **Single letters**: a single letter in a note counts only as a capital. `C` does not find "written in c".
* **First search for a short term**: the first search for a term of one or two letters reads through your stored notes. In a test with 35,000 passages this took under one second. Later searches for the same term are faster until the index changes.
* **Collections**: saved items still use the old rules for short terms.
* **Relevance is not checked**: an answer can cite notes that do not answer your question. Open the citations when it matters.

## Upgrade

```bash
git pull
docker compose up -d --build
```

There is no database migration in v1.4.1, and you do not need to index your folders again.
