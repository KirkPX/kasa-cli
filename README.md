# kasa-cli

[![CI](https://github.com/KirkPX/kasa-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/KirkPX/kasa-cli/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Control, diagnose, and set up TP-Link Kasa plugs, switches, and smart devices locally or through the cloud.

```bash
kasa devices                         # every device, local and cloud
kasa cloud                           # what TP-Link's cloud can reach
kasa on 00:11:22:33:44:55 --dry-run  # preview a change, send nothing
kasa doctor --json                   # what is wrong, and why
```

Runs on macOS, Windows and Linux. Output is readable at a terminal and JSON in a pipe,
every write can be previewed or blocked, and passwords use the operating system’s credential store.

Unofficial: this project is not affiliated with TP-Link. Automated tests run on macOS, Windows and Linux, but nobody has tried it on a real Windows computer yet.

## Install

You need **Node.js 22.18, 24.11 or newer**.

```bash
npm install -g https://github.com/KirkPX/kasa-cli/releases/latest/download/kasa-cli.tgz
kasa login
```

To update, run the same install line again. `kasa doctor` checks the install and prints the fix
for anything wrong.

On Windows, install Node with `winget install OpenJS.NodeJS.LTS`, then use a **new** PowerShell
window, because an open window keeps the old PATH. You need no compiler.

### Install from source

To read or change the code, clone it. This also needs Git (`winget install Git.Git` on Windows).

```bash
cd ~
git clone https://github.com/KirkPX/kasa-cli.git
cd kasa-cli
npm run setup
```

To update it, run `git pull` and `npm run setup` in that folder.

## Sign in

TP-Link's cloud API requires client access and signing keys. Supply
`KASA_CLOUD_ACCESS_KEY` and `KASA_CLOUD_SIGNING_KEY` when you first run
`kasa login --paste`. The CLI verifies the account and saves the password,
signing keys and cloud session in the operating system's credential store.
A factory Wi-Fi scan can run without cloud sign-in.

```bash
kasa login
kasa login --paste
kasa login --paste --email-code
kasa logout
```

Run `kasa login` once before unattended use. Later commands reuse the saved
session without sending the password. The cloud session holds the tokens and
any expiry times and cookies TP-Link returns. The CLI renews a session when it
expires or TP-Link rejects it. Parallel commands share one renewal. If the
refresh credential is rejected, the CLI tries the saved password once. If
TP-Link asks for a code, sign in with `kasa login --email-code`. Both
`kasa logout` and `kasa auth --logout` remove the saved session and password.
Run `kasa cloud --verbose` to see whether the CLI used the saved session.

You can also supply `KASA_EMAIL` and `KASA_PASSWORD` for an unattended run:

```bash
export KASA_EMAIL=you@example.com
export KASA_PASSWORD=<your-password>
```

```powershell
$env:KASA_EMAIL = "you@example.com"
$env:KASA_PASSWORD = "<your-password>"
```

## Configure

Highest wins:

1. Command flags (for example `--base-url`)
2. Environment variables (`KASA_EMAIL`, `KASA_PASSWORD`, `KASA_BASE_URL`, `KASA_ACCOUNT`)
3. The settings file, and the keychain for passwords
4. Built-in defaults (base URL `https://n-wap.tplinkcloud.com`)

```bash
kasa config path                 # where the settings file lives
kasa config show                 # check the file and print it
kasa config set readOnly true    # change one setting
kasa config unset readOnly       # remove it
```

See [docs/configuration.md](docs/configuration.md) and [examples/config.json](examples/config.json).

## First command

```bash
kasa cloud
kasa cloud --json
```

The list shows whether each device is connected to TP-Link's cloud, plus the model,
MAC address, and firmware. The cloud list does not include the last time a device was seen
or the Wi-Fi network it used.

## Commands

### Local power and device status

```bash
kasa devices
kasa status 00:11:22:33:44:55 --json
kasa state 00:11:22:33:44:55 --json
kasa on 00:11:22:33:44:55 --yes
kasa off 192.168.1.25 --dry-run
kasa blink 00:11:22:33:44:55 --yes
```

Use the device name, MAC address, or private IPv4 address. Discovery selects TPAP, KLAP,
AES, or legacy XOR. Account-bound devices (TPAP, KLAP, AES) use the saved TP-Link account
for local sign-in. Power changes read the current state first and verify the final state.
`blink` turns the output off and back on three times and leaves it on.

### Cloud commands

| What you want to do | Command |
|---|---|
| List account devices and connection status | `kasa cloud` |
| Change a device name | `kasa rename <device> <name>` |
| Manage rooms and groups | `kasa rooms list`, `kasa groups list` |
| List or run a manual scene | `kasa scenes list`, `kasa scenes run <id> --yes` |
| List a device's saved schedules | `kasa schedules list <device-id>` |
| List scenes and automatic rules | `kasa automations list` |
| Check firmware or see the release history | `kasa firmware status <device>`, `kasa firmware releases <device>` |
| List shared devices or leave a share | `kasa sharing list`, `kasa sharing leave <share-id> --yes` |

See [Device features](docs/device-features.md) for timers, dimming, power use,
firmware, rooms, automations, sharing and controller pairing. Use `kasa app-read list`
and `kasa app-write list` for named app commands. Use `kasa app-call list`
for additional requests defined in the Android app. [Coverage](docs/coverage.md)
records the simulated tests and live checks.

### Cloud groups

```bash
kasa groups list --json
kasa groups create "Porch Lights" --room Porch --device "Porch Lamp" "Path Light" --dry-run
kasa groups add "Porch Lights" 00:11:22:33:44:55 --yes
kasa groups remove "Porch Lights" 00:11:22:33:44:55 --yes
kasa groups delete "Porch Lights" --dry-run
kasa rename 00:11:22:33:44:55 "Desk Lamp" --dry-run
```

A group lets the app control its member devices together. Use `--room` to place
the group in an existing room. If the members share a room, the CLI can use it.
Use `--home` to choose the home if needed. Group changes accept the name or ID
shown by `groups list`. If several groups share a name, use an exact ID. Use a
device MAC address if more than one device has the same name.

### Set up a factory-default EP25

Start on your usual Wi-Fi. Save the account and the destination Wi-Fi password before
the computer switches to the plug's hotspot. Use the plug’s full MAC address from its label.

```bash
kasa wifi-password "Example Wi-Fi"
kasa setup "Example Wi-Fi" --mac 00:11:22:33:44:55 --dry-run
kasa setup "Example Wi-Fi" --mac 00:11:22:33:44:55 --yes
```

When the command says it is waiting, put the plug in setup mode with its button. The command
waits for the hotspot, joins it, sends the settings to the plug, and reconnects the computer to
its earlier network. The computer may lose internet access during this step. `--wait 180` gives
the button press and hotspot more time. On Linux, automatic switching uses NetworkManager.

To test the factory login without sending a Wi-Fi join, run:

```bash
kasa scan --mac 00:11:22:33:44:55
```

Setup is for the EP25 firmware that advertises TPAP on its factory hotspot. The CLI checks
the device model, address and factory state before opening a session. It uses a factory
setup credential for the initial password exchange. It sends the desired WPA2 settings
and TP-Link account only inside that encrypted session. If the plug disconnects before
it confirms the change, check the router or run `kasa cloud` before retrying.

### Home diagnostics

```bash
kasa doctor
kasa doctor --json --device 00:11:22:33:44:55 --address 192.168.1.25
kasa doctor --repair --dry-run
```

The doctor reports each plug or switch’s local reply, cloud connection, and Wi-Fi name
when the device supplies it. The JSON report also includes `power` when the CLI reads
the plug or switch output. TP-Link may omit the last time it saw a device; in that case
the report uses `null`. `doctor --install` checks the installed command without contacting
devices or TP-Link.

To tell the doctor where an offline EP25 should connect, set the destination in its
settings or pass it with the device MAC. Save the network password before setup.

```bash
kasa doctor --repair --device 00:11:22:33:44:55 --model EP25 --ssid "Example Wi-Fi" --wait 120 --yes
```

The doctor gives the button step and waits for the setup hotspot. It tries the hotspot
briefly when `--wait` is omitted. If the hotspot appears, it finishes setup and checks
whether the plug came back. The command observes `--read-only` and can preview with
`--dry-run`. It refuses a non-interactive write unless you pass `--yes`.

Another program can ask for one repair with
`--repair-action setup`, `--repair-action turn-on`, or `--repair-action power-cycle`.
For a power repair, select the device that controls power. A failed local login or
unknown relay state stops the power repair.

## Output

Every command prints **human-readable** output in a terminal and **JSON** when the output
is piped or redirected, or when you pass `--json`. A command that fails leaves stdout
empty and prints the reason on stderr.

## Safety

Commands that change data:

- refuse to run in read-only mode (`--read-only`, `KASA_READ_ONLY=1`, or `"readOnly": true` in the settings file)
- ask for confirmation, or take `--yes` to skip the question
- never ask in `--json` or non-interactive mode: pass `--yes`
- support `--dry-run` to preview without changing anything

## Troubleshooting

```bash
kasa doctor            # install, settings file, credential store, devices, cloud
npm run doctor         # from source: the same check, when the command is not found
```

- **"Not signed in"**: run `kasa login`, or set `KASA_EMAIL` and `KASA_PASSWORD`.
- **"Invalid settings"**: the settings file has a typo or an unknown key. The message names it.
- **`kasa on PATH: shadowed`**: another program of the same name comes first on your PATH.
- **"running scripts is disabled on this system"** (PowerShell): the execution policy blocks npm's `.ps1` launcher. Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

## Uninstall

```bash
kasa wifi-password "Example Wi-Fi" --remove
kasa logout
npm uninstall -g kasa-cli
```

If you installed from source, delete the `~/kasa-cli` folder too. The settings file stays.
`kasa config path` shows where it is, before you uninstall.

## Develop

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). To report a security problem, see [SECURITY.md](SECURITY.md).
