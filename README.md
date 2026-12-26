# Pipeline Tools

Build a pipeline by selecting input, adding tools in order and downloading the result. The website runs on its Node host. The desktop and iOS apps process files locally. The CLI and MCP server use the same Node execution engine without starting an HTTP server.

## Run and build

Use Node 24 LTS and npm. Run `npm ci` in the project directory first. The server uses Node's built-in SQLite and keeps existing share data in `data/shares.db`. Back up the database before upgrading a deployment.

| Target | Command | Result |
| --- | --- | --- |
| Website | `npm start` | http://localhost:8000 or set PORT |
| Desktop | `npm run desktop` | Unpacked Electron app for the current host in dist |
| Apple Silicon | `npm run desktop -- darwin arm64` | macOS .app |
| Windows | `npm run desktop -- win32 x64` | Folder containing pipeline-tools.exe |
| Linux | `npm run desktop -- linux x64` | Folder containing pipeline-tools |
| iPhone and iPad | `npm run ios` then `npx cap open ios` | Capacitor project in ios/App for Xcode |
| Offline web assets | `npm run build` | www, used by iOS |
| Tests | `npm test` | Engine, media, workspace and MCP tests |
| Browser checks | `npm run build && node scripts/smoke.js` | Website and offline editor at 390px. Set CHROME_PATH to Chromium if needed. |

Desktop builds are unsigned development packages. Keep their resources beside the executable. Cross-builds install the target's Sharp binaries. Use native macOS tooling for signing and notarization. For iOS choose a unique bundle ID and development team in Xcode, run on a device and verify the system share sheet before distribution. The generated Capacitor icon and splash assets are placeholders.

Install FFmpeg and ffprobe on PATH for media operations. Tesseract adds image OCR, and Poppler's pdftotext and pdftoppm add PDF text and image extraction. Restart after installing. Codec and language support depend on the installed binaries. The Linux test environment exposed 117 tools with these programs installed, including 69 pre-existing definitions. The portable iOS build exposed 67. Counts include separate steps in a workflow and do not measure parity with the reference catalogs.

The website accepts uploads, includes URL fetching and share links, binds to all interfaces and has no authentication. Use it only on a trusted network. Inputs and pipelines may be included in share links or browser history. Desktop uses a loopback port with URL input and share controls disabled. iOS runs without the Node server and exports through the share sheet.

## CLI and agent setup

Run from a dedicated working folder. Use an absolute path to the checkout's bin/pipeline.js or install the local command with `npm link` in the checkout. The CLI writes JSON to stdout and reports errors on stderr with a failing exit code.

```sh
pipeline-tools list
echo '{"text":"one two three","steps":[{"tool":"text/word-count"}]}' | pipeline-tools run
pipeline-tools run '{"files":["a.pdf","b.pdf"],"steps":[{"tool":"pdf/merge"},{"tool":"pdf/page-numbers"}],"output":"combined.pdf"}'
```

Example MCP configuration for a client supporting stdio. Replace both absolute paths. On Windows use forward slashes or escaped backslashes.

```json
{
  "mcpServers": {
    "pipeline-tools": {
      "command": "node",
      "args": ["/absolute/path/to/pipeline-tools/bin/pipeline.js", "mcp", "/absolute/path/to/work-folder"]
    }
  }
}
```

Call `list_tools` with an optional query such as `audio`. Pass IDs and typed parameters to `run_pipeline` using the same JSON as the CLI. Each step consumes the previous result. Multi-file operations must come first. Use either text or an ordered array of relative file paths. For binary output supply an unused filename at the workspace root. Existing files are never overwritten. URL sources and nested pipelines are excluded from the local agent interface.

Give agents a dedicated folder containing only files they may read and create. Returned text is visible to the client and may reach its model provider. The path checks are an application boundary, not an OS sandbox. Use trusted files and a restricted account. Avoid concurrently modifying directories during jobs. Large files, reverse video, complex expressions and archives can consume substantial memory or CPU.

## Extending the catalog

- `shared/components.js` defines the tool schema, parameter validation and registration. Each new component provides a category/name ID, description, executor, parameter specs and input/output types.
- `shared/engine.js` handles pipeline data flow and step errors. `shared/catalog.js` carries existing schemas. Shared text, JSON and portable PDF operations live in shared.
- `server/pipeline.js` assembles the Node catalog. Add Node-only components in server/tools/extensions.js or media.js. The API, web editor, desktop, CLI and MCP discover these at startup.
- `apps/mobile.js` registers portable components and iOS browser adapters. Use Uint8Array for portable binary results. The editor in public renders the schema and switches between HTTP and in-process execution.

## Coverage and limitations

The first expansion covers audio conversion, trimming, cleanup and normalization, video effects and frame export, QR codes, developer utilities, image cleanup, PDF workflows and file hashing, duplicate detection and batch renaming. PDF compression repacks objects without reducing image quality. Video merge currently creates silent output from matching frame sizes. Frame export caps results at 500. PDF cropping hides content and is unsuitable for redaction.

Missing areas include site-specific video downloads, PDF password management, signing and permanent redaction, Office conversion, transcription and AI features, background removal, screen recording and OS utilities such as storage management and desktop settings. iOS has a smaller portable catalog with no external binaries or agent server. Desktop packages do not bundle optional media programs. Release signing, native device testing and store distribution are separate steps.
