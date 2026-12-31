# ZyphyneBooster CLI

## Screenshot

![Input Password](Starting%20the%20Hour%20Boost.png)
![Input Password](Input%20Password.png)
![Input Password](Input%20Steam%20Guard%20Code.png)
![Input Password](Boosting%20Process.png)
![Input Password](Boosting%20Working.png)

A lightweight Node.js command-line application for Steam account activity sessions. The CLI does not start a browser or Chromium.

## Requirements

- Node.js 20 or newer
- npm
- A Steam account you are authorized to use

## Install on Windows / PowerShell

```powershell
npm install
Copy-Item .env.example .env
New-Item -ItemType Directory -Force data
Copy-Item example.accounts.json data/accounts.json
```

Generate a private encryption secret:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Put the generated value after `ZYPHYNEBOOSTER_SECRET=` in `.env`. Do not share or commit `.env`.

Edit `data/accounts.json` with your Steam login and AppIDs. JSONC comments are supported (including `//` comments).

Before connecting, ZyphyneBooster validates every account entry. Account names must be non-empty and unique (case-insensitive), `games` must be an array with no more than 32 positive integer AppIDs, `personaState` must be an integer from 0 to 6 when supplied, and `customTitle`, `sharedSecret`, and `autoReplyMessage` must be strings or `null` when supplied. All detected errors are displayed together and startup stops before connecting to Steam. Duplicate game IDs are warnings, recorded in `data/config-validation.log`; they do not stop startup. Validation never edits or rewrites `data/accounts.json`.
`customTitle` is sent as Steam's `game_extra_info` for the first configured AppID, while the real AppID remains the game identity on the main profile. `autoReplyMessage` is an optional reply to incoming direct friend messages; set it to `null` or an empty string to disable it.

```jsonc
{
  "accounts": [
    {
      "accountName": "your_steam_login",
      "games": [730, 570],
      "customTitle": "Playing With Your Heart",
      "personaState": 1,
      "sharedSecret": null,
      "autoReplyMessage": null
    }
  ]
}
```

Then start it:

```powershell
npm start
```

## Terminal display

The CLI uses one coordinated terminal renderer for the dashboard, timers, Steam status events, and authentication prompts. The CLI Timer continues updating while you enter a password or Steam Guard code; the Boosting Timer stays at zero until authentication and activity setup succeed. During email verification, the masked password entry and verification notice remain visible above the Steam Guard prompt. After successful authentication, prompt history is cleared and the dashboard shows one copy of each row and one stop instruction. A modern PowerShell terminal with ANSI escape support is recommended.

## Steam connection recovery

- Recoverable Steam outages (including `ServiceUnavailable`) trigger automatic reconnect attempts with exponential backoff.
- Only one reconnect attempt is scheduled at a time.
- The client prefers an in-memory refresh token, then the encrypted saved refresh token. During the initial login only, the password is retained in process memory until authentication succeeds so a temporary first-login outage can be retried; it is never written to disk.
- Invalid credentials and recognized authentication failures are not retried indefinitely.
- The Boosting Timer pauses during disconnection and resumes only after authentication and the activity request are accepted.

## Login and timers

- Password and Steam Guard prompts mask typed characters with `X`; they are not printed in clear text.
- A Steam Guard prompt appears only when Steam requests a code. If you have a mobile authenticator shared secret configured, a time-based code is generated automatically for password login.
- When Steam sends a refresh token, it is encrypted with AES-256-GCM and saved to `data/sessions.json`. Later launches try that saved session first.
- **App Runtime** starts at `00:00:00` every time you run `npm start` and counts only while this CLI process is running.
- **Boost Session Timer** starts at `00:00:00` after Steam authentication and the configured activity request are active. It counts only while the account remains connected and active in this run; it pauses on disconnect.
- Neither timer is saved to disk. Pressing Ctrl+C, closing PowerShell, or restarting the PC ends the timer session. The next `npm start` begins both timers from zero (the boost timer waits for successful Steam authentication). Saved Steam login sessions remain separate and can still be reused.

The boost timer is a local session estimate, not a Steam-confirmed playtime measurement. Steam may update displayed game hours later, and the CLI cannot guarantee that Steam records every minute as playtime.

## Files and security

- `.env` stores the encryption key. Keep it private.
- `data/accounts.json` stores account names, AppIDs, and (if configured) the Steam Guard shared secret. The shared secret is plaintext in this version; leave it `null` unless you understand the risk and protect the file.
- `data/sessions.json` stores encrypted refresh tokens.
- `data/session.log` records timestamped session-store load, encryption, temporary-file validation, replacement, failure, corruption-preservation, and decryption events. It never records passwords, Steam Guard codes, refresh tokens, or encryption secrets; logging is best-effort and cannot interrupt boosting.
- `data/config-validation.log` records duplicate-game-ID warnings. Invalid account configuration is reported in the terminal and prevents Steam connections; the validator does not change `data/accounts.json`.
- Session updates are written to `data/sessions.json.tmp`, validated, and then moved into place. A failed save does not intentionally truncate the previous session file. Abandoned temporary files are preserved with a `.stale-*` suffix. If the main JSON file is corrupted, it is preserved with a `.corrupt-*` suffix when a successful login produces a replacement; the application does not silently delete it.
- No timer data file is created. Timer values exist only in memory for the current run. Losing or changing `ZYPHYNEBOOSTER_SECRET` makes saved tokens unreadable; sign in again to create a new session.
- Passwords and one-time Steam Guard codes are not written to project files. Auto-replies apply only to incoming direct friend messages and are rate-limited per sender.
- Never paste passwords, Steam Guard codes, shared secrets, or refresh tokens into chat or logs.
- Steam may invalidate a saved session or request reauthentication. If the saved session expires after a successful login, stop and start the CLI again to enter your password.

## Notes

This CLI conversion intentionally excludes the original web UI, SQLite/Drizzle database, QR login flow, and chat interface. It is not affiliated with Valve or Steam. Use it in accordance with Steam's terms and applicable game policies.

## Connection history and test summaries

ZyphyneBooster maintains a single Notepad-readable log at `data/connection-history.log`. Each `npm start` run appends a new session section with local timestamps. Connection events are recorded as they occur, and a per-account summary is appended after a normal Ctrl+C or termination-signal shutdown. Sessions are not split at midnight.

If a previous run ended without a clean shutdown, the next launch marks that session as interrupted; the missing end time and any unobserved connection state are not guessed. When the existing log is at least 1 MB, it is rotated before the next session: the previous log becomes `data/connection-history.old.log` and a fresh current log is created. Rotation happens between sessions so an active session remains together. The next rotation replaces the older backup.

