---
name: orca-emulator-android
description: >-
  Android device and emulator control from inside Orca over adb, with the live
  device view in Orca's emulator pane. Use when driving an adb-connected emulator
  or phone on Windows, Linux, or macOS: booting AVDs, taps, swipes, typing,
  hardware buttons, rotation, app install and launch, runtime permissions, the
  accessibility tree, and logcat. For an iOS simulator use the iOS emulator
  skill; build the APK with Gradle first.
license: Apache-2.0
---

# Orca Emulator (Android)

`ORCA` is a placeholder for the executable you resolved in the stub; substitute it before running.

## Command surface

The Android backend shells out to `adb`, plus the SDK `emulator` for AVDs, so it runs on
Windows, Linux, and macOS. Orca uses scrcpy to stream an attached device and send input.
Commands can also use explicitly targeted ADB input when the display helper is unavailable.

`ORCA emulator --help` lists the wrapped verbs. Anything else goes through
`ORCA emulator exec --command "<adb shell command>"`, which runs
the supplied shell command on the selected Android device.

`install`, `launch`, `permissions`, and `logcat` are Android-only and fail against an iOS
device with `emulator_unsupported`. `tap`, `type`, `gesture`, `button`, `rotate`, `ax`, and
`exec` work on both backends, with backend-specific output for `ax` — a `uiautomator` node
tree on Android, a serve-sim node tree on iOS.

Camera and sensor injection are not wrapped; Android virtual-scene is out of scope. Commands
drive the SDK and devices on the host that runs the Orca runtime, including a headless
`orca serve` or SSH host.

## Set up the desktop panel

1. In Android Studio's SDK Manager, install Android SDK Platform-Tools and Android Emulator. In Device Manager, create two AVDs with different names and install the system images they require. Each AVD needs its own disk space and memory.
2. In Orca's Mobile emulator settings, enable the feature and set the Android SDK location if Orca cannot find it. Discovery also checks `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the platform SDK directory and executables on `PATH`. A standalone `adb` can reach connected devices. Launching an AVD requires the SDK's `emulator`.
3. From a local workspace, use the phone icon in the title bar to open **Emulators**. Pick a name under **Launch an AVD** to boot it. To start a second VM, open the picker again and choose a different AVD. Orca launches its AVDs without native windows.
4. Select an entry under **Running devices** to switch screens. Click inside the screen to type, drag to swipe, or hold to long-press. Drag the panel's left edge to resize it. The **Device actions** menu includes screenshot, power, volume, restart and shut down.

Collapsing the panel, switching workspaces or quitting Orca leaves Android VMs running. Reopening the panel can reconnect to a running selection. A remembered AVD that is stopped needs an explicit launch. **Shut down emulator** stops that VM for everyone using it. Devices started in Android Studio can also be viewed. USB devices require USB debugging and authorization on the phone.

## Operations

Use `--json` for agent-driven calls. Unqualified commands target the worktree's active
device.

| Goal                 | Command                                                                         | Constraint                                                                                                                |
| -------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| List devices + AVDs  | `ORCA emulator devices --json`                                                  | Every backend's devices with a platform column, booted and shutdown.                                                      |
| Attach / make active | `ORCA emulator attach <avd-name-or-serial> --json`                              | Given a stopped AVD name, boots it first. Makes the device active for the worktree.                                       |
| Single tap           | `ORCA emulator tap <x> <y> --json`                                              | Normalized 0..1 coordinates.                                                                                              |
| Swipe / gesture      | `ORCA emulator gesture '<json>' --json`                                         | One finger. ADB fallback uses the first and last point.                                                                   |
| Type text            | `ORCA emulator type "user@example.com" --json`                                  | The live stream supports clipboard paste. ADB fallback takes one line of US-ASCII.                                        |
| Hardware button      | `ORCA emulator button back --json`                                              | `home`, `back`, `recents`, `power`, `volume_up`, `volume_down`.                                                           |
| Rotate               | `ORCA emulator rotate landscape_left --json`                                    | Sets `user_rotation` and disables auto-rotate.                                                                            |
| Install an APK       | `ORCA emulator install ./app-debug.apk --reinstall --json`                      | `--reinstall` passes `-r`.                                                                                                |
| Launch an app        | `ORCA emulator launch com.acme.app --activity .MainActivity --json`             | Omit `--activity` to launch the default LAUNCHER activity.                                                                |
| Runtime permission   | `ORCA emulator permissions grant com.acme.app android.permission.CAMERA --json` | Positional order is `<grant\|revoke> <package> <permission>`; `reset` takes no positionals and clears all runtime grants. |
| Accessibility tree   | `ORCA emulator ax --json`                                                       | `uiautomator dump` parsed to a node tree.                                                                                 |
| Logcat (one-shot)    | `ORCA emulator logcat --lines 200 --json`                                       | Dumps recent lines, parsed to entries.                                                                                    |
| Raw adb shell        | `ORCA emulator exec --command "getprop ro.build.version.sdk" --json`            | Runs the shell command on the selected device.                                                                            |
| Stop the helper      | `ORCA emulator kill --json`                                                     | Leaves the device booted.                                                                                                 |
| Stop and power off   | `ORCA emulator shutdown --json`                                                 | Stops the selected Android VM.                                                                                            |

## Two agents, two workspaces

Run `ORCA worktree list --json` to find both workspace IDs and `ORCA emulator devices --json` to find the installed AVD names. Substitute the exact IDs and names in these commands.

```text
ORCA emulator attach "<login-avd>" --worktree "id:<login-worktree-id>" --json
ORCA emulator attach "<checkout-avd>" --worktree "id:<checkout-worktree-id>" --json
ORCA emulator list --worktree "id:<login-worktree-id>" --json
ORCA emulator list --worktree "id:<checkout-worktree-id>" --json
```

Each workspace now has its own active device. `devices` reports host inventory, including stopped AVDs, online devices and their availability. `list` reports workspace attachments. For a script that must keep targeting the same running VM during UI switches, copy `result.info.instanceId` from the attach response or `instanceId` from the matching inventory row. Pass the full value verbatim.

```text
ORCA emulator install ./app-login.apk --reinstall --worktree "id:<login-worktree-id>" --device "<login-instance-id>" --json
ORCA emulator install ./app-checkout.apk --reinstall --worktree "id:<checkout-worktree-id>" --device "<checkout-instance-id>" --json
ORCA emulator button home --worktree "id:<login-worktree-id>" --device "<login-instance-id>" --json
ORCA emulator logcat --worktree "id:<checkout-worktree-id>" --device "<checkout-instance-id>" --json
```

- Attach defaults to leaving the user's workspace focus in place. Add `--focus` when the user wants the emulator pane brought forward.
- A serial such as `emulator-5554` selects the current occupant of that ADB address. ADB can reuse it. An instance selector expires when its transport or boot identity changes. After a restart or disconnection, refresh inventory before continuing.
- Commands with just `--worktree` follow that workspace's active device. Without a selector, a local Orca workspace terminal normally supplies its workspace. Use an explicit workspace ID for automation. `--worktree all` removes workspace scoping.
- `--emulator` also accepts the device selector. If two running devices have the same name, choose an instance ID. Use distinct AVD configurations for parallel independent disks.
- An explicit `kill` stops the selected display helper. Another workspace viewing that device will need to reconnect. `shutdown` also powers off the selected VM. Other VMs keep running.

## Constraints

- All coordinates are normalized 0..1 with a top-left origin, never pixels. Orca scales them
  to the device's live resolution.
- Prefer `tap` over `gesture` for a single tap.
- `type` goes over the attached emulator's stream: US keyboard text is typed as keys, and any
  other text is pasted through the device clipboard (replacing it). Trailing newlines press Enter.
  Chrome and WebView pages accept such a paste only within about 5 seconds of a tap, so `tap`
  the field right before typing non-ASCII text there. Without a stream, `type` falls back to
  `adb shell input text`, which takes US-ASCII on one line only.
- Android gestures support one pointer. The live control channel follows the supplied path. The ADB fallback approximates it with a swipe between endpoints.
- The desktop sidebar shows Android devices on the local host. A CLI connected to a different runtime uses that host's capabilities and inventory. Android screen streaming to a paired desktop is unavailable.

## Troubleshooting

- **Empty inventory.** Run `adb version` and `emulator -list-avds` using the executables under the configured SDK. An empty AVD list means Device Manager needs an AVD for this user. After adding it, select **Refresh devices**.
- **Offline or unauthorized.** Check `adb devices -l`. Let a booting VM finish. For a USB device, unlock it, authorize the debugging connection, and refresh.
- **Slow boot or unavailable ports.** Check the system image and hardware acceleration in Android Studio. Each running VM consumes RAM, CPU and storage even while its panel is hidden. Shut down an unused VM to release its RAM and port pair, then retry.
- **First connection fails to download scrcpy.** The desktop fetches its pinned scrcpy server on first use. Check network access to GitHub releases, then reconnect.
- **Interrupted stream.** Pick the running device and use **Reconnect**. If a script's previous instance ID expired, rerun `devices` and check the AVD name and workspace attachment before selecting its current ID.

## Examples

```text
ORCA emulator devices --json
ORCA emulator attach emulator-5554 --json
ORCA emulator tap 0.5 0.85 --json
ORCA emulator type "hello world" --json
ORCA emulator button recents --json
ORCA emulator install ./app-debug.apk --reinstall --json
ORCA emulator launch com.acme.app --json
ORCA emulator permissions grant com.acme.app android.permission.CAMERA --json
ORCA emulator ax --json
ORCA emulator logcat --lines 100 --json
ORCA emulator kill --json
```

See also: `orca-emulator` for iOS simulators, `orca-cli` for terminals, worktrees, and the
built-in browser, and `orca-computer-use` for desktop UI outside the emulator.
