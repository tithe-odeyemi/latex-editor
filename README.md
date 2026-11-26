# LaTeX Studio

An Overleaf-style LaTeX editor that runs on your own computer, with built-in support for **Claude** (via the [Model Context Protocol](https://modelcontextprotocol.io)). Claude can read, create, edit, compile and manage your documents directly, and its changes appear live in your editor. No copy-pasting LaTeX back and forth, no exporting zips or PDFs.

- Zero dependencies: just Node.js and a TeX engine. No `npm install`.
- Your files stay on your machine, in the `projects/` folder.
- Developed and tested on Windows 11 with Node 22. macOS and Linux should work (paths and engine lookup are cross-platform) but are less tested.

## Quick start

```bash
git clone https://github.com/tithe-odeyemi/latex-editor.git
cd latex-editor
node server.js
```

Open **http://localhost:3000**. You also need a TeX engine installed (see [Install a TeX engine](#install-a-tex-engine)), otherwise the editor works but the Recompile button reports "No TeX engine found".

## Set it up with your Claude

If you use Claude Code, you can let it do the setup. Open a terminal where you want the project to live, run `claude`, and paste:

> Clone https://github.com/tithe-odeyemi/latex-editor.git, then read its README. Install the Tectonic TeX engine for my operating system (ask me before downloading anything), start the server with `node server.js` in the background, and connect yourself to it as an MCP server named `latex-studio` using the token in `.mcp-token`. Then list my projects to confirm it works.

Claude will ask permission before running commands and before downloading the TeX engine. Prefer to do it yourself? Follow the manual steps below.

## Manual setup

### 1. Prerequisites
- **Node.js 18 or newer** ([nodejs.org](https://nodejs.org)). Check with `node -v`.
- **Git**, to clone the repo (or use GitHub's "Download ZIP").
- **Claude Code** and/or **Claude Desktop** if you want AI assistance. The editor itself works without them.

### 2. Install a TeX engine
LaTeX Studio auto-detects whichever of these it finds. You only need one.

**Tectonic (recommended: single small program, downloads LaTeX packages on demand)**
- **Windows:** download `tectonic-<version>-x86_64-pc-windows-msvc.zip` from the [Tectonic releases page](https://github.com/tectonic-typesetting/tectonic/releases), unzip it, and put `tectonic.exe` in this project's `bin` folder (create `bin` if it doesn't exist).
- **macOS:** `brew install tectonic`
- **Linux:** use your package manager, or see the [Tectonic install docs](https://tectonic-typesetting.github.io/book/latest/installation/).

**Or a full distribution:** [MiKTeX](https://miktex.org) or [TeX Live](https://tug.org/texlive/). If `pdflatex`, `xelatex` or `lualatex` is on your `PATH`, it's used automatically (with `latexmk` when present).

> The first compile with Tectonic downloads the packages your document needs, so it needs an internet connection and takes longer. After that it's fast.

### 3. Start the server
```bash
node server.js
```
You should see `LaTeX editor: http://localhost:3000` and `Engines: tectonic` (or whichever engine was found). **Leave this running** while you work. Claude can only reach the editor while the server is up.

To use a different port: `PORT=4000 node server.js` (PowerShell: `$env:PORT=4000; node server.js`).

The first start also creates `.mcp-token`, a secret that Claude needs to connect (next step).

### 4. Connect Claude
Open the editor and click **Connect Claude** (top right). It shows ready-to-copy settings with your real token and file paths filled in. The manual equivalents:

**Claude Code** (run from inside the `latex-editor` folder, after the server has started once):

```bash
# macOS / Linux
claude mcp add --transport http --scope user latex-studio http://localhost:3000/mcp \
  --header "Authorization: Bearer $(cat .mcp-token)"
```
```powershell
# Windows PowerShell
$token = (Get-Content .mcp-token).Trim()
claude mcp add --transport http --scope user latex-studio http://localhost:3000/mcp --header "Authorization: Bearer $token"
```
Check it with `claude mcp list`: `latex-studio` should show as connected.

**Claude Desktop:** open **Settings → Developer → Edit Config** and add the server below (use the absolute path to `mcp-stdio.js` in your clone; on Windows double the backslashes). Then **fully quit and restart** Claude Desktop.

```json
{
  "mcpServers": {
    "latex-studio": {
      "command": "node",
      "args": ["/absolute/path/to/latex-editor/mcp-stdio.js"]
    }
  }
}
```
`mcp-stdio.js` is a small bridge to the running server and reads `.mcp-token` itself. If Claude Desktop can't find `node`, use the full path to your `node` executable as the `command`. If you changed the port, add `"--port", "4000"` to `args`.

### 5. Try it
Open a project in the editor, then ask Claude things like:
- *"List my LaTeX projects."*
- *"Fix the compile errors in my report."*
- *"Add a related-work section after the introduction."*
- *"Rewrite the paragraph I have selected to be more concise."*
- *"Create a new beamer project with five slides about my thesis."*

You'll see the edits appear in the editor as Claude makes them, and compile results show up in the preview.

## What Claude can do

| Tool | Purpose |
| --- | --- |
| `list_projects`, `create_project`, `get_project` | See and start projects; view the file tree and main file |
| `read_file`, `search` | Read files (whole or by line range); search across a project |
| `write_file`, `edit_file` | Create/replace files; make exact find-and-replace edits |
| `create_folder`, `move_path`, `delete_path` | Organize files and folders |
| `compile`, `get_compile_log` | Compile to PDF; errors come back with file, line and the offending source line, plus the page count |
| `set_main_file` | Choose which `.tex` file is the document root |
| `get_editor_state` | The file, cursor position and selected text you currently have open, so "fix this" just works |
| `list_versions`, `restore_version` | Undo assistant changes |

**Limit:** Claude sees compile results and logs, not the rendered PDF pages, so it can't spot purely visual problems like an overflowing table.

## Safety

- **Token:** `/mcp` requires a bearer token stored in `.mcp-token` (created on first start, never committed). **Connect Claude → Reset token** revokes it. Treat it like a password for your projects.
- **Local only:** the server listens on `127.0.0.1` and rejects requests with a foreign `Origin` or `Host`.
- **Confined:** every file operation stays inside its project. `..`, absolute paths, hidden paths and non-text writes are refused.
- **Backups:** before any assistant overwrite or delete, the old content is saved to `projects/<name>/.history/` (last 300 versions) and can be restored with `restore_version`.
- **No project deletion:** Claude can't delete or rename whole projects; you do that in the app.
- **Your unsaved edits:** if Claude edits a file while you have unsaved changes in it, its version is applied and your text stays one **Ctrl+Z** away.
- **TeX runs code-ish things.** Only open projects and zips you trust; TeX can read and write files.

## Editor features
- **Projects dashboard** with search, templates (article, report, slides, blank), rename, duplicate and delete. Each project has its own URL (`#/p/<name>`) and there's a quick switcher in the editor's top bar.
- **Import / export `.zip`**: drop a `.zip` on the dashboard or use the button. A single top-level folder is stripped, hidden files and unsafe paths are skipped, and the main file is detected from `\documentclass`.
- **Real file tree** with nested folders, right-click menus, drag-and-drop to move files, drop files from your desktop to upload, and full keyboard navigation (arrows, Enter, F2, Delete).
- **Editor tabs** with unsaved-change dots; the starred file is the main document (right-click a `.tex` file → *Set as main file*).
- **CodeMirror** editor with LaTeX highlighting, autosave, optional auto-compile, `Ctrl+Enter` to compile and resizable panes (double-click a divider to reset).
- **Live PDF preview**, PDF download, and clickable errors and warnings that jump to the line, plus the full log.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| "No TeX engine found" | Install one ([step 2](#2-install-a-tex-engine)) and restart `node server.js`. |
| First compile is slow or fails offline | Tectonic downloads packages on first use; connect to the internet once. |
| Claude says LaTeX Studio "is not running" | Start the server: `node server.js`. |
| `401 Unauthorized` from Claude | The token changed (e.g. after *Reset token*). Re-run the connect command or copy the config again from the dialog. |
| Claude Desktop shows no tools | Check the JSON is valid and the path to `mcp-stdio.js` is absolute, then fully quit and reopen the app. |
| `EADDRINUSE` on start | Port 3000 is taken. Use another: `PORT=4000 node server.js`, and update the connect command/config to match. |
| Edits from Claude don't appear in the editor | Keep the editor open in your browser; it listens for changes live. Refresh the page if you restarted the server. |

## Project layout

```
server.js        HTTP server: file API, compile, projects, live events, /mcp endpoint
mcp.js           MCP server: tool definitions and JSON-RPC handling
mcp-stdio.js     stdio-to-HTTP bridge for Claude Desktop
zip.js           minimal zip reader/writer (import/export)
public/          the editor UI (index.html, app.js, style.css)
projects/        your documents (git-ignored)
bin/             optional local TeX engine, e.g. tectonic.exe (git-ignored)
.mcp-token       your MCP secret (git-ignored)
```

Build output goes to `projects/<name>/.build/`, and assistant backups to `projects/<name>/.history/`.
