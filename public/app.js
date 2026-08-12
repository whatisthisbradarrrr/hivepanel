/**
 * The Hive Bot Control Panel — Frontend
 */

const state = {
  bots: [],
  games: [],
  stats: {},
  selectedBotId: null,
  consoleLogs: [],
  settings: {
    autoReconnect: true,
    autoQueue: false,
    defaultGame: 'skywars',
  },
};

const VIEW_TITLES = {
  dashboard: ['Dashboard', 'Übersicht aller Hive-Bots'],
  bots: ['Bots', 'Bot-Instanzen verwalten'],
  control: ['Steuerung', 'Bot live steuern'],
  queue: ['Queue', 'Spiel-Queue beitreten'],
  console: ['Konsole', 'Live-Logs aller Bots'],
  settings: ['Einstellungen', 'Panel-Konfiguration'],
};

const GAME_ICONS = {
  skywars: '🏝️',
  bedwars: '🛏️',
  murder: '🔪',
  build: '🧱',
  hide: '🙈',
  ctf: '🚩',
  duels: '⚔️',
  parkour: '🏃',
};

let ws = null;

async function api(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function connectWs() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);

  ws.onopen = () => {
    setWsStatus(true);
    toast('Mit Panel verbunden', 'success');
  };

  ws.onclose = () => {
    setWsStatus(false);
    setTimeout(connectWs, 3000);
  };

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
      state.games = msg.games || [];
      state.stats = msg.stats || {};
      renderAll();
      break;
    case 'bot-created':
      state.bots.push(msg.bot);
      renderAll();
      toast(`Bot ${msg.bot.username} erstellt`, 'success');
      break;
    case 'bot-deleted':
      state.bots = state.bots.filter((b) => b.id !== msg.botId);
      if (state.selectedBotId === msg.botId) state.selectedBotId = null;
      renderAll();
      break;
    case 'bot-update':
      state.bots = state.bots.map((b) => (b.id === msg.bot.id ? msg.bot : b));
      updateStatsFromBots();
      renderBotsTable();
      renderDashboardBots();
      renderBotSelects();
      if (state.selectedBotId === msg.bot.id) updateControlPanel(msg.bot);
      break;
    case 'bot-log':
      appendConsoleLog(msg.botId, msg.entry);
      break;
  }
}

function setWsStatus(connected) {
  const el = document.getElementById('ws-status');
  el.className = `connection-badge ${connected ? 'connected' : 'disconnected'}`;
  el.querySelector('span:last-child').textContent = connected ? 'Verbunden' : 'Getrennt';
}

function renderAll() {
  updateStatsFromBots();
  renderStats();
  renderDashboardBots();
  renderBotsTable();
  renderBotSelects();
  renderGameGrids();
  populateGameSelects();
  updateControlPanel(getSelectedBot());
}

function updateStatsFromBots() {
  state.stats = {
    total: state.bots.length,
    online: state.bots.filter((b) => b.status !== 'offline' && b.status !== 'error').length,
    inGame: state.bots.filter((b) => b.status === 'in_game').length,
    queuing: state.bots.filter((b) => b.status === 'queuing').length,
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
    connecting: 'Verbinde...',
    online: 'Online',
    queuing: 'In Queue',
    in_lobby: 'Lobby',
    in_game: 'Im Spiel',
    error: 'Fehler',
  };
  return labels[status] || status;
}

function formatUptime(sec) {
  if (!sec) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m ${s}s`;
  return `${s}s`;
}

function renderDashboardBots() {
  const container = document.getElementById('dashboard-bot-list');
  if (!state.bots.length) {
    container.innerHTML = '<div class="empty-state">Noch keine Bots — klicke „Neuer Bot"</div>';
    return;
  }

  container.innerHTML = state.bots
    .slice(0, 5)
    .map(
      (b) => `
    <div class="bot-card" data-select-bot="${b.id}">
      <div class="bot-card-left">
        <div class="bot-avatar">${b.username.charAt(0).toUpperCase()}</div>
        <div>
          <div class="bot-name">${esc(b.username)}</div>
          <div class="bot-meta">${b.currentGame || 'Kein Spiel'} · ${formatUptime(b.uptime)}</div>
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
    tbody.innerHTML = '<tr><td colspan="6" class="empty-state">Keine Bots vorhanden</td></tr>';
    return;
  }

  tbody.innerHTML = state.bots
    .map(
      (b) => `
    <tr>
      <td><strong>${esc(b.username)}</strong></td>
      <td><span class="badge ${b.status}">${statusLabel(b.status)}</span></td>
      <td>${esc(b.currentGame || '—')}</td>
      <td>${formatUptime(b.uptime)}</td>
      <td>${b.position ? `${b.position.x}, ${b.position.y}, ${b.position.z}` : '—'}</td>
      <td>
        <button class="btn-icon" data-action="start" data-id="${b.id}" title="Start">▶</button>
        <button class="btn-icon" data-action="stop" data-id="${b.id}" title="Stop">■</button>
        <button class="btn-icon" data-action="control" data-id="${b.id}" title="Steuern">🎮</button>
        <button class="btn-icon danger" data-action="delete" data-id="${b.id}" title="Löschen">🗑</button>
      </td>
    </tr>`,
    )
    .join('');
}

function renderBotSelects() {
  const selects = [
    document.getElementById('control-bot-select'),
    document.getElementById('queue-bot-select'),
    document.getElementById('console-bot-filter'),
  ];

  const controlVal = selects[0].value;
  const queueVal = selects[1].value;
  const consoleVal = selects[2].value;

  const options = state.bots
    .map((b) => `<option value="${b.id}">${esc(b.username)} (${statusLabel(b.status)})</option>`)
    .join('');

  selects[0].innerHTML = `<option value="">— Bot wählen —</option>${options}`;
  selects[1].innerHTML = `<option value="">— Bot wählen —</option>${options}`;
  selects[2].innerHTML = `<option value="all">Alle Bots</option>${options}`;

  if (controlVal) selects[0].value = controlVal;
  if (queueVal) selects[1].value = queueVal;
  if (consoleVal) selects[2].value = consoleVal;
}

function renderGameGrids() {
  const dashboardGrid = document.getElementById('game-grid');
  const queueGrid = document.getElementById('queue-game-grid');

  const tile = (g, clickable) => `
    <div class="game-tile" ${clickable ? `data-queue-game="${g.id}"` : ''}>
      <div class="game-tile-icon">${GAME_ICONS[g.id] || '🎮'}</div>
      <div class="game-tile-name">${esc(g.name)}</div>
    </div>`;

  dashboardGrid.innerHTML = state.games.map((g) => tile(g, false)).join('');
  queueGrid.innerHTML = state.games.map((g) => tile(g, true)).join('');
}

function populateGameSelects() {
  const opts = state.games
    .map((g) => `<option value="${g.id}">${esc(g.name)}</option>`)
    .join('');

  document.getElementById('new-bot-game').innerHTML = opts;
  document.getElementById('setting-default-game').innerHTML = opts;
  document.getElementById('setting-default-game').value = state.settings.defaultGame;
  document.getElementById('setting-auto-reconnect').checked = state.settings.autoReconnect;
  document.getElementById('setting-auto-queue').checked = state.settings.autoQueue;
}

function getSelectedBot() {
  const id = state.selectedBotId || document.getElementById('control-bot-select').value;
  return state.bots.find((b) => b.id === id) || null;
}

function updateControlPanel(bot) {
  const isOnline = bot && bot.status !== 'offline';

  document.getElementById('ctrl-status').textContent = bot ? statusLabel(bot.status) : 'Offline';
  document.getElementById('ctrl-status').className = `badge ${bot?.status || 'offline'}`;
  document.getElementById('ctrl-health').textContent = bot ? `${bot.health ?? 20} ❤` : '—';
  document.getElementById('ctrl-players').textContent = bot ? String(bot.playersNearby ?? 0) : '—';
  document.getElementById('ctrl-pos').textContent = bot?.position
    ? `${bot.position.x}, ${bot.position.y}, ${bot.position.z}`
    : '—';

  document.getElementById('ctrl-start').disabled = !bot || isOnline;
  document.getElementById('ctrl-stop').disabled = !bot || !isOnline;

  document.querySelectorAll('[data-move]').forEach((btn) => {
    btn.disabled = !isOnline;
  });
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

  if (!logs.length) {
    output.innerHTML = '<div class="empty-state" style="padding:24px">Keine Logs</div>';
    return;
  }

  output.innerHTML = logs
    .map(
      (l) => `
    <div class="log-line ${l.level}">
      <span class="log-time">${formatTime(l.time)}</span>
      <span class="log-bot">${esc(l.botName)}</span>
      <span class="log-msg">${esc(l.message)}</span>
    </div>`,
    )
    .join('');
}

function formatTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function toast(message, type = 'info') {
  const container = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function switchView(view) {
  document.querySelectorAll('.nav-item').forEach((n) => {
    n.classList.toggle('active', n.dataset.view === view);
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${view}`);
  });
  const [title, sub] = VIEW_TITLES[view] || ['', ''];
  document.getElementById('page-title').textContent = title;
  document.getElementById('page-sub').textContent = sub;
}

function openModal() {
  document.getElementById('modal-add-bot').hidden = false;
  document.getElementById('new-bot-username').value = '';
  document.getElementById('new-bot-username').focus();
}

function closeModal() {
  document.getElementById('modal-add-bot').hidden = true;
}

async function createBot() {
  const username = document.getElementById('new-bot-username').value.trim();
  if (!username) {
    toast('Username eingeben', 'error');
    return;
  }

  try {
    await api('/bots', {
      method: 'POST',
      body: JSON.stringify({
        username,
        autoReconnect: document.getElementById('new-bot-reconnect').checked,
        autoQueue: document.getElementById('new-bot-autoqueue').checked,
        targetGame: document.getElementById('new-bot-game').value,
      }),
    });
    closeModal();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function botAction(id, action) {
  try {
    await api(`/bots/${id}/${action}`, { method: 'POST' });
    toast(`Bot ${action === 'start' ? 'gestartet' : 'gestoppt'}`, 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function deleteBot(id) {
  const bot = state.bots.find((b) => b.id === id);
  if (!confirm(`Bot "${bot?.username}" wirklich löschen?`)) return;
  try {
    await api(`/bots/${id}`, { method: 'DELETE' });
    toast('Bot gelöscht', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function sendChat() {
  const botId = document.getElementById('control-bot-select').value;
  const message = document.getElementById('chat-input').value.trim();
  if (!botId) { toast('Bot auswählen', 'error'); return; }
  if (!message) return;

  try {
    await api(`/bots/${botId}/chat`, { method: 'POST', body: JSON.stringify({ message }) });
    document.getElementById('chat-input').value = '';
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function moveBot(direction) {
  const botId = document.getElementById('control-bot-select').value;
  if (!botId) { toast('Bot auswählen', 'error'); return; }
  try {
    await api(`/bots/${botId}/move`, { method: 'POST', body: JSON.stringify({ direction }) });
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function joinQueue(gameId) {
  const botId = document.getElementById('queue-bot-select').value;
  if (!botId) { toast('Bot auswählen', 'error'); return; }
  try {
    await api(`/bots/${botId}/queue`, { method: 'POST', body: JSON.stringify({ gameId }) });
    toast('Queue beigetreten', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function startAll() {
  for (const b of state.bots) {
    if (b.status === 'offline') {
      try { await api(`/bots/${b.id}/start`, { method: 'POST' }); } catch { /* skip */ }
    }
  }
  toast('Alle Bots gestartet', 'success');
}

async function stopAll() {
  for (const b of state.bots) {
    if (b.status !== 'offline') {
      try { await api(`/bots/${b.id}/stop`, { method: 'POST' }); } catch { /* skip */ }
    }
  }
  toast('Alle Bots gestoppt', 'success');
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});

document.querySelectorAll('[data-goto]').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.goto));
});

document.getElementById('btn-add-bot').addEventListener('click', openModal);
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('modal-cancel').addEventListener('click', closeModal);
document.getElementById('modal-create').addEventListener('click', createBot);

document.getElementById('btn-refresh').addEventListener('click', async () => {
  try {
    const { bots } = await api('/bots');
    state.bots = bots;
    renderAll();
    toast('Aktualisiert', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
});

document.getElementById('control-bot-select').addEventListener('change', (e) => {
  state.selectedBotId = e.target.value || null;
  updateControlPanel(getSelectedBot());
});

document.getElementById('ctrl-start').addEventListener('click', () => {
  const id = document.getElementById('control-bot-select').value;
  if (id) botAction(id, 'start');
});

document.getElementById('ctrl-stop').addEventListener('click', () => {
  const id = document.getElementById('control-bot-select').value;
  if (id) botAction(id, 'stop');
});

document.getElementById('btn-send-chat').addEventListener('click', sendChat);
document.getElementById('chat-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendChat();
});

document.querySelectorAll('[data-move]').forEach((btn) => {
  btn.addEventListener('click', () => moveBot(btn.dataset.move));
});

document.querySelectorAll('.quick-cmds').forEach((container) => {
  container.querySelectorAll('[data-cmd]').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.getElementById('chat-input').value = chip.dataset.cmd;
      sendChat();
    });
  });
});

document.getElementById('queue-game-grid').addEventListener('click', (e) => {
  const tile = e.target.closest('[data-queue-game]');
  if (tile) joinQueue(tile.dataset.queueGame);
});

document.getElementById('bots-table-body').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const { action, id } = btn.dataset;
  if (action === 'start' || action === 'stop') botAction(id, action);
  else if (action === 'delete') deleteBot(id);
  else if (action === 'control') {
    state.selectedBotId = id;
    document.getElementById('control-bot-select').value = id;
    switchView('control');
    updateControlPanel(getSelectedBot());
  }
});

document.getElementById('dashboard-bot-list').addEventListener('click', (e) => {
  const card = e.target.closest('[data-select-bot]');
  if (!card) return;
  state.selectedBotId = card.dataset.selectBot;
  document.getElementById('control-bot-select').value = state.selectedBotId;
  switchView('control');
  updateControlPanel(getSelectedBot());
});

document.getElementById('btn-start-all').addEventListener('click', startAll);
document.getElementById('btn-stop-all').addEventListener('click', stopAll);
document.getElementById('btn-clear-console').addEventListener('click', () => {
  state.consoleLogs = [];
  renderConsole();
});
document.getElementById('console-bot-filter').addEventListener('change', renderConsole);

document.getElementById('modal-add-bot').addEventListener('click', (e) => {
  if (e.target.id === 'modal-add-bot') closeModal();
});

document.getElementById('new-bot-username').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') createBot();
});

connectWs();
