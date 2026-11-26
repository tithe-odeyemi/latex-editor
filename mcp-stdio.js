#!/usr/bin/env node
'use strict';
// stdio <-> HTTP bridge so clients that only speak stdio MCP (e.g. Claude Desktop) can use LaTeX Studio.
// LaTeX Studio (node server.js) must be running. Usage: node mcp-stdio.js [--port 3000]
// stdout carries only JSON-RPC messages; diagnostics go to stderr.
const http = require('http');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const argPort = process.argv.indexOf('--port') > 0 ? process.argv[process.argv.indexOf('--port') + 1] : null;
const PORT = Number(argPort || process.env.LATEX_STUDIO_PORT || 3000);
const TOKEN_FILE = path.join(__dirname, '.mcp-token');
const readToken = () => process.env.LATEX_STUDIO_TOKEN || fs.readFileSync(TOKEN_FILE, 'utf8').trim(); // re-read each call: token resets need no restart

function post(payload) {
  return new Promise((resolve, reject) => {
    let token; try { token = readToken(); } catch { return reject(new Error('Cannot read .mcp-token. Start LaTeX Studio once (node server.js) so it can create it.')); }
    const data = Buffer.from(JSON.stringify(payload));
    const req = http.request({ host: '127.0.0.1', port: PORT, path: '/mcp', method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': data.length, Accept: 'application/json', Authorization: 'Bearer ' + token } }, (res) => {
      const chunks = []; res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', (e) => reject(new Error(e.code === 'ECONNREFUSED' ? `LaTeX Studio is not running on port ${PORT}. Start it with: node server.js` : e.message)));
    req.end(data);
  });
}
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
const idsOf = (m) => (Array.isArray(m) ? m : [m]).filter((x) => x && x.id !== undefined && x.method !== undefined).map((x) => x.id);

let pending = 0, closing = false;
const maybeExit = () => { if (closing && pending === 0) process.exit(0); };

async function onLine(line) {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  pending++;
  try {
    const r = await post(msg);
    if (r.status === 202 || !r.body) return;
    if (r.status === 401) throw new Error('Unauthorized: the token in .mcp-token does not match the running LaTeX Studio.');
    process.stdout.write(r.body.replace(/\r?\n/g, ' ') + '\n');
  } catch (e) {
    process.stderr.write(`[latex-studio-mcp] ${e.message}\n`);
    for (const id of idsOf(msg)) send({ jsonrpc: '2.0', id, error: { code: -32000, message: e.message } });
  } finally { pending--; maybeExit(); }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (l) => { onLine(l); });
rl.on('close', () => { closing = true; maybeExit(); });
