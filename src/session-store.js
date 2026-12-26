import { readFile, rename, access, chmod, open } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { SESSIONS_FILE } from './config.js';

const TEMP_FILE = `${SESSIONS_FILE}.tmp`;

function isSessionMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseSessionFile(content) {
  const parsed = JSON.parse(content.replace(/^\uFEFF/, ''));
  if (!isSessionMap(parsed)) throw new Error('Session file must contain a JSON object keyed by account name.');
  return parsed;
}

async function logEvent(onEvent, event, accountName = null, detail = '') {
  try {
    if (typeof onEvent === 'function') await onEvent(event, accountName, detail);
  } catch {
    // Logging is diagnostic only and must never affect session operations.
  }
}

export async function loadSessions(onEvent = null) {
  try {
    const content = await readFile(SESSIONS_FILE, 'utf8');
    try {
      const sessions = parseSessionFile(content);
      await logEvent(onEvent, 'SESSION_LOAD_SUCCESS', null, 'Encrypted session file loaded.');
      return { sessions, corrupted: false };
    } catch (error) {
      await logEvent(onEvent, 'SESSION_LOAD_FAILED', null, `Session file validation failed: ${error.message}`);
      return { sessions: {}, corrupted: true, warning: error.message };
    }
  } catch (error) {
    if (error.code === 'ENOENT') {
      await logEvent(onEvent, 'SESSION_LOAD_FAILED', null, 'Session file does not exist yet; starting with an empty session store.');
      return { sessions: {}, corrupted: false };
    }
    await logEvent(onEvent, 'SESSION_LOAD_FAILED', null, `Could not read session file: ${error.message}`);
    throw error;
  }
}

async function exists(file) {
  try { await access(file); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function validateTempFile() {
  const content = await readFile(TEMP_FILE, 'utf8');
  parseSessionFile(content);
}

export async function saveSessions(sessions, accountName = null, onEvent = null, options = {}) {
  if (!isSessionMap(sessions)) throw new Error('Refusing to save invalid session data.');
  if (options.logStarted !== false) {
    await logEvent(onEvent, 'SESSION_SAVE_STARTED', accountName, 'Preparing encrypted session file.');
  }

  const payload = `${JSON.stringify(sessions, null, 2)}\n`;
  if (await exists(TEMP_FILE)) {
    const stale = `${TEMP_FILE}.stale-${Date.now()}-${randomBytes(3).toString('hex')}`;
    await rename(TEMP_FILE, stale);
    await logEvent(onEvent, 'STALE_TEMP_PRESERVED', accountName, `Abandoned temporary file preserved as ${pathName(stale)}.`);
  }

  let handle;
  try {
    handle = await open(TEMP_FILE, 'wx', 0o600);
    await logEvent(onEvent, 'TEMP_FILE_CREATED', accountName, 'Temporary session file created exclusively.');
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    try { await chmod(TEMP_FILE, 0o600); } catch { /* Windows permissions use the current user ACL. */ }
    await validateTempFile();
    await logEvent(onEvent, 'TEMP_FILE_VALIDATED', accountName, 'Temporary session data passed JSON and structure validation.');

    let corruptBackup = null;
    if (await exists(SESSIONS_FILE)) {
      try {
        parseSessionFile(await readFile(SESSIONS_FILE, 'utf8'));
      } catch {
        corruptBackup = `${SESSIONS_FILE}.corrupt-${Date.now()}`;
        await rename(SESSIONS_FILE, corruptBackup);
        await logEvent(onEvent, 'CORRUPT_FILE_PRESERVED', accountName, `Malformed original session file preserved as ${pathName(corruptBackup)}.`);
      }
    }

    try {
      await rename(TEMP_FILE, SESSIONS_FILE);
      try { await chmod(SESSIONS_FILE, 0o600); } catch { /* Windows permissions use the current user ACL. */ }
      await logEvent(onEvent, 'ORIGINAL_SESSION_REPLACED', accountName, 'Validated temporary file moved into place.');
      await logEvent(onEvent, 'SESSION_SAVE_COMPLETED', accountName, 'Safe encrypted session save completed.');
    } catch (error) {
      if (corruptBackup && !(await exists(SESSIONS_FILE))) {
        try { await rename(corruptBackup, SESSIONS_FILE); } catch { /* Keep preserved corrupt copy if restoration fails. */ }
      }
      throw error;
    }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await logEvent(onEvent, 'SESSION_SAVE_FAILED', accountName, `Safe session save failed: ${error.message}`);
    throw new Error(`Safe session save failed; the existing session file was preserved where possible: ${error.message}`);
  }
}

function pathName(file) {
  return file.split(/[\\/]/).pop();
}
