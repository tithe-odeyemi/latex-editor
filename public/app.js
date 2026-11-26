(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    json(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  };

  // ---------- tiny DOM helpers ----------
  function h(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'dataset') Object.assign(e.dataset, v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
    return e;
  }
  // Static, trusted icon paths (never built from user data)
  const ICONS = {
    blank: '', back: '<path d="m15 18-6-6 6-6"/>', chevron: '<path d="m9 6 6 6-6 6"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
    play: '<path d="M7 5v14l11-7z" fill="currentColor"/>', download: '<path d="M12 4v12m-5-5 5 5 5-5M5 20h14"/>', upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
    filePlus: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>',
    folderPlus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 11v5M9.5 13.5h5"/>',
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
    tex: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
    image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-8 9"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
    star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
    check: '<path d="m5 12 5 5 9-10"/>', doc: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    plug: '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  };
  function icon(name) {
    const t = document.createElement('template');
    t.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
    return t.content.firstChild;
  }
  const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
  const parentOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const joinP = (d, n) => (d ? d + '/' + n : n);
  const extOf = (p) => { const b = baseName(p); const i = b.lastIndexOf('.'); return i < 0 ? '' : b.slice(i + 1).toLowerCase(); };
  const q = (o) => new URLSearchParams(o).toString();
  const TEXT_EXT = /^(tex|bib|sty|cls|bst|txt|md|cfg|def|csv|tsv|json|tikz|ltx|bbx|cbx|dtx|aux|bbl)$/;
  const IMG_EXT = /^(png|jpe?g|gif|svg|webp)$/;
  const kindOf = (p) => (TEXT_EXT.test(extOf(p)) ? 'text' : IMG_EXT.test(extOf(p)) ? 'image' : 'binary');

  // ---------- api ----------
  async function api(path, opts = {}) {
    const r = await fetch(path, opts);
    if (!r.ok) {
      let m = r.statusText;
      try { m = (await r.json()).error || m; } catch {}
      const e = new Error(m); e.status = r.status; throw e;
    }
    return r;
  }
  const jpost = async (path, body) => (await api(path, { method: 'POST', body: JSON.stringify(body) })).json();
  const jget = async (path) => (await api(path)).json();
  const fileUrl = (p) => `/api/file?${q({ project: S.project, path: p })}`;
  function downloadUrl(url) { const a = h('a', { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); }

  // ---------- toasts ----------
  function toast(msg, kind = '') {
    const box = $('toasts');
    while (box.children.length >= 3) box.firstChild.remove();
    const t = h('div', { class: 'toast ' + kind }, msg);
    const kill = () => { t.classList.add('out'); setTimeout(() => t.remove(), 140); };
    t.addEventListener('click', kill);
    box.append(t);
    setTimeout(kill, kind === 'err' ? 6500 : 3200);
  }
  const fail = (e) => toast(e.message || String(e), 'err');

  // ---------- context menu ----------
  let menuState = null;
  function closeMenu() {
    const m = $('menu');
    if (m.hidden) return;
    m.hidden = true; m.textContent = '';
    if (menuState) {
      menuState.off();
      if (menuState.anchor) { menuState.anchor.removeAttribute('aria-expanded'); if (menuState.restoreFocus) menuState.anchor.focus?.(); }
    }
    menuState = null;
  }
  // items: { label, icon, run, danger, checked } | '-' | { header }
  function openMenu(items, { x = 0, y = 0, anchor = null, restoreFocus = false } = {}) {
    closeMenu();
    const m = $('menu'); m.textContent = '';
    for (const it of items) {
      if (it === '-') { m.append(h('hr')); continue; }
      if (it.header) { m.append(h('div', { class: 'hd' }, it.header)); continue; }
      m.append(h('button', {
        role: it.checked != null ? 'menuitemradio' : 'menuitem', class: it.danger ? 'danger' : '', 'aria-checked': it.checked != null ? String(!!it.checked) : null, type: 'button',
        onclick: () => { closeMenu(); Promise.resolve().then(it.run).catch(fail); },
      }, icon(it.icon || 'blank'), h('span', { class: 'lbl' }, it.label)));
    }
    m.hidden = false;
    const r = m.getBoundingClientRect();
    let px = x, py = y;
    if (anchor) {
      const a = anchor.getBoundingClientRect();
      px = a.left; py = a.bottom + 4;
      if (px + r.width > innerWidth - 8) px = a.right - r.width;
      if (py + r.height > innerHeight - 8) py = a.top - r.height - 4;
      anchor.setAttribute('aria-expanded', 'true');
    }
    px = Math.max(8, Math.min(px, innerWidth - r.width - 8));
    py = Math.max(8, Math.min(py, innerHeight - r.height - 8));
    m.style.left = px + 'px'; m.style.top = py + 'px';
    m.style.setProperty('--ox', Math.max(0, x - px) + 'px'); m.style.setProperty('--oy', anchor ? '0px' : Math.max(0, y - py) + 'px');
    const btns = () => [...m.querySelectorAll('button')];
    const onDown = (e) => { if (!m.contains(e.target)) closeMenu(); };
    const onKey = (e) => {
      const b = btns(); const i = b.indexOf(document.activeElement);
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length]?.focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); b[(i - 1 + b.length) % b.length]?.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); closeMenu(); }
    };
    const onAway = () => closeMenu();
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onAway); window.addEventListener('blur', onAway);
    menuState = { anchor, restoreFocus, off() { document.removeEventListener('pointerdown', onDown, true); document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onAway); window.removeEventListener('blur', onAway); } };
    btns()[0]?.focus();
  }

  // ---------- dialog ----------
  const TEMPLATES = [{ id: 'article', label: 'Article' }, { id: 'report', label: 'Report' }, { id: 'beamer', label: 'Slides', cls: 'slides' }, { id: 'blank', label: 'Blank' }];
  // fields: { name, label, value, placeholder } or { type: 'templates', name }
  // submit(values) may throw (message is shown inline) or return a value; resolves that value, or null if cancelled.
  function ask({ title, message, content, wide = false, cancel = true, fields = [], confirm = 'OK', danger = false, submit }) {
    return new Promise((resolve) => {
      const dlg = $('dlg'), form = $('dlgForm');
      form.textContent = '';
      dlg.style.width = wide ? 'min(640px, calc(100vw - 32px))' : '';
      const inputs = {};
      form.append(h('h2', {}, title));
      if (message) form.append(h('p', { class: 'msg' }, message));
      if (content) form.append(content);
      for (const f of fields) {
        if (f.type === 'templates') {
          let cur = 'article';
          const box = h('div', { class: 'tpls', role: 'radiogroup', 'aria-label': 'Template' });
          for (const t of TEMPLATES) {
            const b = h('button', { type: 'button', role: 'radio', class: 'tpl ' + (t.cls || ''), 'aria-checked': String(t.id === cur), onclick: () => { cur = t.id; box.querySelectorAll('.tpl').forEach((x, i) => x.setAttribute('aria-checked', String(TEMPLATES[i].id === cur))); } },
              h('span', { class: 'paper-sm' }, h('i'), h('i'), h('i')), t.label);
            box.append(b);
          }
          inputs[f.name] = { get value() { return cur; } };
          form.append(h('div', { class: 'msg' }, h('div', { style: 'font-size:12px;color:var(--fg-3);margin-bottom:6px' }, 'Template'), box));
        } else {
          const input = h('input', { type: 'text', value: f.value || '', placeholder: f.placeholder || '', autocomplete: 'off', spellcheck: 'false', 'aria-label': f.label });
          inputs[f.name] = input;
          form.append(h('label', {}, f.label, input));
        }
      }
      const err = h('div', { class: 'err', role: 'alert' });
      const cancelBtn = h('button', { type: 'button', class: 'btn' }, 'Cancel');
      const okBtn = h('button', { type: 'submit', class: 'btn ' + (danger ? 'danger' : 'primary') }, confirm);
      form.append(err, h('div', { class: 'actions' }, cancel ? cancelBtn : null, okBtn));
      const finish = (v) => { dlg.removeEventListener('cancel', onCancel); dlg.removeEventListener('click', onBackdrop); if (dlg.open) dlg.close(); resolve(v); };
      const onCancel = (e) => { e.preventDefault(); finish(null); };
      const onBackdrop = (e) => { if (e.target === dlg) finish(null); };
      dlg.addEventListener('cancel', onCancel); dlg.addEventListener('click', onBackdrop);
      cancelBtn.onclick = () => finish(null);
      form.onsubmit = async (e) => {
        e.preventDefault();
        err.textContent = ''; okBtn.disabled = true;
        const vals = {};
        for (const k in inputs) vals[k] = typeof inputs[k].value === 'string' ? inputs[k].value.trim() : inputs[k].value;
        try { const out = submit ? await submit(vals) : vals; finish(out ?? true); }
        catch (ex) { err.textContent = ex.message || String(ex); okBtn.disabled = false; }
      };
      dlg.showModal();
      const first = form.querySelector('input');
      if (first) { first.focus(); const dot = first.value.lastIndexOf('.'); first.setSelectionRange(0, dot > 0 && fields[0]?.selectName ? dot : first.value.length); } else okBtn.focus();
    });
  }

  // ---------- state ----------
  const S = { project: null, gen: 0, entries: [], files: [], dirs: new Set(), expanded: new Set(), sel: null, tabs: [], active: null, bufs: new Map(), main: null, compiling: false, errors: [], compiledMain: null, engines: [], uploadDir: '', drag: null };
  const H = { projects: [] };

  // ---------- routing ----------
  const go = (name) => { location.hash = name == null ? '#/' : '#/p/' + encodeURIComponent(name); };
  function route() {
    const m = location.hash.match(/^#\/p\/(.+)$/);
    if (m) openProject(decodeURIComponent(m[1])).catch(fail); else showHome().catch(fail);
  }
  function showView(v) { $('home').hidden = v !== 'home'; $('editor').hidden = v !== 'editor'; }

  // ---------- home ----------
  function rel(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 172800) return 'yesterday';
    return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 86400 * 300 ? 'numeric' : undefined });
  }
  async function showHome() {
    await leaveProject();
    showView('home'); document.title = 'LaTeX Studio';
    await refreshHome();
  }
  async function refreshHome() {
    H.projects = (await jget('/api/projects')).projects;
    renderHome();
  }
  function renderHome() {
    const term = $('search').value.trim().toLowerCase();
    const list = H.projects.filter((p) => p.name.toLowerCase().includes(term));
    const grid = $('grid'), empty = $('homeEmpty');
    grid.textContent = '';
    empty.hidden = list.length > 0;
    if (!list.length) {
      empty.textContent = '';
      if (!H.projects.length) {
        empty.append(h('div', { class: 'paper', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i')), h('h2', {}, 'No projects yet'), h('p', {}, 'Start from a template or import an existing project from a .zip file. You can also drop a .zip anywhere on this page.'),
          h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: newProjectDialog }, 'New project'), h('button', { class: 'btn', onclick: () => $('zipInput').click() }, 'Import .zip')));
      } else empty.append(h('h2', {}, 'No matches'), h('p', {}, `No project matches “${term}”.`));
    }
    list.forEach((p, i) => {
      const more = h('button', { class: 'btn icon sm card-more', type: 'button', title: 'Project actions', 'aria-label': 'Actions for ' + p.name, 'aria-haspopup': 'menu',
        onclick: (e) => { e.stopPropagation(); openMenu(projectMenu(p.name, false), { anchor: more, restoreFocus: true }); } }, icon('more'));
      const card = h('div', { class: 'card', role: 'link', tabindex: '0', style: `--i:${i}`, 'aria-label': p.name,
        onclick: () => go(p.name),
        onkeydown: (e) => { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(p.name); } },
        oncontextmenu: (e) => { e.preventDefault(); openMenu(projectMenu(p.name, false), { x: e.clientX, y: e.clientY }); } },
        h('div', { class: 'card-art' }, h('div', { class: 'paper', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'))),
        h('div', { class: 'card-body' }, h('div', { class: 'card-name', title: p.name }, p.name), h('div', { class: 'card-meta' }, `${p.files} file${p.files === 1 ? '' : 's'} · ${rel(p.modified)}`)),
        more);
      grid.append(card);
    });
  }
  function projectMenu(name, inEditor) {
    return [
      ...(inEditor ? [] : [{ label: 'Open', icon: 'doc', run: () => go(name) }, '-']),
      { label: 'Rename…', icon: 'edit', run: () => renameProject(name) },
      { label: 'Duplicate', icon: 'copy', run: () => duplicateProject(name) },
      { label: 'Export as .zip', icon: 'download', run: async () => { await flushAll(); downloadUrl('/api/export?' + q({ project: name })); } },
      '-',
      { label: 'Delete project…', icon: 'trash', danger: true, run: () => deleteProject(name) },
    ];
  }
  function uniqueName(base) {
    const have = new Set(H.projects.map((p) => p.name.toLowerCase()));
    let n = base, i = 2;
    while (have.has(n.toLowerCase())) n = `${base} ${i++}`;
    return n;
  }
  async function newProjectDialog() {
    if (!H.projects.length) { try { H.projects = (await jget('/api/projects')).projects; } catch {} }
    const res = await ask({ title: 'New project', confirm: 'Create', fields: [{ name: 'name', label: 'Project name', value: uniqueName('Untitled project') }, { type: 'templates', name: 'template' }],
      submit: (v) => jpost('/api/projects', { name: v.name, template: v.template }) });
    if (res) go(res.name);
  }
  async function renameProject(name) {
    const res = await ask({ title: 'Rename project', confirm: 'Rename', fields: [{ name: 'name', label: 'Project name', value: name }],
      submit: async (v) => { if (v.name === name) return { name }; await flushAll(); return jpost('/api/projects/rename', { from: name, to: v.name }); } });
    if (!res) return;
    if (S.project === name) { S.project = res.name; persist(); resetPreview(); $('projName').replaceChildren(h('span', {}, res.name), icon('chevron')); document.title = `${res.name} · LaTeX Studio`; history.replaceState(null, '', '#/p/' + encodeURIComponent(res.name)); }
    else await refreshHome();
    toast(`Renamed to “${res.name}”`);
  }
  async function duplicateProject(name) {
    await flushAll();
    const r = await jpost('/api/projects/duplicate', { from: name });
    toast(`Created “${r.name}”`);
    if (S.project) go(r.name); else await refreshHome();
  }
  async function deleteProject(name) {
    const ok = await ask({ title: `Delete “${name}”?`, message: 'This permanently deletes the project and all of its files. This can’t be undone.', confirm: 'Delete project', danger: true,
      submit: async () => { if (S.project === name) { for (const b of S.bufs.values()) clearTimeout(b.timer); S.bufs.clear(); } await api('/api/projects?' + q({ name }), { method: 'DELETE' }); return true; } });
    if (!ok) return;
    toast(`Deleted “${name}”`);
    if (S.project === name) { S.project = null; go(null); } else await refreshHome();
  }
  async function importZip(file) {
    if (!/\.zip$/i.test(file.name)) return toast('Please choose a .zip file', 'err');
    toast(`Importing ${file.name}…`);
    try {
      const r = await (await api('/api/import?' + q({ name: file.name }), { method: 'POST', body: file })).json();
      store.set('main:' + r.name, r.main);
      toast(`Imported “${r.name}” (${r.files} files)`);
      go(r.name);
    } catch (e) { toast('Import failed: ' + e.message, 'err'); }
  }

  // ---------- editor: project lifecycle ----------
  let cm = null, ta = null;
  function initEditor() {
    if (window.CodeMirror) {
      cm = CodeMirror($('cmHost'), { mode: 'stex', lineNumbers: true, lineWrapping: true, matchBrackets: true, autoCloseBrackets: true, indentUnit: 2, tabSize: 2, extraKeys: { Tab: (c) => c.replaceSelection('  ', 'end') } });
      cm.on('cursorActivity', () => pushState());
    } else {
      ta = h('textarea', { spellcheck: 'false', 'aria-label': 'Editor' });
      $('cmHost').append(ta);
      ta.addEventListener('input', () => { const b = S.bufs.get(S.active); if (b) { b.text = ta.value; markDirty(b.path); } });
    }
  }
  async function openProject(name) {
    if (S.project === name && !$('editor').hidden) return;
    await leaveProject();
    const gen = ++S.gen;
    S.project = name;
    showView('editor'); document.title = `${name} · LaTeX Studio`;
    $('projName').replaceChildren(h('span', {}, name), icon('chevron'));
    resetPreview();
    S.expanded = new Set(store.json('open:' + name, []));
    try { S.main = (await jget('/api/settings?' + q({ project: name }))).main; } catch { S.main = null; }
    try { await reloadTree(); }
    catch (e) { if (gen !== S.gen) return; S.project = null; toast(`Project “${name}” was not found`, 'err'); go(null); return; }
    if (gen !== S.gen) return;
    const saved = store.json('tabs:' + name, { tabs: [], active: null });
    for (const p of saved.tabs) if (S.files.includes(p)) { try { await ensureBuf(p); S.tabs.push(p); } catch {} }
    if (gen !== S.gen) return;
    const start = S.tabs.includes(saved.active) ? saved.active : S.tabs[0] || S.main;
    if (start) { S.sel = start; expandTo(start); await openFile(start, { focus: false }); } else await activate(null);
    renderTree();
  }
  async function leaveProject() {
    if (!S.project) return;
    try { await flushAll(); } catch {}
    for (const b of S.bufs.values()) clearTimeout(b.timer);
    S.gen++;
    Object.assign(S, { project: null, entries: [], files: [], dirs: new Set(), expanded: new Set(), sel: null, tabs: [], active: null, bufs: new Map(), main: null, errors: [] });
    markErrors(); pushState();
  }
  function persist() {
    if (!S.project) return;
    store.set('open:' + S.project, JSON.stringify([...S.expanded]));
    store.set('tabs:' + S.project, JSON.stringify({ tabs: S.tabs, active: S.active }));
    if (S.main) store.set('main:' + S.project, S.main);
  }
  async function reloadTree() {
    const { entries } = await jget('/api/tree?' + q({ project: S.project }));
    S.entries = entries;
    S.files = entries.filter((e) => e.type === 'file').map((e) => e.path);
    S.dirs = new Set(entries.filter((e) => e.type === 'dir').map((e) => e.path));
    for (const d of [...S.expanded]) if (!S.dirs.has(d)) S.expanded.delete(d);
    updateMains();
    renderTree();
  }
  function updateMains() {
    const tex = S.files.filter((f) => /\.tex$/i.test(f));
    if (!tex.includes(S.main)) S.main = tex.includes('main.tex') ? 'main.tex' : tex.find((f) => !f.includes('/')) || tex[0] || null;
    const sel = $('main'); sel.textContent = '';
    for (const f of tex) sel.add(new Option(f, f));
    if (S.main) sel.value = S.main;
    sel.disabled = !tex.length; $('compile').disabled = !S.main || S.compiling;
  }
  // The main file is stored with the project (not in the browser) so the editor and AI assistants agree on it
  function saveMain() { if (S.project && S.main) api('/api/settings?' + q({ project: S.project }), { method: 'POST', body: JSON.stringify({ main: S.main }) }).catch(() => {}); }
  function setMain(p) { S.main = p; $('main').value = p; persist(); saveMain(); renderTree(); toast(`Main file: ${p}`); }
  const exists = (p) => S.entries.some((e) => e.path.toLowerCase() === p.toLowerCase());
  function expandTo(p) { let d = parentOf(p); while (d) { S.expanded.add(d); d = parentOf(d); } }

  // ---------- file tree ----------
  function visibleRows() {
    const kids = new Map();
    for (const e of S.entries) { const par = parentOf(e.path); if (!kids.has(par)) kids.set(par, []); kids.get(par).push(e); }
    const out = [];
    const walk = (dir, depth) => {
      const list = (kids.get(dir) || []).sort((a, b) => (a.type !== b.type ? (a.type === 'dir' ? -1 : 1) : baseName(a.path).localeCompare(baseName(b.path), undefined, { numeric: true, sensitivity: 'base' })));
      for (const e of list) { out.push({ ...e, depth, name: baseName(e.path) }); if (e.type === 'dir' && S.expanded.has(e.path)) walk(e.path, depth + 1); }
    };
    walk('', 0);
    return out;
  }
  const rowEl = (p) => [...$('tree').children].find((r) => r.dataset && r.dataset.path === p);
  function renderTree() {
    const tree = $('tree');
    const hadFocus = tree.contains(document.activeElement);
    const rows = visibleRows();
    tree.textContent = '';
    if (!rows.length) tree.append(h('div', { class: 'tree-empty' }, 'This project is empty. Create a file, a folder, or drop files here.'));
    const tabStop = rows.find((r) => r.path === S.sel) || rows[0];
    for (const r of rows) {
      const isDir = r.type === 'dir', open = isDir && S.expanded.has(r.path);
      const ext = isDir ? '' : extOf(r.path);
      const k = kindOf(r.path);
      const more = h('button', { class: 'btn icon sm more', type: 'button', tabindex: '-1', title: 'More actions', 'aria-label': 'Actions for ' + r.name, 'aria-haspopup': 'menu' }, icon('more'));
      tree.append(h('div', {
        class: 'row' + (r.path === S.sel ? ' selected' : '') + (r.path === S.active ? ' active' : ''), role: 'treeitem', tabindex: r === tabStop ? '0' : '-1', draggable: 'true',
        'aria-level': String(r.depth + 1), 'aria-expanded': isDir ? String(open) : null, 'aria-selected': String(r.path === S.sel), title: r.path,
        dataset: { path: r.path, type: r.type, ext }, style: `padding-left:${r.depth * 14 + 4}px`,
      },
      h('span', { class: 'chev' }, isDir ? icon('chevron') : null),
      h('span', { class: 'ico' }, icon(isDir ? 'folder' : ext === 'tex' ? 'tex' : k === 'image' ? 'image' : 'file')),
      h('span', { class: 'nm' }, r.name),
      r.path === S.main ? h('span', { class: 'star', title: 'Main file' }, icon('star')) : null,
      more));
    }
    if (hadFocus) (rowEl(S.sel) || tree.querySelector('.row'))?.focus();
  }
  function itemMenu(p, type) {
    const dir = type === 'dir' ? p : parentOf(p);
    const items = [];
    if (type === 'dir') items.push({ label: 'New file…', icon: 'filePlus', run: () => newFileIn(dir) }, { label: 'New folder…', icon: 'folderPlus', run: () => newFolderIn(dir) }, { label: 'Upload files here…', icon: 'upload', run: () => pickUpload(dir) }, '-');
    else {
      items.push({ label: 'Open', icon: 'file', run: () => openFile(p) });
      if (/\.tex$/i.test(p) && p !== S.main) items.push({ label: 'Set as main file', icon: 'star', run: () => setMain(p) });
      items.push('-');
    }
    items.push({ label: 'Rename…', icon: 'edit', run: () => renameItem(p) }, { label: 'Delete…', icon: 'trash', danger: true, run: () => deleteItem(p, type) });
    return items;
  }
  const rootMenu = () => [{ label: 'New file…', icon: 'filePlus', run: () => newFileIn('') }, { label: 'New folder…', icon: 'folderPlus', run: () => newFolderIn('') }, { label: 'Upload files…', icon: 'upload', run: () => pickUpload('') }];
  const targetDir = () => (S.sel ? (S.dirs.has(S.sel) ? S.sel : parentOf(S.sel)) : '');

  function cleanRel(raw) {
    const n = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!n) throw new Error('Enter a name');
    for (const s of n.split('/')) {
      if (!s || s === '.' || s === '..' || s.startsWith('.')) throw new Error('Names can’t be empty or start with a dot');
      if (/[<>:"|?*\x00-\x1f]/.test(s)) throw new Error('Names can’t contain < > : " | ? *');
      if (/[. ]$/.test(s)) throw new Error('Names can’t end with a dot or a space');
    }
    return n;
  }
  async function newFileIn(dir) {
    const p = await ask({ title: dir ? `New file in ${dir}` : 'New file', confirm: 'Create', fields: [{ name: 'name', label: 'File name', value: 'untitled.tex', selectName: true }],
      submit: async (v) => {
        let name = cleanRel(v.name);
        if (!/\.[A-Za-z0-9]+$/.test(baseName(name))) name += '.tex';
        const full = joinP(dir, name);
        if (exists(full)) throw new Error(`“${full}” already exists`);
        await api(fileUrl(full), { method: 'PUT', body: '' });
        return full;
      } });
    if (!p) return;
    expandTo(p); await reloadTree(); await openFile(p);
  }
  async function newFolderIn(dir) {
    const p = await ask({ title: dir ? `New folder in ${dir}` : 'New folder', confirm: 'Create', fields: [{ name: 'name', label: 'Folder name', value: 'figures' }],
      submit: async (v) => {
        const full = joinP(dir, cleanRel(v.name));
        if (exists(full)) throw new Error(`“${full}” already exists`);
        await api('/api/mkdir?' + q({ project: S.project, path: full }), { method: 'POST' });
        return full;
      } });
    if (!p) return;
    S.expanded.add(dir); if (dir) expandTo(joinP(dir, 'x')); S.expanded.add(p); S.sel = p;
    await reloadTree(); persist();
  }
  function mapPath(p, from, to) { return p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p; }
  function remap(from, to) {
    const m = (p) => mapPath(p, from, to);
    S.tabs = S.tabs.map(m); if (S.active) S.active = m(S.active); if (S.main) S.main = m(S.main); if (S.sel) S.sel = m(S.sel);
    S.expanded = new Set([...S.expanded].map(m));
    const nb = new Map();
    for (const [k, b] of S.bufs) { b.path = m(k); nb.set(b.path, b); }
    S.bufs = nb;
  }
  async function doMove(from, to) {
    await flushAll();
    await jpost('/api/rename?' + q({ project: S.project }), { from, to });
    const mainBefore = S.main;
    remap(from, to);
    if (S.main !== mainBefore) saveMain();
    await reloadTree(); renderTabs(); persist();
  }
  async function renameItem(p) {
    const res = await ask({ title: 'Rename', confirm: 'Rename', fields: [{ name: 'name', label: 'New name', value: baseName(p), selectName: true }],
      submit: async (v) => {
        if (v.name.includes('/') || v.name.includes('\\')) throw new Error('Use drag and drop to move files between folders');
        const name = cleanRel(v.name); const to = joinP(parentOf(p), name);
        if (to === p) return p;
        if (exists(to) && to.toLowerCase() !== p.toLowerCase()) throw new Error(`“${to}” already exists`);
        await doMove(p, to); return to;
      } });
    if (res && S.dirs.has(res)) S.sel = res;
  }
  async function deleteItem(p, type) {
    const n = type === 'dir' ? S.files.filter((f) => f.startsWith(p + '/')).length : 0;
    const ok = await ask({ title: `Delete ${type === 'dir' ? 'folder' : 'file'}?`, confirm: 'Delete', danger: true,
      message: type === 'dir' ? `“${p}” and the ${n} file${n === 1 ? '' : 's'} inside it will be permanently deleted.` : `“${p}” will be permanently deleted.`,
      submit: async () => { await api(fileUrl(p), { method: 'DELETE' }); return true; } });
    if (!ok) return;
    await dropPath(p);
    await reloadTree(); persist();
  }
  async function moveItem(from, toDir) {
    const to = joinP(toDir, baseName(from));
    if (to === from || parentOf(from) === toDir) return;
    if (S.dirs.has(from) && (toDir === from || toDir.startsWith(from + '/'))) return toast('A folder can’t be moved into itself', 'err');
    if (exists(to)) return toast(`“${to}” already exists`, 'err');
    S.expanded.add(toDir); if (!toDir) S.expanded.delete('');
    await doMove(from, to);
  }
  function pickUpload(dir) { S.uploadDir = dir; $('fileInput').click(); }
  async function uploadTo(dir, files) {
    let n = 0;
    for (const f of files) {
      const p = joinP(dir, f.name);
      try {
        cleanRel(p);
        await api(fileUrl(p), { method: 'PUT', body: f }); n++;
        const b = S.bufs.get(p);
        if (b && b.kind === 'text' && !b.dirty) { const text = await (await api(fileUrl(p))).text(); setBufText(b, text); }
      } catch (e) { toast(`${f.name}: ${e.message}`, 'err'); }
    }
    if (n) { if (dir) { S.expanded.add(dir); expandTo(joinP(dir, 'x')); } await reloadTree(); persist(); toast(`Uploaded ${n} file${n === 1 ? '' : 's'}`); }
  }

  function initTree() {
    const tree = $('tree');
    const rowOf = (t) => t.closest && t.closest('.row');
    tree.addEventListener('click', (e) => {
      const r = rowOf(e.target);
      if (!r) { S.sel = null; renderTree(); return; }
      const p = r.dataset.path, type = r.dataset.type;
      if (e.target.closest('.more')) { S.sel = p; renderTree(); openMenu(itemMenu(p, type), { anchor: rowEl(p)?.querySelector('.more'), restoreFocus: true }); return; }
      S.sel = p;
      if (type === 'dir') { S.expanded.has(p) ? S.expanded.delete(p) : S.expanded.add(p); renderTree(); persist(); }
      else { renderTree(); openFile(p).catch(fail); }
    });
    tree.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const r = rowOf(e.target);
      if (r) { S.sel = r.dataset.path; renderTree(); openMenu(itemMenu(r.dataset.path, r.dataset.type), { x: e.clientX, y: e.clientY }); }
      else openMenu(rootMenu(), { x: e.clientX, y: e.clientY });
    });
    tree.addEventListener('keydown', (e) => {
      const r = rowOf(e.target); if (!r || e.target.closest('.more')) return;
      const rows = visibleRows(); const i = rows.findIndex((x) => x.path === r.dataset.path); const cur = rows[i];
      const sel = (p) => { S.sel = p; renderTree(); rowEl(p)?.focus(); };
      switch (e.key) {
        case 'ArrowDown': e.preventDefault(); if (rows[i + 1]) sel(rows[i + 1].path); break;
        case 'ArrowUp': e.preventDefault(); if (rows[i - 1]) sel(rows[i - 1].path); break;
        case 'Home': e.preventDefault(); sel(rows[0].path); break;
        case 'End': e.preventDefault(); sel(rows[rows.length - 1].path); break;
        case 'ArrowRight': e.preventDefault(); if (cur.type === 'dir') { if (!S.expanded.has(cur.path)) { S.expanded.add(cur.path); sel(cur.path); persist(); } else if (rows[i + 1]?.depth > cur.depth) sel(rows[i + 1].path); } break;
        case 'ArrowLeft': e.preventDefault(); if (cur.type === 'dir' && S.expanded.has(cur.path)) { S.expanded.delete(cur.path); sel(cur.path); persist(); } else if (cur.depth > 0) sel(parentOf(cur.path)); break;
        case 'Enter': case ' ': e.preventDefault(); if (cur.type === 'dir') { S.expanded.has(cur.path) ? S.expanded.delete(cur.path) : S.expanded.add(cur.path); sel(cur.path); persist(); } else openFile(cur.path).catch(fail); break;
        case 'F2': e.preventDefault(); renameItem(cur.path).catch(fail); break;
        case 'Delete': e.preventDefault(); deleteItem(cur.path, cur.type).catch(fail); break;
        case 'ContextMenu': e.preventDefault(); openMenu(itemMenu(cur.path, cur.type), { anchor: r, restoreFocus: true }); break;
        case 'F10': if (e.shiftKey) { e.preventDefault(); openMenu(itemMenu(cur.path, cur.type), { anchor: r, restoreFocus: true }); } break;
      }
    });
    // drag and drop: move items between folders, or drop files from the desktop to upload
    const clearDrop = () => { tree.classList.remove('drop-root'); tree.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop')); };
    const dropDirFor = (t) => { const r = rowOf(t); return r ? (r.dataset.type === 'dir' ? r.dataset.path : parentOf(r.dataset.path)) : ''; };
    tree.addEventListener('dragstart', (e) => { const r = rowOf(e.target); if (!r) return; S.drag = r.dataset.path; e.dataTransfer.setData('text/plain', S.drag); e.dataTransfer.effectAllowed = 'move'; r.classList.add('dragging'); });
    tree.addEventListener('dragend', () => { S.drag = null; clearDrop(); tree.querySelectorAll('.dragging').forEach((x) => x.classList.remove('dragging')); });
    tree.addEventListener('dragover', (e) => {
      const files = [...(e.dataTransfer?.types || [])].includes('Files');
      if (!S.drag && !files) return;
      e.preventDefault(); e.dataTransfer.dropEffect = S.drag ? 'move' : 'copy';
      const d = dropDirFor(e.target); clearDrop();
      if (d) rowEl(d)?.classList.add('drop'); else tree.classList.add('drop-root');
    });
    tree.addEventListener('dragleave', (e) => { if (!tree.contains(e.relatedTarget)) clearDrop(); });
    tree.addEventListener('drop', (e) => {
      const d = dropDirFor(e.target); const from = S.drag;
      clearDrop();
      if (from) { e.preventDefault(); S.drag = null; moveItem(from, d).catch(fail); }
      else if (e.dataTransfer?.files?.length) { e.preventDefault(); uploadTo(d, [...e.dataTransfer.files]).catch(fail); }
    });
  }

  // ---------- buffers + tabs ----------
  async function ensureBuf(p) {
    if (S.bufs.has(p)) return S.bufs.get(p);
    const buf = { path: p, kind: kindOf(p), dirty: false, timer: null, loading: false };
    if (buf.kind === 'text') {
      const text = await (await api(fileUrl(p))).text();
      if (cm) { buf.doc = CodeMirror.Doc(text, 'stex'); buf.doc.on('change', () => { if (!buf.loading) markDirty(buf.path); }); } else buf.text = text;
    }
    S.bufs.set(p, buf);
    return buf;
  }
  const getText = (b) => (b.doc ? b.doc.getValue() : b.text || '');
  function setBufText(b, text) { b.loading = true; if (b.doc) b.doc.setValue(text); else { b.text = text; if (S.active === b.path && ta) ta.value = text; } b.loading = false; }
  function markDirty(p) {
    const b = S.bufs.get(p); if (!b) return;
    const wasDirty = b.dirty; b.dirty = true;
    if (!wasDirty) renderTabs();
    clearTimeout(b.timer);
    b.timer = setTimeout(async () => { try { if (await saveBuf(p) && $('auto').checked) compile(); } catch {} }, 700);
  }
  async function saveBuf(p) {
    const b = S.bufs.get(p);
    if (!b || !b.dirty) return false;
    clearTimeout(b.timer);
    const text = getText(b); b.dirty = false; renderTabs();
    try { await api(fileUrl(p), { method: 'PUT', body: text }); return true; }
    catch (e) { b.dirty = true; renderTabs(); toast(`Couldn’t save ${p}: ${e.message}`, 'err'); throw e; }
  }
  async function flushAll() { await Promise.all([...S.bufs.keys()].map((p) => saveBuf(p).catch(() => {}))); }
  function renderTabs() {
    const box = $('tabs'); box.textContent = '';
    for (const p of S.tabs) {
      const b = S.bufs.get(p);
      box.append(h('div', { class: 'tab' + (b && b.dirty ? ' dirty' : ''), role: 'tab', 'aria-selected': String(p === S.active), title: p,
        onclick: () => openFile(p).catch(fail), onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); closeTab(p); } } },
      icon(extOf(p) === 'tex' ? 'tex' : kindOf(p) === 'image' ? 'image' : 'file'),
      h('span', { class: 't' }, baseName(p)),
      h('button', { class: 'x', type: 'button', title: 'Close', 'aria-label': 'Close ' + baseName(p), onclick: (e) => { e.stopPropagation(); closeTab(p); } }, h('span', { class: 'dot' }), icon('x'))));
    }
    box.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  async function closeTab(p, { discard = false } = {}) {
    if (!discard) { try { await saveBuf(p); } catch { return; } }
    const i = S.tabs.indexOf(p); if (i < 0) return;
    S.tabs.splice(i, 1);
    const b = S.bufs.get(p); if (b) clearTimeout(b.timer); S.bufs.delete(p);
    if (S.active === p) { const next = S.tabs[Math.min(i, S.tabs.length - 1)] || null; if (next) await activate(next); else await activate(null); }
    else { renderTabs(); persist(); }
  }
  async function openFile(p, opts = {}) {
    const gen = S.gen;
    try { await ensureBuf(p); } catch (e) { return fail(e); }
    if (gen !== S.gen) return;
    S.sel = p; expandTo(p);
    if (!S.tabs.includes(p)) S.tabs.push(p);
    await activate(p, opts);
    if (opts.line) gotoLine(opts.line);
  }
  async function activate(p, { focus = true } = {}) {
    S.active = p;
    const b = p && S.bufs.get(p);
    const text = !!b && b.kind === 'text';
    $('cmHost').hidden = !text; $('media').hidden = !b || text; $('noFile').hidden = !!b;
    if (b && !text) {
      const m = $('media'); m.textContent = '';
      if (b.kind === 'image') m.append(h('img', { src: fileUrl(p) + '&v=' + Date.now(), alt: baseName(p) }));
      else m.append(h('div', {}, h('p', {}, baseName(p)), h('p', {}, 'No preview for this file type. Reference it from your document, for example with \\includegraphics.')));
    }
    if (text) {
      if (cm) { cm.swapDoc(b.doc); requestAnimationFrame(() => { cm.refresh(); if (focus) cm.focus(); }); } else { ta.value = b.text; if (focus) ta.focus(); }
    }
    renderTabs(); renderTree(); markErrors(); persist(); pushState();
  }
  function gotoLine(n) {
    if (!n) return;
    if (cm) { const l = Math.max(0, n - 1); cm.setCursor({ line: l, ch: 0 }); cm.scrollIntoView({ line: l, ch: 0 }, 140); cm.focus(); }
    else if (ta) { const lines = ta.value.split('\n'); let pos = 0; for (let i = 0; i < n - 1 && i < lines.length; i++) pos += lines[i].length + 1; ta.focus(); ta.setSelectionRange(pos, pos); }
  }
  let marks = [];
  function markErrors() {
    for (const [doc, hd] of marks) { try { doc.removeLineClass(hd, 'background', 'cm-err-line'); } catch {} }
    marks = [];
    if (!cm) return;
    for (const e of S.errors) {
      if (e.severity !== 'error' || !e.line) continue;
      const b = S.bufs.get(e.file || S.compiledMain);
      if (b && b.doc && e.line - 1 < b.doc.lineCount()) marks.push([b.doc, b.doc.addLineClass(e.line - 1, 'background', 'cm-err-line')]);
    }
  }

  // ---------- compile + preview ----------
  function setPill(state, text) { const p = $('pill'); p.dataset.state = state; p.textContent = text; p.title = text; }
  function resetPreview() {
    $('pdf').removeAttribute('src'); $('previewEmpty').hidden = false; $('download').hidden = true;
    $('problems').textContent = ''; $('log').textContent = ''; $('pCount').hidden = true; S.errors = [];
    setDrawer(false); setPill('idle', 'Ready');
  }
  function setDrawer(open) { $('drawer').dataset.open = String(open); }
  function setDrawerTab(t) {
    document.querySelectorAll('.dtab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    $('problems').hidden = t !== 'problems'; $('log').hidden = t !== 'log';
  }
  // Shows a compile result in the preview, problems drawer and status pill (used for UI- and assistant-triggered compiles)
  function applyResult(r, main) {
    S.errors = r.errors; S.compiledMain = main;
    renderProblems(r); markErrors();
    if (r.pdf) {
      $('previewEmpty').hidden = true;
      $('pdf').src = r.pdf + '#view=FitH';
      const dl = $('download'); dl.hidden = false; dl.href = r.pdf.replace(/&t=\d+$/, '') + '&download=1';
    }
    const ne = r.errors.filter((e) => e.severity === 'error').length;
    const pages = r.pages ? ` · ${r.pages} page${r.pages === 1 ? '' : 's'}` : '';
    if (r.ok) setPill('ok', `Compiled in ${(r.ms / 1000).toFixed(1)}s${pages}`);
    else setPill('err', ne ? `${ne} error${ne === 1 ? '' : 's'}` : r.producedPdf ? 'Compiled with errors' : 'Compile failed');
  }
  async function compile() {
    if (S.compiling || !S.main || !S.project) return;
    const gen = S.gen, main = S.main;
    S.compiling = true; $('compile').disabled = true; setPill('busy', 'Compiling…');
    try {
      await flushAll();
      const r = await jpost('/api/compile', { project: S.project, main, engine: $('engine').value });
      if (gen !== S.gen) return;
      applyResult(r, main);
    } catch (e) {
      if (gen !== S.gen) return;
      if (e.message === 'NO_ENGINE') { setPill('err', 'No TeX engine'); showNoEngine(); }
      else { setPill('err', 'Error'); toast(e.message, 'err'); }
    } finally { S.compiling = false; if (gen === S.gen) updateMains(); }
  }
  function renderProblems(r) {
    $('log').textContent = r.log || '';
    const ul = $('problems'); ul.textContent = '';
    for (const e of r.errors) {
      const label = (e.file || main0()) + (e.line ? ':' + e.line : '');
      ul.append(h('li', { class: e.severity, onclick: async () => {
        const p = e.file ? (S.files.includes(e.file) ? e.file : null) : S.compiledMain;
        if (p) await openFile(p, { line: e.line });
      } }, h('span', { class: 'msg' }, e.message), h('span', { class: 'loc' }, label)));
    }
    const ne = r.errors.filter((e) => e.severity === 'error').length, nw = r.errors.length - ne;
    if (!r.errors.length) ul.append(h('li', { class: 'none' }, h('span', { class: 'msg' }, r.ok ? 'No problems' : 'Compilation failed. See the log for details.')));
    const badge = $('pCount');
    badge.hidden = !r.errors.length; badge.textContent = ne || nw; badge.classList.toggle('w', !ne);
    if (!r.ok) { setDrawer(true); setDrawerTab(r.errors.length ? 'problems' : 'log'); }
  }
  const main0 = () => S.compiledMain || S.main || '';
  function showNoEngine() {
    const n = $('noEngine'); n.hidden = false; n.textContent = '';
    n.append(h('b', {}, 'No TeX engine found. '), 'Put ', h('code', {}, 'tectonic.exe'), ' in the ', h('code', {}, 'bin'), ' folder next to server.js (or install MiKTeX / TeX Live), then restart the server.');
  }

  // ---------- layout: resizable panes ----------
  function makeSplit(el, cssVar, side, min) {
    const panes = $('panes');
    const saved = store.get('w:' + cssVar); if (saved) panes.style.setProperty(cssVar, saved);
    const widthOf = () => $(side === 'left' ? 'side' : 'right').getBoundingClientRect().width;
    const apply = (w) => {
      const other = $(side === 'left' ? 'right' : 'side').getBoundingClientRect().width;
      w = Math.max(min, Math.min(w, innerWidth - other - 340));
      panes.style.setProperty(cssVar, w + 'px'); store.set('w:' + cssVar, w + 'px');
    };
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('drag');
      const x0 = e.clientX, w0 = widthOf();
      const move = (ev) => apply(side === 'left' ? w0 + ev.clientX - x0 : w0 - (ev.clientX - x0));
      const up = () => { el.classList.remove('drag'); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
    el.addEventListener('dblclick', () => { panes.style.removeProperty(cssVar); store.set('w:' + cssVar, ''); });
    el.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); const d = (e.key === 'ArrowRight' ? 1 : -1) * 16 * (side === 'left' ? 1 : -1); apply(widthOf() + d);
    });
  }

  // ---------- live sync: edits made by an AI assistant over MCP show up here immediately ----------
  let claudeSeen = 0;
  function paintClaude() { const live = Date.now() - claudeSeen < 120000; document.querySelectorAll('.connect').forEach((b) => b.classList.toggle('live', live)); }
  setInterval(paintClaude, 15000);
  const toastOnce = (() => { let last = '', t = 0; return (m) => { const now = Date.now(); if (m === last && now - t < 1500) return; last = m; t = now; toast(m); }; })();

  // Replace only the part of the buffer that differs, so the user's cursor, scroll position and undo history survive.
  function applyRemote(b, raw) {
    const text = raw.replace(/\r\n/g, '\n');
    const cur = getText(b);
    b.loading = true;
    if (b.doc) {
      if (cur !== text) {
        let a = 0; const max = Math.min(cur.length, text.length);
        while (a < max && cur.charCodeAt(a) === text.charCodeAt(a)) a++;
        let e1 = cur.length, e2 = text.length;
        while (e1 > a && e2 > a && cur.charCodeAt(e1 - 1) === text.charCodeAt(e2 - 1)) { e1--; e2--; }
        b.doc.replaceRange(text.slice(a, e2), b.doc.posFromIndex(a), b.doc.posFromIndex(e1), '+remote');
      }
    } else { b.text = text; if (S.active === b.path && ta) ta.value = text; }
    b.loading = false;
    clearTimeout(b.timer); b.dirty = false;
  }
  async function dropPath(p) {
    const gone = (x) => x === p || x.startsWith(p + '/');
    for (const t of [...S.tabs]) if (gone(t)) await closeTab(t, { discard: true });
    for (const k of [...S.bufs.keys()]) if (gone(k)) S.bufs.delete(k);
    if (S.sel && gone(S.sel)) S.sel = null;
  }
  async function handleFs(ev) {
    const gen = S.gen;
    for (const c of ev.changes) { if (c.op === 'move') remap(c.path, c.to); else if (c.op === 'delete') await dropPath(c.path); }
    await reloadTree();
    if (gen !== S.gen) return;
    const replaced = [];
    for (const c of ev.changes) {
      if (c.op !== 'write' && c.op !== 'create') continue;
      const b = S.bufs.get(c.path);
      if (!b || b.kind !== 'text') continue;
      try { const t = await (await api(fileUrl(c.path))).text(); if (b.dirty) replaced.push(c.path); applyRemote(b, t); } catch {}
    }
    renderTabs(); persist();
    const one = ev.changes.length === 1 ? ev.changes[0] : null;
    const verb = { write: 'edited', create: 'created', delete: 'deleted', mkdir: 'created folder' };
    toastOnce(one ? (one.op === 'move' ? `Assistant moved ${one.path} → ${one.to}` : `Assistant ${verb[one.op] || 'changed'} ${one.path}`) : `Assistant changed ${ev.changes.length} items`);
    if (replaced.length) toast(`Your unsaved edits in ${replaced.join(', ')} were replaced. Press Ctrl+Z to bring them back.`, 'err');
  }
  function onServerEvent(ev) {
    switch (ev.type) {
      case 'mcp': claudeSeen = ev.at || Date.now(); paintClaude(); break;
      case 'projects': if (!$('home').hidden) refreshHome().catch(() => {}); break;
      case 'fs':
        if (!$('editor').hidden && ev.project === S.project) handleFs(ev).catch(fail);
        else if (!$('home').hidden) refreshHome().catch(() => {});
        break;
      case 'compiled': if (!$('editor').hidden && ev.project === S.project) { applyResult(ev.result, ev.main); toastOnce(`Assistant compiled ${ev.main}`); } break;
      case 'settings': if (ev.project === S.project && ev.main && ev.main !== S.main) { S.main = ev.main; updateMains(); renderTree(); } break;
    }
  }
  function connectEvents() {
    let first = true;
    const es = new EventSource('/api/events');
    es.onmessage = (m) => { try { onServerEvent(JSON.parse(m.data)); } catch {} };
    es.onopen = () => { if (!first && S.project && !$('editor').hidden) reloadTree().catch(() => {}); first = false; };
  }
  // Tell the server what the user is looking at, so an assistant can resolve "this paragraph" or "the selected text"
  let stateTimer = null;
  function pushState() {
    clearTimeout(stateTimer);
    stateTimer = setTimeout(() => {
      let body = { project: null };
      if (S.project && !$('editor').hidden) {
        const b = S.bufs.get(S.active);
        let cursor = null, selection = '';
        if (cm && b && b.doc && cm.getDoc() === b.doc) { const c = b.doc.getCursor('head'); cursor = { line: c.line + 1, column: c.ch + 1 }; selection = b.doc.getSelection(); }
        body = { project: S.project, activeFile: S.active, cursor, selection, tabs: S.tabs };
      }
      fetch('/api/editor-state', { method: 'POST', body: JSON.stringify(body) }).catch(() => {});
    }, 350);
  }

  // ---------- "Connect Claude" dialog ----------
  async function connectDialog() {
    let info;
    try { info = await jget('/api/mcp-info'); } catch (e) { return fail(e); }
    if (info.lastSeen) { claudeSeen = info.lastSeen; paintClaude(); }
    const copyBox = (label, value) => {
      const btn = h('button', { type: 'button', class: 'btn sm-btn', onclick: async () => {
        try { await navigator.clipboard.writeText(value); btn.textContent = 'Copied'; } catch { btn.textContent = 'Select the text and copy'; }
        setTimeout(() => { btn.textContent = 'Copy'; }, 1800);
      } }, 'Copy');
      return h('div', { class: 'codebox' }, h('div', { class: 'codehead' }, h('span', {}, label), btn), h('pre', { class: 'code' }, value));
    };
    const claudeCode = `claude mcp add --transport http latex-studio ${info.url} --header "Authorization: Bearer ${info.token}"`;
    const desktop = JSON.stringify({ mcpServers: { 'latex-studio': { command: info.node, args: [info.stdioScript, ...(info.port !== 3000 ? ['--port', String(info.port)] : [])] } } }, null, 2);
    const seen = info.lastSeen ? `Last activity ${rel(info.lastSeen)}.` : 'No assistant has connected yet.';
    const reset = h('button', { type: 'button', class: 'btn sm-btn', onclick: async () => {
      try { await api('/api/mcp-token/reset', { method: 'POST' }); } catch (e) { return fail(e); }
      toast('Token reset. Reconnect your assistants with the new one.');
      $('dlg').dispatchEvent(new Event('cancel')); setTimeout(connectDialog, 220);
    } }, 'Reset token');
    const content = h('div', { class: 'connect-body' },
      h('p', {}, 'Let Claude read, edit and compile your projects here. Its changes appear live in this editor, so there is nothing to copy and paste or export. ', h('b', {}, seen)),
      h('h3', {}, 'Claude Code'),
      copyBox('Run in a terminal', claudeCode),
      h('h3', {}, 'Claude Desktop'),
      h('p', {}, 'Settings → Developer → Edit Config, add this, then restart Claude Desktop:'),
      copyBox('claude_desktop_config.json', desktop),
      h('p', { class: 'fine' }, 'Keep LaTeX Studio running (node server.js) while you use it. The token acts like a password for your projects; the server only listens on this computer. ', reset));
    await ask({ title: 'Connect Claude', content, wide: true, cancel: false, confirm: 'Done' });
  }

  // ---------- init ----------
  function projectCrumbMenu() {
    jget('/api/projects').then(({ projects }) => {
      H.projects = projects;
      const others = projects.filter((p) => p.name !== S.project).slice(0, 6);
      openMenu([
        { label: 'All projects', icon: 'grid', run: () => go(null) },
        ...(others.length ? ['-', { header: 'Switch to' }, ...others.map((p) => ({ label: p.name, icon: 'doc', run: () => go(p.name) }))] : []),
        '-', { label: 'New project…', icon: 'filePlus', run: () => newProjectDialog() },
        '-', ...projectMenu(S.project, true),
      ], { anchor: $('projName'), restoreFocus: true });
    }).catch(fail);
  }
  async function init() {
    document.querySelectorAll('[data-icon]').forEach((el) => el.prepend(icon(el.dataset.icon)));
    initEditor(); initTree();
    makeSplit($('split1'), '--sb', 'left', 170); makeSplit($('split2'), '--pv', 'right', 300);

    try {
      S.engines = (await jget('/api/engines')).engines;
      const sel = $('engine'); for (const e of S.engines) sel.add(new Option(e.label, e.id));
      const saved = store.get('engine'); if (saved && S.engines.some((e) => e.id === saved)) sel.value = saved;
      const chip = $('engineChip'); chip.hidden = false;
      chip.textContent = S.engines.length ? `${S.engines[0].label} ready` : 'No TeX engine found'; chip.classList.toggle('bad', !S.engines.length);
      if (!S.engines.length) showNoEngine();
    } catch {}
    $('engine').onchange = () => store.set('engine', $('engine').value);
    $('hConnect').onclick = () => connectDialog();
    $('eConnect').onclick = () => connectDialog();
    jget('/api/mcp-info').then((i) => { if (i.lastSeen) { claudeSeen = i.lastSeen; paintClaude(); } }).catch(() => {});
    connectEvents();
    $('auto').checked = store.get('auto') === '1';
    $('auto').onchange = () => store.set('auto', $('auto').checked ? '1' : '0');

    // home
    $('hNew').onclick = () => newProjectDialog().catch(fail);
    $('hImport').onclick = () => $('zipInput').click();
    $('search').oninput = renderHome;
    $('zipInput').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importZip(f); };
    // editor
    $('back').onclick = () => go(null);
    $('projName').onclick = projectCrumbMenu;
    $('compile').onclick = compile;
    $('main').onchange = () => { S.main = $('main').value; persist(); saveMain(); renderTree(); };
    $('newFile').onclick = () => newFileIn(targetDir()).catch(fail);
    $('newFolder').onclick = () => newFolderIn(targetDir()).catch(fail);
    $('upload').onclick = () => pickUpload(targetDir());
    $('fileInput').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) uploadTo(S.uploadDir, fs).catch(fail); };
    document.querySelectorAll('.dtab').forEach((b) => b.addEventListener('click', () => { setDrawerTab(b.dataset.tab); setDrawer(true); }));
    $('drawerToggle').onclick = () => setDrawer($('drawer').dataset.open !== 'true');

    window.addEventListener('keydown', (e) => {
      if ($('editor').hidden) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key === 'Enter') { e.preventDefault(); compile(); }
      else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); flushAll(); }
    });
    window.addEventListener('beforeunload', () => {
      for (const [p, b] of S.bufs) if (b.dirty && S.project) fetch(fileUrl(p), { method: 'PUT', body: getText(b), keepalive: true }).catch(() => {});
    });

    // drag & drop of files from the desktop: a .zip anywhere creates a project
    let depth = 0;
    const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    document.addEventListener('dragenter', (e) => { if (hasFiles(e) && !$('home').hidden) { depth++; $('dropVeil').hidden = false; } });
    document.addEventListener('dragleave', (e) => { if (hasFiles(e) && !$('home').hidden && --depth <= 0) { depth = 0; $('dropVeil').hidden = true; } });
    document.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    document.addEventListener('drop', async (e) => {
      depth = 0; $('dropVeil').hidden = true;
      if (e.defaultPrevented || !hasFiles(e)) return;
      e.preventDefault();
      const files = [...e.dataTransfer.files];
      const zips = files.filter((f) => /\.zip$/i.test(f.name));
      if (zips.length) { for (const z of zips) await importZip(z); }
      else if (!$('editor').hidden && files.length) uploadTo('', files).catch(fail);
    });

    window.addEventListener('hashchange', route);
    route();
  }
  init().catch(fail);
})();
