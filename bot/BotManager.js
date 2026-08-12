/**
 * Manages Hive bot instances and their lifecycle.
 * Replace simulate* methods with real mineflayer-bedrock / protocol logic when wiring a live bot.
 */

const { EventEmitter } = require('events');

const HIVE_GAMES = [
  { id: 'skywars', name: 'SkyWars', queue: 'SkyWars Solo' },
  { id: 'bedwars', name: 'BedWars', queue: 'BedWars Solo' },
  { id: 'murder', name: 'Murder Mystery', queue: 'Murder Mystery' },
  { id: 'build', name: 'Build Battle', queue: 'Build Battle' },
  { id: 'hide', name: 'Hide and Seek', queue: 'Hide and Seek' },
  { id: 'ctf', name: 'Capture the Flag', queue: 'Capture the Flag' },
  { id: 'duels', name: 'Duels', queue: 'Duels' },
  { id: 'parkour', name: 'Parkour', queue: 'Parkour Warriors' },
];

const HIVE_HOST = 'geo.hivebedrock.network';
const HIVE_PORT = 19132;

function uid() {
  return `bot_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

class BotInstance extends EventEmitter {
  constructor(id, config, manager) {
    super();
    this.id = id;
    this.config = { ...config };
    this.manager = manager;
    this.status = 'offline';
    this.health = 20;
    this.position = { x: 0, y: 64, z: 0 };
    this.currentGame = null;
    this.playersNearby = 0;
    this.uptime = 0;
    this.logs = [];
    this._timers = [];
    this._startedAt = null;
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
    this.manager.broadcast({ type: 'bot-log', botId: this.id, entry });
  }

  toJSON() {
    return {
      id: this.id,
      username: this.config.username,
      status: this.status,
      health: this.health,
      position: this.position,
      currentGame: this.currentGame,
      playersNearby: this.playersNearby,
      uptime: this._startedAt ? Math.floor((Date.now() - this._startedAt) / 1000) : 0,
      autoReconnect: this.config.autoReconnect,
      autoQueue: this.config.autoQueue,
      targetGame: this.config.targetGame,
    };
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

  async start() {
    if (this.status !== 'offline' && this.status !== 'error') {
      throw new Error('Bot is already running');
    }

    this.status = 'connecting';
    this.emit('update');
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    this.log('info', `Connecting to ${HIVE_HOST}:${HIVE_PORT} as ${this.config.username}...`);

    await this._delay(1200 + Math.random() * 800);

    this.status = 'online';
    this._startedAt = Date.now();
    this.log('success', 'Connected to The Hive');

    this._timer(() => {
      this.uptime = Math.floor((Date.now() - this._startedAt) / 1000);
      this.emit('update');
    }, 1000);

    this._timer(() => {
      if (this.status === 'online' || this.status === 'in_game' || this.status === 'in_lobby') {
        this.playersNearby = Math.floor(Math.random() * 12);
        this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
      }
    }, 5000);

    if (this.config.autoQueue && this.config.targetGame) {
      await this.joinQueue(this.config.targetGame);
    }

    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    return this.toJSON();
  }

  async stop() {
    this._clearTimers();
    this.log('warn', 'Disconnecting...');
    this.status = 'offline';
    this.currentGame = null;
    this._startedAt = null;
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    this.log('info', 'Bot stopped');
    return this.toJSON();
  }

  async sendChat(message) {
    if (this.status === 'offline') throw new Error('Bot is offline');
    const trimmed = String(message || '').trim();
    if (!trimmed) throw new Error('Message is empty');
    this.log('chat', `[OUT] ${trimmed}`);
    await this._delay(300);
    if (trimmed.startsWith('/')) {
      this.log('info', `Executed command: ${trimmed}`);
    }
    return { ok: true };
  }

  async joinQueue(gameId) {
    if (this.status === 'offline') throw new Error('Bot is offline');
    const game = HIVE_GAMES.find((g) => g.id === gameId);
    if (!game) throw new Error('Unknown game');

    this.status = 'queuing';
    this.config.targetGame = gameId;
    this.log('info', `Joining queue: ${game.queue}...`);
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });

    await this._delay(2000 + Math.random() * 2000);

    this.status = 'in_lobby';
    this.currentGame = game.name;
    this.log('success', `In lobby — ${game.queue}`);
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });

    await this._delay(3000 + Math.random() * 4000);
    if (this.status === 'in_lobby') {
      this.status = 'in_game';
      this.health = 20;
      this.log('success', `Match started — ${game.name}`);
      this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    }

    return this.toJSON();
  }

  async move(direction) {
    if (this.status === 'offline') throw new Error('Bot is offline');
    const deltas = {
      forward: { x: 0, z: 1 },
      back: { x: 0, z: -1 },
      left: { x: -1, z: 0 },
      right: { x: 1, z: 0 },
      jump: { x: 0, z: 0, y: 1 },
    };
    const d = deltas[direction];
    if (!d) throw new Error('Invalid direction');

    if (d.y) this.position.y += 1;
    else {
      this.position.x += d.x;
      this.position.z += d.z;
    }
    this.log('info', `Move: ${direction} → (${this.position.x}, ${this.position.y}, ${this.position.z})`);
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    return this.toJSON();
  }

  async look(yaw, pitch) {
    if (this.status === 'offline') throw new Error('Bot is offline');
    this.log('info', `Look: yaw=${yaw} pitch=${pitch}`);
    return { ok: true };
  }

  async updateConfig(patch) {
    Object.assign(this.config, patch);
    this.log('info', 'Settings updated');
    this.manager.broadcast({ type: 'bot-update', bot: this.toJSON() });
    return this.toJSON();
  }

  getLogs(limit = 50) {
    return this.logs.slice(0, limit);
  }

  _delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

class BotManager extends EventEmitter {
  constructor() {
    super();
    /** @type {Map<string, BotInstance>} */
    this.bots = new Map();
    /** @type {Set<import('ws').WebSocket>} */
    this.clients = new Set();
  }

  static get games() {
    return HIVE_GAMES;
  }

  static get hiveServer() {
    return { host: HIVE_HOST, port: HIVE_PORT };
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

  listBots() {
    return [...this.bots.values()].map((b) => b.toJSON());
  }

  getBot(id) {
    const bot = this.bots.get(id);
    if (!bot) throw new Error('Bot not found');
    return bot;
  }

  createBot({ username, autoReconnect = true, autoQueue = false, targetGame = 'skywars' }) {
    const name = String(username || '').trim();
    if (!name) throw new Error('Username is required');
    if (name.length > 16) throw new Error('Username too long (max 16)');

    const id = uid();
    const bot = new BotInstance(
      id,
      { username: name, autoReconnect, autoQueue, targetGame },
      this,
    );
    this.bots.set(id, bot);
    bot.log('info', `Bot instance created — ${name}`);
    this.broadcast({ type: 'bot-created', bot: bot.toJSON() });
    return bot.toJSON();
  }

  deleteBot(id) {
    const bot = this.getBot(id);
    if (bot.status !== 'offline') bot.stop();
    this.bots.delete(id);
    this.broadcast({ type: 'bot-deleted', botId: id });
    return { ok: true };
  }

  getStats() {
    const bots = this.listBots();
    return {
      total: bots.length,
      online: bots.filter((b) => b.status !== 'offline' && b.status !== 'error').length,
      inGame: bots.filter((b) => b.status === 'in_game').length,
      queuing: bots.filter((b) => b.status === 'queuing').length,
      hiveServer: BotManager.hiveServer,
    };
  }
}

module.exports = { BotManager, HIVE_GAMES };
