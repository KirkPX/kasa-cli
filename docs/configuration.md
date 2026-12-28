# Configuration

Most people need no configuration: `kasa login` stores your key. The settings
file is for behavior you want every time.

## Where it lives

Run `kasa config path` to see it.

| Platform | Location |
|---|---|
| macOS, Linux | `$XDG_CONFIG_HOME/kasa-cli/config.json`, or `~/.config/kasa-cli/config.json` |
| Windows | `%APPDATA%\kasa-cli\config.json` |

`KASA_CLI_CONFIG_FILE` points the CLI at another file. Use it to keep one
file per environment, or to commit a shared file to a team's own repo.

## Precedence

Highest first: command flags, environment variables, the settings file (and the
keychain for the key), defaults.

## Settings

See [examples/config.json](../examples/config.json) for a full file.

| Key | Type | Default | What it does |
|---|---|---|---|
| `baseUrl` | URL | `https://n-wap.tplinkcloud.com` | The API to call. |
| `account` | string | `default` | Which saved key to use. |
| `readOnly` | boolean | `false` | Refuse every command that changes data. |
| `timeoutMs` | integer, up to 600000 | `30000` | How long to wait for each request. |
| `discovery` | `broadcast` or `direct` | `broadcast` | In direct mode, probe only configured addresses or a supplied IP address. |

The file never holds your API key.

Change a setting with a command, so you never edit or copy the file by hand:

```bash
kasa config set readOnly true
kasa config unset readOnly
```

## Validation

`kasa config show` checks the file and prints it. Every command that reads the
file checks it first, and stops with the reason if it is wrong. It stops on an
unknown key too: if `readonly` were ignored as a typo, commands would write when you
meant to block them. `kasa doctor` reports a bad file without stopping.

A missing file is fine. It means no settings.

## Read-only mode

The `--read-only` flag always turns it on. `KASA_READ_ONLY` beats the settings
file in both directions, so `KASA_READ_ONLY=0` lets one run write when the file
says `"readOnly": true`.

## Where the key is stored

`kasa login` tries the OS keychain first, and reads the key back to confirm it
was saved. When the keychain is closed, the key goes to `credentials.json` in the same
folder as the settings file. Only you can read that file on macOS and Linux. When that
file already exists and a new key goes to the keychain, the file is updated too, so
sessions that cannot reach the keychain do not keep using the old key.

| Variable | What it does |
|---|---|
| `KASA_API_KEY` | Use this key and store nothing. |
| `KASA_CLI_CREDENTIALS_FILE` | Keep the credentials file somewhere else. |
| `KASA_CLI_CREDENTIAL_STORE` | `file` always uses the file. `memory` keeps the key for one process only. |

## Kasa device setup

Use the destination Wi-Fi name and plug MAC address as command arguments. Save the
Wi-Fi password with `kasa wifi-password "<network name>"` before switching networks.
`KASA_WIFI_PASSWORD` takes precedence for one run. The password is never part of
the settings file.

## Headless sign-in

For a single run, supply `KASA_EMAIL` and `KASA_PASSWORD` and, for cloud commands,
`KASA_CLOUD_ACCESS_KEY` and `KASA_CLOUD_SIGNING_KEY` in the environment.

To save the account and keys, supply the signing keys and account email in the
environment, then run `kasa login --paste` and enter the account password.
A non-interactive caller can pipe the password to that command. The operating
system's credential store saves the verified account and signing keys for later runs.

## Doctor devices

Use the MAC address as the key for each entry. The address is useful when a device
does not answer a broadcast. The network is the expected Wi-Fi name, and
`poweredBy` is the MAC address of a Kasa device that supplies power to this device.

```sh
kasa config set devices.00:11:22:33:44:55.name "Example plug"
kasa config set devices.00:11:22:33:44:55.model EP25
kasa config set devices.00:11:22:33:44:55.address 192.168.1.25
kasa config set devices.00:11:22:33:44:55.network "Example Wi-Fi"
kasa config set devices.00:11:22:33:44:55.poweredBy 00:11:22:33:44:66
```

`setupNetwork` supplies a default destination for factory EP25 setup. A device’s
configured network and `--ssid` each take precedence. Use `--device` with a MAC address
when passing `--ssid`, `--model`, or `--address` from another CLI. The report matches
local and cloud records by MAC.

Set `devices.<mac>.probe` to `false` to pause local checks for that device. The
cloud status stays available. Use `discovery=direct` if the computer must send
local probes only to the devices in its settings.
