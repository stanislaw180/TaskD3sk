/**
 * Local mock of the Brevo transactional email API.
 *
 * Implements the real contract so the application's Brevo client can be
 * exercised end to end without a live Brevo account:
 *   POST {base}/v3/smtp/email   -> 201 { messageId }  (mode: ok)
 *   POST {base}/__mode          -> switches failure modes for error-path tests
 *   GET  {base}/__messages      -> captured requests (test-only, localhost)
 *   GET  {base}/__health        -> liveness
 *
 * It validates the exact wire shape the app must send: the `api-key` header,
 * `sender: {name,email}`, `to: [{email}]`, `subject`, `htmlContent`, `textContent`.
 */
import http from 'node:http';

const port = Number(process.env.MOCK_PORT || 8799);
const messages = [];
let mode = 'ok';

const BREVO_ERRORS = {
  unauthorized: { status: 401, body: { code: 'unauthorized', message: 'API key is not valid' } },
  sender_not_verified: { status: 400, body: { code: 'invalid_parameter', message: 'Sender email is not a verified sender' } },
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };

  if (req.method === 'GET' && url.pathname === '/__health') return send(200, { ok: true, mode });
  if (req.method === 'GET' && url.pathname === '/__messages') return send(200, { messages });
  if (req.method === 'POST' && url.pathname === '/__mode') {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => { mode = JSON.parse(raw || '{}').mode || 'ok'; send(200, { ok: true, mode }); });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v3/smtp/email') {
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const problems = [];
      const apiKey = req.headers['api-key'];
      if (!apiKey || typeof apiKey !== 'string') problems.push('missing api-key header');
      if (!String(req.headers['content-type'] || '').includes('application/json')) problems.push('missing content-type: application/json');

      let body = {};
      try { body = JSON.parse(raw); } catch { problems.push('body is not valid JSON'); }
      if (body && typeof body === 'object') {
        if (!body.sender || typeof body.sender.email !== 'string' || !body.sender.email) problems.push('sender.email missing');
        if (!body.sender || typeof body.sender.name !== 'string' || !body.sender.name) problems.push('sender.name missing');
        if (!Array.isArray(body.to) || !body.to[0] || typeof body.to[0].email !== 'string' || !body.to[0].email) problems.push('to must be a non-empty array of {email}');
        if (typeof body.subject !== 'string' || !body.subject) problems.push('subject missing');
        if (typeof body.htmlContent !== 'string' || !body.htmlContent) problems.push('htmlContent missing');
        if (typeof body.textContent !== 'string' || !body.textContent) problems.push('textContent missing');
      }

      const messageId = `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      messages.push({ messageId, at: new Date().toISOString(), sender: body?.sender, to: body?.to, subject: body?.subject, textContent: body?.textContent, htmlContent: body?.htmlContent });

      if (problems.length) return send(400, { code: 'invalid_parameter', message: `Contract violation: ${problems.join('; ')}` });
      if (mode !== 'ok' && BREVO_ERRORS[mode]) return send(BREVO_ERRORS[mode].status, BREVO_ERRORS[mode].body);
      return send(201, { messageId });
    });
    return;
  }
  send(404, { code: 'not_found', message: 'Unknown route' });
});

server.listen(port, '127.0.0.1', () => console.log(`Brevo mock listening on http://127.0.0.1:${port}`));
