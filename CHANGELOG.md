# Changelog

## 0.1.0

First release.

- `kasa login` signs in through the browser and stores the key in the OS keychain.
- `kasa doctor` checks the install, the settings file and the credential store.
- A settings file sets the base URL, the account, read-only mode and the request timeout.

- Add Kasa account verification, cloud device status, and factory EP25 setup over TPAP.
- Read nearby Wi-Fi networks and restore the computer’s original network after setup.
- Diagnose Kasa devices locally and through TP-Link. Add guarded power and factory setup repairs.
- Add guarded on, off, and three-cycle blink commands for local outlets.
- Retry the original Wi-Fi network for up to 45 seconds and wait for an IPv4 address.
