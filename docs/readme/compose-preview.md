# Jetpack Compose previews in Orca

Open **Settings → Android Development**, turn on **Enable Jetpack Compose previews**, and select **Check setup**. Open an eligible `.kt` file in a local Android project. It opens in **Split** and renders the previews it finds. The first render asks you to trust the Gradle project shown in the dialog. Its build scripts, plugins, providers and composables execute with your user account. Approval is remembered across restarts until you disable previews, which clears every approval.

![Jetpack Compose settings and installed CLI check](../assets/compose-preview/android-development.png)

## Set up the host

Install Google's Android CLI separately. This adapter checks for version `1.1.16919734` and its headless preview commands. Choose **Browse** next to the executable if the desktop app cannot find it on its PATH. The SDK location is shared with the Mobile Emulator settings. Use a JDK supported by the project's Gradle wrapper and Android Gradle Plugin. The verified fixture uses JDK 21, SDK 36 and Gradle 9.5.0. Run **Check setup** to test the executable without compiling the current project. Build dependencies and compatible rendering tools must also be available when you open a preview. Google's CLI has its own usage-data settings. [Android CLI setup](https://developer.android.com/tools/agents/android-cli)

## Use the editor

- Open **Compose previews** in the right sidebar, or use **Toggle Compose previews panel** beside the emulator button. The panel groups preview declarations by source file in the active local workspace. Select a declaration to open its source.
- **Code** opens the normal source editor. **Split** places the gallery beside it with a draggable divider. **Design** gives the gallery the editor area. The file's mode is remembered, and a file left in **Code** stays there without rendering.
- Choose the module’s build variant in the gallery. The module is inferred from the active file. Each card comes from a compiled declaration in that file. A group filter is available when the backend can associate names or groups with individual images.
- Use **Go to declaration** to reveal the function. Select an image to inspect it at a larger size. The gallery offers grid, list, zoom and fit controls. Use **Copy PNG** or **Save PNG** for the original PNG.
- The gallery renders saved files each time you open one. Returning to a tab shows its last render. **Refresh** rebuilds the last saved revision. Use **Save & refresh** when you want to write the editor buffer first. Automatic refresh watches saved project inputs while an authorized preview is open. Turn it off in Android Development to rebuild manually.
- A build can use Gradle’s ordinary project outputs and dependency caches. Orca keeps its own PNG output in a temporary directory and removes it after the job. Renders run one at a time. Switching or closing a tab lets its render finish, and the tab shows the result when you return. **Cancel** or disabling previews stops Orca’s request. Running emulators have independent controls in the right sidebar.

![The Kotlin editor and its rendered preview gallery](../assets/compose-preview/compose-split.png)

The emulator stays in the right sidebar. Use **Choose emulator** to select a running device while a preview is visible.

![Compose preview beside one of two running Android emulators](../assets/compose-preview/compose-with-two-emulators.png)

## Eligible files and diagnostics

The editor resolves annotations on top-level composable functions in a local Android application or library module. A file that only defines a custom annotation stays in Code. For example, a file with a composable marked with both `@Preview(name = "Day")` and `@Preview(name = "Night", uiMode = Configuration.UI_MODE_NIGHT_YES)` can produce two independent images. A custom annotation can carry these declarations and be applied to multiple composable functions. The CLI confirms the compiled selectors before Orca asks it to render. [Fixture declarations](../../tests/fixtures/compose-preview/app/src/main/java/dev/orcapod/fixture/app/Forecast.kt) · [Custom annotations](../../tests/fixtures/compose-preview/templates/src/main/java/dev/orcapod/fixture/templates/Skies.kt)

| Symptom                        | What to check                                                                                                                                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code is the only view          | Confirm previews are enabled, the active tab is an editable local `.kt` file, and the function has a resolvable Compose preview annotation. Check the module and its source set.                                           |
| The CLI check fails            | Select the Android **CLI executable** and confirm its version. The Android SDK directory is a separate field.                                                                                                              |
| Gradle fails                   | Read the diagnostic, check the project's SDK, JDK and build dependencies, and see whether its original Gradle wrapper can build the selected variant. Desktop apps can inherit a different environment from your terminal. |
| One preview fails              | Review that card's diagnostic, fix the composable or provider, save, and refresh. Successful cards from the same render remain available.                                                                                  |
| A variant has a numbered label | The CLI supplied multiple outputs for a function and did not provide enough information to give this image a unique annotation name.                                                                                       |
| The project is remote          | Preview rendering currently requires a native local checkout. SSH, paired runtime hosts and WSL projects cannot use the desktop renderer.                                                                                  |

This release renders static Compose images. Editing, animation inspection and touch input belong in the editor or emulator. The verified CLI contract and tool combinations are recorded in the backend decision. [Verified backend and measurements](../agents-md-refs/compose-preview-backend.md) · [Supported project layouts and annotations](../agents-md-refs/compose-preview-source.md) · [Acceptance results](../agents-md-refs/compose-preview-verification.md)
