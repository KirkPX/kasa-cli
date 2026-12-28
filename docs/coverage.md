530 of 679 covered, 99 proven live

# Kasa API coverage

SMART operations are shared by TPAP, KLAP and AES. One SMART row counts one
application method. Separate rows record the discovery and encryption
requests that carry those methods. An IOT row includes both the module and
method because different modules can use the same method name.

The inventory uses python-kasa revision `a1e4120`, including 44 SMART modules,
16 IOT modules, 114 SMART fixture files and 95 IOT fixture files. Android
routes come from 58 Retrofit interfaces in Kasa 3.4.703 (build 1403).
It includes shared TP-Link services declared in the Android package. The
cloud inventory includes 315 rows with matching call names, including the
separately documented legacy relay. Some older and newer interfaces use the
same Java method names. A match alone cannot
show which version the app calls.
Dynamic routes are listed by operation when a fixed path is absent.
Repeated declarations for the same HTTP verb and path count once. A fixed
rule type has its own row because it selects a different operation. For the
legacy root route, each request method in its JSON envelope counts separately.

A covered row has a documented command and a passing local or cloud test
with simulated responses. Live proof applies to the listed method or route
on the tested firmware or account. It does not imply every option or model
passed. Review the sources before adding a command for a previously unseen
model. The method names and source references can be extracted again with
`python3 scripts/inventory.py <python-kasa-checkout> <jadx-sources>`.
Regenerate the app request definitions with
`python3 scripts/cloud_contracts.py <jadx-sources> --coverage docs/coverage.md --out src/cloud-catalog.json`.
See [Device features](device-features.md#run-an-android-app-request) for the
command format. Each new request has a simulated test for its destination,
request fields, reply and confirmation rules.

| API | Total rows | Covered with fakes | Proven live |
|---|---:|---:|---:|
| Local discovery and transport | 9 | 8 | 6 |
| SMART over TPAP, KLAP or AES | 128 | 128 | 44 |
| Legacy IOT | 117 | 115 | 0 |
| Cloud | 425 | 279 | 49 |

## Live read audit on 2026-12-11

The audit ran 83 cloud checks and 46 local checks. It added live proof
for 31 cloud routes and three SMART device methods. The local reads used
EP25 plugs and a KS225 switch. The cloud checks reused the saved session,
including `doctor --json`, and sent requests one at a time. The audit
observed no rate-limit response.

A route counts when the CLI validates the reply, including a valid empty
list. Service errors and replies the CLI could not validate remain open.
Setup-mode reads and tests that require other hardware, account resources
or service credentials also remain open.

## Discovery and transport

| Method or endpoint | API | Command | Fake tested | Proven live | Source example |
|---|---|---|---|---|---|
| `UDP 20002 discovery` | Discovery | `state, doctor` | Yes | Yes | `Protocol tests` |
| `UDP 9999 discovery` | Discovery | `state, doctor` | Yes | No | `Protocol tests` |
| `POST /app/handshake1` | KLAP | `state, setup, feature` | Yes | Yes | `Protocol tests` |
| `POST /app/handshake2` | KLAP | `state, setup, feature` | Yes | Yes | `Protocol tests` |
| `POST /app/request` | KLAP | `state, setup, feature` | Yes | Yes | `Protocol tests` |
| `POST /app` | AES | `state, on, off, feature` | Yes | No | `IoTHttpApi.handShake, login, securePassThrough` |
| `POST /app` | Robot HTTPS | Needs a robot connection | No | No | `RobotHttpsApi.login, postSingle, postMultiple` |
| `POST / · secureLogin` | TPAP | `state, setup, feature` | Yes | Yes | `TpapAccessApi.secureLogin (pake_register and pake_share)` |
| `POST /stok={token}/ds` | TPAP | `state, setup, feature` | Yes | Yes | `Protocol tests` |

## SMART methods

| Method or endpoint | API | Command | Fake tested | Proven live | Source example |
|---|---|---|---|---|---|
| `add_antitheft_rule` | SMART | `feature … away-add` | Yes | Yes | `Kasa CLI` |
| `add_child_device_list` | SMART | `feature … hub-child-add` | Yes | No | `smart/modules/childsetup.py` |
| `add_countdown_rule` | SMART | `feature … countdown-add` | Yes | Yes | `Kasa CLI` |
| `add_schedule_rule` | SMART | `feature … schedule-add` | Yes | Yes | `Kasa CLI` |
| `begin_scanning_child_device` | SMART | `feature … hub-child-scan-start` | Yes | No | `smart/modules/childsetup.py` |
| `component_nego` | SMART | `feature … capabilities` | Yes | Yes | `smart/D100C(US)_1.0_1.1.3.json` |
| `control_child` | SMART | `feature … fan-speed-set` | Yes | No | `Kasa CLI` |
| `device_reboot` | SMART | `feature … reboot` | Yes | No | `smart/smartdevice.py` |
| `device_reset` | SMART | `feature … factory-reset` | Yes | No | `smart/smartdevice.py` |
| `edit_antitheft_rule` | SMART | `feature … away-edit` | Yes | Yes | `Kasa CLI` |
| `edit_countdown_rule` | SMART | `feature … countdown-edit` | Yes | Yes | `Kasa CLI` |
| `edit_dynamic_light_effect_rule` | SMART | `feature … light-effect-rule-set` | Yes | No | `smart/modules/lighteffect.py` |
| `edit_preset_rules` | SMART | `feature … color-preset-set` | Yes | No | `smart/modules/lightpreset.py` |
| `edit_schedule_rule` | SMART | `feature … schedule-edit` | Yes | Yes | `Kasa CLI` |
| `fw_download` | SMART | `feature … firmware-update` | Yes | No | `smart/modules/firmware.py` |
| `getAreaUnit` | SMART | `feature … vacuum-area-unit` | Yes | No | `smart/modules/clean.py` |
| `getAutoChangeMap` | SMART | `feature … vacuum-map-switching` | Yes | No | `smart/RV20 Max Plus(EU)_1.0_1.0.7.json` |
| `getAutoDustCollection` | SMART | `feature … vacuum-auto-empty` | Yes | No | `smart/modules/dustbin.py` |
| `getBatteryInfo` | SMART | `feature … vacuum-battery` | Yes | No | `smart/modules/clean.py` |
| `getCarpetClean` | SMART | `feature … vacuum-carpet` | Yes | No | `smart/modules/clean.py` |
| `getChildLockInfo` | SMART | `feature … vacuum-lock` | Yes | No | `smart/modules/childlock.py` |
| `getCleanAttr` | SMART | `feature … vacuum-clean-settings` | Yes | No | `smart/modules/clean.py` |
| `getCleanInfo` | SMART | `feature … vacuum-clean-progress` | Yes | No | `smart/modules/clean.py` |
| `getCleanRecords` | SMART | `feature … vacuum-clean-records` | Yes | No | `smart/modules/cleanrecords.py` |
| `getCleanStatus` | SMART | `feature … vacuum-clean-status` | Yes | No | `smart/modules/clean.py` |
| `getConsumablesInfo` | SMART | `feature … vacuum-supplies` | Yes | No | `smart/modules/consumables.py` |
| `getCurrentVoiceLanguage` | SMART | `feature … vacuum-voice` | Yes | No | `smart/RV20 Max Plus(EU)_1.0_1.0.7.json` |
| `getDoNotDisturb` | SMART | `feature … vacuum-quiet-hours` | Yes | No | `smart/RV20 Max Plus(EU)_1.0_1.0.7.json` |
| `getDustCollectionInfo` | SMART | `feature … vacuum-bin` | Yes | No | `smart/modules/dustbin.py` |
| `getMapData` | SMART | `feature … vacuum-map-rooms` | Yes | No | `smart/modules/clean.py` |
| `getMapInfo` | SMART | `feature … vacuum-maps` | Yes | No | `smart/modules/clean.py` |
| `getMopState` | SMART | `feature … vacuum-mop` | Yes | No | `smart/modules/mop.py` |
| `getVacStatus` | SMART | `feature … vacuum-status` | Yes | No | `smart/modules/clean.py` |
| `getVolume` | SMART | `feature … vacuum-volume` | Yes | No | `smart/modules/speaker.py` |
| `get_alarm_configure` | SMART | `feature … alarm-settings` | Yes | No | `smart/modules/alarm.py` |
| `get_antitheft_rules` | SMART | `feature … away-list` | Yes | Yes | `smart/EP25(US)_2.6_1.0.1.json` |
| `get_auto_light_info` | SMART | `feature … auto-light` | Yes | No | `smart/L530B(EU)_3.0_1.1.9.json` |
| `get_auto_off_config` | SMART | `feature … auto-off` | Yes | Yes | `smart/modules/autooff.py` |
| `get_auto_update_info` | SMART | `feature … firmware-auto` | Yes | Yes | `smart/modules/firmware.py` |
| `get_battery_detect_info` | SMART | `feature … battery-low` | Yes | No | `smart/modules/batterysensor.py` |
| `get_calibrate_brightness` | SMART | `feature … dimmer-calibration` | Yes | Yes | `Kasa CLI` |
| `get_charging_protect` | SMART | `feature … charge-guard` | Yes | Yes | `Kasa CLI` |
| `get_child_device_component_list` | SMART | `feature … child-components` | Yes | No | `smart/EP40M(US)_1.0_1.1.0.json` |
| `get_child_device_list` | SMART | `feature … outlets` | Yes | No | `smart/modules/childdevice.py` |
| `get_child_protection` | SMART | `feature … child-protection` | Yes | No | `smart/modules/childprotection.py` |
| `get_comfort_humidity_config` | SMART | `feature … humidity-comfort` | Yes | No | `smart/modules/humiditysensor.py` |
| `get_comfort_temp_config` | SMART | `feature … temperature-comfort` | Yes | No | `smart/modules/temperaturesensor.py` |
| `get_commissioned_status` | SMART | `feature … matter-status` | Yes | No | `Kasa CLI` |
| `get_connect_cloud_state` | SMART | `feature … cloud-link` | Yes | Yes | `smart/modules/cloud.py` |
| `get_countdown_rules` | SMART | `feature … countdown-list` | Yes | Yes | `smart/EP25(US)_2.6_1.0.1.json` |
| `get_current_power` | SMART | `feature … watts` | Yes | Yes | `smart/modules/energy.py` |
| `get_device_info` | SMART | `state, doctor, feature … output` | Yes | Yes | `smart/modules/devicemodule.py` |
| `get_device_load_info` | SMART | `feature … device-load` | Yes | No | `smart/H100(AU)_1.0_1.5.23.json` |
| `get_device_segment` | SMART | `feature … strip-segments` | Yes | No | `smart/modules/lightstripsegment.py` |
| `get_device_time` | SMART | `feature … time` | Yes | Yes | `smart/modules/time.py` |
| `get_device_usage` | SMART | `feature … usage` | Yes | Yes | `smart/D100C(US)_1.0_1.1.3.json` |
| `get_double_click_info` | SMART | `feature … double-click` | Yes | No | `smart/child/S200B(EU)_1.0_1.11.0.json` |
| `get_dynamic_light_effect_rules` | SMART | `feature … light-effect-rules` | Yes | No | `smart/modules/lighteffect.py` |
| `get_electricity_price_config` | SMART | `feature … energy-rates` | Yes | Yes | `smart/EP25(US)_2.6_1.0.1.json` |
| `get_emeter_data` | SMART | `feature … meter` | Yes | Yes | `smart/modules/energy.py` |
| `get_emeter_vgain_igain` | SMART | `feature … meter-calibration` | Yes | Yes | `smart/EP25(US)_2.6_1.0.3.json` |
| `get_energy_data` | SMART | `feature … energy-history` | Yes | Yes | `Kasa CLI` |
| `get_energy_usage` | SMART | `feature … energy` | Yes | Yes | `smart/modules/energy.py` |
| `get_frost_protection` | SMART | `feature … frost-protection` | Yes | No | `smart/modules/frostprotection.py` |
| `get_fw_download_state` | SMART | `feature … firmware-progress` | Yes | Yes | `smart/modules/firmware.py` |
| `get_homekit_info` | SMART | `pair, feature … homekit-availability` | Yes | Yes | `smart/modules/homekit.py` |
| `get_inherit_info` | SMART | `feature … inheritance-status` | Yes | Yes | `smart/KH100(UK)_1.0_1.7.5.json` |
| `get_latest_fw` | SMART | `feature … firmware` | Yes | Yes | `smart/modules/firmware.py` |
| `get_led_info` | SMART | `feature … led` | Yes | Yes | `smart/modules/led.py` |
| `get_lighting_effect` | SMART | `feature … strip-light-effect` | Yes | No | `smart/L900-10(EU)_1.0_1.0.17.json` |
| `get_matter_setup_info` | SMART | `pair, feature … matter-availability` | Yes | Yes | `smart/modules/matter.py` |
| `get_max_power` | SMART | `feature … max-power` | Yes | Yes | `smart/modules/powerprotection.py` |
| `get_next_event` | SMART | `feature … next-event` | Yes | Yes | `smart/EP25(US)_2.6_1.0.1.json` |
| `get_on_off_gradually_info` | SMART | `feature … fade` | Yes | Yes | `smart/modules/lighttransition.py` |
| `get_power_data` | SMART | `feature … power-history` | Yes | Yes | `Kasa CLI` |
| `get_preset_rules` | SMART | `feature … presets` | Yes | Yes | `smart/modules/lightpreset.py` |
| `get_protection_power` | SMART | `feature … power-protection` | Yes | Yes | `smart/modules/powerprotection.py` |
| `get_report_mode` | SMART | `feature … sensor-report-mode` | Yes | No | `smart/modules/reportmode.py` |
| `get_sc_schedule_info` | SMART | `feature … thermostat-schedule` | Yes | No | `smart/child/KE100(EU)_1.0_2.6.0.json` |
| `get_sc_schedule_rules` | SMART | `feature … thermostat-schedule-rules` | Yes | No | `smart/child/KE100(EU)_1.0_2.6.0.json` |
| `get_scan_child_device_list` | SMART | `feature … hub-child-scan-results` | Yes | No | `smart/modules/childsetup.py` |
| `get_schedule_rules` | SMART | `feature … schedule-list` | Yes | Yes | `smart/EP25(US)_2.6_1.0.1.json` |
| `get_segment_effect_rule` | SMART | `feature … strip-segment-effect` | Yes | No | `smart/L430C(EU)_1.0_1.0.4.json` |
| `get_support_alarm_type_list` | SMART | `feature … alarm-tones` | Yes | No | `smart/modules/alarm.py` |
| `get_support_child_device_category` | SMART | `feature … hub-child-categories` | Yes | No | `smart/modules/childsetup.py` |
| `get_temp_humidity_records` | SMART | `feature … temperature-humidity-records` | Yes | No | `smart/child/KE110(EU)_1.0_1.4.0.json` |
| `get_temperature_correction` | SMART | `feature … temperature-correction` | Yes | No | `smart/child/KE100(EU)_1.0_2.6.0.json` |
| `get_temperature_records` | SMART | `feature … temperature-records` | Yes | No | `smart/modules/temperaturerecords.py` |
| `get_trigger_logs` | SMART | `feature … trigger-logs` | Yes | No | `smart/modules/triggerlogs.py` |
| `get_wireless_scan_info` | SMART | `feature … wifi-scan` | Yes | Yes | `smart/D100C(US)_1.0_1.1.3.json` |
| `playSelectAudio` | SMART | `feature … vacuum-locate` | Yes | No | `smart/modules/speaker.py` |
| `play_alarm` | SMART | `feature … alarm-play` | Yes | No | `smart/modules/alarm.py` |
| `qs_component_nego` | SMART | `scan --capabilities` | Yes | No | `smart/D100C(US)_1.0_1.1.3.json` |
| `remove_antitheft_rules` | SMART | `feature … away-delete` | Yes | Yes | `Kasa CLI` |
| `remove_child_device_list` | SMART | `feature … hub-child-remove` | Yes | No | `smart/modules/childsetup.py` |
| `remove_countdown_rules` | SMART | `feature … countdown-delete` | Yes | Yes | `Kasa CLI` |
| `remove_schedule_rules` | SMART | `feature … schedule-delete` | Yes | Yes | `Kasa CLI` |
| `resetConsumablesTime` | SMART | `feature … vacuum-supply-reset` | Yes | No | `smart/modules/consumables.py` |
| `setCarpetClean` | SMART | `feature … vacuum-carpet-set` | Yes | No | `smart/modules/clean.py` |
| `setChildLockInfo` | SMART | `feature … vacuum-lock-set` | Yes | No | `smart/modules/childlock.py` |
| `setCleanAttr` | SMART | `feature … vacuum-water-set` | Yes | No | `smart/modules/clean.py` |
| `setDustCollectionInfo` | SMART | `feature … vacuum-bin-set` | Yes | No | `smart/modules/dustbin.py` |
| `setRobotPause` | SMART | `feature … vacuum-pause` | Yes | No | `smart/modules/clean.py` |
| `setSwitchCharge` | SMART | `feature … vacuum-dock` | Yes | No | `smart/modules/clean.py` |
| `setSwitchClean` | SMART | `feature … vacuum-clean` | Yes | No | `smart/modules/clean.py` |
| `setSwitchDustCollection` | SMART | `feature … vacuum-empty` | Yes | No | `smart/modules/dustbin.py` |
| `setVolume` | SMART | `feature … vacuum-volume-set` | Yes | No | `smart/modules/speaker.py` |
| `set_alarm_configure` | SMART | `feature … alarm-settings-set` | Yes | No | `smart/modules/alarm.py` |
| `set_auto_off_config` | SMART | `feature … auto-off-set` | Yes | Yes | `smart/modules/autooff.py` |
| `set_auto_update_info` | SMART | `feature … firmware-auto-set` | Yes | No | `smart/modules/firmware.py` |
| `set_calibrate_brightness` | SMART | `feature … dimmer-calibrate` | Yes | No | `Kasa CLI` |
| `set_charging_protect` | SMART | `feature … charge-guard-set` | Yes | No | `Kasa CLI` |
| `set_child_protection` | SMART | `feature … child-protection-set` | Yes | No | `smart/modules/childprotection.py` |
| `set_device_info` | SMART | `on, off, feature … output-set` | Yes | Yes | `smart/modules/brightness.py` |
| `set_device_segment` | SMART | `feature … strip-segments-set` | Yes | No | `smart/modules/lightstripsegment.py` |
| `set_device_time` | SMART | `feature … time-set` | Yes | No | `smart/modules/time.py` |
| `set_dynamic_light_effect_rule_enable` | SMART | `feature … light-effect-enable` | Yes | No | `smart/modules/lighteffect.py` |
| `set_electricity_price_config` | SMART | `feature … energy-rates-set` | Yes | No | `Kasa CLI` |
| `set_led_info` | SMART | `feature … led-set` | Yes | Yes | `smart/modules/led.py` |
| `set_lighting_effect` | SMART | `feature … smart-strip-effect-set` | Yes | No | `smart/modules/lightstripeffect.py` |
| `set_on_off_gradually_info` | SMART | `feature … fade-set` | Yes | No | `smart/modules/lighttransition.py` |
| `set_preset_rules` | SMART | `feature … presets-set` | Yes | No | `smart/modules/lightpreset.py` |
| `set_protection_power` | SMART | `feature … power-protection-set` | Yes | No | `smart/modules/powerprotection.py` |
| `set_qs_info` | SMART | `setup, wifi-move` | Yes | Yes | `smart/smartdevice.py` |
| `set_temperature_unit` | SMART | `feature … temperature-unit-set` | Yes | No | `smart/modules/temperaturesensor.py` |
| `start_commission` | SMART | `pair … --open-window` | Yes | No | `Kasa CLI` |
| `stop_alarm` | SMART | `feature … alarm-stop` | Yes | No | `smart/modules/alarm.py` |
| `test_dimmer_calibration` | SMART | `feature … dimmer-calibration-test` | Yes | No | `Kasa CLI` |

## Legacy IOT modules and methods

| Method or endpoint | API | Command | Fake tested | Proven live | Source example |
|---|---|---|---|---|---|
| `TCP 9999 XOR payload` | IOT | `state, feature` | Yes | No | `Protocol tests` |
| `anti_theft.add_rule` | IOT | `feature … legacy-away-add` | Yes | No | `Kasa CLI` |
| `anti_theft.delete_all_rules` | IOT | `feature … legacy-away-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `anti_theft.delete_rule` | IOT | `feature … legacy-away-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `anti_theft.edit_rule` | IOT | `feature … legacy-away-edit` | Yes | No | `Kasa CLI` |
| `anti_theft.get_next_action` | IOT | `feature … legacy-away-next` | Yes | No | `iot/modules/rulemodule.py` |
| `anti_theft.get_rules` | IOT | `feature … legacy-away-list` | Yes | No | `iot/modules/rulemodule.py` |
| `anti_theft.set_overall_enable` | IOT | `feature … legacy-away-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `cnCloud.bind` | IOT | `feature … legacy-cloud-bind` | Yes | No | `iot/modules/cloud.py` |
| `cnCloud.get_info` | IOT | `feature … legacy-cloud-link` | Yes | No | `iot/modules/cloud.py` |
| `cnCloud.get_intl_fw_list` | IOT | `feature … legacy-cloud-firmware` | Yes | No | `iot/modules/cloud.py` |
| `cnCloud.set_server_url` | IOT | `feature … legacy-cloud-server-set` | Yes | No | `iot/modules/cloud.py` |
| `cnCloud.unbind` | IOT | `feature … legacy-cloud-unbind` | Yes | No | `iot/modules/cloud.py` |
| `count_down.add_rule` | IOT | `feature … legacy-countdown-add` | Yes | No | `Kasa CLI` |
| `count_down.delete_all_rules` | IOT | `feature … legacy-plug-countdown-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `count_down.delete_rule` | IOT | `feature … legacy-countdown-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `count_down.edit_rule` | IOT | `feature … legacy-countdown-edit` | Yes | No | `Kasa CLI` |
| `count_down.get_next_action` | IOT | `feature … legacy-plug-countdown-next` | Yes | No | `iot/modules/rulemodule.py` |
| `count_down.get_rules` | IOT | `feature … legacy-countdown-list` | Yes | No | `iot/modules/rulemodule.py` |
| `count_down.set_overall_enable` | IOT | `feature … legacy-plug-countdown-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `countdown.delete_all_rules` | IOT | `feature … legacy-bulb-countdown-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `countdown.delete_rule` | IOT | `feature … legacy-bulb-countdown-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `countdown.get_next_action` | IOT | `feature … legacy-bulb-countdown-next` | Yes | No | `iot/modules/rulemodule.py` |
| `countdown.get_rules` | IOT | `feature … legacy-bulb-countdown-list` | Yes | No | `iot/modules/rulemodule.py` |
| `countdown.set_overall_enable` | IOT | `feature … legacy-bulb-countdown-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `emeter.erase_emeter_stat` | IOT | `feature … legacy-meter-clear` | Yes | No | `iot/modules/emeter.py` |
| `emeter.get_daystat` | IOT | `feature … legacy-meter-days` | Yes | No | `Kasa CLI` |
| `emeter.get_monthstat` | IOT | `feature … legacy-meter-months` | Yes | No | `Kasa CLI` |
| `emeter.get_realtime` | IOT | `feature … legacy-meter` | Yes | No | `iot/modules/emeter.py` |
| `netif.get_scaninfo` | IOT | `wifi-networks` | Yes | No | `iot/iotdevice.py` |
| `netif.set_stainfo` | IOT | `wifi-move` | Yes | No | `iot/iotdevice.py` |
| `schedule.add_rule` | IOT | `feature … legacy-schedule-add` | Yes | No | `Kasa CLI` |
| `schedule.delete_all_rules` | IOT | `feature … legacy-schedule-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `schedule.delete_rule` | IOT | `feature … legacy-schedule-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `schedule.edit_rule` | IOT | `feature … legacy-schedule-edit` | Yes | No | `Kasa CLI` |
| `schedule.erase_runtime_stat` | IOT | `feature … legacy-usage-clear` | Yes | No | `iot/modules/usage.py` |
| `schedule.get_daystat` | IOT | `feature … legacy-usage-days` | Yes | No | `iot/modules/usage.py` |
| `schedule.get_monthstat` | IOT | `feature … legacy-usage-months` | Yes | No | `iot/modules/usage.py` |
| `schedule.get_next_action` | IOT | `feature … legacy-schedule-next` | Yes | No | `iot/modules/rulemodule.py` |
| `schedule.get_realtime` | IOT | Needs a successful legacy reply | No | No | `iot/modules/usage.py` |
| `schedule.get_rules` | IOT | `feature … legacy-schedule-list` | Yes | No | `iot/modules/rulemodule.py` |
| `schedule.set_overall_enable` | IOT | `feature … legacy-schedule-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.LAS.get_adc_value` | IOT | `feature … legacy-ambient-raw` | Yes | No | `iot/ES20M(US)_1.0_1.0.11.json` |
| `smartlife.iot.LAS.get_config` | IOT | `feature … legacy-ambient-config` | Yes | No | `iot/modules/ambientlight.py` |
| `smartlife.iot.LAS.get_current_brt` | IOT | `feature … legacy-ambient` | Yes | No | `iot/modules/ambientlight.py` |
| `smartlife.iot.LAS.get_dark_status` | IOT | `feature … legacy-ambient-dark` | Yes | No | `iot/ES20M(US)_1.0_1.0.11.json` |
| `smartlife.iot.LAS.set_brt_level` | IOT | `feature … legacy-ambient-limit` | Yes | No | `iot/modules/ambientlight.py` |
| `smartlife.iot.LAS.set_enable` | IOT | `feature … legacy-ambient-enable` | Yes | No | `iot/modules/ambientlight.py` |
| `smartlife.iot.PIR.get_adc_value` | IOT | `feature … legacy-motion-raw` | Yes | No | `iot/modules/motion.py` |
| `smartlife.iot.PIR.get_config` | IOT | `feature … legacy-motion-config` | Yes | No | `iot/modules/motion.py` |
| `smartlife.iot.PIR.set_cold_time` | IOT | `feature … legacy-motion-timeout` | Yes | No | `iot/modules/motion.py` |
| `smartlife.iot.PIR.set_enable` | IOT | `feature … legacy-motion-enable` | Yes | No | `iot/modules/motion.py` |
| `smartlife.iot.PIR.set_trigger_sens` | IOT | `feature … legacy-motion-range` | Yes | No | `iot/modules/motion.py` |
| `smartlife.iot.common.anti_theft.delete_all_rules` | IOT | `feature … legacy-bulb-away-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.anti_theft.delete_rule` | IOT | `feature … legacy-bulb-away-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.anti_theft.get_next_action` | IOT | `feature … legacy-bulb-away-next` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.anti_theft.get_rules` | IOT | `feature … legacy-bulb-away-list` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.anti_theft.set_overall_enable` | IOT | `feature … legacy-bulb-away-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.cloud.bind` | IOT | `feature … legacy-bulb-cloud-bind` | Yes | No | `iot/modules/cloud.py` |
| `smartlife.iot.common.cloud.get_info` | IOT | `feature … legacy-bulb-cloud-link` | Yes | No | `iot/modules/cloud.py` |
| `smartlife.iot.common.cloud.get_intl_fw_list` | IOT | `feature … legacy-bulb-cloud-firmware` | Yes | No | `iot/modules/cloud.py` |
| `smartlife.iot.common.cloud.set_server_url` | IOT | `feature … legacy-bulb-cloud-server-set` | Yes | No | `iot/modules/cloud.py` |
| `smartlife.iot.common.cloud.unbind` | IOT | `feature … legacy-bulb-cloud-unbind` | Yes | No | `iot/modules/cloud.py` |
| `smartlife.iot.common.emeter.erase_emeter_stat` | IOT | `feature … legacy-bulb-meter-clear` | Yes | No | `iot/modules/emeter.py` |
| `smartlife.iot.common.emeter.get_daystat` | IOT | `feature … legacy-bulb-meter-days` | Yes | No | `Kasa CLI` |
| `smartlife.iot.common.emeter.get_monthstat` | IOT | `feature … legacy-bulb-meter-months` | Yes | No | `Kasa CLI` |
| `smartlife.iot.common.emeter.get_realtime` | IOT | `feature … legacy-bulb-meter` | Yes | No | `iot/modules/emeter.py` |
| `smartlife.iot.common.schedule.delete_all_rules` | IOT | `feature … legacy-bulb-schedule-clear` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.schedule.delete_rule` | IOT | `feature … legacy-bulb-schedule-delete` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.schedule.erase_runtime_stat` | IOT | `feature … legacy-bulb-usage-clear` | Yes | No | `iot/modules/usage.py` |
| `smartlife.iot.common.schedule.get_daystat` | IOT | `feature … legacy-bulb-usage-days` | Yes | No | `iot/modules/usage.py` |
| `smartlife.iot.common.schedule.get_monthstat` | IOT | `feature … legacy-bulb-usage-months` | Yes | No | `iot/modules/usage.py` |
| `smartlife.iot.common.schedule.get_next_action` | IOT | `feature … legacy-bulb-schedule-next` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.schedule.get_realtime` | IOT | Needs a successful legacy reply | No | No | `iot/modules/usage.py` |
| `smartlife.iot.common.schedule.get_rules` | IOT | `feature … legacy-bulb-schedule-list` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.schedule.set_overall_enable` | IOT | `feature … legacy-bulb-schedule-enable` | Yes | No | `iot/modules/rulemodule.py` |
| `smartlife.iot.common.softaponboarding.get_scaninfo` | IOT | `wifi-networks` | Yes | No | `iot/iotdevice.py` |
| `smartlife.iot.common.softaponboarding.set_stainfo` | IOT | `wifi-move` | Yes | No | `iot/iotdevice.py` |
| `smartlife.iot.common.system.set_dev_alias` | IOT | `feature … legacy-bulb-rename` | Yes | No | `iot/iotbulb.py` |
| `smartlife.iot.common.timesetting.get_time` | IOT | `feature … legacy-bulb-time` | Yes | No | `iot/modules/time.py` |
| `smartlife.iot.common.timesetting.get_timezone` | IOT | `feature … legacy-bulb-zone` | Yes | No | `iot/modules/time.py` |
| `smartlife.iot.common.timesetting.set_time` | IOT | `feature … legacy-bulb-time-set` | Yes | No | `iot/modules/time.py` |
| `smartlife.iot.common.timesetting.set_timezone` | IOT | `feature … legacy-bulb-zone-set` | Yes | No | `iot/modules/time.py` |
| `smartlife.iot.dimmer.calibrate_brightness` | IOT | `feature … legacy-minimum-brightness` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.get_default_behavior` | IOT | `feature … legacy-dimmer-startup` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.get_dimmer_parameters` | IOT | `feature … legacy-dimmer-config` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.set_brightness` | IOT | `feature … brightness-set` | Yes | No | `iot/iotdimmer.py` |
| `smartlife.iot.dimmer.set_button_ramp_rate` | IOT | `feature … legacy-ramp-rate` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.set_dimmer_transition` | IOT | `feature … legacy-dim-transition` | Yes | No | `iot/iotdimmer.py` |
| `smartlife.iot.dimmer.set_fade_off_time` | IOT | `feature … legacy-fade-off` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.set_fade_on_time` | IOT | `feature … legacy-fade-on` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.set_gentle_off_time` | IOT | `feature … legacy-gentle-off` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.dimmer.set_gentle_on_time` | IOT | `feature … legacy-gentle-on` | Yes | No | `iot/modules/dimmer.py` |
| `smartlife.iot.lightStrip.get_default_behavior` | IOT | `feature … legacy-strip-startup` | Yes | No | `iot/KL400L10(US)_1.0_1.0.10.json` |
| `smartlife.iot.lightStrip.get_light_details` | IOT | `feature … legacy-strip-specs` | Yes | No | `iot/KL400L10(US)_1.0_1.0.10.json` |
| `smartlife.iot.lightStrip.get_light_state` | IOT | `feature … legacy-strip-light-state` | Yes | No | `iot/KL400L10(US)_1.0_1.0.10.json` |
| `smartlife.iot.lightStrip.set_default_behavior` | IOT | `feature … legacy-strip-startup-set` | Yes | No | `iot/iotbulb.py` |
| `smartlife.iot.lightStrip.set_light_state` | IOT | `feature … temperature-set` | Yes | No | `iot/iotbulb.py` |
| `smartlife.iot.lightStrip.set_preferred_state` | IOT | `feature … legacy-strip-preset-set` | Yes | No | `iot/modules/lightpreset.py` |
| `smartlife.iot.lighting_effect.set_lighting_effect` | IOT | `feature … strip-aurora-set` | Yes | No | `iot/modules/lighteffect.py` |
| `smartlife.iot.smartbulb.lightingservice.get_default_behavior` | IOT | `feature … legacy-bulb-startup` | Yes | No | `iot/KL110B(UN)_1.0_1.8.11.json` |
| `smartlife.iot.smartbulb.lightingservice.get_light_details` | IOT | `feature … legacy-bulb-specs` | Yes | No | `iot/KL110B(UN)_1.0_1.8.11.json` |
| `smartlife.iot.smartbulb.lightingservice.get_light_state` | IOT | `feature … legacy-bulb-light-state` | Yes | No | `iot/KL110(US)_1.0_1.8.11.json` |
| `smartlife.iot.smartbulb.lightingservice.set_default_behavior` | IOT | `feature … legacy-bulb-startup-set` | Yes | No | `iot/iotbulb.py` |
| `smartlife.iot.smartbulb.lightingservice.set_preferred_state` | IOT | `feature … legacy-bulb-preset-set` | Yes | No | `iot/modules/lightpreset.py` |
| `smartlife.iot.smartbulb.lightingservice.transition_light_state` | IOT | `feature … temperature-set` | Yes | No | `iot/iotbulb.py` |
| `system.get_sysinfo` | IOT | `state, doctor, feature … output` | Yes | No | `iot/EP10(US)_1.0_1.0.2.json` |
| `system.reboot` | IOT | `feature … reboot` | Yes | No | `iot/iotdevice.py` |
| `system.reset` | IOT | `feature … factory-reset` | Yes | No | `iot/iotdevice.py` |
| `system.set_dev_alias` | IOT | `feature … rename-local` | Yes | No | `iot/iotdevice.py` |
| `system.set_led_off` | IOT | `feature … led-set` | Yes | No | `iot/modules/led.py` |
| `system.set_mac_addr` | IOT | `feature … legacy-mac-set` | Yes | No | `iot/iotdevice.py` |
| `system.set_relay_state` | IOT | `on, off, feature … output-set` | Yes | No | `iot/iotplug.py` |
| `time.get_time` | IOT | `feature … legacy-time` | Yes | No | `iot/modules/time.py` |
| `time.get_timezone` | IOT | `feature … legacy-zone` | Yes | No | `iot/modules/time.py` |
| `time.set_time` | IOT | `feature … legacy-time-set` | Yes | No | `iot/modules/time.py` |
| `time.set_timezone` | IOT | `feature … legacy-time-zone-set` | Yes | No | `iot/modules/time.py` |

## Cloud operations

| Method or endpoint | API | Command | Fake tested | Proven live | Source example |
|---|---|---|---|---|---|
| `DELETE /v1/device/packages` | Cloud | `app-call run "DELETE /v1/device/packages"` | Yes | No | `CloudVideoApiV2.deleteDeviceProductList` |
| `DELETE /v1/families/{familyId}` | Cloud | `app-write home-delete` | Yes | No | `FamilyApi.deleteFamily` |
| `DELETE /v1/families/{familyId}/rooms/{roomId}` | Cloud | `rooms delete` | Yes | Yes | `FamilyApi.deleteRoom` |
| `DELETE /v1/geofencing/place` | Cloud | `app-call run "DELETE /v1/geofencing/place"` | Yes | No | `GeofencingApi.deletePlate` |
| `DELETE /v1/geofencing/status/{terminalId}` | Cloud | `app-call run "DELETE /v1/geofencing/status/{terminalId}"` | Yes | No | `GeofencingApi.disableGeofencingStatus` |
| `DELETE /v1/lighting-effect/customized-effect` | Cloud | `app-call run "DELETE /v1/lighting-effect/customized-effect"` | Yes | No | `ThingApi.deleteCustomizedEffect` |
| `DELETE /v1/public/auth/unlink/{actionType}` | Cloud | `app-call run "DELETE /v1/public/auth/unlink/{actionType}"` | Yes | No | `GoogleSmartHomeApi.unbindGoogleAssistant` |
| `DELETE /v1/public/auth/{skillCode}` | Cloud | `app-call run "DELETE /v1/public/auth/{skillCode}"` | Yes | No | `AlexaLinkApi.unbindAlexaAccount` |
| `DELETE /v1/smarts/logs` | Cloud | `app-write automation-logs-clear` | Yes | No | `SmartApi.deleteSmartLog` |
| `DELETE /v1/smarts/{smartId}` | Cloud | `automations delete, scenes delete` | Yes | Yes | `SmartApi.deleteSmart` |
| `DELETE /v1/summary` | Cloud | `app-call run "DELETE /v1/summary"` | Yes | No | `DailySummaryApi.deleteSummary` |
| `DELETE /v1/things/user-role` | Cloud | `sharing leave`, `app-call run "DELETE /v1/things/user-role"` | Yes | No | `ShareApi.deleteSharedDevice` |
| `DELETE /v1/things/{thingName}/events` | Cloud | `app-write thing-events-clear` | Yes | No | `ThingApi.removeAllThingEventLogs` |
| `DELETE /v1/things/{thingName}/fullView` | Cloud | `app-call run "DELETE /v1/things/{thingName}/fullView"` | Yes | No | `ThingApi.deletePanoramaView` |
| `DELETE /v1/things/{thingName}/users` | Cloud | `sharing revoke` | Yes | No | `ShareApi.deleteDeviceUsers` |
| `DELETE /v1/videos` | Cloud | `app-call run "DELETE /v1/videos"` | Yes | No | `CloudVideoApiV2.deleteCloudVideos` |
| `DELETE /v2/auth/acl` | Cloud | `app-call run "DELETE /v2/auth/acl"` | Yes | No | `AclAuthApi.cancelAclAuth` |
| `DELETE /v2/device/trial` | Cloud | `app-call run "DELETE /v2/device/trial"` | Yes | No | `CloudVideoApiV2.cancelTrial` |
| `DELETE /v2/groups` | Cloud | `groups delete` | Yes | Yes | `GroupApi.deleteGroups` |
| `DELETE /v2/groups/{groupId}/things` | Cloud | `groups remove` | Yes | No | `GroupApi.deleteThings` |
| `GET /app/v3/canary/user` | Cloud | `app-call run "GET /app/v3/canary/user"` | Yes | No | `IAMApi.getCanaryUser` |
| `GET /app/v3/jwt` | Cloud | `app-call run "GET /app/v3/jwt"` | Yes | No | `IAMApi.getTokenV3` |
| `GET /app/v3/materials` | Cloud | `app-call run "GET /app/v3/materials"` | Yes | No | `IAMApi.getMaterials` |
| `GET /app/v3/message/entrance` | Cloud | Declaration only | No | No | `IAMApi.getDiscoverEntrance` |
| `GET /v1/account/common-config` | Cloud | `app-call run "GET /v1/account/common-config"` | Yes | No | `AccountApi.getAccountCommonConfig` |
| `GET /v1/ai/setting` | Cloud | Declaration only | No | No | `AIAssistantApi.getAISettings` |
| `GET /v1/canary/terminal-user` | Cloud | `app-call run "GET /v1/canary/terminal-user"` | Yes | No | `IAMApi.getCanaryUser` |
| `GET /v1/families` | Cloud | `rooms list, groups create` | Yes | Yes | `FamilyApi.getFamilyList` |
| `GET /v1/families/{familyId}/category-order` | Cloud | `app-read category-order` | Yes | Yes | `FamilyApi.getFamilyCategoryOrder` |
| `GET /v1/families/{familyId}/common-order` | Cloud | `app-read common-order` | Yes | Yes | `FamilyApi.getFamilyCommonOrder` |
| `GET /v1/families/{familyId}/rooms` | Cloud | `app-read room-list` | Yes | Yes | `FamilyApi.getRoomList` |
| `GET /v1/families/{familyId}/thing-order` | Cloud | `app-read room-order` | Yes | Yes | `FamilyApi.getFamilyRoomThingOrder` |
| `GET /v1/geofencing/place` | Cloud | `app-call run "GET /v1/geofencing/place"` | Yes | Yes | `GeofencingApi.getPlaceList` |
| `GET /v1/geofencing/status/{terminalId}` | Cloud | `app-call run "GET /v1/geofencing/status/{terminalId}"` | Yes | Yes | `GeofencingApi.getGeofencingStatus` |
| `GET /v1/lighting-effect/customized-effect` | Cloud | `app-call run "GET /v1/lighting-effect/customized-effect"` | Yes | Yes | `ThingApi.retrieveCustomizedEffects` |
| `GET /v1/lighting-effect/predefined-effect` | Cloud | `app-call run "GET /v1/lighting-effect/predefined-effect"` | Yes | Yes | `ThingApi.retrievePredefinedEffects` |
| `GET /v1/lighting-effect/predefined-effect-template` | Cloud | `app-call run "GET /v1/lighting-effect/predefined-effect-template"` | Yes | Yes | `ThingApi.retrievePredefinedEffectTemplates` |
| `GET /v1/materials` | Cloud | Older messaging route needs a capture | No | No | `IAMApi.getMaterials` |
| `GET /v1/notificationSwitch/isNotificationEnable` | Cloud | Declaration only | No | No | `TapoCareNotificationApi.getNotificationEnable` |
| `GET /v1/orders/app` | Cloud | `app-call run "GET /v1/orders/app"` | Yes | No | `CloudVideoApiV2.getOrders` |
| `GET /v1/product/app` | Cloud | `app-call run "GET /v1/product/app"` | Yes | No | `BillingApi.getProductList` |
| `GET /v1/public/auth/{skillCode}` | Cloud | `app-call run "GET /v1/public/auth/{skillCode}"` | Yes | No | `TapoAlexaApi.getAppToAppLinkingStatus` |
| `GET /v1/regionCode/status` | Cloud | `app-call run "GET /v1/regionCode/status"` | Yes | Yes | `RegionCodeApi.getRegionCodeStatus` |
| `GET /v1/requests/{requestId}` | Cloud | `app-call run "GET /v1/requests/{requestId}"` | Yes | No | `AsyncApi.getAsyncRequestResult` |
| `GET /v1/server-info` | Cloud | `app-call run "GET /v1/server-info"` | Yes | Yes | `AuthApi.getServerInfo` |
| `GET /v1/service/country` | Cloud | `app-call run "GET /v1/service/country"` | Yes | No | `CloudVideoApi.getCareServiceCountryList` |
| `GET /v1/service/model` | Cloud | `app-call run "GET /v1/service/model"` | Yes | No | `CloudVideoApiV2.getCareServiceModelList` |
| `GET /v1/service/url/secondary` | Cloud | `app-call run "GET /v1/service/url/secondary"` | Yes | No | `CloudVideoApiV2.getTapoCareUrlSecondary` |
| `GET /v1/smarts` | Cloud | `automations list, scenes list` | Yes | Yes | `SmartApi.getSmartList` |
| `GET /v1/smarts/logs` | Cloud | `app-read automation-logs` | Yes | Yes | `SmartApi.getSmartLogList` |
| `GET /v1/smarts/templates` | Cloud | `app-read automation-templates` | Yes | Yes | `SmartApi.getSmartTemplateList` |
| `GET /v1/subscription/downgrade` | Cloud | `app-call run "GET /v1/subscription/downgrade"` | Yes | No | `CloudVideoApiV2.getDowngradeInfo` |
| `GET /v1/summary` | Cloud | `app-call run "GET /v1/summary"` | Yes | No | `DailySummaryApi.getSummary` |
| `GET /v1/summary/config` | Cloud | `app-call run "GET /v1/summary/config"` | Yes | No | `DailySummaryApi.getSummaryConfig` |
| `GET /v1/summary/global` | Cloud | `app-call run "GET /v1/summary/global"` | Yes | No | `DailySummaryApi.getSummaryCanaryEnable` |
| `GET /v1/summary/list` | Cloud | `app-call run "GET /v1/summary/list"` | Yes | No | `DailySummaryApi.getSummaryList` |
| `GET /v1/summary/metadata` | Cloud | `app-call run "GET /v1/summary/metadata"` | Yes | No | `DailySummaryApi.getSummaryClipInfo` |
| `GET /v1/summary/recent` | Cloud | `app-call run "GET /v1/summary/recent"` | Yes | No | `DailySummaryApi.getRecentSummaryList` |
| `GET /v1/summary/support` | Cloud | `app-call run "GET /v1/summary/support"` | Yes | No | `DailySummaryApi.checkSupportDailySummary` |
| `GET /v1/things/comfortLevel` | Cloud | `app-read comfort-level` | Yes | No | `ThingApi.getTempHumidityComfortLevel` |
| `GET /v1/things/models/{thingModelId}` | Cloud | `automations targets` | Yes | Yes | `ThingApi.getThingModel` |
| `GET /v1/things/shadows` | Cloud | `feature … output --via-cloud` | Yes | Yes | `ThingApi.getThingShadows` |
| `GET /v1/things/share` | Cloud | `sharing list` | Yes | Yes | `ShareApi.getShareDeviceByPage` |
| `GET /v1/things/{thingName}/components` | Cloud | `app-read thing-components` | Yes | No | `ThingApi.getThingComponent` |
| `GET /v1/things/{thingName}/details` | Cloud | `app-read thing-details` | Yes | Yes | `ThingApi.getThingDetail` |
| `GET /v1/things/{thingName}/events` | Cloud | `app-read thing-events` | Yes | Yes | `ThingApi.getThingEventLogList` |
| `GET /v1/things/{thingName}/events/push-settings` | Cloud | `app-read thing-notifications` | Yes | Yes | `ThingApi.getMsgPushSettings` |
| `GET /v1/things/{thingName}/features/{featureType}` | Cloud | `app-call run "GET /v1/things/{thingName}/features/{featureType}"` | Yes | Yes | `ThingApi.getThingFeature` |
| `GET /v1/things/{thingName}/firmwares/latest` | Cloud | `firmware status` | Yes | Yes | `ThingApi.getThingFirmware` |
| `GET /v1/things/{thingName}/firmwares/process` | Cloud | `firmware progress` | Yes | Yes | `ThingApi.getFirmwareDownloadState` |
| `GET /v1/things/{thingName}/fullView` | Cloud | `app-call run "GET /v1/things/{thingName}/fullView"` | Yes | No | `ThingApi.getPanoramaView` |
| `GET /v1/things/{thingName}/history-data/runtime` | Cloud | `app-call run "GET /v1/things/{thingName}/history-data/runtime"` | Yes | No | `ThingApi.getTRVOverallReports` |
| `GET /v1/things/{thingName}/history-data/temp` | Cloud | `app-call run "GET /v1/things/{thingName}/history-data/temp"` | Yes | No | `ThingApi.getTRVDetailReports` |
| `GET /v1/things/{thingName}/history-data/{dataType}` | Cloud | `app-call run "GET /v1/things/{thingName}/history-data/{dataType}"` | Yes | No | `ThingApi.getHistoryData` |
| `GET /v1/things/{thingName}/next-events` | Cloud | `app-read thing-next-event` | Yes | No | `ThingApi.getNextEvent` |
| `GET /v1/things/{thingName}/onboarding/sub-things` | Cloud | `app-read thing-child-scan` | Yes | No | `ThingApi.getScanSubDeviceList` |
| `GET /v1/things/{thingName}/owner` | Cloud | `app-read thing-owner` | Yes | No | `ShareApi.getDeviceOwnerInfo` |
| `GET /v1/things/{thingName}/presets` | Cloud | `app-call run "GET /v1/things/{thingName}/presets"` | Yes | Yes | `ThingApi.getThingPresets` |
| `GET /v1/things/{thingName}/rt-info` | Cloud | `app-read thing-signal` | Yes | Yes | `ThingApi.getThingRealTimeInfo` |
| `GET /v1/things/{thingName}/rules?ruleType=awayMode` | Cloud | `app-read thing-away-rules` | Yes | Yes | `ThingApi.getAwayModeRuleList` |
| `GET /v1/things/{thingName}/rules?ruleType=dynamicLightEffect` | Cloud | `app-read thing-light-effect-rules` | Yes | No | `ThingApi.getLightEffectRuleList` |
| `GET /v1/things/{thingName}/rules?ruleType=guardMode` | Cloud | `app-read thing-guard-rules` | Yes | No | `ThingApi.getGuardModeRuleList` |
| `GET /v1/things/{thingName}/rules?ruleType=musicRhythmMode` | Cloud | `app-read thing-music-rules` | Yes | No | `ThingApi.getMusicRhythmModeConfigs` |
| `GET /v1/things/{thingName}/rules?ruleType=schedule` | Cloud | `schedules list` | Yes | Yes | `RobotThingApi.getScheduleRuleList` |
| `GET /v1/things/{thingName}/rules?ruleType=smartControlSchedule` | Cloud | `schedules smart-list` | Yes | No | `ThingApi.getSmartControlScheduleRuleList` |
| `GET /v1/things/{thingName}/rules?ruleType=timer` | Cloud | `app-read thing-timers` | Yes | Yes | `ThingApi.getTimerRuleList` |
| `GET /v1/things/{thingName}/settings` | Cloud | `app-read thing-settings` | Yes | Yes | `ThingApi.getThingSetting` |
| `GET /v1/things/{thingName}/support-info` | Cloud | `app-read thing-supported` | Yes | No | `ThingApi.getThingSupportInfo` |
| `GET /v1/things/{thingName}/usage` | Cloud | `app-read thing-usage` | Yes | No | `ThingApi.getThingUsage` |
| `GET /v1/things/{thingName}/users` | Cloud | `app-read thing-users` | Yes | No | `ShareApi.getDeviceUserInfo` |
| `GET /v1/videos` | Cloud | `app-call run "GET /v1/videos"` | Yes | No | `CloudVideoApi.getCloudVideos` |
| `GET /v1/videos/timestamps` | Cloud | `app-call run "GET /v1/videos/timestamps"` | Yes | No | `CloudVideoApiV2.getHasVideoDateList` |
| `GET /v1/voice-packages` | Cloud | `app-call run "GET /v1/voice-packages"` | Yes | Yes | `RobotThingApi.getRobotVoicePackages` |
| `GET /v1/voice-packages/signed-url` | Cloud | `app-call run "GET /v1/voice-packages/signed-url"` | Yes | Yes | `RobotThingApi.getRobotVoicePackagesSignedUrl` |
| `GET /v1/weeklyReport/dates` | Cloud | `app-call run "GET /v1/weeklyReport/dates"` | Yes | No | `WeeklyReportApi.getWeeklyReportDates` |
| `GET /v1/weeklyReport/isEnable` | Cloud | Declaration only | No | No | `WeeklyReportApi.getWeeklyReportEnable` |
| `GET /v2/auth/acl` | Cloud | `app-call run "GET /v2/auth/acl"` | Yes | No | `AclAuthApi.getAclAuthStatus` |
| `GET /v2/device/packages` | Cloud | `app-call run "GET /v2/device/packages"` | Yes | No | `CloudVideoApiV2.getCloudProduct` |
| `GET /v2/device/packages/byAccount` | Cloud | `app-call run "GET /v2/device/packages/byAccount"` | Yes | No | `CloudVideoApiV2.getAllHasCloudProductDevices` |
| `GET /v2/groups` | Cloud | `groups list` | Yes | Yes | `GroupApi.getGroupList` |
| `GET /v2/kasa-data-migrations/status` | Cloud | `app-call run "GET /v2/kasa-data-migrations/status"` | Yes | Yes | `KasaDataMigrationApi.getDataMigrationsStatus` |
| `GET /v2/next-events` | Cloud | `app-read home-next-events` | Yes | No | `ThingApi.getNextEventList` |
| `GET /v2/next-events/latest` | Cloud | `app-read home-next-event` | Yes | No | `ThingApi.getLatestNextEvent` |
| `GET /v2/service/country` | Cloud | `app-call run "GET /v2/service/country"` | Yes | No | `CloudVideoApiV2.getCareServiceCountryList` |
| `GET /v2/things` | Cloud | `cloud, doctor` | Yes | Yes | `ThingApi.getThingList` |
| `GET /v2/things/other-app-things` | Cloud | `app-call run "GET /v2/things/other-app-things"` | Yes | Yes | `AclAuthApi.getOtherAppThings` |
| `GET /v2/things/other-brand` | Cloud | `app-call run "GET /v2/things/other-brand"` | Yes | No | `AclAuthApi.getOtherBrandThings` |
| `GET /v2/things/{originalThingName}/switch-info` | Cloud | `app-read thing-switch-info` | Yes | No | `ThingApi.getKasaOriginalSwitchInfo` |
| `GET /v2/things/{thingName}/controlled-things-status` | Cloud | `app-read thing-controlled` | Yes | Yes | `ThingApi.getControlledThingsStatus` |
| `GET /v2/videos/devices` | Cloud | `app-call run "GET /v2/videos/devices"` | Yes | No | `CloudVideoApiV2.getCloudVideoDevices` |
| `GET /v2/videos/id` | Cloud | `app-call run "GET /v2/videos/id"` | Yes | No | `CloudVideoApiV2.getCloudVideoByUUID` |
| `GET /v2/videos/list` | Cloud | `app-call run "GET /v2/videos/list"` | Yes | No | `CloudVideoApiV2.getCloudVideos` |
| `GET /v2/videos/recent` | Cloud | `app-call run "GET /v2/videos/recent"` | Yes | No | `CloudVideoApiV2.getRecentCloudVideo` |
| `GET <service URL> · downloadFile` | Cloud | Declaration only | No | No | `WebServiceApi.downloadFile` |
| `PATCH /v1/geofencing/place` | Cloud | `app-call run "PATCH /v1/geofencing/place"` | Yes | No | `GeofencingApi.updatePlace` |
| `PATCH /v1/things/{thingName}/features/{featureType}` | Cloud | `app-call run "PATCH /v1/things/{thingName}/features/{featureType}"` | Yes | No | `ThingApi.updateThingFeature` |
| `PATCH /v1/things/{thingName}/settings` | Cloud | `app-write thing-avatar-set` | Yes | No | `ThingApi.updateThingSetting` |
| `PATCH /v1/things/{thingName}/shadows` | Cloud | `on, off --via-cloud` | Yes | No | `ThingApi.updateThingShadow` |
| `PATCH /v2/groups` | Cloud | `groups rename, move, presets-set` | Yes | No | `GroupApi.updateGroups` |
| `PATCH /v2/things/{thingName}/kasa-settings` | Cloud | `app-write thing-favorite-set` | Yes | No | `ThingApi.updateKasaSetting` |
| `POST / · abandonDeviceUserRole` | Cloud | Declaration only | No | No | `DeviceApi.abandonDeviceUserRole` |
| `POST / · addDeviceUser` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.addDeviceUser` |
| `POST / · addDeviceUsers` | Cloud | Declaration only | No | No | `DeviceApi.addDeviceUsers` |
| `POST / · addShareBlacklist` | Cloud | Declaration only | No | No | `ShareApi.addShareBlacklist` |
| `POST / · batchAddDeviceUser` | Cloud | Declaration only | No | No | `DeviceApi.batchAddDeviceUser` |
| `POST / · batchGetDeviceUserNumberLimit` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.batchGetDeviceUserNumberLimit` |
| `POST / · batchRemoveDeviceUser` | Cloud | Declaration only | No | No | `DeviceApi.batchRemoveDeviceUser` |
| `POST / · changeEmail` | Cloud | Legacy route needs a capture | No | No | `AccountApi.changeEmail` |
| `POST / · checkDeviceToken` | Cloud | Declaration only | No | No | `DeviceApi.checkDeviceToken` |
| `POST / · checkPassword` | Cloud | Root route needs a capture | No | No | `AccountApi.checkPassword` |
| `POST / · delAppNotification` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.delAppNotification` |
| `POST / · delAppNotificationById` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.delAppNotificationById` |
| `POST / · getAccountInfo` | Cloud | `app-call run "POST / · getAccountInfo"` | Yes | No | `AppServerHelper.getAccountInfo` |
| `POST / · getAccountSubscription` | Cloud | Declaration only | No | No | `MessagePushApi.getAccountSubscription` |
| `POST / · getAppConfigInfo` | Cloud | Declaration only | No | No | `AccountApi.getAppConfigInfo` |
| `POST / · getAppNotificationByPage` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.getAppNotificationByPage` |
| `POST / · getAppServiceUrl` | Cloud | Legacy route needs a capture | No | No | `WebServiceApi.getAppServiceUrl` |
| `POST / · getAppVersions` | Cloud | `app-call run "POST / · getAppVersions"` | Yes | No | `AppServerHelper.getAppVersions` |
| `POST / · getCloudAccountStatus` | Cloud | `app-call run "POST / · getCloudAccountStatus"` | Yes | No | `AppServerHelper.getCloudAccountStatus` |
| `POST / · getDeviceConfigInfo` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.getDeviceConfigInfo` |
| `POST / · getDeviceInfo` | Cloud | `app-call run "POST / · getDeviceInfo"` | Yes | No | `AppServerHelper.getDeviceInfo` |
| `POST / · getDeviceList` | Cloud | `cloud --legacy`, `app-call run "POST / · getDeviceList"` | Yes | Yes | `AppServerHelper.getDeviceList` |
| `POST / · getDeviceListByPage` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.getDeviceListByPage` |
| `POST / · getDeviceListByPageWithGzip` | Cloud | Declaration only | No | No | `DeviceApi.getDeviceListByPageWithGzip` |
| `POST / · getDeviceOwnerInfo` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.getDeviceOwnerInfo` |
| `POST / · getDeviceUserInfo` | Cloud | `app-call run "POST / · getDeviceUserInfo"` | Yes | No | `AppServerHelper.getDeviceUserInfo` |
| `POST / · getIntlFwList` | Cloud | `firmware releases --legacy`, `app-call run "POST / · getIntlFwList"` | Yes | No | `AppServerHelper.getIntlFwList` |
| `POST / · getIntlFwVersions` | Cloud | `firmware releases --legacy --versions`, `app-call run "POST / · getIntlFwVersions"` | Yes | No | `AppServerHelper.getIntlFwVersions` |
| `POST / · getNewestAppVersion` | Cloud | `app-call run "POST / · getNewestAppVersion"` | Yes | No | `AppServerHelper.getNewestAppVersion` |
| `POST / · getNotice` | Cloud | `app-call run "POST / · getNotice"` | Yes | No | `AppServerHelper.getNotice` |
| `POST / · getResetPasswordEmail` | Cloud | Legacy route needs a capture | No | No | `AccountApi.getResetPasswordEmail` |
| `POST / · getShareBlacklistByPage` | Cloud | Declaration only | No | No | `ShareApi.getShareBlacklistByPage` |
| `POST / · getShareDeviceListByPage` | Cloud | Declaration only | No | No | `ShareApi.getShareDeviceListByPage` |
| `POST / · getSubscribeMsgType` | Cloud | `app-call run "POST / · getSubscribeMsgType"` | Yes | No | `AppServerHelper.getSubscribeMsgType` |
| `POST / · getTopicSubscription` | Cloud | Legacy route needs a capture | No | No | `AccountApi.getTopicSubscription` |
| `POST / · getTransferDeviceOwnershipVC` | Cloud | Declaration only | No | No | `DeviceApi.getTransferDeviceOwnershipVC` |
| `POST / · getWebServiceInfo` | Cloud | Legacy route needs a capture | No | No | `WebServiceApi.getWebServiceInfo` |
| `POST / · getWebToken` | Cloud | Declaration only | No | No | `DeviceApi.getWebToken` |
| `POST / · handleDeviceShare` | Cloud | Declaration only | No | No | `ShareApi.handleDeviceShare` |
| `POST / · helloCloud` | Cloud | `app-call run "POST / · helloCloud"` | Yes | No | `AppServerHelper.helloCloud` |
| `POST / · launchDeviceShare` | Cloud | Legacy route needs a capture | No | No | `ShareApi.launchDeviceShare` |
| `POST / · loginByAccount` | Cloud | Legacy route needs a capture | No | No | `AccountApi.loginByAccount` |
| `POST / · loginByToken` | Cloud | Legacy route needs a capture | No | No | `AccountApi.loginByToken` |
| `POST / · logout` | Cloud | Legacy route needs a capture | No | No | `AccountApi.logout` |
| `POST / · modifyCloudPassword` | Cloud | Legacy route needs a capture | No | No | `AccountApi.modifyCloudPassword` |
| `POST / · passthrough` | Cloud | `feature … --via-cloud` | Yes | No | `Kasa CLI` |
| `POST / · postPushInfo` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.postPushInfo` |
| `POST / · refreshToken` | Cloud | `app-call run "POST / · refreshToken"` | Yes | No | `AppServerHelper.refreshToken` |
| `POST / · register` | Cloud | `app-call run "POST / · register"` | Yes | No | `AppServerHelper.register` |
| `POST / · removeDeviceUser` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.removeDeviceUser` |
| `POST / · removeDeviceUsers` | Cloud | Declaration only | No | No | `DeviceApi.removeDeviceUsers` |
| `POST / · removeShareBlacklist` | Cloud | Declaration only | No | No | `ShareApi.removeShareBlacklist` |
| `POST / · resendRegEmail` | Cloud | Legacy route needs a capture | No | No | `AccountApi.resendRegEmail` |
| `POST / · setAccountSubscription` | Cloud | Declaration only | No | No | `MessagePushApi.setAccountSubscription` |
| `POST / · setAlias` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.setAlias` |
| `POST / · setBadge` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.setBadge` |
| `POST / · subscribeMsg` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.subscribeMsg` |
| `POST / · transferDeviceOwnership` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.transferDeviceOwnership` |
| `POST / · unbindDevice` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.unbindDevice` |
| `POST / · unbindDeviceListWithFeatureInfo` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.unbindDeviceListWithFeatureInfo` |
| `POST / · unbindDeviceWithFeatureInfo` | Cloud | Declaration only | No | No | `DeviceApi.unbindDeviceWithFeatureInfo` |
| `POST / · unsubscribeNotification` | Cloud | Legacy route needs a capture | No | No | `MessagePushApi.unsubscribeNotification` |
| `POST / · updateAccountInfo` | Cloud | Legacy route needs a capture | No | No | `AccountApi.updateAccountInfo` |
| `POST / · updateTopicSubscription` | Cloud | Legacy route needs a capture | No | No | `AccountApi.updateTopicSubscription` |
| `POST / · uploadServiceStatusInfo` | Cloud | Legacy route needs a capture | No | No | `WebServiceApi.uploadServiceStatusInfo` |
| `POST /api/data/app/uploadBasicData` | Cloud | Declaration only | No | No | `WebServiceApi.uploadBasicData` |
| `POST /api/v1/account` | Cloud | Declaration only | No | No | `AccountApi.checkPasswordV1` |
| `POST /api/v2/account/bindEmail` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.bindEmail` |
| `POST /api/v2/account/bindEmailOrMobileInfo` | Cloud | Declaration only | No | No | `AccountV2Api.bindEmailOrMobileInfo` |
| `POST /api/v2/account/captchaLogin` | Cloud | `app-call run "POST /api/v2/account/captchaLogin"` | Yes | No | `AccountV2Api.captchaLogin` |
| `POST /api/v2/account/changeMFAEmail` | Cloud | `app-call run "POST /api/v2/account/changeMFAEmail"` | Yes | No | `MultiFactorAuthApi.changeMFAEmail` |
| `POST /api/v2/account/checkMFACodeAndLogin` | Cloud | `login --email-code` | Yes | No | `AccountV2Api.checkMFACodeAndLogin` |
| `POST /api/v2/account/checkOldMFAEmailVC` | Cloud | `app-call run "POST /api/v2/account/checkOldMFAEmailVC"` | Yes | No | `MultiFactorAuthApi.checkOldMFAEmailVC` |
| `POST /api/v2/account/checkPassword` | Cloud | `app-call run "POST /api/v2/account/checkPassword"` | Yes | No | `AccountV2Api.checkPassword` |
| `POST /api/v2/account/checkRegVeriCode` | Cloud | Declaration only | No | No | `AccountV2Api.checkRegVeriCode` |
| `POST /api/v2/account/checkResetPasswordVeriCode` | Cloud | Declaration only | No | No | `AccountV2Api.checkResetPasswordVeriCode` |
| `POST /api/v2/account/checkSmsVC4EmailBind` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.checkSmsVC4EmailBind` |
| `POST /api/v2/account/disableMFA` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.disableMFA` |
| `POST /api/v2/account/enableMFA` | Cloud | `app-call run "POST /api/v2/account/enableMFA"` | Yes | No | `MultiFactorAuthApi.enableMFA` |
| `POST /api/v2/account/getAccountInfo` | Cloud | `app-call run "POST /api/v2/account/getAccountInfo"` | Yes | Yes | `AccountV2Api.getAccountInfo` |
| `POST /api/v2/account/getAccountStatusAndUrl` | Cloud | `login` | Yes | Yes | `AccountV2Api.getAccountStatusAndUrl` |
| `POST /api/v2/account/getAccountStatusAndUrlWithCaptcha` | Cloud | Declaration only | No | No | `AccountV2Api.getAccountStatusAndUrlWithCaptcha` |
| `POST /api/v2/account/getCandidateTerminalInfoList` | Cloud | `app-call run "POST /api/v2/account/getCandidateTerminalInfoList"` | Yes | No | `MultiFactorAuthApi.getCandidateTerminalInfoList` |
| `POST /api/v2/account/getCountryCallingCodes` | Cloud | Declaration only | No | No | `AccountV2Api.getCountryCallingCodes` |
| `POST /api/v2/account/getCurrentTerminalInfo` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getCurrentTerminalInfo` |
| `POST /api/v2/account/getEmailVC4DisableMFA` | Cloud | `app-call run "POST /api/v2/account/getEmailVC4DisableMFA"` | Yes | No | `MultiFactorAuthApi.getEmailVC4DisableMFA` |
| `POST /api/v2/account/getEmailVC4EmailBind` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getEmailVC4EmailBind` |
| `POST /api/v2/account/getEmailVC4EnableMFA` | Cloud | `app-call run "POST /api/v2/account/getEmailVC4EnableMFA"` | Yes | No | `MultiFactorAuthApi.getEmailVC4EnableMFA` |
| `POST /api/v2/account/getEmailVC4TerminalMFA` | Cloud | `app-call run "POST /api/v2/account/getEmailVC4TerminalMFA"` | Yes | No | `MultiFactorAuthApi.getEmailVC4TerminalMFA` |
| `POST /api/v2/account/getMFAFeatureStatus` | Cloud | `app-call run "POST /api/v2/account/getMFAFeatureStatus"` | Yes | No | `MultiFactorAuthApi.getMFAFeatureStatus` |
| `POST /api/v2/account/getNewMFAEmailVC` | Cloud | `app-call run "POST /api/v2/account/getNewMFAEmailVC"` | Yes | No | `MultiFactorAuthApi.getNewMFAEmailVC` |
| `POST /api/v2/account/getOldMFAEmailVC` | Cloud | `app-call run "POST /api/v2/account/getOldMFAEmailVC"` | Yes | No | `MultiFactorAuthApi.getOldMFAEmailVC` |
| `POST /api/v2/account/getPushVC4TerminalMFA` | Cloud | `app-call run "POST /api/v2/account/getPushVC4TerminalMFA"` | Yes | No | `MultiFactorAuthApi.getPushVC4TerminalMFA` |
| `POST /api/v2/account/getRegVeriCode` | Cloud | Declaration only | No | No | `AccountV2Api.getRegVeriCode` |
| `POST /api/v2/account/getResetPasswordEmail` | Cloud | `app-call run "POST /api/v2/account/getResetPasswordEmail"` | Yes | No | `AccountV2Api.getResetPasswordEmail` |
| `POST /api/v2/account/getResetPasswordVeriCode` | Cloud | Declaration only | No | No | `AccountV2Api.getResetPasswordVeriCode` |
| `POST /api/v2/account/getSmsVC4DisableMFA` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getSmsVC4DisableMFA` |
| `POST /api/v2/account/getSmsVC4EmailBind` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getSmsVC4EmailBind` |
| `POST /api/v2/account/getSmsVC4EnableMFA` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getSmsVC4EnableMFA` |
| `POST /api/v2/account/getSmsVC4TerminalMFA` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.getSmsVC4TerminalMFA` |
| `POST /api/v2/account/getTerminalInfoListByPage` | Cloud | `app-call run "POST /api/v2/account/getTerminalInfoListByPage"` | Yes | No | `MultiFactorAuthApi.getTerminalInfoListByPage` |
| `POST /api/v2/account/getTopicSubscription` | Cloud | `app-call run "POST /api/v2/account/getTopicSubscription"` | Yes | No | `AccountV2Api.getTopicSubscription` |
| `POST /api/v2/account/login` | Cloud | `login` | Yes | Yes | `AccountV2Api.loginByAccount` |
| `POST /api/v2/account/logout` | Cloud | `app-call run "POST /api/v2/account/logout"` | Yes | No | `AccountV2Api.logout` |
| `POST /api/v2/account/modifyCloudPassword` | Cloud | `app-call run "POST /api/v2/account/modifyCloudPassword"` | Yes | No | `AccountV2Api.modifyCloudPassword` |
| `POST /api/v2/account/register` | Cloud | `app-call run "POST /api/v2/account/register"` | Yes | No | `AccountV2Api.register` |
| `POST /api/v2/account/removeTerminalLoginActivity` | Cloud | Declaration only | No | No | `MultiFactorAuthApi.removeTerminalLoginActivity` |
| `POST /api/v2/account/removeTrustedTerminalList` | Cloud | `app-call run "POST /api/v2/account/removeTrustedTerminalList"` | Yes | No | `MultiFactorAuthApi.removeTrustedTerminalList` |
| `POST /api/v2/account/resendRegEmail` | Cloud | `app-call run "POST /api/v2/account/resendRegEmail"` | Yes | No | `AccountV2Api.resendRegEmail` |
| `POST /api/v2/account/resetCloudPassword` | Cloud | Declaration only | No | No | `AccountV2Api.resetCloudPassword` |
| `POST /api/v2/account/secureDisableMFA` | Cloud | `app-call run "POST /api/v2/account/secureDisableMFA"` | Yes | No | `MultiFactorAuthApi.secureDisableMFA` |
| `POST /api/v2/account/sendBindVerifyCode` | Cloud | Declaration only | No | No | `AccountV2Api.sendBindVerifyCode` |
| `POST /api/v2/account/trustCandidateTerminalList` | Cloud | `app-call run "POST /api/v2/account/trustCandidateTerminalList"` | Yes | No | `MultiFactorAuthApi.trustCandidateTerminalList` |
| `POST /api/v2/account/updateAccountInfo` | Cloud | `app-call run "POST /api/v2/account/updateAccountInfo"` | Yes | No | `AccountV2Api.updateAccountInfo` |
| `POST /api/v2/account/updateTopicSubscription` | Cloud | `app-call run "POST /api/v2/account/updateTopicSubscription"` | Yes | No | `AccountV2Api.updateTopicSubscription` |
| `POST /api/v2/common/abandonDeviceUserRole` | Cloud | Declaration only | No | No | `DeviceV2Api.abandonDeviceUserRole` |
| `POST /api/v2/common/addDeviceUser` | Cloud | `app-call run "POST /api/v2/common/addDeviceUser"` | Yes | No | `DeviceV2Api.addDeviceUser` |
| `POST /api/v2/common/addDeviceUsers` | Cloud | Declaration only | No | No | `DeviceV2Api.addDeviceUsers` |
| `POST /api/v2/common/addShareBlackList` | Cloud | `app-call run "POST /api/v2/common/addShareBlackList"` | Yes | No | `ShareV2Api.addShareBlackList` |
| `POST /api/v2/common/batchAddDeviceUser` | Cloud | Declaration only | No | No | `DeviceV2Api.batchAddDeviceUser` |
| `POST /api/v2/common/batchGetDeviceUserNumberLimit` | Cloud | `app-call run "POST /api/v2/common/batchGetDeviceUserNumberLimit"` | Yes | No | `DeviceV2Api.batchGetDeviceUserNumberLimit` |
| `POST /api/v2/common/batchRemoveDeviceUser` | Cloud | Declaration only | No | No | `DeviceV2Api.batchRemoveDeviceUser` |
| `POST /api/v2/common/cancelDeviceShare` | Cloud | Declaration only | No | No | `ShareV2Api.cancelDeviceShare` |
| `POST /api/v2/common/checkDeviceBindStatusByMac` | Cloud | Declaration only | No | No | `DeviceV2Api.checkDeviceBindStatusByMac` |
| `POST /api/v2/common/checkDeviceToken` | Cloud | Declaration only | No | No | `DeviceV2Api.checkDeviceToken` |
| `POST /api/v2/common/delAppNotification` | Cloud | `app-call run "POST /api/v2/common/delAppNotification"` | Yes | No | `MessagePushV2Api.delAppNotification` |
| `POST /api/v2/common/delAppNotificationById` | Cloud | `app-call run "POST /api/v2/common/delAppNotificationById"` | Yes | No | `MessagePushV2Api.delAppNotificationById` |
| `POST /api/v2/common/deleteSilentModRule` | Cloud | Declaration only | No | No | `MessagePushV2Api.deleteSilentModRule` |
| `POST /api/v2/common/getAccountSubscription` | Cloud | Declaration only | No | No | `MessagePushV2Api.getAccountSubscription` |
| `POST /api/v2/common/getAppNotificationByPage` | Cloud | `app-call run "POST /api/v2/common/getAppNotificationByPage"` | Yes | No | `MessagePushV2Api.getAppNotificationByPage` |
| `POST /api/v2/common/getAppServiceUrl` | Cloud | `cloud, doctor` | Yes | Yes | `WebServiceV2Api.getAppServiceUrl` |
| `POST /api/v2/common/getAppServiceUrlByCloudUserName` | Cloud | Declaration only | No | No | `WebServiceV2Api.getAppServiceUrlByCloudUserName` |
| `POST /api/v2/common/getAppServiceUrlById` | Cloud | `app-call run "POST /api/v2/common/getAppServiceUrlById"` | Yes | No | `WebServiceV2Api.getAppServiceUrlById` |
| `POST /api/v2/common/getAppVersions` | Cloud | `app-call run "POST /api/v2/common/getAppVersions"` | Yes | No | `AppUpdateV2Api.getAppVersions` |
| `POST /api/v2/common/getDeviceConfigInfo` | Cloud | `app-call run "POST /api/v2/common/getDeviceConfigInfo"` | Yes | No | `DeviceV2Api.getDeviceConfigInfo` |
| `POST /api/v2/common/getDeviceFeatureInfo` | Cloud | Declaration only | No | No | `DeviceV2Api.getDeviceFeatureInfo` |
| `POST /api/v2/common/getDeviceInfo` | Cloud | `app-call run "POST /api/v2/common/getDeviceInfo"` | Yes | No | `DeviceV2Api.getDeviceInfo` |
| `POST /api/v2/common/getDeviceList` | Cloud | `cloud, doctor` | Yes | Yes | `DeviceV2Api.getDeviceList` |
| `POST /api/v2/common/getDeviceListByPage` | Cloud | `cloud --index <n> --limit <n>`, `app-call run "POST /api/v2/common/getDeviceListByPage"` | Yes | No | `DeviceV2Api.getDeviceListByPage` |
| `POST /api/v2/common/getDeviceMsgsByPage` | Cloud | Declaration only | No | No | `MessagePushV2Api.getDeviceCloudMessageList` |
| `POST /api/v2/common/getDeviceOwnerInfo` | Cloud | `app-call run "POST /api/v2/common/getDeviceOwnerInfo"` | Yes | No | `DeviceV2Api.getDeviceOwnerInfo` |
| `POST /api/v2/common/getDeviceShareListByPage` | Cloud | Declaration only | No | No | `ShareV2Api.getDeviceShareListByPage` |
| `POST /api/v2/common/getDeviceUserInfo` | Cloud | `app-call run "POST /api/v2/common/getDeviceUserInfo"` | Yes | No | `DeviceV2Api.getDeviceUserInfo` |
| `POST /api/v2/common/getIntlFwList` | Cloud | `firmware releases`, `app-call run "POST /api/v2/common/getIntlFwList"` | Yes | No | `FirmwareV2Api.getIntlFwList` |
| `POST /api/v2/common/getIntlFwVersions` | Cloud | `firmware releases --versions`, `app-call run "POST /api/v2/common/getIntlFwVersions"` | Yes | No | `FirmwareV2Api.getIntlFwVersions` |
| `POST /api/v2/common/getMultiVersionConfig` | Cloud | `app-call run "POST /api/v2/common/getMultiVersionConfig"` | Yes | No | `WebServiceV2Api.getMultiVersionConfig` |
| `POST /api/v2/common/getNewestAppVersion` | Cloud | `app-call run "POST /api/v2/common/getNewestAppVersion"` | Yes | No | `AppUpdateV2Api.getNewestAppVersion` |
| `POST /api/v2/common/getProvisioneesForTSS` | Cloud | `app-call run "POST /api/v2/common/getProvisioneesForTSS"` | Yes | No | `DeviceV2Api.getProvisioneesForTSS` |
| `POST /api/v2/common/getProvisioneesForTSSV2` | Cloud | Declaration only | No | No | `DeviceV2Api.getProvisioneesForTSSV2` |
| `POST /api/v2/common/getShareBlackListByPage` | Cloud | `app-call run "POST /api/v2/common/getShareBlackListByPage"` | Yes | No | `ShareV2Api.getShareBlackListByPage` |
| `POST /api/v2/common/getShareDeviceListByPage` | Cloud | Declaration only | No | No | `ShareV2Api.getShareDeviceListByPage` |
| `POST /api/v2/common/getSilentModRule` | Cloud | `app-call run "POST /api/v2/common/getSilentModRule"` | Yes | No | `MessagePushV2Api.getSilentModRule` |
| `POST /api/v2/common/getSubscribeMsgType` | Cloud | `app-call run "POST /api/v2/common/getSubscribeMsgType"` | Yes | No | `MessagePushV2Api.getSubscribeMsgType` |
| `POST /api/v2/common/getWebServiceInfo` | Cloud | `app-call run "POST /api/v2/common/getWebServiceInfo"` | Yes | No | `WebServiceV2Api.getWebServiceInfo` |
| `POST /api/v2/common/getWebToken` | Cloud | Declaration only | No | No | `DeviceV2Api.getWebToken` |
| `POST /api/v2/common/handleDeviceShare` | Cloud | Declaration only | No | No | `ShareV2Api.handleDeviceShare` |
| `POST /api/v2/common/helloCloud` | Cloud | `app-call run "POST /api/v2/common/helloCloud"` | Yes | No | `ProtocolV2Api.helloCloud` |
| `POST /api/v2/common/launchDeviceShare` | Cloud | `app-call run "POST /api/v2/common/launchDeviceShare"` | Yes | No | `ShareV2Api.launchDeviceShare` |
| `POST /api/v2/common/notifyDeviceForRemoteIp` | Cloud | Declaration only | No | No | `DeviceV2Api.notifyDeviceForRemoteIp` |
| `POST /api/v2/common/notifyDeviceForTSS` | Cloud | `app-call run "POST /api/v2/common/notifyDeviceForTSS"` | Yes | No | `DeviceV2Api.notifyDeviceForTSS` |
| `POST /api/v2/common/notifyDeviceForTSSV2` | Cloud | Declaration only | No | No | `DeviceV2Api.notifyDeviceForTSSV2` |
| `POST /api/v2/common/passthrough` | Cloud | `feature … --via-cloud` | Yes | No | `CloudAccessApi.passthrough` |
| `POST /api/v2/common/passthroughWithRemoteIp` | Cloud | Declaration only | No | No | `PassThroughV2Api.passThroughWithRemoteIp` |
| `POST /api/v2/common/postPushInfo` | Cloud | `app-call run "POST /api/v2/common/postPushInfo"` | Yes | No | `MessagePushV2Api.postPushInfo` |
| `POST /api/v2/common/removeDeviceShareRecord` | Cloud | Declaration only | No | No | `ShareV2Api.removeDeviceShareRecord` |
| `POST /api/v2/common/removeDeviceUser` | Cloud | `app-call run "POST /api/v2/common/removeDeviceUser"` | Yes | No | `DeviceV2Api.removeDeviceUser` |
| `POST /api/v2/common/removeDeviceUsers` | Cloud | Declaration only | No | No | `DeviceV2Api.removeDeviceUsers` |
| `POST /api/v2/common/removeShareBlackList` | Cloud | `app-call run "POST /api/v2/common/removeShareBlackList"` | Yes | No | `ShareV2Api.removeShareBlackList` |
| `POST /api/v2/common/setAccountSubscription` | Cloud | Declaration only | No | No | `MessagePushV2Api.setAccountSubscription` |
| `POST /api/v2/common/setAlias` | Cloud | `rename` | Yes | No | `DeviceV2Api.setAlias` |
| `POST /api/v2/common/setBadge` | Cloud | `app-call run "POST /api/v2/common/setBadge"` | Yes | No | `MessagePushV2Api.setBadge` |
| `POST /api/v2/common/setSilentModRule` | Cloud | `app-call run "POST /api/v2/common/setSilentModRule"` | Yes | No | `MessagePushV2Api.setSilentModRule` |
| `POST /api/v2/common/subscribeMsg` | Cloud | `app-call run "POST /api/v2/common/subscribeMsg"` | Yes | No | `MessagePushV2Api.subscribeMsg` |
| `POST /api/v2/common/transferDeviceOwnership` | Cloud | `app-call run "POST /api/v2/common/transferDeviceOwnership"` | Yes | No | `DeviceV2Api.transferDeviceOwnership` |
| `POST /api/v2/common/unbindDevice` | Cloud | `unbind` | Yes | No | `DeviceV2Api.unbindDevice` |
| `POST /api/v2/common/unbindDeviceListWithFeatureInfo` | Cloud | `app-call run "POST /api/v2/common/unbindDeviceListWithFeatureInfo"` | Yes | No | `DeviceV2Api.unbindDeviceListWithFeatureInfo` |
| `POST /api/v2/common/unbindDeviceWithFeatureInfo` | Cloud | Declaration only | No | No | `DeviceV2Api.unbindDeviceWithFeatureInfo` |
| `POST /api/v2/common/unsubscribeNotification` | Cloud | `app-call run "POST /api/v2/common/unsubscribeNotification"` | Yes | No | `MessagePushV2Api.unsubscribeNotification` |
| `POST /api/v2/common/uploadServiceStatusInfo` | Cloud | `app-call run "POST /api/v2/common/uploadServiceStatusInfo"` | Yes | No | `WebServiceV2Api.uploadServiceStatusInfo` |
| `POST /api/v2/data/app/uploadBasicData` | Cloud | `app-call run "POST /api/v2/data/app/uploadBasicData"` | Yes | No | `WebServiceV2Api.uploadBasicDataV2` |
| `POST /api/v2/tool/getCurrentConnectionIpInfo` | Cloud | Declaration only | No | No | `NetworkToolApi.getCurrentConnectionIpInfo` |
| `POST /api/v2/tool/getIpLocation` | Cloud | Declaration only | No | No | `NetworkToolApi.getIpLocation` |
| `POST /api/v2/tool/lookupMacVendor` | Cloud | Declaration only | No | No | `NetworkToolApi.lookupMacVendor` |
| `POST /app/v3/tasks/close` | Cloud | `app-call run "POST /app/v3/tasks/close"` | Yes | No | `IAMApi.closeBanner` |
| `POST /app/v3/tasks/count` | Cloud | `app-call run "POST /app/v3/tasks/count"` | Yes | No | `IAMApi.uploadShowedTask` |
| `POST /app/v3/tasks/event` | Cloud | `app-call run "POST /app/v3/tasks/event"` | Yes | No | `IAMApi.uploadEvent` |
| `POST /oauth2/api/getAuthCode` | Cloud | `app-call run "POST /oauth2/api/getAuthCode"` | Yes | No | `OAuthApi.getAuthCode` |
| `POST /oauth2/api/getValidClientList` | Cloud | Declaration only | No | No | `OAuthApi.getValidClientList` |
| `POST /v1/account/common-config` | Cloud | `app-call run "POST /v1/account/common-config"` | Yes | No | `AccountApi.setAccountCommonConfig` |
| `POST /v1/afc/retrieve-support-countries` | Cloud | Declaration only | No | No | `AfcApi.getAfcCountries` |
| `POST /v1/ai/avatar` | Cloud | Declaration only | No | No | `AIAssistantApi.getAIAvatar` |
| `POST /v1/ai/insight` | Cloud | Declaration only | No | No | `AIAssistantApi.getAIInsight` |
| `POST /v1/ai/insight-summary` | Cloud | Declaration only | No | No | `AIAssistantApi.getAIInsightSummary` |
| `POST /v1/ai/next-action` | Cloud | Declaration only | No | No | `AIAssistantApi.getNextActions` |
| `POST /v1/ai/ob-feedback` | Cloud | Declaration only | No | No | `AIAssistantApi.uploadObFeedback` |
| `POST /v1/ai/onboarding-nickname` | Cloud | Declaration only | No | No | `AIAssistantApi.recognizeAudioNickname` |
| `POST /v1/ai/quota` | Cloud | Declaration only | No | No | `AIAssistantApi.getAIAvatarQuota` |
| `POST /v1/ai/setting` | Cloud | Declaration only | No | No | `AIAssistantApi.updateAISettings` |
| `POST /v1/ata-proxy/cache-opcode-execution-results` | Cloud | Declaration only | No | No | `AppCommandDataApi.uploadAppCommands` |
| `POST /v1/ata-proxy/delete-opcode-result-cache` | Cloud | Declaration only | No | No | `AppCommandDataApi.deleteOpCodeListCache` |
| `POST /v1/ata-proxy/proxy-passthrough` | Cloud | Declaration only | No | No | `PassthroughProxyApi.proxyPassthrough` |
| `POST /v1/ata-proxy/retrieve-opcode-ttl` | Cloud | Declaration only | No | No | `AppCommandDataApi.fetchAppCommandsResult` |
| `POST /v1/auth/app` | Cloud | `app-call run "POST /v1/auth/app"` | Yes | No | `AuthApi.appAuth` |
| `POST /v1/backup/complete-backup-upload` | Cloud | Declaration only | No | No | `ConfigBackupApi.uploadBackupComplete` |
| `POST /v1/backup/page-backup-info` | Cloud | Declaration only | No | No | `ConfigBackupApi.pageCheckBackup` |
| `POST /v1/backup/retrieve-backup` | Cloud | Declaration only | No | No | `ConfigBackupApi.retrieveBackup` |
| `POST /v1/backup/upload-backup` | Cloud | Declaration only | No | No | `ConfigBackupApi.uploadBackup` |
| `POST /v1/certificate/noc/app/apply` | Cloud | `app-call run "POST /v1/certificate/noc/app/apply"` | Yes | No | `CertificateApi.applyAppNocCertificate` |
| `POST /v1/events/subscriptions` | Cloud | `app-call run "POST /v1/events/subscriptions"` | Yes | No | `IoTMessagePushApi.subscribeMsg` |
| `POST /v1/families/thing-onboarding` | Cloud | `app-call run "POST /v1/families/thing-onboarding"` | Yes | No | `FamilyApi.updateThingSetupFamilySetting` |
| `POST /v1/families/thing-settings` | Cloud | `rooms move` | Yes | No | `FamilyApi.updateThingFamilySetting` |
| `POST /v1/families/{familyId}/category-order` | Cloud | `app-write category-order-set` | Yes | No | `FamilyApi.updateFamilyCategoryOrder` |
| `POST /v1/families/{familyId}/common-order` | Cloud | `app-write common-order-set` | Yes | No | `FamilyApi.updateFamilyCommonOrder` |
| `POST /v1/families/{familyId}/rooms/order` | Cloud | `app-write room-order-set` | Yes | No | `FamilyApi.updateRoomOrder` |
| `POST /v1/families/{familyId}/rooms/{roomId}/thing-order` | Cloud | `app-write room-things-order-set` | Yes | No | `FamilyApi.updateFamilyRoomThingOrder` |
| `POST /v1/floor-plan/complete-floor-plan-upload` | Cloud | Declaration only | No | No | `HeatmapApi.uploadFloorPlanComplete` |
| `POST /v1/floor-plan/delete-floor-plan` | Cloud | Declaration only | No | No | `HeatmapApi.deleteFloorPlan` |
| `POST /v1/floor-plan/page-network-floor-plan` | Cloud | Declaration only | No | No | `HeatmapApi.pageRetrieveFloorInfo` |
| `POST /v1/floor-plan/recognize-floor-plan` | Cloud | Declaration only | No | No | `HeatmapApi.getFloorPlanRecognizeResult` |
| `POST /v1/floor-plan/retrieve-floor-info` | Cloud | Declaration only | No | No | `HeatmapApi.retrieveFloorInfo` |
| `POST /v1/floor-plan/retrieve-floor-plan` | Cloud | Declaration only | No | No | `HeatmapApi.retrieveFloorPlan` |
| `POST /v1/floor-plan/update-floor-plan` | Cloud | Declaration only | No | No | `HeatmapApi.uploadFloorPlan` |
| `POST /v1/geofencing/place` | Cloud | `app-call run "POST /v1/geofencing/place"` | Yes | No | `GeofencingApi.createPlace` |
| `POST /v1/geofencing/status/{terminalId}` | Cloud | `app-call run "POST /v1/geofencing/status/{terminalId}"` | Yes | No | `GeofencingApi.enableGeofencingStatus` |
| `POST /v1/hot-update/app-resource/batch-get-latest-app-resource` | Cloud | Declaration only | No | No | `OtaApi.getAPPResourceList` |
| `POST /v1/hot-update/list-app-plugin-version` | Cloud | Declaration only | No | No | `OtaApi.getPluginVersion` |
| `POST /v1/lighting-effect/customized-effect` | Cloud | `app-call run "POST /v1/lighting-effect/customized-effect"` | Yes | No | `ThingApi.createCustomizedEffect` |
| `POST /v1/network-info/batch-retrieve-nickname` | Cloud | Declaration only | No | No | `NetworkNicknameApi.fetchNetworkNickname` |
| `POST /v1/network-info/update-nickname` | Cloud | Declaration only | No | No | `NetworkNicknameApi.applyNetworkNickname` |
| `POST /v1/notificationSwitch/updateNotificationStatus` | Cloud | `app-call run "POST /v1/notificationSwitch/updateNotificationStatus"` | Yes | No | `TapoCareNotificationApi.updateNotificationStatus` |
| `POST /v1/public/auth/islinked/{actionType}` | Cloud | `app-call run "POST /v1/public/auth/islinked/{actionType}"` | Yes | No | `GoogleSmartHomeApi.isGoogleAssistantLinked` |
| `POST /v1/public/auth/{skillCode}` | Cloud | `app-call run "POST /v1/public/auth/{skillCode}"` | Yes | No | `TapoAlexaApi.doAccountLinkAndSkillActive` |
| `POST /v1/receipt/match` | Cloud | `app-call run "POST /v1/receipt/match"` | Yes | No | `BillingApi.judgeReceiptWithAccount` |
| `POST /v1/receipt/verify` | Cloud | `app-call run "POST /v1/receipt/verify"` | Yes | No | `BillingApi.verifyReceipt` |
| `POST /v1/regionCode` | Cloud | `app-call run "POST /v1/regionCode"` | Yes | No | `RegionCodeApi.modifyRegionCode` |
| `POST /v1/smarts/{smartId}/exec` | Cloud | `scenes run, automations run` | Yes | No | `SmartApi.execSmart` |
| `POST /v1/smarts/{smartId}/touch` | Cloud | `app-write automation-touch` | Yes | No | `SmartApi.touchSmart` |
| `POST /v1/summary` | Cloud | `app-call run "POST /v1/summary"` | Yes | No | `DailySummaryApi.createSummary` |
| `POST /v1/summary/cancel` | Cloud | `app-call run "POST /v1/summary/cancel"` | Yes | No | `DailySummaryApi.cancelCreateSummary` |
| `POST /v1/summary/config` | Cloud | `app-call run "POST /v1/summary/config"` | Yes | No | `DailySummaryApi.setSummaryConfig` |
| `POST /v1/summary/progress` | Cloud | `app-call run "POST /v1/summary/progress"` | Yes | No | `DailySummaryApi.checkSummaryCreateProgress` |
| `POST /v1/summary/timezone` | Cloud | Declaration only | No | No | `DailySummaryApi.setSummaryTimezone` |
| `POST /v1/tasks/count` | Cloud | Older messaging route needs a capture | No | No | `IAMApi.uploadShowedTask` |
| `POST /v1/terminals/events` | Cloud | `app-call run "POST /v1/terminals/events"` | Yes | No | `GeofencingApi.postEvent` |
| `POST /v1/things/batch-unbind` | Cloud | `app-call run "POST /v1/things/batch-unbind"` | Yes | No | `ThingApi.batchUnbindThing` |
| `POST /v1/things/common-device` | Cloud | `app-write thing-favorites-set` | Yes | No | `ThingApi.updateCommonDevice` |
| `POST /v1/things/share` | Cloud | `sharing accept, reject` | Yes | No | `ShareApi.handleShareDevice` |
| `POST /v1/things/{thingName}/command/firmware-upgrade` | Cloud | `firmware update` | Yes | No | `ThingApi.upgradeThingFirmware` |
| `POST /v1/things/{thingName}/events/mute` | Cloud | `app-call run "POST /v1/things/{thingName}/events/mute"` | Yes | No | `ThingApi.muteThingEvent` |
| `POST /v1/things/{thingName}/events/push-settings` | Cloud | `app-write thing-notifications-set` | Yes | No | `ThingApi.updateMsgPushSettings` |
| `POST /v1/things/{thingName}/history-data/{dataType}/report` | Cloud | `app-call run "POST /v1/things/{thingName}/history-data/{dataType}/report"` | Yes | No | `ThingApi.exportHistoryDataReport` |
| `POST /v1/things/{thingName}/onboarding` | Cloud | `app-call run "POST /v1/things/{thingName}/onboarding"` | Yes | No | `ThingApi.beginScanSubDevice` |
| `POST /v1/things/{thingName}/onboarding/sub-things` | Cloud | `app-call run "POST /v1/things/{thingName}/onboarding/sub-things"` | Yes | No | `ThingApi.bindSubDevices` |
| `POST /v1/things/{thingName}/onboarding/sub-things/setting` | Cloud | `app-call run "POST /v1/things/{thingName}/onboarding/sub-things/setting"` | Yes | No | `ThingApi.setSubDeviceQuickSetupInfo` |
| `POST /v1/things/{thingName}/presets` | Cloud | `app-call run "POST /v1/things/{thingName}/presets"` | Yes | No | `ThingApi.updateThingPresets` |
| `POST /v1/things/{thingName}/rules/batchDelete` | Cloud | `schedules delete, app-write thing-rules-delete` | Yes | No | `RobotThingApi.deleteThingRule` |
| `POST /v1/things/{thingName}/rules/type/awayMode` | Cloud | `app-write thing-away-add` | Yes | No | `ThingApi.addAwayModeRule` |
| `POST /v1/things/{thingName}/rules/type/dynamicLightEffect` | Cloud | `app-call run "POST /v1/things/{thingName}/rules/type/dynamicLightEffect"` | Yes | No | `ThingApi.addLightEffectRule` |
| `POST /v1/things/{thingName}/rules/type/schedule` | Cloud | `schedules add` | Yes | No | `RobotThingApi.addScheduleRule` |
| `POST /v1/things/{thingName}/rules/type/timer` | Cloud | `app-write thing-timer-add` | Yes | No | `ThingApi.addTimerRule` |
| `POST /v1/things/{thingName}/services` | Cloud | `app-call run "POST /v1/things/{thingName}/services"` | Yes | No | `ThingApi.executeThingService` |
| `POST /v1/things/{thingName}/services-sync` | Cloud | `app-call run "POST /v1/things/{thingName}/services-sync"` | Yes | No | `ThingApi.executeThingServiceSync` |
| `POST /v1/things/{thingName}/unbind` | Cloud | `app-write thing-unbind` | Yes | No | `ThingApi.unbindThing` |
| `POST /v1/things/{thingName}/usage` | Cloud | `app-call run "POST /v1/things/{thingName}/usage"` | Yes | No | `ThingApi.getThingUsageV2` |
| `POST /v1/traffic/page-traffic-usage` | Cloud | Declaration only | No | No | `TrafficApi.getTrafficUsageInfoByPage` |
| `POST /v1/traffic/retrieve-traffic-usage-detail` | Cloud | Declaration only | No | No | `TrafficApi.getTrafficUsageDetailInfo` |
| `POST /v1/user-privacy/management/getAgreementStatus` | Cloud | `app-call run "POST /v1/user-privacy/management/getAgreementStatus"` | Yes | No | `PrivacyPolicyApi.getAgreementStatus` |
| `POST /v1/user-privacy/management/listAgreementStatus` | Cloud | Declaration only | No | No | `PrivacyPolicyApi.getAgreementStatusList` |
| `POST /v1/user-privacy/management/updateAgreementStatus` | Cloud | `app-call run "POST /v1/user-privacy/management/updateAgreementStatus"` | Yes | No | `PrivacyPolicyApi.updateAgreementStatus` |
| `POST /v1/userTimezone/updateTimezone` | Cloud | `app-call run "POST /v1/userTimezone/updateTimezone"` | Yes | No | `WeeklyReportApi.updateWeeklyReportTimezone` |
| `POST /v1/video-sharing` | Cloud | `app-call run "POST /v1/video-sharing"` | Yes | No | `CloudVideoApiV2.createCloudVideoShareUrl` |
| `POST /v1/weeklyReport/tryPushPrivacyNotification` | Cloud | Declaration only | No | No | `WeeklyReportApi.tryPushPrivacyNotification` |
| `POST /v2/device/trial` | Cloud | `app-call run "POST /v2/device/trial"` | Yes | No | `CloudVideoApiV2.enableTrial` |
| `POST /v2/firmware/getLatestFwListForNonCloudDevices` | Cloud | Declaration only | No | No | `FirmwareV2Api.getLatestFwListForNonCloudDevices` |
| `POST /v2/groups/things` | Cloud | `groups add` | Yes | No | `GroupApi.addThings` |
| `POST /v2/kasa-data-migrations` | Cloud | `app-call run "POST /v2/kasa-data-migrations"` | Yes | No | `KasaDataMigrationApi.migrationsDataForKasa` |
| `POST /v2/service/tapocare` | Cloud | `app-call run "POST /v2/service/tapocare"` | Yes | No | `CloudVideoApiV2.getSupportedDeviceIdList` |
| `POST /v2/things/other-brand/onboarding` | Cloud | `app-call run "POST /v2/things/other-brand/onboarding"` | Yes | No | `AclAuthApi.reportOtherBrandOnboarding` |
| `POST <service URL> · getAccountValidClientList` | Cloud | Declaration only | No | No | `AccountApi.getAccountValidClientList` |
| `POST <service URL> · getDeviceFeatureInfo` | Cloud | Declaration only | No | No | `DeviceApi.getDeviceFeatureInfo` |
| `POST <service URL> · getDeviceFeatureInfoWithGzip` | Cloud | Declaration only | No | No | `DeviceApi.getDeviceFeatureInfoWithGzip` |
| `POST <service URL> · getDeviceInfo` | Cloud | `app-call run "POST <service URL> · getDeviceInfo"` | Yes | No | `AppServerHelper.getDeviceInfo` |
| `POST <service URL> · passThrough` | Cloud | `app-call run "POST <service URL> · passThrough"` | Yes | No | `AppServerHelper.passthrough` |
| `POST <service URL> · setAlias` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.setAlias` |
| `POST <service URL> · unbindDevice` | Cloud | Legacy route needs a capture | No | No | `DeviceApi.unbindDevice` |
| `POST <service URL> · uploadAccountAvatar` | Cloud | `app-call run "POST <service URL> · uploadAccountAvatar"` | Yes | No | `WebServiceV2Api.uploadAccountAvatar` |
| `POST <service URL> · uploadAppConfigInfo` | Cloud | Declaration only | No | No | `WebServiceApi.uploadAppConfigInfo` |
| `POST <service URL> · uploadDeviceAvatar` | Cloud | `app-call run "POST <service URL> · uploadDeviceAvatar"` | Yes | No | `WebServiceV2Api.uploadDeviceAvatar` |
| `POST <service URL> · uploadDeviceConfigInfo` | Cloud | `app-call run "POST <service URL> · uploadDeviceConfigInfo"` | Yes | No | `WebServiceV2Api.uploadDeviceConfigInfo` |
| `PUT /v1/families` | Cloud | `app-write home-save` | Yes | No | `FamilyApi.updateFamily` |
| `PUT /v1/families/{familyId}/rooms` | Cloud | `rooms create, rename` | Yes | Yes | `FamilyApi.updateRoom` |
| `PUT /v1/lighting-effect/customized-effect` | Cloud | `app-call run "PUT /v1/lighting-effect/customized-effect"` | Yes | No | `ThingApi.updateCustomizedEffect` |
| `PUT /v1/smarts` | Cloud | `automations save, scenes save` | Yes | Yes | `SmartApi.updateSmart` |
| `PUT /v1/things/share` | Cloud | `sharing invite` | Yes | No | `ShareApi.launchDeviceShare` |
| `PUT /v1/things/{thingName}/fullView` | Cloud | `app-call run "PUT /v1/things/{thingName}/fullView"` | Yes | No | `ThingApi.uploadPanoramaView` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/awayMode` | Cloud | `app-write thing-away-edit` | Yes | No | `ThingApi.updateAwayModeRule` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/dynamicLightEffect` | Cloud | `app-call run "PUT /v1/things/{thingName}/rules/{ruleId}/type/dynamicLightEffect"` | Yes | No | `ThingApi.updateLightEffectRule` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/guardMode` | Cloud | `app-call run "PUT /v1/things/{thingName}/rules/{ruleId}/type/guardMode"` | Yes | No | `ThingApi.updateGuardModeRule` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/musicRhythmMode` | Cloud | `app-call run "PUT /v1/things/{thingName}/rules/{ruleId}/type/musicRhythmMode"` | Yes | No | `ThingApi.updateMusicRhythmMode` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/schedule` | Cloud | `schedules edit` | Yes | No | `RobotThingApi.updateScheduleRule` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/smartControlSchedule` | Cloud | `schedules smart-edit`, `app-call run "PUT /v1/things/{thingName}/rules/{ruleId}/type/smartControlSchedule"` | Yes | No | `ThingApi.updateSmartControlScheduleRule` |
| `PUT /v1/things/{thingName}/rules/{ruleId}/type/timer` | Cloud | `app-write thing-timer-edit` | Yes | No | `ThingApi.updateTimerRule` |
| `PUT /v1/video-sharing/password` | Cloud | `app-call run "PUT /v1/video-sharing/password"` | Yes | No | `CloudVideoApiV2.changeCloudVideoSharePassword` |
| `PUT /v2/auth/acl` | Cloud | `app-call run "PUT /v2/auth/acl"` | Yes | No | `AclAuthApi.aclAuth` |
| `PUT /v2/groups` | Cloud | `groups create` | Yes | Yes | `GroupApi.createGroup` |

## Work still open

Of the 425 rows in the cloud inventory, 279 have commands and simulated
tests. There are 110 declaration-only rows with no matching call found.
Another 36 need a recording that shows the exact older request and its
service. Their names also appear in related code, often in use with a
newer service.

The two local requests now appear under discovery and transport. The Android
app calls the existing TPAP login `secureLogin`. It is counted once.
The robot uses its own HTTPS requests at the same `/app` path. That
connection has its own row and needs separate verification.

The older SDK builds some root requests with a method name inside the JSON
body. For example, the SDK code for `getIntlFwList` sends
`getSecureFwList`. Where the old SDK prepares data but the decompiled
method contains no HTTP send, the row still needs a recording.

The two legacy schedule-module real-time operations have only rejection
traces. A program can call these methods, but their successful reply fields
are still unknown. See [the legacy plug trace](https://github.com/python-kasa/python-kasa/issues/1624).
