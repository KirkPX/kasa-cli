# Device features

`kasa devices` lists the account and local devices. `kasa status <device>` reads
one device by name, MAC address or private IP address. Local results and TP-Link
cloud results are separate fields. The cloud may omit a last-seen time.

`kasa features` lists the supported operations. Run one with
`kasa feature <device> <operation>`. Use `--data @<file>`, `--data-file <file>`,
or `--data -` with operations that take JSON. Device firmware determines which
operations are available. A rejected request leaves the command in error.

```sh
kasa status "Porch Plug" --json
kasa feature "Porch Plug" energy --json
kasa feature "Hall Dimmer" brightness-set --data '{"brightness":40}' --dry-run
kasa off "Porch Plug" --via-cloud --dry-run
```

Change commands take `--dry-run` and `--yes`. The global `--read-only` flag blocks
the change. Use `--via-cloud` for modern relay power. The device must still be
connected to TP-Link. For another operation, `--via-cloud` asks TP-Link to relay
the request. Some devices refuse those requests.

## Local operations

| Use | Reads | Changes and fields |
|---|---|---|
| Relay | `output` | `output-set` takes `on` |
| Schedules | `schedule-list`, `next-event` | `schedule-add` and `schedule-edit` take `enable`, `mode`, `week_day`, `s_type`, `s_min` and `desired_states`. Edit also takes `id`. For sunrise or sunset, set `s_type` to `SUNRISE` or `SUNSET` and supply `time_offset` in minutes. |
| Countdown | `countdown-list` | `countdown-add` and `countdown-edit` take `enable`, `delay` in seconds and `desired_states`. Edit also takes `id`. |
| Away mode | `away-list` | `away-add` and `away-edit` take `enable`, `mode`, `week_day`, `start_min`, `end_min`, `start_time_type` and `end_time_type`. Edit also takes `id`. |
| Auto-off | `auto-off` | `auto-off-set` takes `enable` and `delay_min`. |
| Brightness and presets | `brightness`, `presets` | `brightness-set` takes `brightness` from 1 to 100. `presets-set` takes a `brightness` list. |
| Fade and dimmer calibration | `fade`, `dimmer-calibration` | `fade-set` takes an `on_state` or `off_state` with `enable` and `duration` in seconds. `dimmer-calibrate` takes `min_threshold` and `max_threshold`. `dimmer-calibration-test` takes `delay` and `duration` in seconds and can change the output temporarily. |
| Firmware | `firmware`, `firmware-progress`, `firmware-auto` | `firmware-update` starts download. `firmware-auto-set` takes `enable`, `time` in minutes after midnight and `random_range`. Check progress separately. |
| Name and restart | — | `rename-local` takes `name`. `reboot` takes `delay` in seconds. `factory-reset` clears the device settings. `kasa unbind <device>` removes it from the account. |
| Power use | `watts`, `meter`, `energy`, `usage`, `energy-history`, `power-history`, `energy-rates` | History takes `start_timestamp`, `end_timestamp` and `interval`. Rates take `type` and `constant_price`. With `time_of_use`, supply the `time_of_use_config` shown by the read command. |
| LED and power after an outage | `led`, `power-on` | `led-set` takes `led_rule` of `always`, `never` or `night_mode`. Night mode also takes a `night_mode` object. `power-on-set` takes `default_states` with a `type` of `last_states` or `custom`. |
| Protection | `overheat`, `max-power`, `power-protection`, `load-protection-state`, `charge-guard` | `power-protection-set` takes `enabled` and `protection_power` in watts. `charge-guard-set` uses the settings below. |
| Time, discovery and setup | `time`, `capabilities`, `wifi-scan`, `cloud-link`, `homekit-availability`, `matter-availability` | `time-set` takes `timestamp`, `time_diff` and `region`. Use the pairing command below to send a setup code to a controller. |

Rule delete operations take `{"id":"<rule-id>"}`. Use `REPEAT` or `ONCE` as the
mode. The weekday mask uses bits 0 through 6 for Sunday through Saturday. Times
use minutes after midnight. A desired relay state has the form `{"on":true}`.

Older XOR devices use `legacy-schedule-*`, `legacy-countdown-*` and
`legacy-away-*`. They use 0 or 1 for enable, repeat and relay state. For a
legacy schedule or away rule, supply `wday` as seven numbers, `smin` and
`emin` as minutes after midnight, and `stime_opt` and `etime_opt` as the
time types shown by a legacy list. A legacy countdown uses `act` and `delay`.

Charge Guard uses `charging_enabled`, `charging_power` in watts (1–100)
and `charging_time` in seconds (60–17,940). If the read command shows a
`type`, keep it when restoring a setting. Use type 0 for a custom
setting on firmware that reports a type. The overcurrent field in
`load-protection-state` reports whether the device tripped.

## Color lights, outlet strips and fan switches

- `feature <device> light` reads a color light's power, brightness, hue,
  saturation and white temperature. Use `color-set` with `hue` (0–360),
  `saturation` (0–100) and optional `brightness` (1–100). Use
  `temperature-set` with `color_temp` in kelvin and optional brightness.
  The bulb sets its allowed temperature range. On older bulbs, a color or
  temperature change turns on the light.
- On a KL430 strip, `strip-effect` reads the effect state. Use
  `strip-aurora-set` with `enabled` and optional `brightness` to turn
  the built-in Aurora effect on or off.
- `feature <device> outlets` lists each supported outlet, fan or dimmer
  with its ID and state. Use `outlet-set` with `id` and `on` for one
  outlet. For a KS240, use `fan-speed-set` with `id` and `speed` (0
  turns the fan off, 1–4 turn it on at that speed). Use `fan-sleep-set`
  with `id` and `enabled`, or `child-brightness-set` with the dimmer ID
  and `brightness` (1–100).

## Legacy plugs, bulbs and switches

The `legacy-*` operations select the original IOT device API. Use
`legacy-meter` or `legacy-bulb-meter` for the current reading. Their
`-days` operations take `year` and `month`. The `-months` operations
take `year`. The `legacy-usage-*` operations use the same date fields
to read relay use. Use `legacy-time` and `legacy-zone` to read the device
clock. `legacy-time-set` takes `year`, `month`, `mday`, `hour`,
`min` and `sec`. Use `legacy-bulb-time-set` for a legacy bulb.

Use the `-next` or `-enable` suffix on the corresponding legacy
schedule, away or countdown operation. The enable input takes
`{"enable":true}`. Use the `legacy-bulb-schedule-*` or
`legacy-bulb-away-*` group for legacy bulbs. A `-clear` operation
deletes every rule or measurement in its named list.

`legacy-dimmer-config` reads fade and dimmer limits. The
`legacy-fade-on` and `legacy-fade-off` inputs take `fadeTime` in
milliseconds, up to 10,000. The matching `legacy-gentle-*` inputs
take `duration` in milliseconds, up to 120,000. Use
`legacy-motion-config` for the motion sensor and
`legacy-motion-timeout` with `cold_time` in milliseconds to set its
inactivity delay.

## Hubs, sensors and other models

`feature <hub> hub-children` lists children and their IDs. Add
`--child <id>` to a local SMART `feature` command for a child
device. The CLI checks that ID against the hub's full list before
sending the request. For example, `feature <hub> temperature-records
--child <id> --json` reads a sensor's temperature history. Use
`hub-child-categories` to read the hub's supported categories before
asking it to scan. `hub-child-scan-results` takes a `scan_list` of
objects with a `category` field.

Use `alarm-settings` and `alarm-tones` to inspect the alarm,
`alarm-play` with optional `alarm_type`, `alarm_duration` in seconds
and `alarm_volume` to play it, or `alarm-stop` to stop it.
`temperature-unit-set` takes a `temp_unit` of `celsius` or
`fahrenheit`. On a compatible robot, use `vacuum-status`,
`vacuum-battery`, `vacuum-maps` and `vacuum-clean-records` for reads.
`vacuum-clean` starts a full clean, `vacuum-pause` takes `pause`,
and `vacuum-dock` takes `switch_charge`. Running these commands
requires a compatible device.

## Pair with a HomeKit or Matter controller

`kasa pair <device> <homekit|matter> --controller <absolute-path> --dry-run`
previews a pairing. Replace `--dry-run` with `--yes` to run it. Use a
trusted controller program on this computer. It must already be set up to
add devices to the intended home. The controller receives one JSON line on
standard input, with `version: 1`, `protocol` and a setup `code` or
Matter QR `payload`. It must exit with status zero only after pairing
succeeds. The CLI keeps pairing data out of its output and the command line.

If the Matter device needs a new pairing window, include `--open-window`.
On supported firmware, `feature <device> matter-status` reads the window
and the connected Matter networks.

## Moving devices and managing the account

Use `kasa setup --model EP25` or `--model KS225` with the device MAC and destination
Wi-Fi name. Use `kasa wifi-move <device> <ssid>` while a device is already
reachable. Save the destination password first with `kasa wifi-password <ssid>`.
Use `kasa wifi-networks <device>` to read nearby networks from a connected
device. On legacy IOT firmware, the CLI checks which Wi-Fi module the device
reports before sending a move. A device may disconnect before it confirms
the request.

`kasa rooms list` lists the rooms and their devices. Use `rooms create <name>`,
`rooms rename <room> <name>`, `rooms move <room> <device>` and
`rooms delete <room>` to change the home. Deletion requires an empty room.
Use `groups rename <group> <name>` or `groups move <group> <room>` to change
a group's name or location.

`groups on <group>` and `groups off <group>` use TP-Link cloud to switch the
modern Kasa devices in that group. The CLI checks each member's cloud state
before the change and reports if any device fails to confirm afterward.
`groups presets <group>` reads its saved light presets. Use
`groups presets-set <group> --data @presets.json` to replace them.
The file needs a `brightness` list and a `states` list of light settings.

`kasa automations list` shows scenes and automations.
`automations save --data @scene.json` creates one. Supply `id` in the file
to edit one. Include `name`, `enabled` and an `actions` list. An action
can name a `device` or `group` with an `on` value and optional
`brightness`. It can also name the ID of a manual `scene` to run it.
Each action accepts `delaySeconds`.

Include `schedules` or `triggers` to create an automation. A schedule uses
`daysOfWeek` and `mode` 0 for a fixed `time` in minutes after midnight,
or mode 1 or 2 for sunrise or sunset with `offsetMins`. A trigger uses the
`device` and an `event` such as `{"name":"motion"}`, or a
`stateReported` with a `stateList`. A state test can look like
`{"key":"on","dataType":"BOOL","op":"EQ","value":{"data":"true"}}`.
Use `automations targets` for device IDs and `automations targets <id>`
for a device's event and property names. Use `condition` 0 (the default) to run when any trigger matches, or 1 to
require all triggers.

Use `period` to limit when an automation can run. Set `periodType` to
`CUSTOM`, give a `daysOfWeek` mask (Sunday is bit 0) and set `startType`
and `endType` to 0 for a fixed time, 1 for sunrise or 2 for sunset.
Give `customTime` with `startTime` and `endTime` in minutes after
midnight for fixed times. Fixed times use the device's time zone when
available and the computer's time zone otherwise. Sunrise and sunset need
the device's saved location.

Use `automations run <id>` for a scene or `automations delete <id>`
to remove a scene or automation.

`kasa scenes list` shows manual scenes. Use `scenes save --data @scene.json`,
`scenes run <id>` or `scenes delete <id>` for a manual scene. Scene files
have the same name, enabled setting and actions as automation files.
Use `automations save` when the file has a schedule or a trigger.

`kasa sharing list` shows sent and received invitations. Use
`sharing invite <device> <email>`, `sharing accept <id>`, `sharing reject <id>`
or `sharing revoke <device> <email>` to change sharing. Use
`sharing leave <id>` with an ID from Received shares to remove your
account from that share.

### Cloud device lists, schedules and firmware

`kasa cloud` lists account devices and their cloud status. Use
`cloud --legacy` for the older account list or
`cloud --index 0 --limit 20` to read a page from the newer account list.

Use the device ID from `kasa automations targets` for cloud schedules.
The list shows the saved time and power change when the device reports them.

```sh
kasa schedules list <device-id>
kasa schedules add <device-id> --data @schedule.json --dry-run
kasa schedules edit <device-id> <rule-id> --data @schedule.json --dry-run
kasa schedules delete <device-id> <rule-id> --dry-run
```

A repeating rule can use
`{"enable":true,"mode":"REPEAT","week_day":127,"s_min":420,"s_type":"NORMAL","desired_states":{"on":true}}`.
This turns the device on every day at 07:00 in the device's local time.
For a supported thermostat use `schedules smart-list` with a query file
containing `subType`. Use `schedules smart-edit <device-id> <rule-id>` with
a file that contains `schedule_mode` and `rule_list`. Each entry in
`rule_list` has `start_min`, `end_min` and `desired_states`. For example,
`{"target_temp":20,"temp_unit":"celsius"}` sets a target of 20 °C.

`kasa firmware status <device>` checks for an update and
`firmware progress <device>` shows how far an update has downloaded.
`firmware update <device> --dry-run` previews the update.
`firmware releases <device>` shows the release version, title and date.
Use `--versions` to request the full version list, or `--legacy` to
query the older release service. The release search uses the model and
firmware IDs stored in the account inventory.

Use `--yes` after reviewing a dry run for a change.

## Other app endpoints

`kasa app-read list` lists supported cloud reads. Use the device ID shown
by `automations targets` for device reads and the home ID shown by the
rooms report for home reads. A call supports only the query fields for its
endpoint. For example, `room-list` takes optional `page` and `pageSize`
in `--data`. The event notification read takes `eventIds` as a comma-separated
string. Cloud rules have separate reads for schedules, timers, away mode,
guard mode, music mode and effects.

`kasa app-write list` lists supported changes. For example,
`app-write room-order-set <home-id> --data @order.json --dry-run`
previews a room order. The file takes `roomIds` in the desired order.
The corresponding `room-things-order-set` operation takes `--room <id>`
and a `thingOrders` list. Changes to a specific cloud rule take
`--rule <id>`. Cloud timer bodies use `enable`, `delay` in seconds and
`desired_states`. Cloud schedules and away rules take `mode` of `ONCE`
or `REPEAT`, a `week_day` mask and times in minutes after midnight.
Clear operations delete the named history. Use `--yes` after reviewing
the dry run.

### Run an Android app request

Use the operation name exactly as shown by `kasa app-call list`. The
description shows which fields go in the URL path, query, request headers
and body, and what the app reads from the reply.

```sh
kasa app-call describe 'GET /v1/geofencing/place'
kasa app-call run 'GET /v1/geofencing/place' --data @query.json --json
kasa app-call run 'PUT /v1/lighting-effect/customized-effect' --data @effect.json --dry-run
```

The input file for the read can contain
`{"query":{"page":0,"pageSize":20}}`. Routes with a variable path take
its identifiers in a separate `path` object. For example, put a cloud
device ID in `path.thingName` when the route contains `{thingName}`.
Use a list for query fields that accept repeated values.
`describe` shows the supported file part for an upload. Pass the local
file with `--file`. The CLI finds the TP-Link server for each operation.

Pass `--yes` after reviewing a dry run. All POST, PUT, PATCH and DELETE
requests require confirmation, including ones that read data.
`--read-only` blocks these requests. `--dry-run` checks the supplied
input without signing in or contacting the service. The app may use
some operations only with specific models, accounts or regions.

For an in-app messaging request, `describe` shows the headers the app
supplies. For example, supply `x-country-code` as an uppercase two-letter
country code. To pass the private reply from `GET /app/v3/jwt` to a second
request, save it with `--save-as iam-reply --yes`. Put
`{"$reply":"iam-reply","field":"token"}` in the second request's
`headers.X-Authorization-JWT` field. Fields in nested objects use dots.
`app-call forget iam-reply --yes` removes the saved reply. The CLI uses
the signed-in account ID and session token where the app supplies them.
Replies can contain signed download URLs and credentials. The CLI omits
those fields from terminal and JSON output.

In-app messaging and data reporting use separate TP-Link signing keys.
For a single run use `KASA_IAM_ACCESS_KEY` and `KASA_IAM_SIGNING_KEY`,
or `KASA_ANALYTICS_ACCESS_KEY` and `KASA_ANALYTICS_SIGNING_KEY`. To store
a vendor-issued pair, pass a private JSON file with the strings `access`
and `signing` to `kasa app-call set-signing iam --data @keys.json --yes`.
Use `analytics` in place of `iam` for data reporting. Use
`app-call forget-signing <service> --yes` to remove a stored pair.

See [coverage.md](coverage.md) for what has been checked against devices and
what still needs a live trial.
