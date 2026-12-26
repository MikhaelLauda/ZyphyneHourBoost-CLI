import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
const SESSION_LOG = path.join(DATA_DIR, 'session.log');

function timestamp() {
  const date = new Date();
  return new Intl.DateTimeFormat('en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  }).format(date);
}

export async function writeSessionLog(event, accountName = null, detail = '') {
  const safeEvent = String(event).replace(/[^A-Z0-9_]/gi, '_').toUpperCase();
  const safeAccount = accountName
    ? ` [${String(accountName).replace(/[\r\n\[\]]/g, '_')}]`
    : '';
  const safeDetail = detail
    ? ` — ${String(detail).replace(/[\r\n\t]/g, ' ').slice(0, 240)}`
    : '';
  const line = `[${timestamp()}] ${safeEvent}${safeAccount}${safeDetail}\n`;
  try {
    await mkdir(DATA_DIR, { recursive: true });
    await appendFile(SESSION_LOG, line, { encoding: 'utf8', mode: 0o600 });
  } catch {
    // Session diagnostics must never interrupt authentication, saving, or boosting.
  }
}
