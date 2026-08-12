/**
 * The Hive BedWars Squads Panel — GitHub Pages Frontend
 * Steuert Bots über externes Backend (config.js → apiUrl)
 */

const CFG = window.HIVE_PANEL_CONFIG || {};
const API_BASE = (CFG.apiUrl || '').replace(/\/$/, '');

const state = {
  bots: [],
  stats: {},
  settings: {},
  selectedBotId: null,
  consoleLogs: [],
  backendOk: false,
};

const VIEW_TITLES = {
  dashboard: ['Dashboard', 'BedWars Squads Bots · Minecraft Bedrock'],
  bots: ['Bots', 'Hive-Bots erstellen und steuern'],
  players: ['Spieler', 'Spieler im BedWars-Squads-Match'],
  discord: ['Discord', 'Spielerlisten an Discord senden'],
  console: ['Konsole', 'Live-Logs vom Backend'],
};

let ws = null;

function wsUrl() {
  if (CFG.wsUrl) return CFG.wsUrl.replace(/\/$/, '');
  if (!API_BASE) return '';
  return API_BASE.replace(/^http/, 'ws');
}

function apiHeaders() {
  const h = { 'Content-Type': 'application/json' };
  if (CFG.apiKey) h['X-Api-Key'] = CFG.apiKey;
  return h;
}

async function api(path, options = {}) {
  if (!API_BASE) throw new Error('Keine Backend-URL in config.js');
  const res = await fetch(`${API_BASE}/api${path}`, {
    ...options,
    headers: { ...apiHeaders(), ...options.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function connectWs() {
  const url = wsUrl();
  if (!url) {
    setWsStatus(false, 'Kein Backend');
    return;
  }

  ws = new WebSocket(url);

  ws.onopen = () => {
    state.backendOk = true;
    setWsStatus(true);
  };

  ws.onclose = () => {
    state.backendOk = false;
    setWsStatus(false);
    setTimeout(connectWs, 4000);
  };

  ws.onerror = () => setWsStatus(false);

  ws.onmessage = (ev) => {
    try {
      handleWsMessage(JSON.parse(ev.data));
    } catch {
      /* ignore */
    }
  };
}

function handleWsMessage(msg) {
  switch (msg.type) {
    case 'init':
      state.bots = msg.bots || [];
      state.stats = msg.stats || {};
      state.settings = msg.settings || {};
      renderAll();
      break;
    case 'bot-created':
      state.bots.push(msg.bot);
      renderAll();
      toast(`Bot ${msg.bot.username} erstellt`, 'success');
      break;
    case 'bot-deleted':
      state.bots = state.bots.filter((b) => b.id !== msg.botId);
      renderAll();
      break;
    case 'bot-update':
      state.bots = state.bots.map((b) => (b.id === msg.bot.id ? msg.bot : b));
      updateStatsFromBots();
      renderBotsTable();
      renderDashboardBots();
      renderBotSelects();
      renderPlayers();
      break;
    case 'bot-log':
      appendConsoleLog(msg.botId, msg.entry);
      break;
    case 'auth-required':
      showAuthModal(msg);
      appendConsoleLog(msg.botId, {
        time: new Date().toISOString(),
        level: 'warn',
        message: `Xbox Login: ${msg.user_code} → ${msg.verification_uri}`,
      });
      break;
  }
}

function setWsStatus(connected, label) {
  const el = document.getElementById('ws-status');
  el.className = `connection-badge ${connected ? 'connected' : 'disconnected'}`;
  el.querySelector('span:last-child').textContent = label || (connected ? 'Backend verbunden' : 'Backend offline');
}

function renderAll() {
  document.getElementById('backend-url').textContent = `Backend: ${API_BASE || '—'}`;
  updateStatsFromBots();
  renderStats();
  renderDashboardBots();
  renderBotsTable();
  renderBotSelects();
  renderPlayers();
  renderDiscordStatus();
}

function updateStatsFromBots() {
  state.stats = {
    total: state.bots.length,
    online: state.bots.filter((b) => b.status !== 'offline' && b.status !== 'error').length,
    inGame: state.bots.filter((b) => b.status === 'in_game').length,
    queuing: state.bots.filter((b) => ['queuing', 'in_lobby'].includes(b.status)).length,
  };
}

function renderStats() {
  document.getElementById('stat-total').textContent = state.stats.total ?? 0;
  document.getElementById('stat-online').textContent = state.stats.online ?? 0;
  document.getElementById('stat-ingame').textContent = state.stats.inGame ?? 0;
  document.getElementById('stat-queuing').textContent = state.stats.queuing ?? 0;
}

function statusLabel(status) {
  const labels = {
    offline: 'Offline',
    connecting: 'Verbinde…',
    online: 'Hub',
    queuing: 'Queue',
    in_lobby: 'Lobby',
    in_game: 'Im Spiel',
    error: 'Fehler',
  };
  return labels[status] || status;
}

function formatUptime(sec) {
  if (!sec) return '—';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m ? `${m}m ${s}s` : `${s}s`;
}

function renderDashboardBots() {
  const container = document.getElementById('dashboard-bot-list');
  if (!state.bots.length) {
    container.innerHTML = '<div class="empty-state">Noch keine Bots — „Bot erstellen"</div>';
    return;
  }

  container.innerHTML = state.bots
    .map(
      (b) => `
    <div class="bot-card" data-select-bot="${b.id}">
      <div class="bot-card-left">
        <div class="bot-avatar">${b.username.charAt(0).toUpperCase()}</div>
        <div>
          <div class="bot-name">${esc(b.username)}</div>
          <div class="bot-meta">${b.playerCount || 0} Spieler · ${formatUptime(b.uptime)}</div>
        </div>
      </div>
      <span class="badge ${b.status}">${statusLabel(b.status)}</span>
    </div>`,
    )
    .join('');
}

function renderBotsTable() {
  const tbody = document.getElementById('bots-table-body');
  if (!state.bots.length) {
    tbody.innerHTML = '<tr><td colspan="5" class="empty-state">Keine Bots</td></tr>';
    return;
  }

  tbody.innerHTML = state.bots
    .map(
      (b) => `
    <tr>
      <td><strong>${esc(b.username)}</strong></td>
      <td><span class="badge ${b.status}">${statusLabel(b.status)}</span></td>
      <td>${b.playerCount ?? 0}</td>
      <td>${formatUptime(b.uptime)}</td>
      <td>
        <button class="btn-send-sm" data-action="send" data-id="${b.id}" title="Ingame senden">🚀 Send</button>
        <button class="btn-icon" data-action="queue" data-id="${b.id}" title="Nur Queue">🛏️</button>
        <button class="btn-icon" data-action="stop" data-id="${b.id}">■</button>
        <button class="btn-icon" data-action="players" data-id="${b.id}">👥</button>
        <button class="btn-icon danger" data-action="delete" data-id="${b.id}">🗑</button>
      </td>
    </tr>`,
    )
    .join('');
}

function renderBotSelects() {
  const selects = [
    document.getElementById('players-bot-select'),
    document.getElementById('console-bot-filter'),
  ];
  const opts = state.bots.map((b) => `<option value="${b.id}">${esc(b.username)}</option>`).join('');
  selects[0].innerHTML = `<option value="">— Bot —</option>${opts}`;
  selects[1].innerHTML = `<option value="all">Alle</option>${opts}`;
}

function renderPlayers() {
  const botId = document.getElementById('players-bot-select')?.value || state.selectedBotId;
  const grid = document.getElementById('players-grid');
  const bot = state.bots.find((b) => b.id === botId);

  if (!bot) {
    grid.innerHTML = '<div class="empty-state">Bot auswählen oder Bot ins Spiel schicken</div>';
    return;
  }

  const players = bot.players || [];
  if (!players.length) {
    grid.innerHTML = `<div class="empty-state">${esc(bot.username)}: Noch keine Spieler im Match (${statusLabel(bot.status)})</div>`;
    return;
  }

  grid.innerHTML = players
    .map(
      (p) => `
    <div class="player-card">
      <div class="avatar">${esc(p.name.charAt(0).toUpperCase())}</div>
      <div class="name">${esc(p.name)}</div>
    </div>`,
    )
    .join('');
}

function renderDiscordStatus() {
  const el = document.getElementById('discord-status-badge');
  const ok = state.settings.discordConfigured;
  el.className = `discord-status ${ok ? 'ok' : 'bad'}`;
  el.textContent = ok ? 'Discord Webhook: verbunden' : 'Discord Webhook: nicht konfiguriert (Backend .env oder Panel)';
}

function appendConsoleLog(botId, entry) {
  const bot = state.bots.find((b) => b.id === botId);
  state.consoleLogs.unshift({ botId, botName: bot?.username || botId, ...entry });
  if (state.consoleLogs.length > 500) state.consoleLogs.length = 500;
  renderConsole();
}

function renderConsole() {
  const filter = document.getElementById('console-bot-filter').value;
  const output = document.getElementById('console-output');
  const logs = state.consoleLogs.filter((l) => filter === 'all' || l.botId === filter);

  output.innerHTML = logs.length
    ? logs
        .map(
          (l) => `
      <div class="log-line ${l.level}">
        <span class="log-time">${formatTime(l.time)}</span>
        <span class="log-bot">${esc(l.botName)}</span>
        <span class="log-msg">${esc(l.message)}</span>
      </div>`,
        )
        .join('')
    : '<div class="empty-state" style="padding:24px">Keine Logs</div>';
}

function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function switchView(view) {
  document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  const [title, sub] = VIEW_TITLES[view] || ['', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-sub').textContent = sub;
}

function openModal() {
  document.getElementById('modal-add-bot').hidden = false;
  document.getElementById('new-bot-username').focus();
}

function closeModal() {
  document.getElementById('modal-add-bot').hidden = true;
}

async function createBot() {
  const username = document.getElementById('new-bot-username').value.trim();
  if (!username) return toast('Username eingeben', 'error');

  try {
    await api('/bots', {
      method: 'POST',
      body: JSON.stringify({
        username,
        autoQueue: document.getElementById('new-bot-autoqueue').checked,
      }),
    });
    closeModal();
    document.getElementById('new-bot-username').value = '';
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function botAction(id, action) {
  try {
    if (action === 'delete') {
      if (!confirm('Bot wirklich löschen?')) return;
      await api(`/bots/${id}`, { method: 'DELETE' });
      toast('Bot gelöscht', 'success');
      return;
    }
    if (action === 'send') {
      toast('Sende Bot ingame…', 'info');
      await api(`/bots/${id}/send`, { method: 'POST' });
      toast('Bot wird ingame gesendet!', 'success');
      return;
    }
    await api(`/bots/${id}/${action}`, { method: 'POST' });
    toast(`OK: ${action}`, 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function sendAll() {
  toast('Sende alle Bots ingame…', 'info');
  try {
    await api('/bots/send-all', { method: 'POST' });
    toast('Alle Bots werden gesendet', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

function showAuthModal(data) {
  document.getElementById('auth-code').textContent = data.user_code || '——';
  const link = document.getElementById('auth-link');
  link.href = data.verification_uri || 'https://microsoft.com/link';
  link.textContent = data.verification_uri || 'microsoft.com/link';
  document.getElementById('modal-auth').hidden = false;
}

function closeAuthModal() {
  document.getElementById('modal-auth').hidden = true;
}

async function saveDiscordWebhook() {
  const url = document.getElementById('discord-webhook').value.trim();
  if (!url) return toast('Webhook-URL eingeben', 'error');
  try {
    const data = await api('/settings/discord', {
      method: 'PATCH',
      body: JSON.stringify({ webhookUrl: url }),
    });
    state.settings.discordConfigured = data.discordConfigured;
    renderDiscordStatus();
    toast('Discord Webhook gespeichert', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function syncDiscord() {
  const botId = document.getElementById('players-bot-select').value;
  if (!botId) return toast('Bot auswählen', 'error');
  try {
    const r = await api(`/bots/${botId}/discord-sync`, { method: 'POST' });
    toast(r.skipped ? 'Keine Änderung' : 'An Discord gesendet', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function refresh() {
  try {
    const { bots } = await api('/bots');
    const { stats } = await api('/stats');
    const settings = await api('/settings');
    state.bots = bots;
    state.stats = stats;
    state.settings = settings;
    renderAll();
    toast('Aktualisiert', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function startAll() {
  await sendAll();
}

async function stopAll() {
  for (const b of state.bots.filter((x) => x.status !== 'offline')) {
    try { await api(`/bots/${b.id}/stop`, { method: 'POST' }); } catch { /* skip */ }
  }
  toast('Stop-Befehl gesendet', 'success');
}

// Events
document.querySelectorAll('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));
document.getElementById('btn-add-bot').addEventListener('click', openModal);
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-cancel').addEventListener('click', closeModal);
document.getElementById('modal-create').addEventListener('click', createBot);
document.getElementById('btn-refresh').addEventListener('click', refresh);
document.getElementById('btn-start-all')?.addEventListener('click', sendAll);
document.getElementById('btn-send-all').addEventListener('click', sendAll);
document.getElementById('btn-send-all-table').addEventListener('click', sendAll);
document.getElementById('btn-stop-all').addEventListener('click', stopAll);
document.getElementById('auth-close').addEventListener('click', closeAuthModal);
document.getElementById('modal-auth').addEventListener('click', (e) => {
  if (e.target.id === 'modal-auth') closeAuthModal();
});
document.getElementById('btn-save-discord').addEventListener('click', saveDiscordWebhook);
document.getElementById('btn-discord-sync').addEventListener('click', syncDiscord);
document.getElementById('players-bot-select').addEventListener('change', renderPlayers);
document.getElementById('btn-clear-console').addEventListener('click', () => { state.consoleLogs = []; renderConsole(); });
document.getElementById('console-bot-filter').addEventListener('change', renderConsole);

document.getElementById('bots-table-body').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  if (action === 'players') {
    state.selectedBotId = id;
    document.getElementById('players-bot-select').value = id;
    switchView('players');
    renderPlayers();
  } else {
    botAction(id, action);
  }
});

document.getElementById('dashboard-bot-list').addEventListener('click', (e) => {
  const card = e.target.closest('[data-select-bot]');
  if (!card) return;
  state.selectedBotId = card.dataset.selectBot;
  switchView('players');
  document.getElementById('players-bot-select').value = state.selectedBotId;
  renderPlayers();
});

document.getElementById('modal-add-bot').addEventListener('click', (e) => {
  if (e.target.id === 'modal-add-bot') closeModal();
});

document.getElementById('new-bot-username').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBot();
});

// Init
if (!API_BASE || API_BASE.includes('dein-backend')) {
  document.getElementById('backend-banner').style.display = 'block';
} else {
  document.getElementById('backend-banner').style.display = 'none';
}

connectWs();
refresh().catch(() => toast('Backend nicht erreichbar — config.js prüfen', 'error'));
