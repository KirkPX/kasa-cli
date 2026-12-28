# Security policy

Report a vulnerability privately through
[GitHub's security advisory form](https://github.com/KirkPX/kasa-cli/security/advisories/new).
Do not open a public issue. Only the latest release is supported.

## How the CLI handles passwords

- `kasa login` and `kasa wifi-password` save passwords to the OS keychain.
- Where the keychain is closed, such as over SSH on macOS, the password goes to a
  credentials file in the settings folder. On macOS and Linux only you can read
  that file (mode 600, in a folder with mode 700). On Windows it relies on your
  profile folder's permissions.
- Environment variables can supply the account and Wi-Fi passwords for a single run.
- Error messages and logs do not show the passwords.
- The sign-in page listens on `127.0.0.1` only, and accepts a password only with a
  one-time value that it issues itself.

The settings file never holds passwords.
