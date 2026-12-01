# Headless Compose preview renderer

Orca uses the installed Google Android CLI to compile a trusted local Gradle target and render its Compose previews to PNG. The Electron main process runs the tool. The editor receives validated image data and a small set of configuration fields. Emulator selection, ADB, Android Studio and Android screenshot-test plugins are outside this rendering path.

## Verified configuration

On December 1, 2026, the fixture ran on macOS 27.2.1 (Apple Silicon) with Android CLI **1.1.16919734**, Eclipse Temurin 21.0.12.1, Android SDK 36, Gradle 9.5.0, Android Gradle Plugin 8.13.2, Kotlin 2.3.21 and Compose BOM 2026.02.00. The adapter accepts the CLI build whose output it has verified. The capability probe checks its version and the options for both preview commands. Windows and Linux need their own acceptance runs.

Android Studio was closed. One pre-existing headless AVD stayed running. The same integration check passed with an unreachable ADB endpoint (`ADB_SERVER_SOCKET=tcp:127.0.0.1:1`). A run with every emulator on the host shut down is unverified.

## Reproduce

With Orca's workspace dependencies installed, point `JAVA_HOME` to a project-compatible JDK, install the matching Android CLI and SDK, then run this from the repository root.

```sh
pnpm exec tsx tests/fixtures/compose-preview/verify.ts
```

Set `ORCA_ANDROID_CLI` to an absolute executable path to override detection in the script. Within Orca, use **Settings → Android Development**. The Android SDK setting takes precedence over host discovery and is passed to Gradle via its environment. The system's default JDK 27 failed on this machine with “Unsupported class file major version 71”. A standalone JDK 21 resolved it. Passing only the CLI's `--sdk` option left Gradle unable to find the SDK on this host. The project's wrapper and Gradle plugins remain responsible for their usual caches, dependency resolution and network access. Google documents Android CLI usage telemetry and its controls. [Android CLI setup and data collection](https://developer.android.com/tools/agents/android-cli)

To inspect the tool directly, run these commands in `tests/fixtures/compose-preview` with `ANDROID_HOME` pointing to the SDK. Supply an existing, private absolute directory for the output.

```sh
android -V
android preview list --help
android preview render --help
android preview list :app@debug --format=json
android preview render :app@debug --format=json --component-tree \
  --fqn=dev.orcapod.fixture.app.ForecastKt.Harbor \
  --fqn=dev.orcapod.fixture.app.ForecastKt.Tide \
  --output=/absolute/path/to/job-output
```

## Discovery, rendering and identity

A list response has a boolean `success` and a `previews` array. Each row has a `methodFqn` and may contain `name`, `group`, `previewParams` and `parameterProvider`. One method can occur in several rows. The provider limit and annotation arguments in the fixture are JSON strings. The adapter uses the active file's source declarations and the chosen module/variant to intersect its selectors with this compiled inventory. The CLI list provides no absolute source path. Component-tree source locations can describe descendants such as library composables and are unsuitable for authorizing navigation. [Recorded list response](../../tests/fixtures/compose-preview/cli-1.1.16919734/list.json)

A render response has a boolean `success` and a `results` array keyed by `methodFqn`. Each successful image has a `previewId`, an absolute `imagePath` and, when requested, a `componentTreePath`. With one valid and one throwing composable, the command exited 1 with `success: false`, returned the valid image, and included the failed row's `error.message` (“Forecast unavailable”). The failed row contained image and tree paths too. Orca gives the error precedence. A missing requested selector receives its own diagnostic. [Recorded render response with redacted paths](../../tests/fixtures/compose-preview/cli-1.1.16919734/render.json)

The render identifier can be identical across every variant of a function. The built-in light/dark template illustrates why ordinal joins are unsafe. Discovery listed Dark before Light, while the first rendered image had the light background. Orca correlates list labels with a uniquely matching render configuration, using reported dimensions, UI mode, density and font scale. Ambiguous matches use a numbered function label. An optional tree exceeding its byte limit loses its configuration metadata, but the validated image can still display.

## Fixture results

The direct Harbor preview measured 420 × 210 pixels (160 × 80 dp at 420 dpi). The Day and Night custom variants from the dependent annotation module both measured 368 × 189 pixels. Their first opaque pixels were respectively RGB (169, 219, 232) and (37, 52, 82). The app used its own string resource for the visible label. A separate library-module target rendered its own composable. Two aliased direct annotations produced two named variants. Combining a direct annotation with the two-variant custom annotation produced three independent images. Nested custom annotations expanded, AndroidX light/dark rendered two 1080 × 2400 images, and a provider offering three stations with a limit of two rendered two distinct 315 × 168 images. [Direct PNG](../assets/compose-preview/Harbor_0.png) · [Custom Day PNG](../assets/compose-preview/Tide_0.png) · [Custom Night PNG](../assets/compose-preview/Tide_1.png)

| Measured operation                                                                            |   Wall time |
| --------------------------------------------------------------------------------------------- | ----------: |
| Initial successful list with all 39 Gradle tasks executed, existing host dependency caches    |     42.02 s |
| First CLI render of five selected functions producing nine images and trees, compiled fixture |      4.37 s |
| Warm production adapter, discovery                                                            | 1.26–1.94 s |
| Warm production adapter, same nine images with validation and transfer encoding               | 4.65–8.06 s |

Timing varied between runs. The adapter also rendered the same package, file, target and function in two independent fixture roots. Changing the string resource in a copy under `Puértø B` changed its PNG. Returning to the original root reproduced its original bytes. Interrupting a render in the copy reclaimed its output directory, and subsequent discovery in the original root succeeded.

The two fixture build directories occupied about 7 MiB after the initial verification, excluding shared Gradle/Android caches and renderer tools. No daemon render flag was used.

## Resource boundaries

The adapter accepts up to 64 selectors and 128 rendered variants. It caps CLI stdout and stderr at 768 KiB each, build commands at five minutes and capability commands at 15 seconds. Per-image limits are 8 MiB compressed, 8192 pixels per edge and 16 megapixels. A response has a 24 MiB compressed-image budget and a 32-megapixel total. Diagnostics are bounded and terminal control characters stripped. These limits can yield per-variant diagnostics for large canvases.

Orca creates a private temporary directory per render. It checks canonical containment, file identity, link count, size, PNG dimensions and the chunk structure emitted by the verified backend before IPC transfer. The directory is removed when the job settles. Component-tree contents and filesystem paths stay in the main process. Cancelling a job interrupts the owned process through Orca's process host. The adapter never issues Gradle stop commands or device lifecycle commands.

Interactive Android Studio preview behavior, remote build hosts and tools with another JSON contract require separate implementations or verification. The feature runs project build scripts, providers and composables with the desktop user's privileges. Approve only projects whose code you trust. [Android preview list](https://developer.android.com/tools/agents/android-cli/commands/preview_list) · [Android preview render](https://developer.android.com/tools/agents/android-cli/commands/preview_render)
