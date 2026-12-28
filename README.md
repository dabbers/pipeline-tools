# Pipeline Tools

Build a pipeline by selecting input, adding tools in order and downloading the result. The hosted website runs on Node. Use `npm run offline` for local browser processing without uploading files. The desktop and iOS apps process files locally. The CLI and MCP server use the same Node execution engine without starting an HTTP server.

## Run and build

Use Node 24 LTS and npm. Run `npm ci` in the project directory first. The server uses Node's built-in SQLite and keeps existing share data in `data/shares.db`. Back up the database before upgrading a deployment.

| Target | Command | Result |
| --- | --- | --- |
| Website | `npm start` | http://localhost:8000 or set PORT |
| Desktop | `npm run desktop` | Unpacked Electron app for the current host in dist |
| Apple Silicon | `npm run desktop -- darwin arm64` | macOS .app |
| Windows | `npm run desktop -- win32 x64` | Folder containing pipeline-tools.exe |
| Linux | `npm run desktop -- linux x64` | Folder containing pipeline-tools |
| Native iPhone and iPad | Open `native-ios/PipelineTools.xcodeproj` in Xcode | SwiftUI editor, Shortcuts and share extension. See [native instructions](native-ios/README.md). |
| Capacitor iPhone and iPad | `npm run ios` then `npx cap open ios` | Capacitor project in ios/App for Xcode |
| Local browser | `npm run offline` | Static editor on 127.0.0.1 port 8000 or PORT. No upload or share API. |
| Apple helper | `npm run apple` | Builds the Swift Vision, translation, speech and language helper for the local Node engine and the separate Mac clipboard window. Included automatically in native Mac packaging. |
| Offline web assets | `npm run build` | www, used by iOS |
| Tests | `npm test` | Engine, media, workspace and MCP tests |
| Browser checks | `npm run build && node scripts/smoke.js` | Website and offline editor at 390px. Set CHROME_PATH to Chromium if needed. |

Desktop builds are unsigned development packages. Keep their resources beside the executable. Cross-builds install the target's Sharp binaries. Use native macOS tooling for signing and notarization. For iOS choose a unique bundle ID and development team in Xcode, run on a device and verify the system share sheet before distribution. The generated Capacitor icon and splash assets are placeholders.

In the shared editor, choose a source under **Receive**, then **Add Action**. Tap an action to configure it. **Edit** shows insertion, deletion and reordering controls. The title menu offers **Shrink video**, a preset that compresses and resizes to 480p. Use the play button to run. Search by action, tool ID or reference name with Ctrl/Command + K. To apply a pipeline independently to a folder of selected files, check **Run separately on each file**. The results arrive in one ZIP. Leave that box off for merges.

On Mac, **Utilities → Review app data before uninstalling** looks for exact third-party bundle IDs. Quit the app and back up any data you want to keep before confirming an individual move to Trash. Removing the app itself is a separate command.

On Mac, **Utilities → Vertical scrolling across apps** can reverse wheel scrolling or continuous gestures. This optional session requires Accessibility access and stops on lock, sleep or quit. Select **System direction** to stop immediately. Classification depends on the events the mouse sends.

On Apple Silicon, **Utilities → External monitor controls** uses [m1ddc](https://github.com/waydabber/m1ddc) on PATH (`brew install m1ddc`). Choose a monitor and control, then a value. Available controls depend on your monitor and connection.

On Mac, **Utilities → Clipboard history** starts an optional local session. New text and images from any application appear in a searchable window. Use Control Option V to show it, select a row and press Return to copy it. Paste with Command V in your target app. Pause before copying sensitive data. Apps do not always mark secrets. Closing the window, locking the Mac, sleeping or quitting ends the session and clears its in-memory history. The active system clipboard is unchanged when the session ends.

The apps include PDFium, qpdf, English OCR, map data and a single-threaded FFmpeg WebAssembly fallback. Desktop and server prefer installed FFmpeg, ffprobe and Tesseract. The WASM media limit is 100 MiB of input per operation. Supported codecs and filters vary by build. Run `node scripts/fallback.js` to check the fallback independently. Before distributing packages, review third-party licenses, including GPL obligations for the FFmpeg core, and provide the required notices and corresponding source.

The website accepts uploads, includes URL fetching and share links, binds to all interfaces and has no authentication. Use it only on a trusted network. Inputs and pipelines may be included in share links or browser history. Desktop uses a loopback port with URL input and share controls disabled. iOS runs without the Node server and exports through the share sheet.

## CLI and agent setup

Run from a dedicated working folder. Use an absolute path to the checkout's bin/pipeline.js or install the local command with `npm link` in the checkout. The CLI writes JSON to stdout and reports errors on stderr with a failing exit code.

```sh
pipeline-tools list
pipeline-tools inspect '{"file":"report.pdf","page":2}'
node scripts/catalog.js
pipeline-tools run '{"batch":true,"files":["a.png","b.png"],"steps":[{"tool":"image/remove-metadata"}],"output":"photos.zip"}'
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

Use `list_files` to page through workspace entries. Pass an optional relative `folder` and use the returned `next` value as `offset` for the next page. File names and sizes are visible to the client. Use `validate_pipeline` or `pipeline-tools validate` with the same request as execution to check parameters, file paths, declared types and output collisions. Validation infers types from extensions. It cannot confirm file contents, codec support or model availability.

Call `list_tools` with an optional query such as `audio`. Narrow results with `inputType`, `outputType` or `multiInput`. Check `orderedInputs` for the required file order and `outputByFormat` for conversions that depend on a format parameter. Pass IDs and typed parameters to `run_pipeline` using the same JSON as the CLI. Each step consumes the previous result. Multi-file operations must come first. Use either text or an ordered array of relative file paths. For binary output supply an unused filename at the workspace root. Existing files are never overwritten. URL sources and nested pipelines are excluded from the local agent interface.

Use `scan_storage` or `pipeline-tools storage '{"folder":"photos","duplicates":true}'` to rank the largest files and top-level folders. By default, only sizes are read. The optional duplicate check hashes nonempty files sharing a size. Hidden entries and symbolic links are skipped, hard links counted once. Paths are relative to the selected directory. The scan stops above 50,000 entries. The `limit` option sets the maximum results per list, including names per duplicate group. Desktop users can choose **Utilities → Explore folder storage**.

Verify outputs using `inspect_file` or `pipeline-tools inspect`. Supply a relative `file` up to 100 MiB. File writes return a SHA-256 digest to compare with the inspection result. Inspection reports file size, type inferred from the filename, and available image, document or stream metadata. Set `preview` to true to send a JPEG thumbnail to the client, optionally selecting a PDF `page` starting at 1 or video `seconds` starting at 0. Previews can contain sensitive content. Media inspection needs ffprobe and frame previews need FFmpeg.

Give agents a dedicated folder containing only files they may read and create. Returned text is visible to the client and may reach its model provider. Path checks do not provide OS sandboxing. Use trusted files and a restricted account. Avoid concurrently modifying directories during jobs. Large files, reverse video, complex expressions and archives can consume substantial memory or CPU.

With a local transcription engine and subtitle renderer, use `video/auto-subtitles` for one-step captioning. `text/translate-subtitles` accepts SRT and WebVTT. `docs/translate-docx` translates individual Word text runs and preserves surrounding document structure. Review sentence continuity across formatting changes, line breaks and translated text length. Translation requires installed languages. Use `from` and `to` language codes.

## Markup and archives

Select a local file, add the first action and expand its card. **Mark regions** in image or PDF redaction replaces the single rectangle with your selection. Move between PDF pages to mark more areas. **Draw signature** in PDF ink and **Annotate image** support freehand strokes. Preview the exported file before sharing.

For CLI and MCP, pass `regions` as a JSON string such as `[{"page":1,"left":25,"top":30,"width":80,"height":20}]`. Use visible points for PDFs and pixels for images. The `pdf/redact-text` action takes a literal `query` across the whole document. Use boxes for scanned pages.

For a flat PDF, expand `pdf/add-field` and use **Place field** to select one rectangle. Use `kind` of `text`, `checkbox` or `label`. Add more fields by repeating the action with different names and positions. Use `pdf/form-fields` to inspect form names, then `pdf/fill` with `fields` set to a JSON string such as `{"name":"Jane","consent":true}`. Default output is flattened. Set `output` on the step to `editable` to retain fields.

Use `files/list-zip` and `files/unzip` for ZIP, RAR or 7z. Supply the exact entry name. Use `files/zip-encrypted` to create an AES-256 ZIP. Enter passwords in the offline app or over CLI stdin. The archive file list is visible without a password.

## Extending the catalog

- `shared/components.js` defines the tool schema, parameter validation and registration. Each new component provides a category/name ID, description, executor, parameter specs and input/output types.
- `shared/engine.js` handles pipeline data flow and step errors. `shared/catalog.js` carries existing schemas. Shared text, JSON and portable PDF operations live in shared.
- `server/pipeline.js` assembles the Node catalog. Add Node-only components in server/tools/extensions.js or media.js. The API, web editor, desktop, CLI and MCP discover these at startup.
- `native-ios/` contains the SwiftUI app with its own typed pipeline engine. Its dot-separated step IDs and saved flows are separate from the Node schema.
- `apps/mobile.js` registers portable components and iOS browser adapters. Use Uint8Array for portable binary results. The editor in public renders the schema and switches between HTTP and in-process execution.

## Local integrations

Use `image/scan-page` on Apple hosts to detect a page in a photo. Include four visible corners against a contrasting background and review the result. Choose `mode` of `color` or `grayscale`. The Apple `image/blur-faces` action supports `style` of `blur`, `pixelate` or `block`. Check every face before sharing.

Restart the host or MCP server after changing configuration. For macOS apps launched outside a shell, configure the environment of the launching process.

| Feature | Requirements |
| --- | --- |
| Office conversions | LibreOffice on PATH as soffice and `PIPELINE_OFFICE=1`. Only enable for trusted documents. A separate temporary profile is used for each job. |
| Download, print and full-page PNG | In the desktop app, paste an HTTPS URL into Text, then choose an action under Utilities and confirm the domain. Use direct HTTPS video links up to 500 MiB, or install yt-dlp for supported sites with a single MP4 stream. Use only material you may download. |
| Native Apple models | Build with Xcode 26 or newer. On macOS 26 or later, `text/translate` uses installed language codes such as `en` and `es`. `audio/transcribe` requires installed speech assets and FFmpeg and accepts a locale such as `en-US` with text, timestamps or SRT output. `text/abstract` and `text/answer` use Apple Intelligence when available. Explicitly enabled Python models take precedence for matching IDs. |
| Face blur | Python environment with opencv-python-headless. Enable `faces`. Review every face before sharing. |
| Background removal | OpenCV, numpy, onnxruntime and `PIPELINE_U2NET` pointing to local U²-Net ONNX weights. Enable `background`. |
| Translation | argostranslate with the source and target language packs installed. Enable `translation`. |
| Transcription | faster-whisper with `PIPELINE_WHISPER` pointing to a local CTranslate2 model directory. Enable `transcription`. |
| Generative document answers and summaries | llama-cpp-python with a local chat model file at `PIPELINE_GGUF`. Enable `language`. The built-in sentence extraction and passage search work without a model. |

Set `PIPELINE_PYTHON` to the absolute path of the Python executable in a dedicated environment. Set `PIPELINE_MODELS` to a comma-separated list of the features above, e.g. `faces,translation`. The isolated interpreter ignores user site packages. Install packages in the environment and supply model files locally. Check `pipeline-tools list` for detected components. Discovery checks module presence and configured model paths. It cannot ensure a model is compatible or a language pair installed.

## Catalog coverage

[Reference mappings](shared/reference.js) list the 102 Mac and 47 Windows entries from [MacToolbox](https://mactoolbox.app/) and its [Windows page](https://mactoolbox.app/windows). Run `node scripts/catalog.js` to see which mapped operations the local CLI and MCP server can call. The report identifies interactive functions and missing dependencies separately. A mapping does not establish feature equivalence. See [behavior and testing notes](COVERAGE.md) for partial support.

The web editor disables URL sync and share creation for tools with secret parameters. A hosted server still receives inputs and credentials. Only use trusted hosts. Never put secrets in CLI arguments, share links or agent conversations. Use the offline app or CLI JSON over stdin.
