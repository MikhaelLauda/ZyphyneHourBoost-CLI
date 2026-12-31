import { readFile, writeFile, mkdir, chmod } from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'jsonc-parser';

export const DATA_DIR = path.resolve('data');
export const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
export const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

export async function ensureDataFiles() {
  await mkdir(DATA_DIR, { recursive: true });
  try { await readFile(ACCOUNTS_FILE); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writePrivateJson(ACCOUNTS_FILE, { accounts: [] });
  }
  try { await readFile(SESSIONS_FILE); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writePrivateJson(SESSIONS_FILE, {});
  }
}

export async function readJson(file, fallback) {
  try {
    const content = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    const errors = [];
    const value = parse(content, errors, { allowTrailingComma: true, disallowComments: false });
    if (errors.length) {
      const first = errors[0];
      throw new Error(`Invalid JSON/JSONC in ${file} (parse error ${first.error} at offset ${first.offset}).`);
    }
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function writePrivateJson(file, value) {
  await writeFile(file, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  try { await chmod(file, 0o600); } catch { /* Windows ACLs are managed by the current user. */ }
}

/** Validate account configuration without modifying the supplied object. */
export function validateAccountsConfig(config) {
  const errors = [];
  const warnings = [];

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { errors: ['Root configuration must be a JSON object.'], warnings };
  }
  if (!Array.isArray(config.accounts)) {
    return { errors: ['accounts: expected an array of account objects.'], warnings };
  }
  if (config.accounts.length === 0) {
    return { errors: ['accounts: at least one account must be configured.'], warnings };
  }

  const accountNames = new Map();
  config.accounts.forEach((account, index) => {
    const label = `Account #${index + 1}`;
    if (!account || typeof account !== 'object' || Array.isArray(account)) {
      errors.push(`${label}: expected an account object.`);
      return;
    }

    const name = account.accountName;
    const validName = typeof name === 'string' && name.trim().length > 0;
    if (!validName) {
      errors.push(`${label} (accountName): must be a non-empty string.`);
    } else if (name !== name.trim()) {
      errors.push(`${label} (accountName): must not contain leading or trailing whitespace.`);
    } else {
      const normalized = name.trim().toLowerCase();
      if (accountNames.has(normalized)) {
        errors.push(`${label} (accountName): duplicate account name ${JSON.stringify(name.trim())}; it also appears in Account #${accountNames.get(normalized)}.`);
      } else {
        accountNames.set(normalized, index + 1);
      }
    }

    const accountLabel = validName ? `Account ${JSON.stringify(name.trim())}` : label;
    if (!Array.isArray(account.games)) {
      errors.push(`${accountLabel} (games): must be an array of Steam AppIDs.`);
    } else {
      if (account.games.length > 32) {
        errors.push(`${accountLabel} (games): contains ${account.games.length} entries; the maximum is 32.`);
      }
      const seenGames = new Set();
      account.games.forEach((gameId, gameIndex) => {
        if (!Number.isSafeInteger(gameId) || gameId <= 0) {
          errors.push(`${accountLabel} (games[${gameIndex}]): expected a positive integer Steam AppID.`);
          return;
        }
        if (seenGames.has(gameId)) {
          warnings.push(`${accountLabel}: duplicate game ID ${gameId} at games[${gameIndex}]; duplicate entries may be redundant.`);
        } else {
          seenGames.add(gameId);
        }
      });
    }

    if (account.personaState !== undefined &&
        (!Number.isInteger(account.personaState) || account.personaState < 0 || account.personaState > 6)) {
      errors.push(`${accountLabel} (personaState): expected an integer from 0 to 6.`);
    }

    for (const field of ['customTitle', 'sharedSecret', 'autoReplyMessage']) {
      const value = account[field];
      if (value !== undefined && value !== null && typeof value !== 'string') {
        errors.push(`${accountLabel} (${field}): expected a string or null.`);
      } else if (field === 'sharedSecret' && typeof value === 'string' && !value.trim()) {
        errors.push(`${accountLabel} (sharedSecret): use null when no authenticator secret is configured, or provide a non-empty string.`);
      }
    }
  });

  return { errors, warnings };
}
