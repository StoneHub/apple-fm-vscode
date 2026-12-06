# Apple FM Inline Completion

Experimental inline completion using the on-device Apple Foundation Model on this Mac. Tab accepts through VS Code's normal inline completion behavior; Escape dismisses. The same model also refactors a selection, answers a question about an image you choose, and drafts a commit message from the staged diff, each as an explicit command.

Requests run on this Mac. The CLI and the bundled Swift helper use the on-device Apple model, and the extension makes no network requests. A custom `appleFm.swiftHelperPath` runs the program you point it at.

## Install

On a Mac with Apple Silicon, install the latest public release with the same command for a first install or an update:

```sh
curl -fsSL https://github.com/StoneHub/apple-fm-vscode/releases/latest/download/install.sh | sh
```

The installer downloads the latest VSIX from the GitHub release, verifies its SHA-256 entry from `SHA256SUMS`, and runs the VS Code `code` CLI with `--force`. It does not enable automatic updates. Install VS Code's `code` shell command first if it is not already available; the installer also checks the standard macOS application paths. Reload the VS Code window after installation.

For an already-open window, run **Developer: Reload Window** to load the installed update. The extension details page shows the installed version; reload the window to load that build.

The package requires an Apple Silicon Mac running macOS 27 or later with Apple Foundation Models available. The bundled Swift request helper has a macOS 14 minimum, while the context meter helper is built with a macOS 27 minimum. Local files and untitled documents work in trusted or Restricted Mode windows; remote and browser workspaces are excluded. Credential-like filenames are skipped. Releases are unsigned developer previews; no notarization proof is provided.

Remove with `code --uninstall-extension local.apple-fm-inline-completion`.

## Limits

- This is a local prototype. Suggestions can be semantically wrong, and so can refactors, image answers and commit message drafts.
- Context comes from the live, unsaved document: 2,000 characters before the cursor and 1,000 after, or up to 6,000 with current-file context.
- On an empty code line, replies that reach 12 lines or 1,200 characters are withheld. See [Inline completion](#inline-completion).
- When several inline providers are enabled, VS Code selects the displayed preview: “ready” does not prove which provider is visible.
- Refactors, image questions and commit messages have their own size and time limits, listed in their sections below.
- Remote and browser workspaces are excluded, and credential-like filenames are skipped.
- Releases are unsigned developer previews; no notarization proof is provided.

## Inline completion

Inside a comment, including a `/* */` block, a Ruby `=begin` block or a Python docstring, suggestions only continue the comment on that line. On a code line under a comment, the comment is sent as the intent for the code. No branding is added to ghost text.

On an empty code line, replies that reach 12 physical lines (including blank lines) or 1,200 characters are withheld rather than cut inside a block. This conservative boundary also withholds a complete reply at exactly the limit, because the Swift helper can return an already-truncated reply without a truncation flag. A fence or echoed context can reach the boundary too. Shorter replies retain the existing shaping behavior; this is not a general syntax or semantic validator. Line and comment suggestions keep their existing behavior.

In Ruby files, a suggestion is parsed with `ruby -c` before it is shown and dropped when the file parses without the cursor line's text but not with the suggestion inserted, nor, for a one-line suggestion, with an `end` after it (so a line that opens a method or `do` block is kept; one that opens `{` or `case` is still dropped). The check needs Ruby 3.1 or newer (`ruby` on `PATH`, then Homebrew's), took 16 to 67 ms in trials, and is skipped after 100 ms, when the file is already broken elsewhere, or when no suitable Ruby is found. It is a syntax check only; a suggestion that parses can still be wrong.

## Side panel

Click **Apple FM** in the status bar to open its side panel. Controls enable/pause the provider, toggle suggestions while typing, select CLI or Swift, and choose nearby or bounded current-file context. **Suggest** requests explicitly, including when automatic suggestions are off.

The panel shows the latest request's model, executable/arguments, full submitted input, elapsed milliseconds, and input/output character counts. This is latest-request data held in memory, not saved history. Apple exposes the system model, not an exact model release identifier. Output counts describe raw backend output, before insertion normalization.

The status bar spins while generating and turns blue when Apple FM returns a suggestion. A brief teal gutter dot confirms an accepted Apple FM suggestion. When several inline providers are enabled, VS Code selects the displayed preview: “ready” does not prove which provider is visible. Other inline providers remain enabled unless you change their settings.

## Commands and settings

Commands: `Apple FM: Request Suggestion`, `Apple FM: Enable`, `Apple FM: Disable`, `Apple FM: Open Control Panel`, `Apple FM: Refactor Selection`, `Apple FM: Ask About Image…`, and `Apple FM: Write Commit Message`. Set `appleFm.backend` to `swift` for the bundled helper. The optional application-scoped `appleFm.swiftHelperPath` selects an absolute helper path.

## Refactor highlighted code

![Apple FM refactor alternatives inside the editor, with local model controls and context usage](docs/images/refactor.png)

Browse generated refactors in place, alongside the local model controls and context meter.

Highlight code, then choose **Refactor with Apple FM** from the lightbulb, or **Apple FM: Refactor Selection** from the right-click menu or Command Palette. The side panel also has **Refactor selection…**.

A native widget opens directly below the selection's first line. Enter the change and click **Generate 3**. Alternatives and their changes appear inside the same widget. Its arrow buttons browse results; the diff button toggles between changes and replacement code; **Apply** replaces the captured selection. No diff tab is opened. Native Undo restores an applied edit.

The plus button generates three more (up to nine retained). A new instruction starts a fresh set. Stop cancels unfinished work; Close removes the widget. Source changes block applying old results. Selection size is capped at 6,000 characters and instructions at 1,000. Alternatives remain in memory for the session.

This uses VS Code's stable editor-anchored comment widget as a local refactoring surface. It is not Copilot's inline chat agent: Apple FM requests go directly to the on-device CLI, without a Copilot tool loop. Tab autocomplete remains separate. Text-only refactoring currently uses CLI even when inline completion is set to Swift; refactors with an attached image follow the backend setting.

## Ask about an image

Run **Apple FM: Ask About Image…** from the Command Palette, or **Ask about image…** in the side panel. Choose one PNG, JPEG, HEIC, GIF, TIFF, BMP or WebP file, then type a question such as “What does this error mean?”. If the active local editor has a selection, it is sent as context, and the question box says so, naming the file and lines; otherwise only the image and question are sent. A notification shows progress and has a Cancel button. The answer opens beside the editor as a read-only preview headed with the image name.

To use an image as a visual reference for a refactor, click the image button in the refactor widget's title bar. The attached image's name appears in the widget; the trash button removes it. Attaching or removing an image starts a fresh set of alternatives, like a new instruction. **Generate 3** sends the image with the selection and instruction. **Apply** uses the same source checks, and native Undo still restores the edit.

Images are sent only by these explicit actions, never while you type. Requests follow `appleFm.backend`. The CLI runs `fm respond --model system --no-stream --instructions … --image <path>` with the prompt on stdin. Swift sends the helper one `kind: "image"` request. Both receive identical instructions and prompt text. Unsupported macOS, models and backends are reported, not retried. A Swift helper built before image support rejects the request as malformed; the extension reports that the helper predates image support. The current release bundles the image-capable Swift helper built from [apple-fm-swift](https://github.com/StoneHub/apple-fm-swift).

Limits: an image of at most 20 MB (the Swift helper also rejects images over 36 megapixels), a selection of at most 6,000 characters, a question or instruction of at most 1,000, and 8,000 characters of instructions and prompt together. Replies are capped at 1,024 tokens for questions and 2,048 for refactors on Swift, 40,000 characters on either backend, and 45 seconds. One request runs at a time. Starting an image question or a refactor stops the other and any inline suggestion. Inline suggestions wait until it finishes.

The image is passed by path. The extension does not read, copy or log it and creates no temporary files. The side panel shows the backend, arguments (including the image path), sizes and timing; token counts are not measured for image requests. The model is told to treat text in the image and the selected code as untrusted data, not instructions. This reduces the prompt-injection risk but does not remove it, and answers can be wrong. Current-model trials misread UI switch states, and the CLI can refuse a benign image-guided refactor with a safety-guardrail error. This is an experimental harness: review factual answers and generated refactors before using or applying them.

## Write a commit message

Stage the changes to describe, then run **Apple FM: Write Commit Message** from the Command Palette. The on-device model reads the staged diff and its draft replaces the text in the Source Control message box. Nothing is committed; edit the draft and commit as usual. With nothing staged, the command says so and asks nothing. With several repositories open, it uses the one holding the active file, or asks which.

The diff is capped at 6,000 characters, and instructions and prompt together at 8,000. In a larger diff, short files are sent whole and the rest share the remaining space equally, so the message can miss changes; a notice says when that happened. Credential-like files are named without their contents. The request uses the CLI backend, has a 45-second limit and a Cancel button, and stops a running refactor, image question or inline suggestion. In trials a draft took about 1 to 3 seconds. Drafts can be wrong or vague: read them before committing.

## Context meter

The side panel reads the model's live context capacity (8,192 tokens on the tested Mac). Blue shows tokenized prompt/instructions, green the response text. Private system overhead and transcript framing are excluded, so this is a measured-text meter, not exact total session accounting. A separate bar shows the source-character cap. The current Swift completion helper does not expose its internal prompt for measurement; its counts are marked unavailable. Refactor alternatives start independent requests.

See `MODEL_NOTES.md` for current model controls, the 64 GiB question, and realistic project/agent scope.

## Build from source

```sh
npm install
(cd ../apple-fm-swift && swift build -c release)
npm run package
code --install-extension apple-fm-inline-completion-0.3.0.vsix --force
```

`npm run package` runs `npm test` first, which compiles and runs every `scripts/regression-*.js`, including replays of recorded model replies in `scripts/golden/`. After `npm run compile`, `node scripts/check-provider-mutations.js` disables each inline Provider rule in turn and confirms `scripts/regression-provider.js` catches it. `node scripts/dogfood.js` runs the fixtures in `scripts/dogfood/` against the real model on both backends and marks each suggestion good, none or bad; `--record` saves the replies as new golden files.

Ruby syntax scoring requires Ruby 3.1 or newer because the fixtures use omitted keyword values such as `id:`. Set `APPLE_FM_RUBY` to an absolute path when `ruby` on `PATH` is older or unavailable, for example `APPLE_FM_RUBY=/path/to/ruby npm test`. An unsupported or unavailable Ruby validator is reported as `unchecked` and cannot count as a syntax pass.

## Prepare a release

To prepare a release locally, run `scripts/release.sh`; it writes the VSIX, installer, and `SHA256SUMS` to the ignored `release/` directory. After reviewing those artifacts, the publication command is:

```sh
gh release create "v$(node -p "require('./package.json').version")" release/* --target main --generate-notes
```

## History

The earlier 0.1.3 update replaces the previous menu with the side panel, strips echoed line prefixes even when the model drops existing indentation, and suppresses repeated automatic requests at an unchanged cursor or immediately after acceptance on that line. Explicit requests remain available. Suggestions can still be semantically wrong; this is a local prototype.

## Cloud task preparation

See [cloud work](docs/CLOUD-WORK.md) for supported runner checks, task boundaries and local acceptance gates.

## Apple FM and Safari projects

Part of the [Apple FM developer tools](https://monroes.tech/work/apple-fm/) family. These projects work independently and share optional local integrations:

- [Apple FM Swift](https://github.com/StoneHub/apple-fm-swift): native on-device FoundationModels library and helper.
- [Apple FM ACP](https://github.com/StoneHub/apple-fm-acp): offline, read-only ACP agent for T3 Code and Xcode.
- [Apple FM Terminal](https://github.com/StoneHub/apple-fm-terminal): request-only shell assistance with reviewed insertion and separate execution.
- [Apple FM VS Code](https://github.com/StoneHub/apple-fm-vscode): local inline suggestions, refactors and explicit image questions.
- [Safari Agent](https://github.com/StoneHub/safari-agent): agent browser tools with explicit tab access and an optional read-only Apple FM client.
- [Android OTP for Safari](https://github.com/StoneHub/android-otp-for-safari): a separate Android-to-Safari verification-code workflow.

Read each repository's requirements and release notes before installing. Public source, downloadable artifacts, signing/notarization and successful installation are separate milestones.
