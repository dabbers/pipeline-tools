# Pipeline (native iOS)

A SwiftUI app that runs pipelines entirely on device, separate from the Capacitor app in `ios/`. Flows are built like shortcuts: choose what they receive, add actions as cards, then run.

- Native actions across video, image, audio, PDF, text and files, using AVFoundation, Core Image, Vision, PDFKit and Speech.
- Inputs: Photos, Files, URL, text, camera, audio recording, and the share sheet. Only the input types the first action accepts are offered.
- Saved flows, runnable from the app, the share sheet, or Shortcuts (the **Run Flow** action), and a flow can hand its result to a shortcut when it finishes.
- Each step's input is checked against the previous step's output before running, and each step's actual output is checked during the run.

Password-protected PDF actions need a password entered in Edit each time. Passwords are omitted from saved steps, summaries and the share extension. Those steps require the interactive editor. Other action parameters are saved.

## Build

Run `npm ci` from the repository root before building with Xcode 27. Both projects bundle the shared local PDF form writer, qpdf and developer actions with esbuild. The app runs on iOS 17 or later. The Xcode projects are generated with [XcodeGen](https://github.com/yonaskolb/XcodeGen):

```sh
xcodegen generate --spec project.yml        # app + share extension (needs an app group)
xcodegen generate --spec project-noext.yml  # app only, for free accounts
```

Set your own development team and bundle IDs in the spec before building for a device. The share extension and app share data through the app group `group.com.dabbers.PipelineTools`.
