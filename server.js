// Local LaTeX editor/compiler. Zero dependencies. Run: node server.js
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { readZip, writeZip } = require('./zip');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1'; // local only: this server can run programs and write files
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const PROJECTS = path.join(ROOT, 'projects');
const BIN = path.join(ROOT, 'bin');
const MAX_BODY = 50 * 1024 * 1024;
const crypto = require('crypto');
const createMcp = require('./mcp');

// ---------- MCP auth token (the /mcp endpoint can read and write project files, so it requires a secret) ----------
const TOKEN_FILE = path.join(ROOT, '.mcp-token');
function resetToken() { const t = crypto.randomBytes(32).toString('hex'); fs.writeFileSync(TOKEN_FILE, t, { mode: 0o600 }); return t; }
function loadToken() { try { const t = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); if (/^[a-f0-9]{64}$/.test(t)) return t; } catch {} return resetToken(); }
let mcpToken = loadToken();
function tokenOk(header) {
  const m = /^Bearer (.+)$/.exec(header || '');
  if (!m) return false;
  const a = crypto.createHash('sha256').update(m[1]).digest(), b = crypto.createHash('sha256').update(mcpToken).digest();
  return crypto.timingSafeEqual(a, b);
}
let mcpSeen = 0, mcpPing = 0;
function mcpTouch(isCall) {
  mcpSeen = Date.now();
  if (isCall && Date.now() - mcpPing > 2000) { mcpPing = Date.now(); broadcast({ type: 'mcp', at: mcpSeen }); }
}

// ---------- live events to open editors (Server-Sent Events) ----------
const sseClients = new Set();
function broadcast(ev) {
  const s = `data: ${JSON.stringify(ev)}\n\n`;
  for (const r of sseClients) { try { r.write(s); } catch {} }
}

// ---------- per-project settings, last compile logs, what the user is looking at ----------
const readSettings = (name) => { try { return JSON.parse(fs.readFileSync(path.join(PROJECTS, name, '.studio.json'), 'utf8')) || {}; } catch { return {}; } };
const writeSettings = (name, s) => fs.writeFileSync(path.join(PROJECTS, name, '.studio.json'), JSON.stringify(s, null, 2));
const lastLogs = new Map();
let editorState = { project: null, activeFile: null, cursor: null, selection: '', tabs: [], at: 0 };
function getMain(name) {
  const dir = projectDir(name);
  const tex = listFiles(dir).filter((f) => /\.tex$/i.test(f));
  const s = readSettings(name);
  if (s.main && tex.includes(s.main)) return s.main;
  if (tex.includes('main.tex')) return 'main.tex';
  const hasClass = (f) => { try { return /\\documentclass/.test(fs.readFileSync(path.join(dir, f), 'utf8').slice(0, 20000)); } catch { return false; } };
  const root = tex.filter((f) => !f.includes('/'));
  return root.find(hasClass) || tex.find(hasClass) || root[0] || tex[0] || null;
}
function createProject(rawName, template) {
  const n = cleanName(rawName);
  const d = projectDir(n);
  if (fs.existsSync(d)) throw httpErr(409, `A project named "${n}" already exists`);
  fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'main.tex'), TEMPLATES[template] || TEMPLATES.article);
  return n;
}

const SAMPLE = String.raw`\documentclass{article}
\usepackage{amsmath}
\title{Hello, \LaTeX}
\author{Me}
\begin{document}
\maketitle

\section{Introduction}
This is a sample document. Press \textbf{Ctrl+Enter} to compile.

\begin{equation}
  e^{i\pi} + 1 = 0
\end{equation}

\end{document}
`;

const TEMPLATES = {
  article: SAMPLE,
  report: String.raw`\documentclass[11pt]{report}
\usepackage{amsmath}
\title{Report Title}
\author{Author}
\begin{document}
\maketitle
\tableofcontents

\chapter{Introduction}
Start writing here.

\chapter{Methods}
More text.

\end{document}
`,
  beamer: String.raw`\documentclass{beamer}
\usetheme{Madrid}
\title{Presentation Title}
\author{Author}
\date{\today}
\begin{document}
\frame{\titlepage}

\begin{frame}{First slide}
  \begin{itemize}
    \item One
    \item Two
  \end{itemize}
\end{frame}

\end{document}
`,
  blank: String.raw`\documentclass{article}
\begin{document}

\end{document}
`,
};

// ---------- engines ----------
function which(cmd) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  const dirs = [BIN, ...(process.env.PATH || '').split(path.delimiter)];
  for (const d of dirs) for (const e of exts) {
    const p = path.join(d, cmd + e);
    try { if (fs.statSync(p).isFile()) return p; } catch {}
  }
  return null;
}
function detectEngines() {
  const out = [];
  const t = which('tectonic');
  if (t) out.push({ id: 'tectonic', label: 'Tectonic', bin: t });
  const lm = which('latexmk');
  for (const e of ['pdflatex', 'xelatex', 'lualatex']) {
    const b = which(e);
    if (b) out.push({ id: e, label: e + (lm ? ' (latexmk)' : ''), bin: b, latexmk: lm });
  }
  return out;
}

// ---------- paths ----------
const NAME_RE = /^[A-Za-z0-9._ -]+$/;
function projectDir(name) {
  if (!NAME_RE.test(name || '') || name.startsWith('.')) throw httpErr(400, 'Bad project name');
  return path.join(PROJECTS, name);
}
function safePath(dir, rel) {
  if (!rel || rel.includes('\0')) throw httpErr(400, 'Bad path');
  const full = path.resolve(dir, rel);
  if (full !== dir && !full.startsWith(dir + path.sep)) throw httpErr(400, 'Path escapes project');
  const relp = path.relative(dir, full).split(path.sep);
  if (relp.some((s) => s.startsWith('.'))) throw httpErr(400, 'Hidden and reserved paths (starting with ".") are not allowed');
  return full;
}
function httpErr(status, msg) { const e = new Error(msg); e.status = status; return e; }

function ensureDefault() {
  fs.mkdirSync(PROJECTS, { recursive: true });
  if (!fs.readdirSync(PROJECTS).length) {
    const d = path.join(PROJECTS, 'default');
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, 'main.tex'), SAMPLE);
  }
}
// ---------- zip import helpers ----------
function cleanEntryName(n) {
  n = n.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!n || n.startsWith('/') || /^[A-Za-z]:/.test(n) || n.includes('\0')) return null;
  const segs = n.split('/');
  if (segs.some((s) => s === '..' || s === '' || s.includes(':'))) return null; // zip-slip / ADS guard
  if (segs.some((s) => s.startsWith('.') || s === '__MACOSX')) return null;    // hidden/OS junk, also .build
  return segs.join('/');
}
function prepareImport(raw) {
  let entries = raw.map((e) => ({ name: cleanEntryName(e.name), data: e.data })).filter((e) => e.name);
  // Strip one shared top-level folder (e.g. "myproject/main.tex" -> "main.tex")
  if (entries.length && entries.every((e) => e.name.includes('/'))) {
    const top = entries[0].name.split('/')[0];
    if (entries.every((e) => e.name.startsWith(top + '/'))) entries = entries.map((e) => ({ ...e, name: e.name.slice(top.length + 1) }));
  }
  if (!entries.some((e) => /\.tex$/i.test(e.name))) throw httpErr(400, 'No .tex file found in the zip');
  return entries;
}
function guessMain(entries) {
  const tex = entries.filter((e) => /\.tex$/i.test(e.name));
  const withClass = tex.filter((e) => /\\documentclass/.test(e.data.toString('utf8', 0, 20000)));
  const pool = withClass.length ? withClass : tex;
  const best = pool.find((e) => e.name === 'main.tex') || pool.sort((a, b) => a.name.split('/').length - b.name.split('/').length)[0];
  return best.name;
}
function uniqueProjectName(raw) {
  let base = String(raw || 'imported').replace(/\.zip$/i, '').replace(/[^A-Za-z0-9._ -]/g, '_').replace(/^[.\s]+/, '').trim().slice(0, 60) || 'imported';
  let name = base, i = 2;
  while (fs.existsSync(path.join(PROJECTS, name))) name = `${base}-${i++}`;
  return name;
}

// ---------- project helpers ----------
function projectInfo(name) {
  const dir = path.join(PROJECTS, name);
  let files = 0, modified = fs.statSync(dir).mtimeMs;
  const walk = (base) => {
    for (const ent of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
      if (ent.name.startsWith('.')) continue;
      const rel = base ? base + '/' + ent.name : ent.name;
      if (ent.isDirectory()) walk(rel);
      else { files++; modified = Math.max(modified, fs.statSync(path.join(dir, rel)).mtimeMs); }
    }
  };
  walk('');
  return { name, files, modified };
}
function requireIdle(name) { if (compiling.has(name)) throw httpErr(409, 'Project is compiling; try again in a moment'); }
function cleanName(raw) {
  const n = String(raw || '').trim().replace(/[. ]+$/, '');
  if (!n || n.length > 60 || !NAME_RE.test(n) || n.startsWith('.')) throw httpErr(400, 'Use letters, numbers, spaces, - _ . (max 60 characters)');
  return n;
}
function listTree(dir, base = '') {
  const res = [];
  for (const ent of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.isDirectory()) { res.push({ path: rel, type: 'dir' }); res.push(...listTree(dir, rel)); }
    else res.push({ path: rel, type: 'file' });
  }
  return res;
}

function listFiles(dir, base = '') {
  const res = [];
  for (const ent of fs.readdirSync(path.join(dir, base), { withFileTypes: true })) {
    if (ent.name === '.build' || ent.name.startsWith('.')) continue;
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.isDirectory()) res.push(...listFiles(dir, rel));
    else res.push(rel);
  }
  return res.sort();
}

// ---------- compile ----------
function parseLog(text) {
  const errors = [];
  const seen = new Set();
  const add = (e) => { const k = e.file + e.line + e.message; if (!seen.has(k)) { seen.add(k); errors.push(e); } };
  const lines = text.split(/\r?\n/);
  lines.forEach((ln, i) => {
    let m;
    // file:line: message  (file-line-error and tectonic)
    if ((m = ln.match(/^(?:(error|warning):\s*)?(.+?\.(?:tex|sty|cls|bib)):(\d+):\s*(.*)$/i))) {
      const sev = (m[1] || (/warning/i.test(m[4]) ? 'warning' : 'error')).toLowerCase();
      add({ severity: sev, file: m[2].replace(/^\.\//, ''), line: +m[3], message: m[4] });
    } else if ((m = ln.match(/^! (.*)$/))) {
      let line = null;
      for (let j = i + 1; j < Math.min(i + 8, lines.length); j++) {
        const l = lines[j].match(/^l\.(\d+)/);
        if (l) { line = +l[1]; break; }
      }
      add({ severity: 'error', file: null, line, message: m[1] });
    } else if ((m = ln.match(/^(?:error|warning): (.*)$/i)) && !/\.tex:\d+/.test(ln)) {
      add({ severity: /^error/i.test(ln) ? 'error' : 'warning', file: null, line: null, message: m[1] });
    } else if ((m = ln.match(/^(?:LaTeX|Package \S+) Warning: (.*)$/))) {
      const l = ln.match(/on input line (\d+)/);
      add({ severity: 'warning', file: null, line: l ? +l[1] : null, message: m[1] });
    }
  });
  return errors;
}

function run(cmd, args, cwd, timeoutMs, env) {
  return new Promise((resolve) => {
    let out = '';
    let timedOut = false;
    const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, windowsHide: true });
    const timer = setTimeout(() => { timedOut = true; p.kill(); }, timeoutMs);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, out: out + '\n' + e.message, timedOut }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out, timedOut }); });
  });
}

// Page count = the largest /Count among /Type /Pages nodes. Modern PDFs keep those nodes inside Flate-compressed object streams.
function pdfPages(file) {
  try {
    const zlib = require('zlib');
    const s = fs.readFileSync(file).toString('latin1');
    let best = 0;
    const scan = (txt) => { for (const m of txt.matchAll(/<<[^<>]*?\/Type\s*\/Pages[^<>]*?>>/g)) { const c = /\/Count\s+(\d+)/.exec(m[0]); if (c) best = Math.max(best, +c[1]); } };
    scan(s);
    for (const m of s.matchAll(/\/Type\s*\/ObjStm/g)) {
      const start = s.indexOf('stream', m.index); if (start < 0) continue;
      const bodyStart = s[start + 6] === '\r' ? start + 8 : start + 7;
      const end = s.indexOf('endstream', bodyStart); if (end < 0) continue;
      try { scan(zlib.inflateSync(Buffer.from(s.slice(bodyStart, end), 'latin1')).toString('latin1')); } catch {}
    }
    return best || undefined;
  } catch { return undefined; }
}

const compiling = new Set();
async function compile(project, main, engineId) {
  const dir = projectDir(project);
  const mainPath = safePath(dir, main);
  if (!/\.tex$/i.test(main) || !fs.existsSync(mainPath)) throw httpErr(400, 'Main file must be an existing .tex file');
  const engines = detectEngines();
  const eng = engines.find((e) => e.id === engineId) || engines[0];
  if (!eng) throw httpErr(503, 'NO_ENGINE');
  if (compiling.has(project)) throw httpErr(409, 'Already compiling this project');
  compiling.add(project);
  const build = path.join(dir, '.build');
  fs.mkdirSync(build, { recursive: true });
  const stem = path.basename(main).replace(/\.tex$/i, '');
  const pdf = path.join(build, stem + '.pdf');
  try { fs.rmSync(pdf, { force: true }); } catch {}
  const started = Date.now();
  let log = '';
  let code = 0;
  try {
    // subdirectory mains: run from the main's folder so relative paths behave like Overleaf
    const cwd = dir;
    const rel = main.replace(/\\/g, '/');
    if (eng.id === 'tectonic') {
      const r = await run(eng.bin, ['-X', 'compile', '--outdir', build, '--keep-logs', rel], cwd, 180000);
      log = r.out; code = r.code;
      if (r.timedOut) log += '\n[timed out after 180s]';
    } else if (eng.latexmk) {
      const flag = { pdflatex: '-pdf', xelatex: '-xelatex', lualatex: '-lualatex' }[eng.id];
      const r = await run(eng.latexmk, [flag, '-interaction=nonstopmode', '-file-line-error', '-halt-on-error', '-outdir=.build', rel], cwd, 180000);
      log = r.out; code = r.code;
      if (r.timedOut) log += '\n[timed out after 180s]';
    } else {
      // plain engine: two passes for references; bibtex not run
      for (let pass = 0; pass < 2; pass++) {
        const r = await run(eng.bin, ['-interaction=nonstopmode', '-file-line-error', '-output-directory=.build', rel], cwd, 120000, {
          TEXINPUTS: dir + path.delimiter + (process.env.TEXINPUTS || ''),
        });
        log += r.out; code = r.code;
        if (code !== 0) break;
      }
    }
  } finally { compiling.delete(project); }
  const ok = fs.existsSync(pdf);
  lastLogs.set(project, { log, at: Date.now(), main });
  return {
    pages: ok ? pdfPages(pdf) : undefined,
    ok: ok && code === 0,
    producedPdf: ok,
    engine: eng.id,
    ms: Date.now() - started,
    log,
    errors: parseLog(log),
    pdf: ok ? `/api/pdf?project=${encodeURIComponent(project)}&name=${encodeURIComponent(stem)}&t=${Date.now()}` : null,
  };
}

// ---------- http ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(httpErr(413, 'Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function json(res, status, obj) {
  const b = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(b);
}
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const mcp = createMcp({
  TEMPLATES, projectDir, safePath, listTree, listFiles, getMain, readSettings, writeSettings, broadcast,
  compile, createProject,
  listProjects: () => fs.readdirSync(PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory() && NAME_RE.test(d.name) && !d.name.startsWith('.')).map((d) => projectInfo(d.name)),
  engines: () => detectEngines().map(({ id, label }) => ({ id, label })),
  lastLog: (name) => lastLogs.get(name) || null,
  editorState: () => editorState,
  touch: mcpTouch,
});

const server = http.createServer(async (req, res) => {
  try {
    // DNS-rebinding / cross-site guard: only accept our own origin
    const hostOk = new RegExp(`^(localhost|127\\.0\\.0\\.1)(:${PORT})?$`).test(req.headers.host || '');
    if (!hostOk) throw httpErr(403, 'Bad host');
    const u = new URL(req.url, `http://${req.headers.host}`);
    const q = u.searchParams;
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin && !new RegExp(`^http://(localhost|127\\.0\\.0\\.1):${PORT}$`).test(origin)) throw httpErr(403, 'Bad origin');
    }

    // Model Context Protocol endpoint (Streamable HTTP, JSON responses). Requires the bearer token.
    if (u.pathname === '/mcp') {
      if (!tokenOk(req.headers.authorization)) {
        res.writeHead(401, { 'WWW-Authenticate': 'Bearer realm="latex-studio"', 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized: missing or invalid bearer token' } }));
      }
      if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); return res.end(); }
      let body;
      try { body = JSON.parse((await readBody(req)).toString('utf8')); }
      catch (e) { if (e.status) throw e; return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
      const out = await mcp.handle(body);
      if (out === null) { res.writeHead(202); return res.end(); }
      return json(res, 200, out);
    }

    if (!u.pathname.startsWith('/api/')) {
      let f = u.pathname === '/' ? '/index.html' : u.pathname;
      const full = path.resolve(PUBLIC, '.' + f);
      if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(full)] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }

    const route = req.method + ' ' + u.pathname;
    switch (route) {
      case 'GET /api/engines': return json(res, 200, { engines: detectEngines().map(({ id, label }) => ({ id, label })) });
      case 'GET /api/events': {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.write('retry: 2000\n\ndata: {"type":"hello"}\n\n');
        sseClients.add(res);
        const ka = setInterval(() => { try { res.write(': keepalive\n\n'); } catch {} }, 25000);
        req.on('close', () => { clearInterval(ka); sseClients.delete(res); });
        return;
      }
      case 'GET /api/mcp-info': return json(res, 200, { url: `http://localhost:${PORT}/mcp`, token: mcpToken, node: process.execPath, stdioScript: path.join(ROOT, 'mcp-stdio.js'), port: PORT, lastSeen: mcpSeen || null });
      case 'POST /api/mcp-token/reset': { mcpToken = resetToken(); return json(res, 200, { token: mcpToken }); }
      case 'GET /api/settings': { const n = q.get('project'); projectDir(n); return json(res, 200, { main: getMain(n) }); }
      case 'POST /api/settings': {
        const n = q.get('project'); const dir = projectDir(n);
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        if (b.main !== undefined) {
          const f = safePath(dir, String(b.main));
          if (!/\.tex$/i.test(b.main) || !fs.existsSync(f)) throw httpErr(400, 'Main file must be an existing .tex file');
          const s = readSettings(n); s.main = b.main; writeSettings(n, s);
          broadcast({ type: 'settings', project: n, main: b.main });
        }
        return json(res, 200, { ok: true });
      }
      case 'POST /api/editor-state': {
        const b = JSON.parse((await readBody(req)).toString() || '{}');
        editorState = { project: b.project || null, activeFile: b.activeFile || null, cursor: b.cursor || null, selection: String(b.selection || '').slice(0, 20000), tabs: Array.isArray(b.tabs) ? b.tabs.slice(0, 50).map(String) : [], at: Date.now() };
        return json(res, 200, { ok: true });
      }
      case 'GET /api/projects': {
        const list = fs.readdirSync(PROJECTS, { withFileTypes: true }).filter((d) => d.isDirectory() && NAME_RE.test(d.name) && !d.name.startsWith('.')).map((d) => projectInfo(d.name));
        return json(res, 200, { projects: list.sort((a, b) => b.modified - a.modified) });
      }
      case 'POST /api/projects': {
        const { name, template } = JSON.parse((await readBody(req)).toString() || '{}');
        const n = createProject(name, template);
        broadcast({ type: 'projects' });
        return json(res, 200, { name: n });
      }
      case 'DELETE /api/projects': {
        const n = q.get('name'); const d = projectDir(n);
        if (!fs.existsSync(d)) throw httpErr(404, 'No such project');
        requireIdle(n);
        fs.rmSync(d, { recursive: true, force: true });
        broadcast({ type: 'projects' });
        return json(res, 200, { ok: true });
      }
      case 'POST /api/projects/rename': {
        const { from, to } = JSON.parse((await readBody(req)).toString() || '{}');
        const a = projectDir(from), n = cleanName(to), b = projectDir(n);
        if (!fs.existsSync(a)) throw httpErr(404, 'No such project');
        if (from !== n && fs.existsSync(b)) throw httpErr(409, `A project named "${n}" already exists`);
        requireIdle(from);
        if (from !== n) fs.renameSync(a, b);
        return json(res, 200, { name: n });
      }
      case 'POST /api/projects/duplicate': {
        const { from } = JSON.parse((await readBody(req)).toString() || '{}');
        const a = projectDir(from);
        if (!fs.existsSync(a)) throw httpErr(404, 'No such project');
        const n = uniqueProjectName(from + ' copy');
        fs.cpSync(a, projectDir(n), { recursive: true, filter: (src) => path.basename(src) !== '.build' });
        return json(res, 200, { name: n });
      }
      case 'GET /api/tree': return json(res, 200, { entries: listTree(projectDir(q.get('project'))) });
      case 'POST /api/mkdir': {
        const f = safePath(projectDir(q.get('project')), q.get('path'));
        if (fs.existsSync(f)) throw httpErr(409, 'Already exists');
        fs.mkdirSync(f, { recursive: true });
        return json(res, 200, { ok: true });
      }
      case 'POST /api/import': {
        // body: raw zip bytes; ?name= is the desired project name (usually the zip's file name)
        const entries = prepareImport(readZip(await readBody(req)));
        const name = uniqueProjectName(q.get('name'));
        const dir = projectDir(name);
        fs.mkdirSync(dir);
        try {
          for (const e of entries) {
            const f = safePath(dir, e.name);
            fs.mkdirSync(path.dirname(f), { recursive: true });
            fs.writeFileSync(f, e.data);
          }
        } catch (err) { fs.rmSync(dir, { recursive: true, force: true }); throw err; }
        const main = guessMain(entries);
        writeSettings(name, { main });
        broadcast({ type: 'projects' });
        return json(res, 200, { name, files: entries.length, main });
      }
      case 'GET /api/export': {
        const project = q.get('project');
        const dir = projectDir(project);
        const files = listFiles(dir).map((rel) => ({ name: rel, data: fs.readFileSync(path.join(dir, rel)) }));
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${project}.zip"`, 'Cache-Control': 'no-store' });
        return res.end(writeZip(files));
      }
      case 'GET /api/files': return json(res, 200, { files: listFiles(projectDir(q.get('project'))) });
      case 'GET /api/file': {
        const f = safePath(projectDir(q.get('project')), q.get('path'));
        if (!fs.existsSync(f)) throw httpErr(404, 'No such file');
        if (fs.statSync(f).isDirectory()) throw httpErr(400, 'Is a folder');
        const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
        // sandbox + nosniff: project files (e.g. SVG) must never run script in the app's origin
        res.writeHead(200, { 'Content-Type': IMG[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' });
        return fs.createReadStream(f).pipe(res);
      }
      case 'PUT /api/file': {
        const f = safePath(projectDir(q.get('project')), q.get('path'));
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, await readBody(req));
        return json(res, 200, { ok: true });
      }
      case 'DELETE /api/file': {
        const f = safePath(projectDir(q.get('project')), q.get('path'));
        fs.rmSync(f, { force: true, recursive: true }); // works for files and folders
        return json(res, 200, { ok: true });
      }
      case 'POST /api/rename': { // also moves files/folders
        const dir = projectDir(q.get('project'));
        const { from, to } = JSON.parse((await readBody(req)).toString());
        const a = safePath(dir, from), b = safePath(dir, to);
        if (!fs.existsSync(a)) throw httpErr(404, 'No such file');
        if (b.startsWith(a + path.sep)) throw httpErr(400, 'Cannot move a folder into itself');
        if (fs.existsSync(b)) throw httpErr(409, `"${to}" already exists`);
        fs.mkdirSync(path.dirname(b), { recursive: true });
        fs.renameSync(a, b);
        return json(res, 200, { ok: true });
      }
      case 'POST /api/compile': {
        const { project, main, engine } = JSON.parse((await readBody(req)).toString());
        return json(res, 200, await compile(project, main, engine));
      }
      case 'GET /api/pdf': {
        const dir = projectDir(q.get('project'));
        const name = q.get('name') || '';
        if (!NAME_RE.test(name)) throw httpErr(400, 'Bad name');
        const f = path.join(dir, '.build', name + '.pdf');
        if (!fs.existsSync(f)) throw httpErr(404, 'No PDF yet');
        const dl = q.get('download') ? `attachment; filename="${name}.pdf"` : 'inline';
        res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': dl, 'Cache-Control': 'no-store' });
        return fs.createReadStream(f).pipe(res);
      }
      default: throw httpErr(404, 'Unknown route');
    }
  } catch (e) {
    if (res.headersSent) return res.end();
    json(res, e.status || 500, { error: e.message });
  }
});

ensureDefault();
server.listen(PORT, HOST, () => {
  const eng = detectEngines();
  console.log(`LaTeX editor: http://localhost:${PORT}`);
  console.log(eng.length ? 'Engines: ' + eng.map((e) => e.id).join(', ') : 'No TeX engine found. Put tectonic.exe in ./bin or install MiKTeX/TeX Live.');
});
