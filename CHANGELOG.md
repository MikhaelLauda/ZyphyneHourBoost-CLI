# Changelog

All notable changes to ZyphyneBooster are documented here, from the first release through the current version.

## [1.0.0] - 2026-12-19

### Added
- Initial lightweight Node.js CLI foundation for Steam account activity sessions.
- Added account configuration, Steam authentication, Steam Guard handling, and game activity requests.
- Added local session storage and a PowerShell-friendly start command (`npm start`).

## [1.1.0] - 2026-12-19

### Added
- Added masked password and Steam Guard prompts using visible `X` characters.
- Added separate application-runtime and authenticated boost-session timers.
- Added JSONC account configuration support, including comments and trailing commas.
- Added encrypted refresh-token storage using AES-256-GCM.

## [1.2.0] - 2026-12-19

### Added
- Added persistent timer checkpoints across CLI restarts.

### Changed
- App Runtime and Boosting Timer could resume from saved timer data. This behavior was later removed in 1.3.0 in favor of session-only timers.

## [1.3.0] - 2026-12-19

### Changed
- Made both timers session-only: App Runtime starts at each `npm start`, and Boosting Timer starts after successful authentication and activity setup.
- Timer values are held in memory only; closing the CLI or restarting the PC resets both timers.
- Kept encrypted Steam login sessions separate from timer state.

## [1.4.0] - 2026-12-19

### Added
- Introduced a fixed, in-place terminal dashboard with a branded header, Steam profile link, application timer, Boosting Timer, account status, and activity message.

### Changed
- Replaced scrolling per-second output with targeted updates to timer and status rows.
- Cleared authentication prompt content from the visible dashboard after successful authentication.

## [1.4.1] - 2026-12-19

### Fixed
- Corrected password and Steam Guard masking so typed `X` characters remain beside their respective prompts while the dashboard refreshes.
- Preserved the terminal cursor position during live dashboard updates.

## [1.5.0] - 2026-12-20

### Fixed
- Recover from transient Steam connection errors, including `ServiceUnavailable`, instead of leaving the account permanently in `ERROR`.
- Schedule one reconnect at a time with exponential backoff and a small jitter to avoid rapid repeated requests.
- Retry using the in-memory refresh token or the encrypted saved refresh token when available.
- Retain password-based login options in process memory only until the first successful authentication, allowing a temporary first-login outage to be retried without writing the password to disk.
- Pause the Boosting Timer during connection loss and resume it only after Steam authentication and the configured activity request succeed.
- Clear pending reconnect timers and stop retrying when the user exits the CLI.

## [1.5.1] - 2026-12-20

### Changed
- Added a blank line between the CLI Timer and Boosting Timer.
- Split account name and connection status into separate labeled rows.
- Added vertical spacing between the status, activity message, and stop instruction.
- Updated the in-place dashboard refresh row positions to match the new layout; timers continue updating without redrawing the whole screen.

## [1.5.2] - 2026-12-20

### Added
- Retrieve the current Steam persona name and include it beside the account username in the dashboard activity message.
- Refresh the persona name periodically while connected so profile-name changes can be reflected without restarting the CLI.
- Preserve Unicode profile names, including emoji and non-Latin characters; their appearance depends on the terminal's font and encoding support.

### Notes
- Steam does not guarantee that profile-name changes are pushed to the CLI immediately. Periodic refreshing is used, so a change may take up to about one refresh interval (60 seconds) to appear, depending on Steam's response.

## [1.5.3] - 2026-12-20

### Fixed
- Corrected the Steam persona lookup callback handling to match the `(error, personas)` signature used by `steam-user`.
- Read the current persona name from the authenticated account details and matching Steam user persona events as additional sources.
- Kept periodic profile-name refresh enabled so display-name changes can be detected while connected.

## [1.5.4] - 2026-12-21

### Added
- Added a session disconnect counter to track distinct Steam connection outages.
- Added a reconnect-attempt counter that increments when the CLI actually calls Steam login during a recovery attempt.
- Added a successful-reconnect counter that increments when Steam authentication succeeds after a tracked outage.
- Displayed all three counters in the dashboard and included them in the non-interactive terminal output.

### Changed
- Counters reset each time `npm start` launches and remain in memory only for the current run.
- Duplicate error and disconnect events during the same outage count as one disconnect.

## [1.5.5] - 2026-12-21

### Fixed
- Prevented live dashboard refreshes from writing over password and Steam Guard prompts.
- Reused the existing dashboard after successful authentication instead of performing a second full-screen redraw.
- Refreshed the dashboard through the normal in-place update path after authentication completes, preventing duplicated dashboard rows during login.

## [1.5.6] - 2026-12-21

### Fixed
- Replaced raw ANSI save/restore cursor updates with Node.js readline cursor helpers for more reliable in-place dashboard row updates in Windows PowerShell and Console hosts.
- Ensured timer, account, status, and connection-counter refreshes clear and replace their existing dashboard rows instead of appending duplicate lines.
- Kept live dashboard updates disabled while password and Steam Guard prompts are active.

## [1.5.7] - 2026-12-21

### Fixed
- Restored the `Press CTRL + C to stop ...` instruction after successful Steam authentication.
- Cleared password and Steam Guard prompt remnants by redrawing the dashboard once authentication completes.
- Kept the password prompt before the Steam Guard prompt for password-based sign-ins; a valid saved refresh-token session may not require a password.
- Positioned the terminal cursor below the completed dashboard so subsequent updates do not overwrite its final instruction.

## [1.5.8] - 2026-12-21

### Fixed
- Kept the password prompt first and the Steam Guard prompt second for password-based authentication.
- Drained buffered terminal keystrokes between prompts to prevent stale characters from appearing in or blocking the Steam Guard input.
- Attached the raw-key input handler before resuming stdin, improving prompt responsiveness in Windows terminals.
- Hid the `Press CTRL + C to stop ...` instruction during authentication and displayed it only after successful authentication and activity setup.
- Kept the initial dashboard in the `DISCONNECTED` state while waiting for Steam authentication.

## [1.5.9] - 2026-12-21

### Fixed
- Replaced independent dashboard redraw paths with one coordinated terminal renderer so timer ticks, Steam status events, and authentication events update the same dashboard instead of printing duplicate rows.
- Kept the CLI Timer live while password and Steam Guard prompts are active; the Boosting Timer remains at zero until Steam authentication and activity setup succeed.
- Kept the initial account dashboard in `DISCONNECTED` while waiting for the password.
- Preserved only the masked password entry while the Steam Guard prompt is displayed, then cleared authentication prompt history after successful authentication.
- Displayed the email-verification notice and Steam Guard prompt in the dashboard without writing over the input line.
- Ensured the authenticated dashboard contains one copy of each row and one `Press CTRL + C to stop ...` instruction.

## [1.5.10] - 2026-12-21

### Fixed
- Changed dashboard refreshes to update only rows whose displayed content changed, rather than clearing and printing the entire dashboard on every timer tick.
- Kept the existing authentication prompts, dashboard layout, timer behavior, and Steam connection workflow unchanged.


## [1.5.11] - 2026-12-21

### Fixed
- Corrected in-place dashboard row replacement for Windows PowerShell by batching absolute cursor positioning and line clearing into a single terminal write.
- Prevented updated CLI Timer, Boosting Timer, and status values from being appended as duplicate rows after Steam Guard authentication and session-save events.
- Kept the existing authentication flow, timer calculations, dashboard content, and Steam connection behavior unchanged.

## [1.5.12] - 2026-12-21

### Fixed
- Kept timer, account, status, counter, and activity rows at fixed terminal coordinates while authentication prompt rows are added or removed.
- Replaced variable-length row-diff rendering with explicit fixed-row updates and cleanup of the previous authentication-prompt area.
- Cleared pre-authentication notice text when Steam authentication succeeds so the authenticated dashboard shows only the BOOSTING activity message.
- Preserved the password and Steam Guard sequence, timer calculations, and Steam connection behavior.


## [1.5.13] - 2026-12-21

### Fixed
- Reworked terminal row updates to use Node.js readline cursor and line-clear helpers for each fixed dashboard row.
- Removed retained masked password and Steam Guard prompt history; submitted prompts are cleared instead of remaining beneath the dashboard.
- Kept the authentication notice and WAITING_FOR_CODE status transient; the authenticated dashboard replaces them with the BOOSTING state and activity message.
- Preserved the existing authentication sequence, session handling, timer calculations, and Steam connection behavior.

## [1.5.14] - 2026-12-23

### Security
- Added dependency overrides for `adm-zip` (`0.6.1`) and `protobufjs` (`7.6.6`) to address the reported vulnerable dependency versions.
- Kept `steam-user` on the existing `5.3.x` line; no forced major-version downgrade.

### Changed
- Updated the package and lockfile version to `1.5.14`.
- Refreshed the release lockfile using the dependency tree verified with `npm ci`, `npm ls`, and `npm audit`.
- Preserved the existing authentication flow, Steam Guard prompts, timers, reconnect behavior, and terminal dashboard without feature or UI changes.

## [1.5.15] - 2026-12-25

### Added
- Added a single Notepad-readable `data/connection-history.log` containing multiple timestamped sessions separated by clear dividers.
- Added per-account connection monitoring for initial authentication, connection losses, reconnect attempts, successful reconnects, connected time, disconnected time, longest connection, and last-event timestamps.
- Added an automatic session summary to the same log after a normal Ctrl+C or termination-signal shutdown.
- Added interrupted-session detection on the next launch when a previous session has no clean stop record.
- Added approximately 1 MB log rotation between sessions, preserving the previous log as `data/connection-history.old.log`; an active session is never split across files.

### Changed
- Kept the existing terminal dashboard, authentication prompts, timers, and Steam reconnect workflow unchanged.
- Kept connection logging local and dependency-free.


### Fixed
- Revised session summary calculations to report total CLI runtime, boosting/connected time, confirmed disconnect count and downtime, and connection uptime calculated only from connected time plus confirmed disconnect downtime.
- Reported the authentication workflow duration (from the password prompt through successful authentication, including password entry and Steam Guard wait) separately as non-boosting time so authentication does not reduce connection uptime or inflate network downtime.

## [1.5.16] - 2026-12-25

### Security
- Added defensive loading and structural validation for encrypted session records; malformed session files are preserved instead of being silently replaced.
- Added safe session writes through an exclusive temporary file (`data/sessions.json.tmp`), file flush, and validation before replacement.
- Preserved abandoned temporary files for diagnosis and retained a corrupt original session file with a timestamped `.corrupt-*` name if a replacement is required after a successful login.
- Kept existing encrypted sessions for other accounts when updating one account's refresh token.
- Kept the existing AES-256-GCM format and `ZYPHYNEBOOSTER_SECRET`; no automatic secret generation or key rotation was introduced.

### Changed
- Updated the package version to 1.5.16.
- Kept the dashboard, authentication prompts, timers, reconnect behavior, and connection-history logging unchanged.

### Fixed
- Sent configured AppIDs as structured Steam game entries and mapped `customTitle` to `game_extra_info`, keeping the real game identity on the main profile while requesting the custom subtitle in Friends & Chat.
- Applied the configured persona state after the game-activity request on login and reconnect to help keep Friends & Chat Online while boosting.

### Added
- Added optional per-account `autoReplyMessage` for incoming direct friend messages. `null` or an empty string disables automatic replies.
- Added a per-sender cooldown to prevent repeated replies during rapid message bursts.

### Notes
- Steam controls whether `game_extra_info` is displayed in Friends & Chat; the client cannot guarantee Steam will publish or retain it.
- Auto-replies use the installed `steam-user` SteamChatRoomClient direct-message event and send API.

## [1.5.17] - 2026-12-26

### Added
- Added `data/session.log` with timestamped records for session loading, encryption, safe temporary-file creation and validation, final replacement, successful completion, save failures, decryption failures, and preservation of corrupt or abandoned files.
- Kept session logging best-effort: diagnostic logging failures never interrupt authentication, encrypted session storage, or boosting.
- Kept session diagnostics free of passwords, Steam Guard codes, refresh tokens, decrypted session contents, and the encryption secret.

### Changed
- Reused the 1.5.16 patched build as the release base, retaining the `game_extra_info` custom Friends & Chat subtitle and optional `autoReplyMessage` behavior.
- Preserved the 1.5.16 security safeguards, AES-256-GCM format, and existing `ZYPHYNEBOOSTER_SECRET`.
- Kept the dashboard, authentication prompts, timers, reconnect behavior, and connection-history format unchanged.


## [1.5.18] - 2026-12-31

### Added
- Added pre-connection validation for all configured accounts, including account names, game AppIDs, the 32-game limit, persona states, and optional field types.
- Added aggregated configuration errors with account and field references; startup stops before any Steam account connects when validation fails.
- Added warnings for duplicate game IDs and records them in `data/config-validation.log`.

### Changed
- Treat duplicate account names as configuration errors and compare names case-insensitively after trimming whitespace.
- Removed silent skipping of invalid account entries; configuration is validated as a whole before client creation.
- Kept `data/accounts.json` unchanged by validation; no automatic corrections or rewrites are performed.
- Preserved the existing dashboard, authentication workflow, session encryption, reconnect logic, timers, and boosting behavior.
