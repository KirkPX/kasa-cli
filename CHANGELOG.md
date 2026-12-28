# Changelog

## 0.1.3

- Update the library that keeps your sign-in in the system keychain. `@noble/curves` is updated too.

## 0.1.2

- Install and update with one line, with no Git and no build. See the README.
- Error messages hide sign-in tokens and keys, as well as a password inside an address.
- `kasa auth --login --api-key -` reads the account from standard input, so it stays out of shell history.

## 0.1.1

- A service that asks for a wait of more than a minute no longer makes the command sit silent. It stops
  and says the service is limiting requests.
- Validate account JSON in `kasa auth --api-key` so a plain string cannot corrupt stored credentials.
- Reuse non-expired saved TP-Link sessions without an extra `getAccountInfo` probe on every command, while still verifying in `login`/`whoami` and refreshing once on rejection.
- Add help descriptions to all `kasa rooms` subcommands and lazy-load the cloud app catalog only when `app-call` needs it.
- Rewrite the README and package description, merge duplicate sections, and place all sections in the standard order.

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
