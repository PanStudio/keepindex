# Orchard Gateway configuration

Synthetic fixture for the KeepIndex live journey. Orchard Gateway is a fictional service.

## Listening port

Orchard Gateway listens on port 8743 by default. Set the `ORCHARD_PORT` environment
variable to choose another port. Releases before 2.0 listened on port 8080.

## Upstream probes

Health probes to upstream services are retried through a bounded queue. The queue holds
at most 32 probes; older probes are dropped first when it is full.

## Logging

Logs are written to standard output in JSON lines. Set `ORCHARD_LOG_LEVEL` to `debug`,
`info`, `warn`, or `error`.
