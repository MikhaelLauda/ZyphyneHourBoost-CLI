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
