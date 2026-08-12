/**
 * Echter Minecraft Bedrock Client für The Hive.
 * Jeder Bot = sichtbarer Spieler ingame (Xbox-Account nötig).
 */
const path = require('path');
const fs = require('fs');
const { EventEmitter } = require('events');
const { HiveQueue } = require('./HiveQueue');

const HIVE_HOST = process.env.HIVE_HOST || 'geo.hivebedrock.network';
const HIVE_PORT = parseInt(process.env.HIVE_PORT || '19132', 10);
const BEDROCK_VERSION = process.env.BEDROCK_VERSION || '1.21.50';
const SIMULATE = process.env.SIMULATE_BOTS === 'true';

let bedrock;
try {
  bedrock = require('bedrock-protocol');
} catch {
  bedrock = null;
}

const GAME_MODE = 'BedWars Squads';

class HiveBedrockBot extends EventEmitter {
  constructor(id, config, deps) {
    super();
    this.id = id;
    this.config = {
      autoQueue: true,
      autoReconnect: true,
      ...config,
    };
    this.deps = deps;
    this.status = 'offline';
    this.client = null;
    this.players = new Map();
    this.logs = [];
    this._startedAt = null;
    this._timers = [];
    this.queue = new HiveQueue(this);
    this._spawnResolved = false;
    this._authPending = false;
  }

  toJSON() {
    return {
      id: this.id,
      username: this.config.username,
      status: this.status,
      gameMode: GAME_MODE,
      currentGame: ['in_game', 'in_lobby', 'queuing'].includes(this.status) ? GAME_MODE : null,
      players: [...this.players.values()],
      playerCount: this.players.size,
      uptime: this._startedAt ? Math.floor((Date.now() - this._startedAt) / 1000) : 0,
      autoQueue: this.config.autoQueue !== false,
      ingame: this.status !== 'offline' && this.status !== 'connecting' && this.status !== 'error',
      visible: this.client != null && this.status !== 'offline',
      authPending: this._authPending,
    };
  }

  log(level, message) {
    const entry = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toISOString(),
      level,
      message,
    };
    this.logs.unshift(entry);
    if (this.logs.length > 200) this.logs.length = 200;
    this.emit('log', entry);
  }

  getLogs(limit = 50) {
    return this.logs.slice(0, limit);
  }

  _timer(fn, ms) {
    const t = setInterval(fn, ms);
    this._timers.push(t);
    return t;
  }

  _clearTimers() {
    for (const t of this._timers) clearInterval(t);
    this._timers = [];
  }

  _emitUpdate() {
    this.emit('update', this.toJSON());
  }

  _setStatus(status) {
    this.status = status;
    this._emitUpdate();
  }

  _trackPlayer(name, uuid) {
    if (!name) return;
    const self = this.client?.profile?.name || this.config.username;
    if (name === self) return;
    this.players.set(String(uuid || name), { name, uuid: String(uuid || name) });
    this._emitUpdate();
  }

  _untrackPlayer(uuidOrName) {
    this.players.delete(String(uuidOrName));
    for (const [k, p] of [...this.players.entries()]) {
      if (p.name === uuidOrName) this.players.delete(k);
    }
    this._emitUpdate();
  }

  _syncPlayersFromClient() {
    if (!this.client) return;
    // add_player events füllen die Map — periodisch emit
    this._emitUpdate();
    this._syncDiscordPlayers();
  }

  async _syncDiscordPlayers() {
    if (!this.deps.discord?.isConfigured()) return;
    if (!['in_game', 'in_lobby'].includes(this.status)) return;

    await this.deps.discord.postPlayerList({
      botUsername: this.client?.profile?.name || this.config.username,
      gameMode: GAME_MODE,
      players: [...this.players.values()],
      status: this.status,
    });
  }

  /**
   * Hauptaktion: Bot ingame senden (verbinden + optional queue).
   */
  async deploy() {
    if (this.status === 'offline' || this.status === 'error') {
      await this.start();
    }
    if (this.config.autoQueue !== false && ['online', 'connecting'].includes(this.status)) {
      // Warte kurz auf spawn falls noch connecting
      await this._waitForStatus(['online', 'in_lobby', 'queuing', 'in_game'], 90000);
      if (this.status === 'online') {
        await this.queueBedWarsSquads();
      }
    }
    return this.toJSON();
  }

  async start() {
    if (!['offline', 'error'].includes(this.status)) {
      throw new Error('Bot ist bereits aktiv');
    }

    if (SIMULATE || !bedrock) {
      throw new Error(
        'Echte Bots deaktiviert. Setze SIMULATE_BOTS=false in backend/.env und starte das Backend neu.',
      );
    }

    this._setStatus('connecting');
    this._spawnResolved = false;
    this.log('info', `Sende Bot ingame → ${HIVE_HOST}:${HIVE_PORT}`);

    const cacheDir = this.config.authCacheDir
      || path.join(process.env.AUTH_CACHE_DIR || './auth-cache', this.config.username);
    fs.mkdirSync(cacheDir, { recursive: true });

    return new Promise((resolve, reject) => {
      let settled = false;

      const fail = (err) => {
        if (settled) return;
        settled = true;
        this._setStatus('error');
        reject(err);
      };

      const ok = (data) => {
        if (settled) return;
        settled = true;
        resolve(data);
      };

      try {
        this.client = bedrock.createClient({
          host: HIVE_HOST,
          port: HIVE_PORT,
          username: this.config.username,
          version: BEDROCK_VERSION,
          offline: false,
          profilesFolder: cacheDir,
          skipPing: false,
          followPort: true,
          autoInitPlayer: true,
          onMsaCode: (data) => {
            this._authPending = true;
            this._emitUpdate();
            const msg = `Xbox-Login nötig für "${this.config.username}": ${data.message} | ${data.verification_uri} | Code: ${data.user_code}`;
            this.log('warn', msg);
            this.emit('auth-required', {
              botId: this.id,
              verification_uri: data.verification_uri,
              user_code: data.user_code,
              message: data.message,
            });
          },
        });

        this.queue.attach(this.client);

        this.client.on('join', () => {
          this.log('info', 'Authentifiziert — betrete The Hive…');
          this._authPending = false;
          this._emitUpdate();
        });

        this.client.on('spawn', () => {
          this._startedAt = Date.now();
          this._spawnResolved = true;
          const displayName = this.client.profile?.name || this.config.username;
          this._setStatus('online');
          this.log('success', `Bot "${displayName}" ist ingame sichtbar auf The Hive`);

          this._timer(() => this._syncPlayersFromClient(), 5000);

          this.deps.discord?.postBotEvent({
            botUsername: displayName,
            message: `Bot ist live auf The Hive und für andere Spieler sichtbar.`,
            level: 'success',
          });

          if (this.config.autoQueue !== false) {
            setTimeout(() => {
              this.queueBedWarsSquads().catch((e) => this.log('error', e.message));
            }, 2500);
          }

          ok(this.toJSON());
        });

        this.client.on('add_player', (player) => {
          this._trackPlayer(player.username || player.name, player.uuid || player.unique_id);
          if (this.status === 'in_game' || this.players.size >= 2) {
            this._syncDiscordPlayers();
          }
        });

        this.client.on('remove_player', (player) => {
          this._untrackPlayer(player.uuid || player.unique_id || player.username);
          this._syncDiscordPlayers();
        });

        this.client.on('player_list', (packet) => {
          for (const rec of packet.records || []) {
            if (rec.type === 'add') this._trackPlayer(rec.username, rec.uuid);
            else if (rec.type === 'remove') this._untrackPlayer(rec.uuid);
          }
        });

        this.client.on('text', (packet) => {
          const msg = packet.message || '';
          if (msg) this.queue.onChatMessage(msg);
        });

        this.client.on('kick', (reason) => {
          this.log('warn', `Gekickt: ${reason || 'unbekannt'}`);
          this._cleanupClient();
          this._setStatus('error');
        });

        this.client.on('close', () => {
          this.log('warn', 'Verbindung geschlossen');
          this._cleanupClient();
          if (this.config.autoReconnect) {
            this.log('info', 'Auto-Reconnect in 15s…');
            setTimeout(() => this.deploy().catch(() => {}), 15000);
          } else {
            this._setStatus('offline');
          }
        });

        this.client.on('error', (err) => {
          this.log('error', err.message || String(err));
          if (!this._spawnResolved) fail(err);
        });

        setTimeout(() => {
          if (!this._spawnResolved && this.status === 'connecting') {
            fail(new Error(
              'Timeout — Xbox-Login am Backend abschließen (Konsole/Auth-Code). Jeder Bot braucht einen Microsoft-Account.',
            ));
          }
        }, 180000);
      } catch (e) {
        fail(e);
      }
    });
  }

  async queueBedWarsSquads() {
    if (this.status === 'offline') throw new Error('Bot ist offline — zuerst „Ingame senden"');
    if (SIMULATE || !this.client) throw new Error('Keine echte Verbindung');

    return this.queue.joinBedWarsSquads();
  }

  _cleanupClient() {
    if (this.client) {
      this.queue.detach(this.client);
      try {
        this.client.removeAllListeners();
      } catch {
        /* ignore */
      }
    }
    this.client = null;
  }

  async _waitForStatus(statuses, timeoutMs) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (statuses.includes(this.status)) return;
      await this._delay(500);
    }
  }

  async stop() {
    this._clearTimers();
    this.config.autoReconnect = false;
    this.log('warn', 'Bot wird vom Server getrennt…');

    if (this.client) {
      try {
        this.client.close();
      } catch {
        /* ignore */
      }
    }
    this._cleanupClient();
    this.players.clear();
    this._startedAt = null;
    this._authPending = false;
    this._setStatus('offline');
    this.log('info', 'Bot offline');
    return this.toJSON();
  }

  _delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

function uid() {
  return `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

class BotManager {
  constructor(discord) {
    this.discord = discord;
    this.bots = new Map();
    this.clients = new Set();
  }

  addClient(ws) {
    this.clients.add(ws);
    ws.on('close', () => this.clients.delete(ws));
  }

  broadcast(data) {
    const payload = JSON.stringify(data);
    for (const ws of this.clients) {
      if (ws.readyState === 1) ws.send(payload);
    }
  }

  _wireBot(bot) {
    bot.on('update', (data) => this.broadcast({ type: 'bot-update', bot: data }));
    bot.on('log', (entry) => this.broadcast({ type: 'bot-log', botId: bot.id, entry }));
    bot.on('auth-required', (data) => this.broadcast({ type: 'auth-required', ...data }));
  }

  listBots() {
    return [...this.bots.values()].map((b) => b.toJSON());
  }

  getBot(id) {
    const bot = this.bots.get(id);
    if (!bot) throw new Error('Bot nicht gefunden');
    return bot;
  }

  createBot({ username, autoQueue = true }) {
    const name = String(username || '').trim();
    if (!name) throw new Error('Username erforderlich');
    if (name.length > 16) throw new Error('Username max. 16 Zeichen');

    const id = uid();
    const bot = new HiveBedrockBot(
      id,
      {
        username: name,
        autoQueue,
        authCacheDir: path.join(process.env.AUTH_CACHE_DIR || './auth-cache', name),
      },
      { discord: this.discord },
    );
    this._wireBot(bot);
    this.bots.set(id, bot);
    bot.log('info', `Bot bereit — ${name} (wird ingame sichtbar sein)`);
    this.broadcast({ type: 'bot-created', bot: bot.toJSON() });
    return bot.toJSON();
  }

  async deployBot(id) {
    return this.getBot(id).deploy();
  }

  async deployAll() {
    const results = [];
    for (const bot of this.bots.values()) {
      if (bot.status === 'offline' || bot.status === 'error') {
        try {
          results.push(await bot.deploy());
        } catch (e) {
          bot.log('error', e.message);
        }
      }
    }
    return results;
  }

  deleteBot(id) {
    const bot = this.getBot(id);
    bot.stop();
    this.bots.delete(id);
    this.broadcast({ type: 'bot-deleted', botId: id });
    return { ok: true };
  }

  getStats() {
    const bots = this.listBots();
    return {
      total: bots.length,
      online: bots.filter((b) => b.ingame).length,
      inGame: bots.filter((b) => b.status === 'in_game').length,
      queuing: bots.filter((b) => ['queuing', 'in_lobby'].includes(b.status)).length,
      hiveServer: { host: HIVE_HOST, port: HIVE_PORT },
      gameMode: GAME_MODE,
      realBots: !SIMULATE && !!bedrock,
      discordConfigured: this.discord.isConfigured(),
    };
  }
}

module.exports = { BotManager, HiveBedrockBot, GAME_MODE };
