/**
 * Automatisiert BedWars Squads Queue auf The Hive.
 * Strategie: Kompass (Hotbar 0) → Formulare → ggf. NPC-Interaktion
 */

const BEDWARS_KEYWORDS = ['bedwars', 'bed wars', 'bedwars squads'];
const SQUAD_KEYWORDS = ['squad', 'squads', '4v4', '4 v 4'];
const QUEUE_TEXT = ['queue', 'searching', 'warte', 'waiting', 'match'];
const LOBBY_TEXT = ['lobby', 'starts in', 'startet in', 'game starts'];
const INGAME_TEXT = ['protect your bed', 'schütze dein bett', 'your bed', 'bed was'];

class HiveQueue {
  /**
   * @param {import('./HiveBedrockBot')} bot
   */
  constructor(bot) {
    this.bot = bot;
    this.active = false;
    this._npcEntities = new Map();
    this._formHandler = this._formHandler.bind(this);
  }

  trackEntity(packet) {
    const name = extractEntityName(packet);
    if (name && BEDWARS_KEYWORDS.some((k) => name.toLowerCase().includes(k))) {
      this._npcEntities.set(String(packet.runtime_entity_id || packet.entity_id_self), {
        id: packet.runtime_entity_id || packet.entity_id_self,
        name,
      });
    }
  }

  attach(client) {
    client.on('modal_form_request', this._formHandler);
    client.on('add_entity', (p) => this.trackEntity(p));
    client.on('add_item_entity', () => {});
  }

  detach(client) {
    client.removeListener('modal_form_request', this._formHandler);
  }

  onChatMessage(message) {
    const lower = String(message || '').toLowerCase();
    if (QUEUE_TEXT.some((k) => lower.includes(k))) {
      this.bot._setStatus('queuing');
      this.bot.log('info', 'In Queue erkannt');
    }
    if (LOBBY_TEXT.some((k) => lower.includes(k))) {
      this.bot._setStatus('in_lobby');
      this.bot.log('info', 'Lobby erkannt');
    }
    if (INGAME_TEXT.some((k) => lower.includes(k))) {
      this.bot._setStatus('in_game');
      this.bot.log('success', 'Match live — Bot ist ingame sichtbar');
      this.bot._syncPlayersFromClient();
      this.bot._syncDiscordPlayers();
    }
  }

  async joinBedWarsSquads() {
    const { client } = this.bot;
    if (!client) throw new Error('Nicht verbunden');

    this.active = true;
    this.bot._setStatus('queuing');
    this.bot.log('info', 'Starte BedWars Squads Queue…');

    await this._delay(1500);

    // 1) Kompass benutzen (Hotbar Slot 0 — Standard auf Hive)
    await this._useCompass(client);

    await this._delay(2000);

    // 2) Falls Formular nicht kam: BedWars-NPC anklicken
    if (this.bot.status === 'queuing') {
      await this._interactBedWarsNpc(client);
    }

    await this._delay(6000);

    if (this.bot.status === 'queuing') {
      this.bot.log('warn', 'Queue noch offen — warte auf Hive-Formular oder erneut senden');
    }

    this.active = false;
    return this.bot.toJSON();
  }

  async _useCompass(client) {
    try {
      client.queue('player_hotbar', { selected_slot: 0, window_id: 'inventory' });

      const entityId = client.entityId;
      if (entityId) {
        client.queue('inventory_transaction', {
          transaction: {
            legacy: {
              legacy_request_id: 0,
              actions: [],
            },
            transaction_type: 'item_use',
            action_type: 0,
          },
        });

        client.queue('player_auth_input', {
          pitch: 0,
          yaw: 0,
          position: { x: 0, y: 0, z: 0 },
          move_vector: { x: 0, z: 0 },
          head_yaw: 0,
          input_data: 32n, // USE_ITEM
          input_mode: 1,
          play_mode: 0,
          interaction_model: 0,
          gaze_direction: { x: 0, y: 0, z: 0 },
          tick: 0n,
          delta: { x: 0, y: 0, z: 0 },
          item_use_transaction: {
            legacy: { legacy_request_id: 0, actions: [] },
            transaction_type: 'item_use',
            action_type: 0,
          },
        });
      }

      this.bot.log('info', 'Kompass benutzt — warte auf Menü…');
    } catch (e) {
      this.bot.log('warn', `Kompass-Aktion: ${e.message}`);
    }
  }

  async _interactBedWarsNpc(client) {
    const npc = [...this._npcEntities.values()][0];
    if (!npc) {
      this.bot.log('info', 'Kein BedWars-NPC in Reichweite — nutze Formular-Menü');
      return;
    }

    try {
      client.queue('interact', {
        action_id: 1,
        target_entity_id: BigInt(npc.id),
        position: { x: 0, y: 0, z: 0 },
      });
      this.bot.log('info', `Interagiere mit ${npc.name}`);
    } catch (e) {
      this.bot.log('warn', `NPC-Interaktion: ${e.message}`);
    }
  }

  _formHandler(packet) {
    if (!this.active && this.bot.status !== 'online') return;

    try {
      const data = JSON.parse(packet.data || '{}');
      const title = String(data.title || '').toLowerCase();
      const content = String(data.content || '').toLowerCase();
      const buttons = data.buttons || [];
      const dropdown = data.dropdown || data.step_dropdown || null;

      this.bot.log('info', `Hive-Menü: ${data.title || 'Formular'}`);

      // Hauptmenü / Spiele-Auswahl
      if (BEDWARS_KEYWORDS.some((k) => title.includes(k) || content.includes(k))) {
        const idx = buttons.findIndex((b) =>
          SQUAD_KEYWORDS.some((k) => String(b.text || b).toLowerCase().includes(k)),
        );
        if (idx >= 0) {
          this._respond(packet.form_id, { index: idx });
          this.bot.log('success', 'BedWars Squads im Menü gewählt');
          return;
        }
        // Nur "BedWars" Button
        const bwIdx = buttons.findIndex((b) =>
          BEDWARS_KEYWORDS.some((k) => String(b.text || b).toLowerCase().includes(k)),
        );
        if (bwIdx >= 0) {
          this._respond(packet.form_id, { index: bwIdx });
          this.bot.log('info', 'BedWars Menü geöffnet');
          return;
        }
      }

      // Modus-Auswahl (Squads)
      if (SQUAD_KEYWORDS.some((k) => title.includes(k) || content.includes(k))) {
        this._respond(packet.form_id, { index: 0 });
        this.bot.log('success', 'Squads-Modus bestätigt');
        return;
      }

      // Dropdown für Modus
      if (dropdown && Array.isArray(dropdown.options)) {
        const idx = dropdown.options.findIndex((o) =>
          SQUAD_KEYWORDS.some((k) => String(o).toLowerCase().includes(k)),
        );
        if (idx >= 0) {
          this._respond(packet.form_id, { index: idx });
          return;
        }
      }

      // Erster Button als Fallback (Queue bestätigen)
      if (buttons.length === 1 || title.includes('play') || title.includes('spielen')) {
        this._respond(packet.form_id, { index: 0 });
        this.bot.log('info', 'Queue bestätigt');
      }
    } catch (e) {
      this.bot.log('warn', `Formular-Fehler: ${e.message}`);
    }
  }

  _respond(formId, data) {
    const { client } = this.bot;
    if (!client) return;
    client.queue('modal_form_response', {
      form_id: formId,
      has_response_data: true,
      data: JSON.stringify(data),
    });
  }

  _delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
}

function extractEntityName(packet) {
  const meta = packet.metadata || packet.metadata_entries || [];
  for (const entry of meta) {
    if (entry.key === 'EntityData' || entry.key === 4) {
      const name = entry.value?.Name || entry.value?.name;
      if (name) return String(name);
    }
  }
  if (packet.identifier) return String(packet.identifier);
  return null;
}

module.exports = { HiveQueue };
