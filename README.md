# LogIQ API

The API accepts OpenTelemetry Protocol (OTLP) JSON traces and exposes a small read API for the LogIQ GenAI trace explorer.

## Run locally

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
```

The server listens on port `5000` by default. Set `PORT` to change it. Run `npm test` for the trace parsing and storage tests.

## OTLP trace ingestion

Configure an OTLP/HTTP JSON exporter to send traces to:

```text
http://localhost:5000/v1/traces
```

The endpoint accepts the OTLP JSON `resourceSpans` structure and returns the standard OTLP success shape:

```json
{ "partialSuccess": {} }
```

The explorer currently displays service, span name, start time, duration, status, GenAI provider/model/operation, and input/output token attributes when supplied. It only retains an allowlist of attributes; prompt/completion attributes, span events, and status messages are not retained. Do not put sensitive data in span names or allowed attribute values.

## Read API

- `GET /api/traces?limit=100` returns recent trace summaries.
- `GET /api/traces/{traceId}` returns one summary and its spans.

## Prototype limitations

This is an early, single-process prototype—not a production telemetry backend:

- Traces are held in memory (up to 10,000 spans) and disappear when the API restarts.
- Authentication, tenant isolation, durable storage, retention policies, and rate limiting are not implemented.
- CORS is currently permissive. Put the API behind trusted authentication and network controls before sending private telemetry or exposing it publicly.
- OTLP partial-success reporting and protobuf encoding are not implemented; this version supports OTLP JSON only.

The legacy `POST /api/analyze` website check remains available, but its response is a one-time check and is not historical uptime monitoring.

## Contributing and license

See [CONTRIBUTING.md](CONTRIBUTING.md). The API repository is licensed under the MIT License; see [LICENSE](LICENSE).
