const test = require('node:test');
const assert = require('node:assert/strict');
const {
  InvalidTracePayloadError,
  TraceStore,
  normalizeOtlpPayload,
} = require('../modules/otelTraceExplorer');

const traceId = '1234567890abcdef1234567890abcdef';
const rootSpanId = '1234567890abcdef';
const modelSpanId = 'abcdef1234567890';

function attribute(key, value) {
  return { key, value: { stringValue: value } };
}

function genAiAttribute(key, value) {
  return { key, value: { intValue: String(value) } };
}

function samplePayload() {
  return {
    resourceSpans: [{
      resource: {
        attributes: [attribute('service.name', 'checkout-agent')],
      },
      scopeSpans: [{
        spans: [
          {
            traceId,
            spanId: rootSpanId,
            name: 'agent run',
            startTimeUnixNano: '1735689600000000000',
            endTimeUnixNano: '1735689600500000000',
            status: { code: 0 },
            attributes: [],
          },
          {
            traceId,
            spanId: modelSpanId,
            parentSpanId: rootSpanId,
            name: 'chat gpt-4.1',
            startTimeUnixNano: '1735689600100000000',
            endTimeUnixNano: '1735689600400000000',
            status: { code: 0, message: 'do not retain this message' },
            attributes: [
              attribute('gen_ai.provider.name', 'openai'),
              attribute('gen_ai.operation.name', 'chat'),
              attribute('gen_ai.request.model', 'gpt-4.1'),
              genAiAttribute('gen_ai.usage.input_tokens', 30),
              genAiAttribute('gen_ai.usage.output_tokens', 12),
              attribute('gen_ai.input.messages', 'private prompt text'),
            ],
          },
        ],
      }],
    }],
  };
}

test('normalizes GenAI spans and drops message content and arbitrary attributes', () => {
  const [root, model] = normalizeOtlpPayload(samplePayload());

  assert.equal(root.serviceName, 'checkout-agent');
  assert.equal(model.attributes['gen_ai.provider.name'], 'openai');
  assert.equal(model.attributes['gen_ai.usage.input_tokens'], '30');
  assert.equal('gen_ai.input.messages' in model.attributes, false);
  assert.equal('statusMessage' in model, false);
});

test('summarizes traces with model, tokens, and duration', () => {
  const store = new TraceStore();
  store.ingest(normalizeOtlpPayload(samplePayload()));
  const trace = store.get(traceId);

  assert.equal(trace.name, 'agent run');
  assert.equal(trace.serviceName, 'checkout-agent');
  assert.equal(trace.durationMs, 500);
  assert.equal(trace.genAiCallCount, 1);
  assert.equal(trace.inputTokens, 30);
  assert.equal(trace.outputTokens, 12);
  assert.deepEqual(trace.models, ['gpt-4.1']);
  assert.equal(trace.hasError, false);
  assert.equal(store.list().length, 1);
});

test('marks a trace as failed when any span has an error status', () => {
  const payload = samplePayload();
  payload.resourceSpans[0].scopeSpans[0].spans[1].status.code = 2;
  const store = new TraceStore();
  store.ingest(normalizeOtlpPayload(payload));

  assert.equal(store.get(traceId).hasError, true);
});

test('rejects malformed and oversized payloads', () => {
  assert.throws(() => normalizeOtlpPayload({ resourceSpans: 'not-an-array' }), InvalidTracePayloadError);

  const payload = samplePayload();
  payload.resourceSpans[0].scopeSpans[0].spans[0].traceId = 'bad-id';
  assert.throws(() => normalizeOtlpPayload(payload), /traceId/);

  const oversizedPayload = samplePayload();
  const span = oversizedPayload.resourceSpans[0].scopeSpans[0].spans[0];
  oversizedPayload.resourceSpans[0].scopeSpans[0].spans = Array.from({ length: 5001 }, (_, index) => ({
    ...span,
    spanId: index.toString(16).padStart(16, '0'),
  }));
  assert.throws(() => normalizeOtlpPayload(oversizedPayload), /at most 5000 spans/);
});

test('keeps retained span count within the configured bound', () => {
  const store = new TraceStore(1);
  const [root, model] = normalizeOtlpPayload(samplePayload());
  store.ingest([root]);
  store.ingest([model]);

  assert.equal(store.get(traceId).spanCount, 1);
  assert.equal(store.list()[0].spanCount, 1);
});
