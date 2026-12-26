import SteamUser from 'steam-user';
import SteamTotp from 'steam-totp';
import { EventEmitter } from 'node:events';
import { askMasked } from './terminal.js';
import { decryptToken } from './security.js';

export class SteamAccountClient extends EventEmitter {
  constructor(account, encryptedSession, secret) {
    super();
    this.account = account;
    this.encryptedSession = encryptedSession;
    this.secret = secret;
    this.client = new SteamUser({ dataDirectory: null, autoRelogin: false });
    this.status = 'DISCONNECTED';
    this.detail = '';
    this.boostStartedAt = null;
    this.boostAccumulatedMs = 0;
    this.reconnectAttempt = 0;
    this.disconnectCount = 0;
    this.reconnectAttempts = 0;
    this.successfulReconnects = 0;
    this.connectionOutageActive = false;
    this.reconnectTimer = null;
    this.lastLoginOptions = null;
    this.refreshTokenMemory = null;
    this.stopping = false;
    this.loginInProgress = false;
    this.guardPromptActive = false;
    this.profileName = '';
    this.profileRefreshTimer = null;
    this.hasAuthenticated = false;
    this.bindEvents();
  }

  setStatus(status, detail = '') {
    this.status = status;
    this.detail = detail;
    this.emit('status', { status, detail });
  }

  startBoostClock() {
    if (this.boostStartedAt === null) this.boostStartedAt = Date.now();
  }

  pauseBoostClock() {
    if (this.boostStartedAt !== null) {
      this.boostAccumulatedMs += Date.now() - this.boostStartedAt;
      this.boostStartedAt = null;
    }
  }

  getBoostElapsedMs() {
    return this.boostAccumulatedMs + (this.boostStartedAt === null ? 0 : Date.now() - this.boostStartedAt);
  }

  bindEvents() {
    this.client.on('loggedOn', () => {
      const wasReconnect = this.connectionOutageActive && this.hasAuthenticated;
      if (wasReconnect) {
        this.successfulReconnects += 1;
        this.emit('connectionRestored');
      } else if (!this.hasAuthenticated) {
        this.emit('authenticationSuccess');
      }
      this.connectionOutageActive = false;
      this.hasAuthenticated = true;
      if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
      this.reconnectAttempt = 0;
      // Once authenticated, discard the password from memory. Reconnects use the refresh token.
      this.lastLoginOptions = null;
      this.startProfileNameRefresh();
      const games = [...(this.account.games ?? [])]
        .map(value => Number(value))
        .filter(value => Number.isInteger(value) && value > 0);
      if (games.length) {
        // Keep the actual AppID as the game identity. game_extra_info is the
        // separate Friends & Chat subtitle requested by the account config.
        const gameEntries = games.map((appId, index) => ({
          game_id: appId,
          ...(index === 0 && typeof this.account.customTitle === 'string' && this.account.customTitle.trim()
            ? { game_extra_info: this.account.customTitle.trim() }
            : {})
        }));
        this.client.gamesPlayed(gameEntries);
        // Publish Online after game activity so the Friends & Chat persona is
        // explicitly set after Steam receives the game-session request.
        this.client.setPersona(this.account.personaState ?? 1);
        this.startBoostClock();
        this.setStatus('BOOSTING', `Steam login accepted ... activity request sent (${games.join(', ')})`);
      } else {
        this.client.setPersona(this.account.personaState ?? 1);
        this.pauseBoostClock();
        this.setStatus('ONLINE', 'Steam login accepted ... no games configured');
      }
      this.emit('authenticated');
    });

    this.client.on('accountInfo', info => {
      // steam-user exposes the latest account details on client.accountInfo;
      // the event payload is not relied on because versions may emit no payload.
      const name = info?.name ?? this.client.accountInfo?.name;
      if (typeof name === 'string' && name.trim()) this.setProfileName(name);
    });

    this.client.on('user', (steamID, user) => {
      if (this.client.steamID && steamID?.getSteamID64?.() === this.client.steamID.getSteamID64()) {
        if (typeof user?.player_name === 'string' && user.player_name.trim()) this.setProfileName(user.player_name);
      }
    });

    this.client.on('refreshToken', token => {
      this.refreshTokenMemory = token;
      this.emit('refreshToken', token);
    });

    this.autoReplyLastSent = new Map();
    this.client.chat?.on('friendMessage', message => {
      const reply = typeof this.account.autoReplyMessage === 'string'
        ? this.account.autoReplyMessage.trim()
        : '';
      if (!reply || !message || message.local_echo || this.stopping || !this.hasAuthenticated) return;
      const senderID = message.steamid_friend;
      if (!senderID) return;
      const senderKey = senderID.getSteamID64?.() ?? String(senderID);
      const now = Date.now();
      // Limit to one automatic response per sender every 30 seconds.
      if (now - (this.autoReplyLastSent.get(senderKey) ?? 0) < 30_000) return;
      this.autoReplyLastSent.set(senderKey, now);
      if (this.autoReplyLastSent.size > 500) {
        for (const [key, sentAt] of this.autoReplyLastSent) {
          if (now - sentAt > 60 * 60_000) this.autoReplyLastSent.delete(key);
        }
      }
      try {
        const sendResult = this.client.chat.sendFriendMessage(senderID, reply);
        Promise.resolve(sendResult).catch(error => {
          this.emit('notice', `Could not send auto-reply: ${error.message}`);
        });
        if (message.server_timestamp && typeof this.client.chat.ackFriendMessage === 'function') {
          this.client.chat.ackFriendMessage(senderID, message.server_timestamp);
        }
      } catch (error) {
        this.emit('notice', `Could not send auto-reply: ${error.message}`);
      }
    });

    this.client.on('steamGuard', async (domain, callback, lastCodeWrong) => {
      if (this.guardPromptActive) return;
      this.guardPromptActive = true;
      this.setStatus('WAITING_FOR_CODE', domain ? `Email verification code sent to ${domain}` : 'Steam Guard code required');
      if (lastCodeWrong) this.emit('notice', 'Steam rejected the previous Steam Guard code. Try the current code.');
      try {
        const code = await askMasked(`Enter your Steam Guard Code : `, 'X');
        if (!code) throw new Error('No Steam Guard code entered.');
        callback(code);
        this.setStatus('CONNECTING', 'Steam Guard code submitted ... waiting for Steam ...');
      } catch (error) {
        this.setStatus('ERROR', error.message);
      } finally {
        this.guardPromptActive = false;
      }
    });

    this.client.on('error', error => {
      this.stopProfileNameRefresh();
      this.pauseBoostClock();
      const message = error?.message ?? String(error);
      this.emit('connectionError', error);
      if (!this.hasAuthenticated) this.emit('authenticationFailed', message);
      if (this.isRecoverableError(error)) {
        this.markConnectionLost();
        this.scheduleReconnect(`Steam temporarily unavailable: ${message}`);
      } else {
        this.setStatus('ERROR', message);
      }
    });

    this.client.on('disconnected', (eresult, message) => {
      this.stopProfileNameRefresh();
      this.pauseBoostClock();
      const detail = `${message ?? 'Steam disconnected'}${eresult !== undefined ? ` (result ${eresult})` : ''}`;
      if (!this.stopping) {
        this.markConnectionLost();
        this.scheduleReconnect(detail);
      }
      else this.setStatus('DISCONNECTED', detail);
    });
  }

  markConnectionLost() {
    if (!this.connectionOutageActive) {
      this.connectionOutageActive = true;
      this.disconnectCount += 1;
      if (this.hasAuthenticated) this.emit('connectionLost');
    }
  }

  setProfileName(name) {
    if (typeof name !== 'string' || !name.trim()) return;
    const nextName = name.trim();
    if (nextName === this.profileName) return;
    this.profileName = nextName;
    this.emit('profileName', nextName);
  }

  refreshProfileName() {
    if (this.stopping || !this.client.steamID || typeof this.client.getPersonas !== 'function') return;
    try {
      // steam-user callback signature is (error, personas), not (personas).
      this.client.getPersonas([this.client.steamID], (error, personas) => {
        if (error) {
          this.emit('notice', `Could not refresh Steam profile name: ${error.message}`);
          return;
        }
        const steamID64 = this.client.steamID.getSteamID64();
        const persona = personas?.[steamID64];
        const name = persona?.player_name ?? persona?.name;
        if (typeof name === 'string' && name.trim()) this.setProfileName(name);
      });
    } catch (error) {
      this.emit('notice', `Could not refresh Steam profile name: ${error.message}`);
    }
  }

  startProfileNameRefresh() {
    this.stopProfileNameRefresh();
    // accountInfo is the initial source; getPersonas periodically checks for later name changes.
    const accountInfoName = this.client.accountInfo?.name;
    if (typeof accountInfoName === 'string' && accountInfoName.trim()) this.setProfileName(accountInfoName);
    this.refreshProfileName();
    this.profileRefreshTimer = setInterval(() => this.refreshProfileName(), 60_000);
    this.profileRefreshTimer.unref?.();
  }

  stopProfileNameRefresh() {
    if (this.profileRefreshTimer) clearInterval(this.profileRefreshTimer);
    this.profileRefreshTimer = null;
  }

  async login(password = null, refreshToken = null, isReconnect = false) {
    if (this.loginInProgress || this.stopping) return;
    this.loginInProgress = true;
    this.setStatus('CONNECTING', 'Connecting to Steam');
    if (!isReconnect && !this.hasAuthenticated) this.emit('authenticationStarted');
    const options = refreshToken
      ? { refreshToken }
      : { accountName: this.account.accountName, password };
    // Keep password-based options only until the first successful login, in memory only.
    if (!refreshToken) this.lastLoginOptions = { ...options };
    if (!refreshToken && this.account.sharedSecret) {
      options.twoFactorCode = SteamTotp.generateAuthCode(this.account.sharedSecret);
    }
    try {
      if (isReconnect) {
        this.reconnectAttempts += 1;
        this.emit('reconnectAttempt');
      }
      this.client.logOn(options);
    } catch (error) {
      this.setStatus('ERROR', error.message);
      this.loginInProgress = false;
      throw error;
    }
    setTimeout(() => { this.loginInProgress = false; }, 5000).unref?.();
  }

  async connect(isReconnect = false) {
    if (this.stopping) return;
    let token = this.refreshTokenMemory;
    if (!token && this.encryptedSession) {
      try {
        token = decryptToken(this.encryptedSession, this.secret);
      } catch (error) {
        this.emit('sessionDecryptFailed', error);
        this.emit('notice', `Saved session unavailable: ${error.message}`);
        this.encryptedSession = null;
      }
    }
    if (token) {
      await this.login(null, token, isReconnect);
      return;
    }
    if (isReconnect && this.lastLoginOptions?.password) {
      await this.login(this.lastLoginOptions.password, null, true);
      return;
    }
    if (isReconnect) {
      this.pauseBoostClock();
      this.setStatus('LOGIN_REQUIRED', 'Steam session expired ... stop and restart to sign in again');
      return;
    }
    this.emit('authenticationPromptStarted');
    const password = await askMasked(`Enter your password : `, 'X');
    if (!password) {
      this.setStatus('LOGIN_REQUIRED', 'No password entered');
      return;
    }
    await this.login(password, null);
  }

  isRecoverableError(error) {
    const text = `${error?.message ?? ''} ${error?.name ?? ''} ${error?.eresult ?? ''}`.toLowerCase();
    const permanent = [
      'invalidpassword', 'invalid password', 'accountlogondenied',
      'invalidloginauthcode', 'invalid login auth code', 'twofactorcodemismatch',
      'two factor code mismatch', 'accountlogin denied', 'banned', 'accountdisabled'
    ];
    if (permanent.some(value => text.includes(value))) return false;

    // Steam EResult numeric values: explicitly allow only known temporary failures.
    const transientEResults = new Set([3, 10, 16, 20, 35, 36, 37, 38, 48]);
    if (Number.isInteger(error?.eresult)) return transientEResults.has(error.eresult);

    const transient = [
      'serviceunavailable', 'service unavailable', 'noconnection',
      'no connection', 'timeout', 'timed out', 'connectfailed',
      'connect failed', 'network', 'busy', 'tryanothercm',
      'try another cm', 'temporarily unavailable', 'temporarily offline'
    ];
    return transient.some(value => text.includes(value));
  }

  scheduleReconnect(reason = 'Steam connection lost') {
    if (this.reconnectTimer || this.stopping) return;
    this.pauseBoostClock();
    const baseDelay = Math.min(60_000, 5_000 * (2 ** Math.min(this.reconnectAttempt, 4)));
    const delay = Math.round(baseDelay * (0.9 + Math.random() * 0.2));
    this.reconnectAttempt += 1;
    this.setStatus('RECONNECTING', `${reason}. Retrying in ${Math.ceil(delay / 1000)}s (attempt ${this.reconnectAttempt})`);
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      try { await this.connect(true); }
      catch (error) {
        this.setStatus('RECONNECTING', `Reconnect attempt failed: ${error.message}`);
        this.scheduleReconnect(error.message);
      }
    }, delay);
    this.reconnectTimer.unref?.();
  }

  stop() {
    this.stopping = true;
    this.stopProfileNameRefresh();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.pauseBoostClock();
    try { this.client.logOff(); } catch {}
    this.setStatus('DISCONNECTED', 'Stopped by user');
  }
}
