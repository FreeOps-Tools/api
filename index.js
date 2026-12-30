const express = require('express');
const bodyParser = require('body-parser');
const cors = require('cors');
const analyzeURL = require('./modules/analyze');
const {
  InvalidTracePayloadError,
  TraceStore,
  normalizeOtlpPayload,
} = require('./modules/otelTraceExplorer');

const app = express();
app.use(bodyParser.json({ limit: '1mb' }));
app.use(cors());

app.post('/api/analyze', analyzeURL);

const traceStore = new TraceStore();

app.post('/v1/traces', (req, res, next) => {
  try {
    const spans = normalizeOtlpPayload(req.body);
    traceStore.ingest(spans);
    return res.status(200).json({ partialSuccess: {} });
  } catch (error) {
    if (error instanceof InvalidTracePayloadError) {
      return res.status(400).json({ error: error.message });
    }
    return next(error);
  }
});

app.get('/api/traces', (req, res) => {
  res.json({ traces: traceStore.list(req.query.limit) });
});

app.get('/api/traces/:traceId', (req, res) => {
  const trace = traceStore.get(req.params.traceId);
  if (!trace) return res.status(404).json({ error: 'Trace not found' });
  return res.json(trace);
});

const port = process.env.PORT || 5000;
app.listen(port, () => {
  console.log(`Server started on port ${port}`);
});
