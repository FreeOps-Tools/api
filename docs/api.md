# LogIQ API endpoints

The API listens on port `5000` by default. Set `PORT` to use another port.

## `POST /v1/traces`

Accepts OTLP/HTTP JSON trace export payloads with `resourceSpans`, `scopeSpans`, and `spans`.

```sh
curl -X POST http://localhost:5000/v1/traces \
  -H 'Content-Type: application/json' \
  --data '{"resourceSpans":[]}'
```

Success response:

```json
{ "partialSuccess": {} }
```

Malformed payloads return `400`; requests larger than 1 MB are rejected by the JSON body parser. A payload is limited to 5,000 spans.

The API exposes only allowlisted non-content attributes to the UI. It does not retain prompt/completion attributes, span events, or status messages.

## `GET /api/traces?limit=100`

Returns recent trace summaries, with a maximum result limit of 100:

```json
{
  "traces": [{
    "traceId": "1234567890abcdef1234567890abcdef",
    "name": "agent run",
    "serviceName": "checkout-agent",
    "startedAt": "2025-01-01T00:00:00.000Z",
    "durationMs": 500,
    "spanCount": 2,
    "genAiCallCount": 1,
    "inputTokens": 30,
    "outputTokens": 12,
    "models": ["gpt-4.1"],
    "providers": ["openai"],
    "hasError": false
  }]
}
```

## `GET /api/traces/{traceId}`

Returns one trace summary and its spans. Each span includes its identifiers, name, timing, service, status code, and allowlisted attributes. Unknown trace IDs return `404`.

## Legacy endpoint: `POST /api/analyze`

Accepts `{ "url": "https://example.com" }` and performs a one-time website check. Its `uptime` value is not a historical uptime calculation; do not use it as an uptime metric.

## Local prototype limits

Trace data is stored in process memory, capped at 10,000 spans, and lost on restart. The endpoints have no authentication or tenant isolation, and CORS is permissive. Do not expose this API publicly or send private telemetry until authentication, durable storage, and network protections are added.
