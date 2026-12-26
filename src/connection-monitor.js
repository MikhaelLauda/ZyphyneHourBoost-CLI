import { appendFile, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = path.resolve('data');
const LOG_FILE = path.join(DATA_DIR, 'connection-history.log');
const OLD_LOG_FILE = path.join(DATA_DIR, 'connection-history.old.log');
const MAX_LOG_BYTES = 1024 * 1024;

function stamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type)?.value ?? '';
  return `${get('day')} ${get('month')} ${get('year')} / ${get('hour')}:${get('minute')}:${get('second')} ${get('dayPeriod').toUpperCase()}`;
}
function elapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return `${hours}h ${minutes}m ${seconds % 60}s`;
}
function sessionId(date = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export class ConnectionMonitor {
  constructor() {
    this.startedAt = Date.now();
    this.id = sessionId();
    this.accounts = new Map();
    this.closed = false;
    this.writeQueue = Promise.resolve();
  }

  async initialize() {
    await mkdir(DATA_DIR, { recursive: true });
    await this.recoverInterruptedSession();
    let size = 0;
    try { size = (await stat(LOG_FILE)).size; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    // Rotate only between sessions so an active session is never split.
    if (size >= MAX_LOG_BYTES) {
      await rm(OLD_LOG_FILE, { force: true });
      try { await rename(LOG_FILE, OLD_LOG_FILE); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await this.append('\n' + '='.repeat(68) + '\n                 ZYPHYNEBOOSTER SESSION\n' + '='.repeat(68) + '\n');
    await this.append(`SESSION_ID : ${this.id}\nSTARTED    : ${stamp(new Date(this.startedAt))}\nSTATUS     : RUNNING\n\n${'-'.repeat(68)}\nCONNECTION EVENTS\n${'-'.repeat(68)}\n`);
    this.record('SESSION_STARTED');
  }

  append(text) {
    this.writeQueue = this.writeQueue.then(() => appendFile(LOG_FILE, text, { encoding: 'utf8' }));
    return this.writeQueue;
  }

  async record(event, accountName = '', detail = '') {
    const account = accountName ? ` [${accountName}]` : '';
    const suffix = detail ? ` — ${String(detail).replace(/[\r\n]+/g, ' ').slice(0, 300)}` : '';
    await this.append(`[${stamp()}] ${event}${account}${suffix}\n`);
  }

  state(accountName) {
    if (!this.accounts.has(accountName)) this.accounts.set(accountName, {
      connectedSince: null, connectedMs: 0, disconnectedSince: null, disconnectedMs: 0,
      disconnects: 0, reconnectAttempts: 0, successfulReconnects: 0, recoveryMs: 0,
      authenticationStartedAt: null, authenticationWaitMs: 0,
      lastAuthentication: null, lastDisconnect: null, lastReconnect: null, longestConnectionMs: 0
    });
    return this.accounts.get(accountName);
  }

  async event(event, accountName, detail = '') {
    if (this.closed) return;
    const s = this.state(accountName);
    const now = Date.now();
    if (event === 'AUTHENTICATION_PROMPT_STARTED' || event === 'AUTHENTICATION_STARTED') {
      if (s.authenticationStartedAt === null) s.authenticationStartedAt = now;
    } else if (event === 'AUTHENTICATION_SUCCESS') {
      if (s.authenticationStartedAt !== null) {
        s.authenticationWaitMs += Math.max(0, now - s.authenticationStartedAt);
        s.authenticationStartedAt = null;
      }
      s.lastAuthentication = now;
      if (s.connectedSince === null) s.connectedSince = now;
    } else if (event === 'CONNECTION_LOST') {
      if (s.connectedSince !== null) {
        const duration = now - s.connectedSince;
        s.connectedMs += duration;
        s.longestConnectionMs = Math.max(s.longestConnectionMs, duration);
        s.connectedSince = null;
      }
      if (s.disconnectedSince === null) {
        s.disconnectedSince = now;
        s.disconnects++;
        s.lastDisconnect = now;
      }
    } else if (event === 'RECONNECT_ATTEMPT') {
      s.reconnectAttempts++;
    } else if (event === 'CONNECTION_RESTORED') {
      if (s.disconnectedSince !== null) {
        const recoveryDuration = now - s.disconnectedSince;
        s.disconnectedMs += recoveryDuration;
        s.recoveryMs += recoveryDuration;
        s.disconnectedSince = null;
      }
      s.connectedSince = now;
      s.successfulReconnects++;
      s.lastReconnect = now;
    }
    await this.record(event, accountName, detail);
  }

  async recoverInterruptedSession() {
    let content;
    try { content = await readFile(LOG_FILE, 'utf8'); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    const matches = [...content.matchAll(/^SESSION_ID : (.+)$/gm)];
    if (!matches.length) return;
    const last = matches[matches.length - 1];
    const section = content.slice(last.index);
    if (!/^STATUS\s+: RUNNING$/m.test(section) || /SESSION_STOPPED|SESSION_INTERRUPTED/.test(section)) return;
    const id = last[1].trim();
    const end = stamp();
    await this.append(`\n[${end}] SESSION_INTERRUPTED — Previous process ended without a clean shutdown\nSESSION_ID : ${id}\nSTATUS     : INTERRUPTED\nSUMMARY    : INCOMPLETE; exact end time and connection state are unknown\n`);
    await this.append('='.repeat(68) + '\n');
  }

  async finish(status = 'COMPLETED') {
    if (this.closed) return;
    this.closed = true;
    const now = Date.now();
    await this.recordFinal(status, now);
  }

  async recordFinal(status, now) {
    for (const [name, s] of this.accounts) {
      if (s.connectedSince !== null) {
        const duration = now - s.connectedSince;
        s.connectedMs += duration;
        s.longestConnectionMs = Math.max(s.longestConnectionMs, duration);
        s.connectedSince = null;
      }
      if (s.disconnectedSince !== null) {
        s.disconnectedMs += now - s.disconnectedSince;
        s.disconnectedSince = null;
      }
      if (s.authenticationStartedAt !== null) {
        s.authenticationWaitMs += Math.max(0, now - s.authenticationStartedAt);
        s.authenticationStartedAt = null;
      }
    }
    await this.append(`\n[${stamp(new Date(now))}] SESSION_STOPPED\nSTATUS     : ${status}\n\n${'-'.repeat(68)}\nSESSION SUMMARY\n${'-'.repeat(68)}\n`);
    const totalRuntimeMs = Math.max(0, now - this.startedAt);
    await this.append(`Session ID             : ${this.id}\nSession Started        : ${stamp(new Date(this.startedAt))}\nSession Ended          : ${stamp(new Date(now))}\nTotal Runtime (CLI)    : ${elapsed(totalRuntimeMs)}\n`);
    if (!this.accounts.size) await this.append('No Steam account connection events were recorded.\n');
    for (const [name, s] of this.accounts) {
      // Count the initial authentication workflow (password submission through successful
      // authentication, including Steam Guard wait) separately from connection downtime.
      const nonBoostingMs = s.authenticationWaitMs;
      const denominator = s.connectedMs + s.disconnectedMs;
      const uptime = denominator > 0 ? (s.connectedMs / denominator) * 100 : 0;
      const avgRecovery = s.successfulReconnects ? s.recoveryMs / s.successfulReconnects : 0;
      await this.append(`\nACCOUNT : ${name}\nConnected Time (Boosting) : ${elapsed(s.connectedMs)}\nActual Disconnects       : ${s.disconnects}\nActual Disconnect Time   : ${elapsed(s.disconnectedMs)}\nConnection Uptime        : ${uptime.toFixed(2)}%\nNon-Boosting Time (Authentication): ${elapsed(nonBoostingMs)}\nReconnect Attempts       : ${s.reconnectAttempts}\nSuccessful Reconnects    : ${s.successfulReconnects}\nAverage Recovery Time    : ${elapsed(avgRecovery)}\nLongest Connection       : ${elapsed(s.longestConnectionMs)}\nLast Authentication     : ${s.lastAuthentication ? stamp(new Date(s.lastAuthentication)) : 'Not recorded'}\nLast Disconnect         : ${s.lastDisconnect ? stamp(new Date(s.lastDisconnect)) : 'None'}\nLast Successful Reconnect: ${s.lastReconnect ? stamp(new Date(s.lastReconnect)) : 'None'}\n`);
    }
    await this.append('\n' + '='.repeat(68) + '\n');
    await this.writeQueue;
  }
}
