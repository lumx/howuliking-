// A private synthetic moderator. Hold requests only after the uploaded body arrives.
import { createServer, request } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

const active = { storage: 0, moderation: 0 };
async function gate(kind, res) {
  const file = '/tmp/bench-' + kind;
  writeFileSync(file + '-active', String(++active[kind]));
  try {
    while (existsSync(file + '-hold') && !res.destroyed) await sleep(50);
  } finally {
    writeFileSync(file + '-active', String(--active[kind]));
  }
}

createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url !== '/v1/moderate' || req.headers['x-api-key'] !== process.env.BENCH_MODEL_KEY) {
    res.writeHead(403).end();
    return;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 12 * 1024 * 1024) { res.writeHead(413).end(); return; }
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks);
  if (!body.includes('name="file"') || !body.includes(Buffer.from([0xff, 0xd8]))) {
    res.writeHead(400).end();
    return;
  }
  await gate('moderation', res);
  res.writeHead(200, { 'content-type': 'application/json' }).end('{"is_safe":true}');
}).listen(8000);

// Preserve the host, signed headers, path and bytes presented to the real S3
// service. Only staged GETs are delayed, so signed device PUTs still complete.
async function proxyStorage(req, res) {
  if (req.method === 'GET' && req.url.startsWith('/staging/')) await gate('storage', res);
  if (res.destroyed) return;
  const upstream = request({ hostname: 'storage', port: 8333, method: req.method,
    path: req.url, headers: req.headers }, reply => {
    res.writeHead(reply.statusCode, reply.headers);
    reply.on('error', () => res.destroy());
    reply.pipe(res);
  });
  res.on('close', () => upstream.destroy());
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  });
  req.pipe(upstream);
}
if (process.env.BENCH_STORAGE_FAULT === 'true') {
  createTlsServer({ cert: readFileSync('/tls/server.crt'), key: readFileSync('/tls/server.key') }, proxyStorage).listen(8445);
}
