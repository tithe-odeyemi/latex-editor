'use strict';
// Model Context Protocol server (JSON-RPC 2.0, Streamable HTTP, stateless). No dependencies.
// Exposes the LaTeX Studio projects to AI assistants such as Claude.
const fs = require('fs');
const path = require('path');

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_READ_CHARS = 200_000;
const MAX_WRITE_BYTES = 2_000_000;
const MAX_HISTORY = 300;
const WRITABLE_EXT = /\.(tex|bib|sty|cls|bst|txt|md|cfg|def|csv|tsv|json|tikz|ltx|bbx|cbx|dtx)$/i;

const INSTRUCTIONS = `LaTeX Studio: a local LaTeX editor. Changes you make appear live in the user's open editor, so never ask the user to copy and paste LaTeX.
Workflow: list_projects -> get_project (file tree, main file) -> read_file -> edit_file (small exact edits, preferred) or write_file (new files / full rewrites) -> compile -> fix the errors it reports and compile again until success.
Call get_editor_state to see which file, cursor line and selected text the user currently has open ("fix this", "this paragraph" usually refers to it).
All edits are backed up; list_versions / restore_version can undo them. Paths are relative to the project root and use forward slashes.`;

module.exports = function createMcp(c) {
  const fail = (msg) => { const e = new Error(msg); e.tool = true; throw e; };
  const text = (t, isError) => ({ content: [{ type: 'text', text: String(t) }], ...(isError ? { isError: true } : {}) });
  const J = (o) => text(JSON.stringify(o, null, 2));
  const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
  const P = { project: { type: 'string', description: 'Project name, exactly as returned by list_projects.' } };
  const PATH = (d) => ({ type: 'string', description: d || 'File path relative to the project root, e.g. "chapters/intro.tex".' });

  // ---------- helpers ----------
  function proj(a) {
    if (!a || typeof a.project !== 'string' || !a.project) fail('"project" is required. Call list_projects to see the available projects.');
    let dir; try { dir = c.projectDir(a.project); } catch { fail('Invalid project name.'); }
    if (!fs.existsSync(dir)) fail(`No project named "${a.project}". Call list_projects.`);
    return { name: a.project, dir };
  }
  function resolve(dir, rel) {
    if (typeof rel !== 'string' || !rel.trim()) fail('"path" is required.');
    const clean = rel.replace(/\\/g, '/').replace(/^\.?\/+/, '');
    try { return { full: c.safePath(dir, clean), rel: clean.replace(/\/+$/, '') }; }
    catch (e) { fail(`Invalid path "${rel}": ${e.message}`); }
  }
  const isBinary = (buf) => buf.subarray(0, 8000).includes(0);
  function readText(full, rel) {
    if (!fs.existsSync(full)) fail(`No such file: ${rel}`);
    if (fs.statSync(full).isDirectory()) fail(`${rel} is a folder, not a file.`);
    const buf = fs.readFileSync(full);
    if (isBinary(buf)) fail(`${rel} is a binary file and cannot be read as text.`);
    return buf.toString('utf8');
  }
  const lineAt = (s, idx) => s.slice(0, idx).split('\n').length;
  const numbered = (lines, from) => lines.map((l, i) => `${from + i}: ${l}`).join('\n');

  // History: copy of the previous content before any assistant overwrite/delete.
  function backup(dir, rel) {
    try {
      const full = path.join(dir, rel);
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return;
      const h = path.join(dir, '.history'); fs.mkdirSync(h, { recursive: true });
      fs.copyFileSync(full, path.join(h, `${Date.now()}~${encodeURIComponent(rel)}`));
      const all = fs.readdirSync(h).sort();
      for (const old of all.slice(0, Math.max(0, all.length - MAX_HISTORY))) fs.rmSync(path.join(h, old), { force: true });
    } catch {}
  }
  const changed = (project, changes) => c.broadcast({ type: 'fs', project, by: 'assistant', changes });

  function writeText(name, dir, rel, full, content, op) {
    if (typeof content !== 'string') fail('"content" must be a string.');
    if (Buffer.byteLength(content) > MAX_WRITE_BYTES) fail('Content too large (max 2 MB).');
    if (!WRITABLE_EXT.test(rel)) fail('Only text files can be written (.tex, .bib, .sty, .cls, .bst, .txt, .md, .cfg, .def, .csv, .json, ...).');
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) fail(`${rel} is a folder.`);
    const existed = fs.existsSync(full);
    if (existed) backup(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
    changed(name, [{ op: existed ? op : 'create', path: rel }]);
    return existed;
  }
  function tail(s, n) { return String(s || '').split(/\r?\n/).slice(-n).join('\n'); }
  function summarize(r, dir, main) {
    const errs = r.errors.filter((e) => e.severity === 'error');
    const warns = r.errors.filter((e) => e.severity !== 'error');
    const item = (e) => {
      const o = { file: e.file || null, line: e.line || null, message: e.message };
      if (o.file && o.line) { // file name comes from the TeX log (untrusted): resolve through the same path guard
        try { o.source = fs.readFileSync(c.safePath(dir, o.file), 'utf8').split(/\r?\n/)[o.line - 1]; } catch {}
      }
      return o;
    };
    const out = { success: r.ok, main, engine: r.engine, seconds: +(r.ms / 1000).toFixed(1), pages: r.pages ?? undefined, error_count: errs.length, errors: errs.slice(0, 20).map(item), warning_count: warns.length, warnings: warns.slice(0, 15).map(item) };
    if (!r.ok && errs.length) out.note = 'Fix the first error first; later ones are often caused by it. get_compile_log returns the full log.';
    if (!r.ok && !errs.length) out.log_tail = tail(r.log, 40);
    return out;
  }
  function mainFor(name, a) {
    if (a.main) { const { dir } = proj({ project: name }); const { full, rel } = resolve(dir, a.main); if (!/\.tex$/i.test(rel) || !fs.existsSync(full)) fail(`main must be an existing .tex file (got "${a.main}").`); return rel; }
    const m = c.getMain(name);
    if (!m) fail('This project has no .tex file to compile.');
    return m;
  }

  // ---------- tools ----------
  const TOOLS = [
    {
      name: 'list_projects', title: 'List projects',
      description: 'List all LaTeX projects in the editor with their file counts, last-modified time and main file.',
      inputSchema: obj({}), annotations: { readOnlyHint: true },
      run() {
        return J(c.listProjects().map((p) => ({ name: p.name, files: p.files, modified: new Date(p.modified).toISOString(), main: c.getMain(p.name) })));
      },
    },
    {
      name: 'create_project', title: 'Create project',
      description: 'Create a new project containing a main.tex from a template. Returns the final project name.',
      inputSchema: obj({ name: { type: 'string', description: 'Letters, numbers, spaces, - _ . (max 60 chars).' }, template: { type: 'string', enum: ['article', 'report', 'beamer', 'blank'], description: 'Starting document. Default: article.' } }, ['name']),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      run(a) {
        let name; try { name = c.createProject(a.name, a.template); } catch (e) { fail(e.message); }
        c.broadcast({ type: 'projects', by: 'assistant' });
        return J({ name, main: 'main.tex', template: c.TEMPLATES[a.template] ? a.template : 'article' });
      },
    },
    {
      name: 'get_project', title: 'Get project',
      description: 'Show a project\'s file tree (paths, sizes), its main file, and the TeX engines available. Start here before reading files.',
      inputSchema: obj({ ...P }, ['project']), annotations: { readOnlyHint: true },
      run(a) {
        const { name, dir } = proj(a);
        const entries = c.listTree(dir).map((e) => (e.type === 'dir' ? { path: e.path + '/', type: 'folder' } : { path: e.path, type: 'file', bytes: fs.statSync(path.join(dir, e.path)).size }));
        return J({ project: name, main: c.getMain(name), engines: c.engines(), entries });
      },
    },
    {
      name: 'read_file', title: 'Read file',
      description: 'Read a text file (.tex, .bib, .sty, ...). Optionally read only a line range. Line numbers are 1-based.',
      inputSchema: obj({ ...P, path: PATH(), start_line: { type: 'integer', minimum: 1, description: 'First line to return.' }, end_line: { type: 'integer', minimum: 1, description: 'Last line to return (inclusive).' }, line_numbers: { type: 'boolean', description: 'Prefix each line with its number. Default false (true when a range is given).' } }, ['project', 'path']),
      annotations: { readOnlyHint: true },
      run(a) {
        const { dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        const all = readText(full, rel).replace(/\r\n/g, '\n').split('\n');
        const ranged = a.start_line || a.end_line;
        const from = Math.max(1, a.start_line || 1), to = Math.min(all.length, a.end_line || all.length);
        if (from > all.length) fail(`${rel} has only ${all.length} lines.`);
        let body = (ranged || a.line_numbers) ? numbered(all.slice(from - 1, to), from) : all.slice(from - 1, to).join('\n');
        let note = '';
        if (body.length > MAX_READ_CHARS) { body = body.slice(0, MAX_READ_CHARS); note = `\n\n[truncated at ${MAX_READ_CHARS} characters; use start_line/end_line to read more]`; }
        return text(`${rel} (lines ${from}-${to} of ${all.length})\n${'-'.repeat(8)}\n${body}${note}`);
      },
    },
    {
      name: 'write_file', title: 'Write file',
      description: 'Create a text file or completely replace an existing one. Parent folders are created automatically. For small changes to an existing file prefer edit_file. The previous version is saved to history.',
      inputSchema: obj({ ...P, path: PATH(), content: { type: 'string', description: 'Full file content.' } }, ['project', 'path', 'content']),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        const existed = writeText(name, dir, rel, full, a.content, 'write');
        return text(`${existed ? 'Replaced' : 'Created'} ${rel} (${a.content.split('\n').length} lines).`);
      },
    },
    {
      name: 'edit_file', title: 'Edit file',
      description: 'Replace an exact piece of text in a file. old_string must match exactly once (include enough surrounding text to make it unique) unless replace_all is true. Line endings are handled for you. The previous version is saved to history.',
      inputSchema: obj({ ...P, path: PATH(), old_string: { type: 'string', description: 'Exact text to find (whitespace-sensitive).' }, new_string: { type: 'string', description: 'Replacement text (may be empty to delete).' }, replace_all: { type: 'boolean', description: 'Replace every occurrence. Default false.' } }, ['project', 'path', 'old_string', 'new_string']),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        if (typeof a.old_string !== 'string' || !a.old_string) fail('old_string must be a non-empty string. To create or fully replace a file use write_file.');
        if (typeof a.new_string !== 'string') fail('new_string must be a string.');
        if (a.old_string === a.new_string) fail('old_string and new_string are identical.');
        const raw = readText(full, rel);
        const crlf = raw.includes('\r\n');
        const src = crlf ? raw.replace(/\r\n/g, '\n') : raw;
        const oldS = a.old_string.replace(/\r\n/g, '\n'), newS = a.new_string.replace(/\r\n/g, '\n');
        let count = 0, at = -1;
        for (let i = src.indexOf(oldS); i !== -1; i = src.indexOf(oldS, i + oldS.length)) { if (count++ === 0) at = i; }
        if (!count) fail(`old_string was not found in ${rel}. Re-read the file (whitespace and line breaks must match exactly).`);
        if (count > 1 && !a.replace_all) fail(`old_string matches ${count} places in ${rel}. Add more surrounding context to make it unique, or set replace_all to true.`);
        const out = a.replace_all ? src.split(oldS).join(newS) : src.slice(0, at) + newS + src.slice(at + oldS.length);
        const line = lineAt(out, at);
        if (Buffer.byteLength(out) > MAX_WRITE_BYTES) fail('Result too large (max 2 MB).');
        backup(dir, rel);
        fs.writeFileSync(full, crlf ? out.replace(/\n/g, '\r\n') : out);
        changed(name, [{ op: 'write', path: rel }]);
        const lines = out.split('\n'); const s = Math.max(1, line - 2), e = Math.min(lines.length, line + newS.split('\n').length + 1);
        return text(`Edited ${rel}: ${count} replacement${count > 1 ? 's' : ''}${count > 1 ? '' : ` at line ${line}`}.\n${numbered(lines.slice(s - 1, e), s)}`);
      },
    },
    {
      name: 'create_folder', title: 'Create folder',
      description: 'Create a folder (and any missing parents).',
      inputSchema: obj({ ...P, path: PATH('Folder path, e.g. "figures/ch1".') }, ['project', 'path']),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        if (fs.existsSync(full)) return text(`${rel} already exists.`);
        fs.mkdirSync(full, { recursive: true }); changed(name, [{ op: 'mkdir', path: rel }]);
        return text(`Created folder ${rel}/`);
      },
    },
    {
      name: 'move_path', title: 'Move or rename',
      description: 'Move or rename a file or folder inside the project. Fails if the destination exists.',
      inputSchema: obj({ ...P, from: PATH('Existing path.'), to: PATH('New path.') }, ['project', 'from', 'to']),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
      run(a) {
        const { name, dir } = proj(a); const f = resolve(dir, a.from), t = resolve(dir, a.to);
        if (!fs.existsSync(f.full)) fail(`No such file or folder: ${f.rel}`);
        if (fs.existsSync(t.full)) fail(`${t.rel} already exists.`);
        if (t.full.startsWith(f.full + path.sep)) fail('Cannot move a folder into itself.');
        fs.mkdirSync(path.dirname(t.full), { recursive: true });
        fs.renameSync(f.full, t.full);
        const s = c.readSettings(name);
        if (s.main && (s.main === f.rel || s.main.startsWith(f.rel + '/'))) { s.main = t.rel + s.main.slice(f.rel.length); c.writeSettings(name, s); c.broadcast({ type: 'settings', project: name, main: s.main }); }
        changed(name, [{ op: 'move', path: f.rel, to: t.rel }]);
        return text(`Moved ${f.rel} -> ${t.rel}`);
      },
    },
    {
      name: 'delete_path', title: 'Delete file or folder',
      description: 'Delete a file or a folder (recursively). Text files are saved to history first, so they can be restored with restore_version.',
      inputSchema: obj({ ...P, path: PATH() }, ['project', 'path']),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        if (!fs.existsSync(full)) fail(`No such file or folder: ${rel}`);
        const isDir = fs.statSync(full).isDirectory();
        const victims = isDir ? c.listFiles(dir).filter((f) => f.startsWith(rel + '/')) : [rel];
        for (const f of victims.slice(0, 200)) if (WRITABLE_EXT.test(f)) backup(dir, f);
        fs.rmSync(full, { recursive: true, force: true });
        changed(name, [{ op: 'delete', path: rel }]);
        return text(`Deleted ${rel}${isDir ? `/ (${victims.length} files)` : ''}.`);
      },
    },
    {
      name: 'search', title: 'Search project',
      description: 'Search all text files in a project for a string (or regular expression). Returns up to 100 matches as path:line.',
      inputSchema: obj({ ...P, query: { type: 'string', description: 'Text to find.' }, regex: { type: 'boolean', description: 'Treat query as a JavaScript regular expression. Default false.' }, case_sensitive: { type: 'boolean', description: 'Default false.' } }, ['project', 'query']),
      annotations: { readOnlyHint: true },
      run(a) {
        const { dir } = proj(a);
        if (typeof a.query !== 'string' || !a.query) fail('"query" is required.');
        let re; try { re = new RegExp(a.regex ? a.query : a.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), a.case_sensitive ? '' : 'i'); } catch (e) { fail('Invalid regular expression: ' + e.message); }
        const hits = []; let more = false;
        outer: for (const f of c.listFiles(dir)) {
          const full = path.join(dir, f);
          if (fs.statSync(full).size > 1_000_000) continue;
          const buf = fs.readFileSync(full); if (isBinary(buf)) continue;
          const lines = buf.toString('utf8').split(/\r?\n/);
          for (let i = 0; i < lines.length; i++) if (re.test(lines[i])) { if (hits.length >= 100) { more = true; break outer; } hits.push(`${f}:${i + 1}: ${lines[i].trim().slice(0, 200)}`); }
        }
        return text(hits.length ? hits.join('\n') + (more ? '\n[more matches not shown]' : '') : 'No matches.');
      },
    },
    {
      name: 'compile', title: 'Compile',
      description: 'Compile the project to PDF (saves are already on disk; unsaved edits in the user\'s browser are flushed within a second). Returns success, page count, and structured errors/warnings with file, line and the offending source line. The result also appears in the user\'s editor. Loop: compile -> fix first error -> compile.',
      inputSchema: obj({ ...P, main: { type: 'string', description: 'Main .tex file. Default: the project\'s main file (see get_project).' }, engine: { type: 'string', description: 'Engine id from get_project (e.g. "tectonic", "pdflatex"). Default: first available.' } }, ['project']),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      async run(a) {
        const { name, dir } = proj(a); const main = mainFor(name, a);
        let r;
        try { r = await c.compile(name, main, a.engine); }
        catch (e) { fail(e.message === 'NO_ENGINE' ? 'No TeX engine is installed on the machine running LaTeX Studio (put tectonic.exe in its bin folder, or install MiKTeX/TeX Live).' : e.message); }
        c.broadcast({ type: 'compiled', project: name, main, result: r, by: 'assistant' });
        return J(summarize(r, dir, main));
      },
    },
    {
      name: 'get_compile_log', title: 'Get compile log',
      description: 'Return the end of the most recent compile log for a project (useful when errors are unclear).',
      inputSchema: obj({ ...P, lines: { type: 'integer', minimum: 10, maximum: 2000, description: 'How many lines from the end. Default 150.' } }, ['project']),
      annotations: { readOnlyHint: true },
      run(a) {
        const { name } = proj(a); const l = c.lastLog(name);
        return text(l ? `Compile of ${l.main} at ${new Date(l.at).toISOString()}\n${tail(l.log, a.lines || 150)}` : 'No compile has been run for this project since the server started. Call compile first.');
      },
    },
    {
      name: 'set_main_file', title: 'Set main file',
      description: 'Choose which .tex file is the document root for compiling.',
      inputSchema: obj({ ...P, path: PATH() }, ['project', 'path']),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        if (!/\.tex$/i.test(rel) || !fs.existsSync(full)) fail('path must be an existing .tex file.');
        const s = c.readSettings(name); s.main = rel; c.writeSettings(name, s);
        c.broadcast({ type: 'settings', project: name, main: rel, by: 'assistant' });
        return text(`Main file is now ${rel}`);
      },
    },
    {
      name: 'get_editor_state', title: 'Get editor state',
      description: 'See what the user is looking at right now in the editor: project, active file, cursor position, selected text and open tabs. Use it to resolve "this", "here", "the selected text".',
      inputSchema: obj({}), annotations: { readOnlyHint: true },
      run() {
        const s = c.editorState(); const age = s.at ? Math.round((Date.now() - s.at) / 1000) : null;
        if (!s.project) return text('The user has no project open in the editor right now (or the editor tab is closed). Use list_projects.');
        return J({ project: s.project, active_file: s.activeFile, cursor: s.cursor, selected_text: s.selection || null, open_tabs: s.tabs, seconds_since_update: age, stale: age != null && age > 300 });
      },
    },
    {
      name: 'list_versions', title: 'List saved versions',
      description: 'List backups of a file that were saved automatically before assistant edits, newest first.',
      inputSchema: obj({ ...P, path: PATH() }, ['project', 'path']), annotations: { readOnlyHint: true },
      run(a) {
        const { dir } = proj(a); const { rel } = resolve(dir, a.path); const h = path.join(dir, '.history');
        const suffix = '~' + encodeURIComponent(rel);
        const list = fs.existsSync(h) ? fs.readdirSync(h).filter((f) => f.endsWith(suffix)).sort().reverse().slice(0, 20) : [];
        return list.length ? J(list.map((f) => ({ version: f, saved_at: new Date(+f.split('~')[0]).toISOString(), bytes: fs.statSync(path.join(h, f)).size }))) : text(`No saved versions of ${rel}.`);
      },
    },
    {
      name: 'restore_version', title: 'Restore version',
      description: 'Restore a file to a saved version from list_versions. The current content is backed up first, so this can itself be undone.',
      inputSchema: obj({ ...P, path: PATH(), version: { type: 'string', description: 'A "version" id from list_versions.' } }, ['project', 'path', 'version']),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
      run(a) {
        const { name, dir } = proj(a); const { full, rel } = resolve(dir, a.path);
        const v = String(a.version || '');
        if (!/^\d+~/.test(v) || v !== path.basename(v) || !v.endsWith('~' + encodeURIComponent(rel))) fail('Unknown version for this file. Use list_versions.');
        const src = path.join(dir, '.history', v);
        if (!fs.existsSync(src)) fail('That version no longer exists.');
        backup(dir, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.copyFileSync(src, full);
        changed(name, [{ op: 'write', path: rel }]);
        return text(`Restored ${rel} to version saved ${new Date(+v.split('~')[0]).toISOString()}.`);
      },
    },
  ];
  const byName = new Map(TOOLS.map((t) => [t.name, t]));

  // ---------- JSON-RPC ----------
  const rpcErr = (code, message) => { const e = new Error(message); e.rpc = code; return e; };
  async function dispatch(msg) {
    switch (msg.method) {
      case 'initialize': {
        const asked = msg.params && msg.params.protocolVersion;
        return { protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'latex-studio', title: 'LaTeX Studio', version: '1.0.0' }, instructions: INSTRUCTIONS };
      }
      case 'ping': return {};
      case 'tools/list': return { tools: TOOLS.map(({ run, ...t }) => t) };
      case 'tools/call': {
        const p = msg.params || {}; const tool = byName.get(p.name);
        if (!tool) throw rpcErr(-32602, `Unknown tool: ${p.name}`);
        c.touch(true);
        try { return await tool.run(p.arguments && typeof p.arguments === 'object' ? p.arguments : {}); }
        catch (e) { return text(e.tool || e.status ? e.message : 'Internal error: ' + e.message, true); }
      }
      case 'resources/list': return { resources: [] };
      case 'prompts/list': return { prompts: [] };
      default:
        if (typeof msg.method === 'string' && msg.method.startsWith('notifications/')) return undefined;
        throw rpcErr(-32601, `Method not found: ${msg.method}`);
    }
  }
  async function one(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    if (msg.method === undefined) return null; // a response from the client: nothing to do
    const notification = msg.id === undefined;
    try { const result = await dispatch(msg); return notification ? null : { jsonrpc: '2.0', id: msg.id, result: result ?? {} }; }
    catch (e) { return notification ? null : { jsonrpc: '2.0', id: msg.id, error: { code: e.rpc || -32603, message: e.rpc ? e.message : 'Internal error' } }; }
  }
  // Returns a JSON-RPC response (object or array) or null when there is nothing to send (HTTP 202).
  async function handle(body) {
    c.touch(false);
    if (Array.isArray(body)) {
      if (!body.length) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
      const out = (await Promise.all(body.map(one))).filter(Boolean);
      return out.length ? out : null;
    }
    return one(body);
  }
  return { handle, tools: TOOLS };
};
