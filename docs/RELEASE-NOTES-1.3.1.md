# KeepIndex v1.3.1 Release Notes

KeepIndex v1.3.1 is a correctness release. Agents get line numbers they can cite, a search engine or AI host that never answers no longer stalls a question, and `keepidx doctor` describes a running but degraded KeepIndex accurately.

## Use KeepIndex from your agent

* **Numbered reads**: `keepindex_read` prints each line with its number and a header naming the file, the line range, and the file's length, so an agent can cite `file:line` straight from what it read.
* **Editor-accurate line ranges**: a file that ends with a newline no longer gains a phantom empty last line. Search hits, reads, and the file view report the same line numbers your editor shows.
* **Older indexes**: an index built before v1.3.1 keeps the old end line, one past the real last line, for files that have not changed since. Reads are already correct. Search hits correct themselves when a file's content changes, or after **Clear complete index** in the knowledge settings and indexing again; indexing the same folder again skips unchanged files and does not correct them.
* **KeepIndex on a non-default port**: when KeepIndex runs on a port other than 5173, set `KEEPINDEX_URL` to its address before starting your agent, and trust the server for that port with `pancode mcp trust keepindex --allow 127.0.0.1:<port>`. The plugin README and skill now say so.

## Search engines and health

* **No more hanging on an unreachable host**: when SearXNG or another search provider sits on a host that never answers, which is how a powered-off machine often looks, each search attempt now ends at the request deadline instead of waiting indefinitely. The failure reads as the provider not answering in time.
* **Timeouts count toward the engine circuit breaker**: three consecutive timeouts now rest a provider, the same as three refused connections or rate limits, so later questions fail fast instead of waiting out the deadline again. Cancelling a question does not reset or add to that count.
* **Discovery stops after an unreachable engine**: when the first discovery search times out or finds the provider unavailable, KeepIndex skips the remaining discovery searches for that question instead of waiting once per search. A rate-limited search still continues.
* **`keepidx doctor` waits for a degraded KeepIndex**: doctor reported a running KeepIndex as not running, and its port as taken by an unrecognized service, when the health check took longer than 2.5 seconds because the AI connection or SearXNG was unreachable. It now allows 10 seconds.
* **Clearer port lines in doctor**: a free SearXNG or AI port now reads as free with nothing listening there yet, instead of a bare "available" beside "unreachable".

## For developers

* **Correctness corpus messages**: in `--retrieval-only` runs, a question that ends without a source pack now reports the server's own reason, such as search being unavailable, and harness errors show how long the case actually took instead of 0.0 seconds.

## Known limitations

* **Unchanged files in older indexes** keep their old end line in search hits, as described above.
* **Search deadline per provider**: the search deadline applies to each provider's chain of attempts, not to the whole request. With three or more candidate providers, two at a time, a search could take about twice the deadline. Today at most two non-billable providers are offered, so this does not happen yet.
* **Research with no AI connection**: the research planner still waits for its own AI deadline before falling back to a deterministic plan, so a research question can take a few minutes when both the AI connection and SearXNG are unreachable. It no longer hangs.
* **`keepidx doctor` checks the environment's endpoints**: doctor probes the SearXNG and AI addresses from your environment and `.env`, not the ones the running KeepIndex uses, even when `--url` points elsewhere.

## Upgrade

```bash
git pull
docker compose up -d --build
```

There is no database migration in v1.3.1. To correct line ranges for unchanged files, use **Clear complete index** in the knowledge settings and index your folders again. Your original files are not touched.
