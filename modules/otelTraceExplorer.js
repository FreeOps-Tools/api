const MAX_INGEST_SPANS = 5000;
const MAX_STORED_SPANS = 10000;
const MAX_TIMESTAMP_NS = 8640000000000000000000n;

const DISPLAYABLE_ATTRIBUTES = new Set([
  'deployment.environment.name',
  'error.type',
  'gen_ai.operation.name',
  'gen_ai.provider.name',
  'gen_ai.request.model',
  'gen_ai.response.model',
  'gen_ai.system',
  'gen_ai.usage.input_tokens',
  'gen_ai.usage.output_tokens',
  'http.request.method',
  'http.response.status_code',
  'server.address',
  'service.name',
  'service.version',
]);

class InvalidTracePayloadError extends Error {}

function readAttributeValue(value) {
  if (!value || typeof value !== 'object') return undefined;
  for (const key of ['stringValue', 'intValue', 'doubleValue', 'boolValue']) {
    if (Object.hasOwn(value, key)) {
      const attributeValue = value[key];
      if (typeof attributeValue === 'string') return attributeValue.slice(0, 256);
      if (typeof attributeValue === 'number' && !Number.isFinite(attributeValue)) return undefined;
      if (typeof attributeValue === 'number' || typeof attributeValue === 'boolean') return attributeValue;
    }
  }
  return undefined;
}

function readAttributes(attributes = []) {
  if (!Array.isArray(attributes)) {
    throw new InvalidTracePayloadError('OTLP attributes must be an array');
  }

  const result = {};
  for (const attribute of attributes) {
    if (!attribute || typeof attribute.key !== 'string') continue;
    if (!DISPLAYABLE_ATTRIBUTES.has(attribute.key)) continue;
    const value = readAttributeValue(attribute.value);
    if (value !== undefined) result[attribute.key] = value;
  }
  return result;
}

function readTimestamp(value, fieldName) {
  try {
    const timestamp = BigInt(value);
    if (timestamp < 0n || timestamp > MAX_TIMESTAMP_NS) throw new Error();
    return timestamp;
  } catch {
    throw new InvalidTracePayloadError(`${fieldName} must be a valid Unix nanosecond timestamp`);
  }
}

function normalizeOtlpPayload(payload) {
  if (!payload || !Array.isArray(payload.resourceSpans)) {
    throw new InvalidTracePayloadError('Expected an OTLP JSON payload with a resourceSpans array');
  }

  const spans = [];
  for (const resourceSpans of payload.resourceSpans) {
    const resourceAttributes = readAttributes(resourceSpans?.resource?.attributes || []);
    const serviceName = resourceAttributes['service.name'] || 'unknown-service';
    const scopes = resourceSpans?.scopeSpans || [];
    if (!Array.isArray(scopes)) {
      throw new InvalidTracePayloadError('OTLP scopeSpans must be an array');
    }

    for (const scope of scopes) {
      if (!Array.isArray(scope?.spans)) {
        throw new InvalidTracePayloadError('OTLP spans must be an array');
      }

      for (const span of scope.spans) {
        if (
          !span ||
          !/^[a-f0-9]{32}$/i.test(span.traceId || '') ||
          !/^[a-f0-9]{16}$/i.test(span.spanId || '')
        ) {
          throw new InvalidTracePayloadError('Each span must include a 32-character traceId and 16-character spanId');
        }

        const startTimeUnixNano = readTimestamp(span.startTimeUnixNano, 'startTimeUnixNano');
        const endTimeUnixNano = readTimestamp(span.endTimeUnixNano, 'endTimeUnixNano');
        if (endTimeUnixNano < startTimeUnixNano) {
          throw new InvalidTracePayloadError('endTimeUnixNano must not precede startTimeUnixNano');
        }

        spans.push({
          traceId: span.traceId.toLowerCase(),
          spanId: span.spanId.toLowerCase(),
          parentSpanId: span.parentSpanId || null,
          name: typeof span.name === 'string' && span.name.trim()
            ? span.name.trim().slice(0, 256)
            : '(unnamed span)',
          kind: Number.isInteger(span.kind) ? span.kind : 0,
          serviceName: String(serviceName).slice(0, 128),
          startTimeUnixNano: startTimeUnixNano.toString(),
          endTimeUnixNano: endTimeUnixNano.toString(),
          statusCode: Number(span.status?.code) || 0,
          attributes: readAttributes(span.attributes || []),
        });

        if (spans.length > MAX_INGEST_SPANS) {
          throw new InvalidTracePayloadError(`A request may contain at most ${MAX_INGEST_SPANS} spans`);
        }
      }
    }
  }

  return spans;
}

function durationMs(start, end) {
  return Number(BigInt(end) - BigInt(start)) / 1e6;
}

function timestampToIso(timestamp) {
  return new Date(Number(BigInt(timestamp) / 1000000n)).toISOString();
}

function numericAttribute(span, key) {
  const value = Number(span.attributes[key]);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

function summarizeTrace(spans) {
  const orderedSpans = [...spans].sort((a, b) => {
    const startDifference = BigInt(a.startTimeUnixNano) - BigInt(b.startTimeUnixNano);
    return startDifference < 0n ? -1 : startDifference > 0n ? 1 : 0;
  });
  const rootSpan = orderedSpans.find((span) => !span.parentSpanId) || orderedSpans[0];
  const start = orderedSpans[0].startTimeUnixNano;
  const end = orderedSpans.reduce(
    (latest, span) => BigInt(span.endTimeUnixNano) > BigInt(latest) ? span.endTimeUnixNano : latest,
    orderedSpans[0].endTimeUnixNano,
  );
  const genAiSpans = orderedSpans.filter((span) =>
    span.attributes['gen_ai.operation.name'] || span.attributes['gen_ai.provider.name']
  );
  const models = [...new Set(genAiSpans
    .map((span) => span.attributes['gen_ai.response.model'] || span.attributes['gen_ai.request.model'])
    .filter(Boolean))];
  const providers = [...new Set(genAiSpans
    .map((span) => span.attributes['gen_ai.provider.name'] || span.attributes['gen_ai.system'])
    .filter(Boolean))];

  return {
    traceId: rootSpan.traceId,
    name: rootSpan.name,
    serviceName: rootSpan.serviceName,
    services: [...new Set(orderedSpans.map((span) => span.serviceName))],
    startedAt: timestampToIso(start),
    durationMs: durationMs(start, end),
    spanCount: orderedSpans.length,
    genAiCallCount: genAiSpans.length,
    inputTokens: orderedSpans.reduce((sum, span) => sum + numericAttribute(span, 'gen_ai.usage.input_tokens'), 0),
    outputTokens: orderedSpans.reduce((sum, span) => sum + numericAttribute(span, 'gen_ai.usage.output_tokens'), 0),
    models,
    providers,
    hasError: orderedSpans.some((span) => span.statusCode === 2),
  };
}

class TraceStore {
  constructor(maxSpans = MAX_STORED_SPANS) {
    this.maxSpans = maxSpans;
    this.spans = new Map();
  }

  ingest(spans) {
    for (const span of spans) {
      const key = `${span.traceId}:${span.spanId}`;
      this.spans.delete(key);
      this.spans.set(key, span);
    }

    while (this.spans.size > this.maxSpans) {
      this.spans.delete(this.spans.keys().next().value);
    }
  }

  list(limit = 100) {
    const traces = new Map();
    for (const span of this.spans.values()) {
      const traceSpans = traces.get(span.traceId) || [];
      traceSpans.push(span);
      traces.set(span.traceId, traceSpans);
    }

    return [...traces.values()]
      .map(summarizeTrace)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
      .slice(0, Math.min(Math.max(Number(limit) || 100, 1), 100));
  }

  get(traceId) {
    const spans = [...this.spans.values()].filter((span) => span.traceId === traceId);
    if (spans.length === 0) return null;
    return { ...summarizeTrace(spans), spans };
  }
}

module.exports = {
  InvalidTracePayloadError,
  TraceStore,
  normalizeOtlpPayload,
};
