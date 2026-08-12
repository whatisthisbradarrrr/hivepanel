require('dotenv').config();

const path = require('path');
const http = require('http');
const express = require('express');
const { WebSocketServer } = require('ws');
const { BotManager } = require('./bot/BotManager');
const { DiscordNotifier } = require('./discord/DiscordNotifier');

const PORT = parseInt(process.env.PORT || '3847', 10);
const API_KEY = process.env.HIVE_API_KEY || '';

const discord = new DiscordNotifier(process.env.DISCORD_WEBHOOK_URL || '');
const manager = new BotManager(discord);

const app = express();
app.use(express.json());

app.use(express.static(path.join(__dirname, '..', 'public')));

function parseOrigins() {
  const raw = process.env.ALLOWED_ORIGINS || '*';
  if (raw === '*') return '*';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

const allowedOrigins = parseOrigins();

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (allowedOrigins === '*') {
    res.setHeader('Access-Control-Allow-Origin', '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function requireApiKey(req, res, next) {
  if (!API_KEY) return next();
  const key = req.headers['x-api-key'];
  if (key !== API_KEY) return res.status(401).json({ error: 'Unauthorized' });
  next();
}

app.use('/api', requireApiKey);

function sendState(ws) {
  ws.send(
    JSON.stringify({
      type: 'init',
      stats: manager.getStats(),
      bots: manager.listBots(),
      settings: {
        discordConfigured: discord.isConfigured(),
        hiveServer: manager.getStats().hiveServer,
        gameMode: 'BedWars Squads',
      },
    }),
  );
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, uptime: process.uptime() });
});

app.get('/api/stats', (_req, res) => {
  res.json({ stats: manager.getStats() });
});

app.get('/api/bots', (_req, res) => {
  res.json({ bots: manager.listBots() });
});

app.post('/api/bots', (req, res) => {
  try {
    const bot = manager.createBot(req.body || {});
    res.json({ bot });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/bots/:id', async (req, res) => {
  try {
    manager.deleteBot(req.params.id);
    res.json({ ok: true });
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
});

app.post('/api/bots/:id/start', async (req, res) => {
  try {
    const bot = await manager.getBot(req.params.id).start();
    res.json({ bot });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/** Bot ingame senden: verbinden + BedWars Squads queue */
app.post('/api/bots/:id/send', async (req, res) => {
  try {
    const bot = await manager.deployBot(req.params.id);
    res.json({ bot });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

/** Alle offline Bots ingame senden */
app.post('/api/bots/send-all', async (req, res) => {
  try {
    const bots = await manager.deployAll();
    res.json({ bots });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/bots/:id/stop', async (req, res) => {
  try {
    const bot = await manager.getBot(req.params.id).stop();
    res.json({ bot });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.post('/api/bots/:id/queue', async (req, res) => {
  try {
    const bot = await manager.getBot(req.params.id).queueBedWarsSquads();
    res.json({ bot });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get('/api/bots/:id/players', (req, res) => {
  try {
    const bot = manager.getBot(req.params.id);
    res.json({ players: [...bot.players.values()], bot: bot.toJSON() });
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
});

app.post('/api/bots/:id/discord-sync', async (req, res) => {
  try {
    const bot = manager.getBot(req.params.id);
    const result = await discord.postPlayerList({
      botUsername: bot.config.username,
      gameMode: 'BedWars Squads',
      players: [...bot.players.values()],
      status: bot.status,
    });
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.get('/api/bots/:id/logs', (req, res) => {
  try {
    const limit = Math.min(200, parseInt(req.query.limit, 10) || 50);
    res.json({ logs: manager.getBot(req.params.id).getLogs(limit) });
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
});

app.get('/api/settings', (_req, res) => {
  res.json({
    discordConfigured: discord.isConfigured(),
    hiveServer: manager.getStats().hiveServer,
    gameMode: 'BedWars Squads',
    realBots: manager.getStats().realBots,
  });
});

app.patch('/api/settings/discord', (req, res) => {
  const url = req.body?.webhookUrl;
  if (url && !url.startsWith('https://discord.com/api/webhooks/')) {
    return res.status(400).json({ error: 'Ungültige Discord-Webhook-URL' });
  }
  if (url) discord.setWebhookUrl(url);
  res.json({ discordConfigured: discord.isConfigured() });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  manager.addClient(ws);
  sendState(ws);
});

server.listen(PORT, () => {
  console.log(`\n  🐝 Hive Bot Backend (BedWars Squads)`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  → Discord: ${discord.isConfigured() ? 'konfiguriert' : 'Webhook fehlt (.env)'}`);
  console.log(`  → Modus: ${process.env.SIMULATE_BOTS === 'true' ? 'SIMULATION (deaktiviert für echte Bots!)' : 'Echte Bedrock-Bots (ingame sichtbar)'}\n`);
});
