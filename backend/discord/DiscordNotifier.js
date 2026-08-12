/**
 * Postet BedWars-Spielerlisten an einen Discord-Webhook.
 */

const DEFAULT_COLOR = 0xf5a623;

class DiscordNotifier {
  constructor(webhookUrl) {
    this.webhookUrl = webhookUrl || '';
    /** @type {Map<string, string>} botId -> last payload hash */
    this._lastHash = new Map();
  }

  setWebhookUrl(url) {
    this.webhookUrl = url || '';
  }

  isConfigured() {
    return Boolean(this.webhookUrl && this.webhookUrl.startsWith('https://discord.com/api/webhooks/'));
  }

  _hash(players) {
    return players.map((p) => p.name).sort().join('|');
  }

  async postPlayerList({ botUsername, gameMode, players, status }) {
    if (!this.isConfigured()) return { ok: false, reason: 'no_webhook' };

    const names = players.map((p) => p.name);
    const hash = this._hash(players);
    const cacheKey = `${botUsername}:${gameMode}`;
    if (this._lastHash.get(cacheKey) === hash && status === 'in_game') {
      return { ok: true, skipped: true };
    }
    this._lastHash.set(cacheKey, hash);

    const playerBlock = names.length
      ? names.map((n, i) => `${i + 1}. ${n}`).join('\n')
      : '_Keine Spieler erkannt_';

    const embed = {
      title: '🛏️ BedWars Squads — Spielerliste',
      color: DEFAULT_COLOR,
      fields: [
        { name: 'Bot', value: botUsername, inline: true },
        { name: 'Status', value: statusLabel(status), inline: true },
        { name: 'Modus', value: gameMode || 'BedWars Squads', inline: true },
        { name: `Spieler (${names.length})`, value: playerBlock.slice(0, 1024) },
      ],
      footer: { text: 'The Hive · Minecraft Bedrock' },
      timestamp: new Date().toISOString(),
    };

    try {
      const res = await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embeds: [embed] }),
      });
      if (!res.ok) {
        const text = await res.text();
        return { ok: false, reason: text };
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }

  async postBotEvent({ botUsername, message, level = 'info' }) {
    if (!this.isConfigured()) return { ok: false };

    const colors = { info: 0x5865f2, success: 0x43b581, warn: 0xfaa61a, error: 0xf04747 };
    const embed = {
      description: message,
      color: colors[level] || colors.info,
      author: { name: botUsername },
      timestamp: new Date().toISOString(),
    };

    try {
      await fetch(this.webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embeds: [embed] }),
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
}

function statusLabel(status) {
  const map = {
    offline: 'Offline',
    connecting: 'Verbinde…',
    online: 'Online (Hub)',
    queuing: 'In Queue',
    in_lobby: 'Lobby',
    in_game: 'Im Spiel',
    error: 'Fehler',
  };
  return map[status] || status;
}

module.exports = { DiscordNotifier };
