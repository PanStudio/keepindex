# Orchard Gateway 2.0.0 release note

Synthetic fixture for the KeepIndex live journey. Orchard Gateway is a fictional service.

Orchard Gateway 2.0.0, code-named Project Palewick, is the latest release.

## Changes

- The default port changed from 8080 to 8743. Set `ORCHARD_PORT=8080` to keep the
  previous behavior.
- Upstream probes now use a bounded retry queue with a 200 ms exponential backoff.
- The `/status` endpoint reports the configured port and the queue depth.
