import 'dotenv/config';
import { readFile, appendFile } from 'node:fs/promises';
import { parse } from 'jsonc-parser';
import { ensureDataFiles, ACCOUNTS_FILE, DATA_DIR, validateAccountsConfig } from './config.js';
import { loadSessions, saveSessions } from './session-store.js';
import { encryptToken } from './security.js';
import { writeSessionLog } from './session-log.js';
import { SteamAccountClient } from './steam-account.js';
import { ConnectionMonitor } from './connection-monitor.js';
import { askMasked, clearAuthPrompts, closeTerminal, drawDashboard, updateDashboard } from './terminal.js';

const secret = process.env.ZYPHYNEBOOSTER_SECRET;
if (!secret || secret.length < 32 || secret.startsWith('replace_with_')) {
  console.error('ZYPHYNEBOOSTER_SECRET is missing or invalid. Copy .env.example to .env and set a random secret of at least 32 characters.');
  process.exit(1);
}

const processStartedAt = Date.now();
const clients = new Map();
let shuttingDown = false;
let sessions = {};
let sessionSaveQueue = Promise.resolve();
let monitor = null;
function duration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
function snapshot() {
  const entries = [...clients.entries()];
  const active = entries.find(([, client]) => client.status === 'BOOSTING') ?? entries[0];
  const [accountName, client] = active ?? ['Waiting for account', null];
  const boostMs = entries.reduce((max, [, item]) => Math.max(max, item.getBoostElapsedMs()), 0);
  return {
    appTimer: duration(Date.now() - processStartedAt),
    boostTimer: duration(boostMs),
    accountName,
    status: client?.status ?? 'DISCONNECTED',
    disconnectCount: client?.disconnectCount ?? 0,
    reconnectAttempts: client?.reconnectAttempts ?? 0,
    successfulReconnects: client?.successfulReconnects ?? 0,
    message: client?.status === 'BOOSTING'
      ? `${accountName}${client.profileName && client.profileName !== accountName ? ` (${client.profileName})` : ''} has been logged in, Zyphyne Hour Boost is starting ...`
      : (client?.detail || 'Waiting for Steam authentication...')
  };
}
function render() { updateDashboard(snapshot()); }
function logEvent(event, accountName, detail = '') {
  void monitor?.event(event, accountName, detail).catch(error => {
    console.error(`\nConnection history warning: ${error.message}`);
  });
}

try {
  await ensureDataFiles();
  const accountsText = (await readFile(ACCOUNTS_FILE, 'utf8')).replace(/^\uFEFF/, '');
  const accountParseErrors = [];
  const config = parse(accountsText, accountParseErrors, { allowTrailingComma: true, disallowComments: false });
  if (accountParseErrors.length) {
    const first = accountParseErrors[0];
    throw new Error(`Invalid JSON/JSONC in ${ACCOUNTS_FILE} (parse error ${first.error} at offset ${first.offset}).`);
  }
  const validation = validateAccountsConfig(config);
  if (validation.errors.length) {
    const report = [
      '[CONFIG ERROR] data/accounts.json contains invalid settings:',
      ...validation.errors.map((message, index) => `  ${index + 1}. ${message}`),
      '',
      'Fix the listed fields and run npm start again. No Steam accounts were connected.',
      'The accounts.json file has not been modified.'
    ].join('\n');
    throw new Error(report);
  }

  if (validation.warnings.length) {
    const timestamp = new Date().toISOString();
    const warningLines = validation.warnings.map(message => `[${timestamp}] CONFIG_WARNING — ${message}`);
    try {
      await appendFile(`${DATA_DIR}/config-validation.log`, `${warningLines.join('\n')}\n`, 'utf8');
    } catch (error) {
      console.error(`\n[CONFIG WARNING] Could not write data/config-validation.log: ${error.message}`);
    }
    if (!process.stdout.isTTY) {
      for (const warning of validation.warnings) console.warn(`[CONFIG WARNING] ${warning}`);
    }
  }

  const sessionLoad = await loadSessions(writeSessionLog);
  sessions = sessionLoad.sessions;
  if (sessionLoad.corrupted) {
    console.error(`\n[SESSION WARNING] ${sessionLoad.warning}`);
    console.error('[SESSION WARNING] The original sessions.json has been preserved. Saved sessions will not be used until replaced by a successful login.');
  }

  for (const account of config.accounts) {
    const client = new SteamAccountClient(account, sessions[account.accountName] ?? null, secret);
    clients.set(account.accountName, client);
    client.on('status', render);
    client.on('authenticated', () => {
      // Authentication has superseded all pre-authentication notices.
      client.detail = '';
      clearAuthPrompts();
      render();
    });
    client.on('notice', message => { client.detail = message; render(); });
    client.on('sessionDecryptFailed', error => {
      void writeSessionLog('SESSION_DECRYPT_FAILED', account.accountName, `Saved encrypted session could not be decrypted: ${error?.message ?? 'unknown error'}`);
    });
    client.on('connectionError', error => { client.detail = error?.message ?? String(error); render(); });
    client.on('refreshToken', async token => {
      try {
        await writeSessionLog('SESSION_SAVE_STARTED', account.accountName, 'Preparing encrypted session.');
        sessions[account.accountName] = encryptToken(token, secret);
        await writeSessionLog('ENCRYPTION_COMPLETED', account.accountName, 'Refresh token encrypted successfully.');
        sessionSaveQueue = sessionSaveQueue
          .catch(() => {})
          .then(() => saveSessions(sessions, account.accountName, writeSessionLog, { logStarted: false }));
        await sessionSaveQueue;
        client.encryptedSession = sessions[account.accountName];
        client.detail = 'Encrypted Steam session saved.';
        render();
      } catch (error) {
        await writeSessionLog('SESSION_SAVE_FAILED', account.accountName, `Session save pipeline failed: ${error.message}`);
        client.detail = `Could not save session: ${error.message}`;
        render();
      }
    });
  }
  if (clients.size === 0) throw new Error('No valid Steam accounts were found in data/accounts.json.');

  monitor = new ConnectionMonitor();
  await monitor.initialize();
  for (const [accountName, client] of clients) {
    client.on('authenticationPromptStarted', () => logEvent('AUTHENTICATION_PROMPT_STARTED', accountName));
    client.on('authenticationStarted', () => logEvent('AUTHENTICATION_STARTED', accountName));
    client.on('authenticationSuccess', () => logEvent('AUTHENTICATION_SUCCESS', accountName));
    client.on('authenticationFailed', message => logEvent('AUTHENTICATION_FAILED', accountName, message));
    client.on('connectionLost', () => logEvent('CONNECTION_LOST', accountName));
    client.on('connectionRestored', () => logEvent('CONNECTION_RESTORED', accountName));
    client.on('reconnectAttempt', () => logEvent('RECONNECT_ATTEMPT', accountName));
  }

  const initial = snapshot();
  drawDashboard(initial);
  const timer = setInterval(render, 1000);
  const shutdown = async signal => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(timer);
    for (const client of clients.values()) client.stop();
    closeTerminal();
    try { await monitor?.finish('COMPLETED'); }
    catch (error) { console.error(`\nCould not finalize connection history: ${error.message}`); }
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown('SIGINT'); });
  process.on('SIGTERM', () => { void shutdown('SIGTERM'); });

  // Prompt accounts sequentially so passwords and Steam Guard codes never overlap.
  for (const client of clients.values()) await client.connect();
} catch (error) {
  closeTerminal();
  console.error(`\nZyphyneBooster stopped: ${error.message}`);
  process.exit(1);
}
