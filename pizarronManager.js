/**
 * Yocapi Stream System — Motor del Pizarrón Interactivo en Vivo 🎨
 * Permite a la streamer y sus moderadores dibujar, fijar notas, contadores,
 * retos (checklist), temporizadores, stickers y efectos en el overlay de OBS.
 */

const VALID_MODES = ['board', 'transparent'];
const VALID_THEMES = ['neon-twitch', 'chalkboard', 'glass-dark', 'whiteboard', 'cyber-pink'];
const VALID_TOOLS = ['pen', 'highlighter', 'arrow', 'rect', 'circle', 'text', 'eraser'];
const VALID_NOTE_STYLES = ['purple', 'chalk', 'gold', 'danger', 'cyan'];

const MAX_STROKES = 300;
const MAX_STICKERS = 30;
const MAX_COUNTERS = 10;
const MAX_CHECKLIST = 20;

function generateId(prefix = 'item') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp(val, min, max, fallback) {
    const num = parseFloat(val);
    if (isNaN(num)) return fallback;
    return Math.max(min, Math.min(max, num));
}

function sanitizeImageSrc(src) {
    if (!src || typeof src !== 'string') return '';
    const trimmed = src.trim();
    if ((trimmed.startsWith('/img/') || trimmed.startsWith('/api/pizarron/media/')) && !trimmed.includes('..')) {
        return trimmed;
    }
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
        return trimmed.slice(0, 2048);
    }
    return '';
}

class PizarronManager {
    constructor() {
        this.broadcastOverlayFn = null;
        this.saveSettingsFn = null;
        this.modSseClients = new Set();
        this.saveTimer = null;
        this.mediaStore = new Map(); // id -> { buffer, mimeType, createdAt }

        this.state = this.createDefaultState();
        this.modPin = process.env.MOD_BOARD_PIN || 'yocapimod';
    }

    createDefaultState() {
        return {
            visible: false,
            displayMode: 'board', // 'board' | 'transparent'
            theme: 'neon-twitch',
            title: '📌 Pizarrón del Stream',
            position: {
                posX: 82,
                posY: 32,
                widthPct: 28,
                opacity: 0.94
            },
            note: {
                enabled: false,
                title: '📢 Aviso del Stream',
                text: '',
                style: 'purple'
            },
            strokes: [],
            stickers: [],
            counters: [],
            checklist: [],
            timer: {
                active: false,
                label: '⏱️ Tiempo',
                durationSec: 300,
                endsAt: null,
                paused: false,
                pausedRemainingSec: 0
            },
            updatedAt: Date.now(),
            lastEditedBy: ''
        };
    }

    init({ broadcastToOverlay, saveSettings, initialData, modPin } = {}) {
        this.broadcastOverlayFn = broadcastToOverlay || null;
        this.saveSettingsFn = saveSettings || null;

        if (modPin && typeof modPin === 'string' && modPin.trim().length >= 3) {
            this.modPin = modPin.trim();
        }

        if (initialData && typeof initialData === 'object') {
            this.hydrateState(initialData);
        }
    }

    hydrateState(saved) {
        const def = this.createDefaultState();
        this.state = {
            visible: typeof saved.visible === 'boolean' ? saved.visible : def.visible,
            displayMode: VALID_MODES.includes(saved.displayMode) ? saved.displayMode : def.displayMode,
            theme: VALID_THEMES.includes(saved.theme) ? saved.theme : def.theme,
            title: typeof saved.title === 'string' ? saved.title.slice(0, 60) : def.title,
            position: {
                posX: clamp(saved.position?.posX, 10, 90, def.position.posX),
                posY: clamp(saved.position?.posY, 10, 90, def.position.posY),
                widthPct: clamp(saved.position?.widthPct, 16, 60, def.position.widthPct),
                opacity: clamp(saved.position?.opacity, 0.25, 1, def.position.opacity)
            },
            note: {
                enabled: !!saved.note?.enabled,
                title: typeof saved.note?.title === 'string' ? saved.note.title.slice(0, 60) : def.note.title,
                text: typeof saved.note?.text === 'string' ? saved.note.text.slice(0, 280) : def.note.text,
                style: VALID_NOTE_STYLES.includes(saved.note?.style) ? saved.note.style : def.note.style
            },
            strokes: Array.isArray(saved.strokes) ? saved.strokes.slice(-MAX_STROKES) : [],
            stickers: Array.isArray(saved.stickers) ? saved.stickers.slice(-MAX_STICKERS) : [],
            counters: Array.isArray(saved.counters) ? saved.counters.slice(0, MAX_COUNTERS) : [],
            checklist: Array.isArray(saved.checklist) ? saved.checklist.slice(0, MAX_CHECKLIST) : [],
            timer: {
                active: !!saved.timer?.active,
                label: typeof saved.timer?.label === 'string' ? saved.timer.label.slice(0, 40) : def.timer.label,
                durationSec: clamp(saved.timer?.durationSec, 5, 7200, def.timer.durationSec),
                endsAt: saved.timer?.endsAt || null,
                paused: !!saved.timer?.paused,
                pausedRemainingSec: clamp(saved.timer?.pausedRemainingSec, 0, 7200, 0)
            },
            updatedAt: saved.updatedAt || Date.now(),
            lastEditedBy: typeof saved.lastEditedBy === 'string' ? saved.lastEditedBy.slice(0, 40) : ''
        };
    }

    getModPin() {
        return this.modPin;
    }

    setModPin(newPin) {
        const clean = String(newPin || '').trim();
        if (clean.length < 4 || clean.length > 40) {
            return { success: false, error: 'La clave debe tener entre 4 y 40 caracteres' };
        }
        this.modPin = clean;
        this.scheduleSave(true);
        return { success: true, modPin: this.modPin };
    }

    getPublicState() {
        return {
            ...this.state,
            serverNow: Date.now()
        };
    }

    addModClient(res) {
        this.modSseClients.add(res);
    }

    removeModClient(res) {
        this.modSseClients.delete(res);
    }

    broadcastState(editor = '') {
        this.state.updatedAt = Date.now();
        if (editor) this.state.lastEditedBy = String(editor).slice(0, 40);

        const payload = {
            type: 'pizarron_state',
            state: this.getPublicState()
        };

        if (this.broadcastOverlayFn) {
            this.broadcastOverlayFn(payload);
        }
        this.broadcastToMods(payload);
        this.scheduleSave();
    }

    broadcastToMods(data) {
        const msg = `data: ${JSON.stringify(data)}\n\n`;
        for (const client of this.modSseClients) {
            try {
                client.write(msg);
            } catch (_) {
                this.modSseClients.delete(client);
            }
        }
    }

    scheduleSave(immediate = false) {
        if (!this.saveSettingsFn) return;
        if (this.saveTimer) {
            clearTimeout(this.saveTimer);
            this.saveTimer = null;
        }
        const persist = () => {
            try {
                this.saveSettingsFn({
                    pizarron_state: this.state,
                    pizarron_mod_pin: this.modPin
                });
            } catch (e) {
                console.warn('[Pizarron] Error guardando estado:', e.message);
            }
        };
        if (immediate) {
            persist();
        } else {
            this.saveTimer = setTimeout(persist, 800);
        }
    }

    updateConfig(patch = {}, editor = '') {
        if (typeof patch.visible === 'boolean') {
            this.state.visible = patch.visible;
        }
        if (VALID_MODES.includes(patch.displayMode)) {
            this.state.displayMode = patch.displayMode;
        }
        if (VALID_THEMES.includes(patch.theme)) {
            this.state.theme = patch.theme;
        }
        if (typeof patch.title === 'string') {
            this.state.title = patch.title.trim().slice(0, 60) || '📌 Pizarrón del Stream';
        }
        if (patch.position && typeof patch.position === 'object') {
            this.state.position = {
                posX: clamp(patch.position.posX, 10, 90, this.state.position.posX),
                posY: clamp(patch.position.posY, 10, 90, this.state.position.posY),
                widthPct: clamp(patch.position.widthPct, 16, 60, this.state.position.widthPct),
                opacity: clamp(patch.position.opacity, 0.25, 1, this.state.position.opacity)
            };
        }
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Dibujo Vectorial en Canvas ──────────────────────────────────────────
    addStroke(rawStroke, editor = '') {
        if (!rawStroke || typeof rawStroke !== 'object') return null;
        const tool = VALID_TOOLS.includes(rawStroke.tool) ? rawStroke.tool : 'pen';
        const color = typeof rawStroke.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(rawStroke.color.trim())
            ? rawStroke.color.trim()
            : '#ffffff';
        const size = clamp(rawStroke.size, 1, 40, 4);

        const rawPoints = Array.isArray(rawStroke.points) ? rawStroke.points : [];
        const points = rawPoints
            .slice(0, 600)
            .map(p => ({
                x: Math.round(clamp(p?.x, 0, 1, 0) * 10000) / 10000,
                y: Math.round(clamp(p?.y, 0, 1, 0) * 10000) / 10000
            }));

        if (points.length === 0) return null;

        const stroke = {
            id: generateId('st'),
            tool,
            color,
            size,
            points,
            text: tool === 'text' && typeof rawStroke.text === 'string'
                ? rawStroke.text.trim().slice(0, 120)
                : undefined,
            author: String(editor || '').slice(0, 30)
        };

        if (stroke.tool === 'text' && !stroke.text) return null;

        this.state.strokes.push(stroke);
        if (this.state.strokes.length > MAX_STROKES) {
            this.state.strokes = this.state.strokes.slice(-MAX_STROKES);
        }

        this.state.updatedAt = Date.now();
        if (editor) this.state.lastEditedBy = String(editor).slice(0, 40);

        const deltaPayload = {
            type: 'pizarron_stroke_add',
            stroke,
            updatedAt: this.state.updatedAt
        };
        if (this.broadcastOverlayFn) this.broadcastOverlayFn(deltaPayload);
        this.broadcastToMods(deltaPayload);
        this.scheduleSave();
        return stroke;
    }

    undoStroke(editor = '') {
        if (this.state.strokes.length === 0) return this.getPublicState();
        this.state.strokes.pop();
        this.broadcastState(editor);
        return this.getPublicState();
    }

    clearStrokes(editor = '') {
        this.state.strokes = [];
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Stickers / Imágenes / Memes ─────────────────────────────────────────
    addSticker(raw, editor = '') {
        if (!raw || typeof raw !== 'object') return null;
        const kind = raw.kind === 'image' ? 'image' : 'emoji';
        let content = '';
        if (kind === 'image') {
            content = sanitizeImageSrc(raw.src || raw.content);
            if (!content) return null;
        } else {
            content = String(raw.content || '✨').trim().slice(0, 12);
            if (!content) return null;
        }

        const sticker = {
            id: generateId('stk'),
            kind,
            content,
            label: typeof raw.label === 'string' ? raw.label.trim().slice(0, 50) : '',
            x: clamp(raw.x, -0.35, 1.35, 0.5),
            y: clamp(raw.y, -0.35, 1.35, 0.5),
            scale: clamp(raw.scale, 0.4, 2.5, 1),
            rotation: clamp(raw.rotation, -45, 45, 0)
        };

        this.state.stickers.push(sticker);
        if (this.state.stickers.length > MAX_STICKERS) {
            this.state.stickers = this.state.stickers.slice(-MAX_STICKERS);
        }
        this.broadcastState(editor);
        return sticker;
    }

    updateSticker(id, patch = {}, editor = '') {
        const target = this.state.stickers.find(s => s.id === id);
        if (!target) return null;
        if (patch.x !== undefined) target.x = clamp(patch.x, -0.35, 1.35, target.x);
        if (patch.y !== undefined) target.y = clamp(patch.y, -0.35, 1.35, target.y);
        if (patch.scale !== undefined) target.scale = clamp(patch.scale, 0.4, 2.5, target.scale);
        if (patch.rotation !== undefined) target.rotation = clamp(patch.rotation, -45, 45, target.rotation);
        if (typeof patch.label === 'string') target.label = patch.label.trim().slice(0, 50);

        if (patch.live) {
            this.state.updatedAt = Date.now();
            const delta = {
                type: 'pizarron_sticker_move',
                id: target.id,
                x: target.x,
                y: target.y
            };
            if (this.broadcastOverlayFn) this.broadcastOverlayFn(delta);
            this.broadcastToMods(delta);
            this.scheduleSave();
            return target;
        }

        this.broadcastState(editor);
        return target;
    }

    removeSticker(id, editor = '') {
        this.state.stickers = this.state.stickers.filter(s => s.id !== id);
        this.broadcastState(editor);
        return this.getPublicState();
    }

    clearStickers(editor = '') {
        this.state.stickers = [];
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Nota Fijada / Anuncio ───────────────────────────────────────────────
    updateNote(patch = {}, editor = '') {
        if (typeof patch.enabled === 'boolean') this.state.note.enabled = patch.enabled;
        if (typeof patch.title === 'string') this.state.note.title = patch.title.trim().slice(0, 60);
        if (typeof patch.text === 'string') this.state.note.text = patch.text.trim().slice(0, 280);
        if (VALID_NOTE_STYLES.includes(patch.style)) this.state.note.style = patch.style;
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Contadores en Vivo ──────────────────────────────────────────────────
    addCounter({ label, emoji = '🔢', value = 0 } = {}, editor = '') {
        const cleanLabel = String(label || '').trim().slice(0, 32);
        if (!cleanLabel) return null;
        if (this.state.counters.length >= MAX_COUNTERS) {
            this.state.counters.shift();
        }
        const counter = {
            id: generateId('cnt'),
            emoji: String(emoji || '🔢').trim().slice(0, 6),
            label: cleanLabel,
            value: Math.round(clamp(value, -9999, 99999, 0))
        };
        this.state.counters.push(counter);
        this.broadcastState(editor);
        return counter;
    }

    updateCounter(id, { delta, value, label, emoji } = {}, editor = '') {
        const cnt = this.state.counters.find(c => c.id === id);
        if (!cnt) return null;
        if (typeof delta === 'number' && !isNaN(delta)) {
            cnt.value = Math.max(-9999, Math.min(99999, cnt.value + Math.round(delta)));
        } else if (value !== undefined) {
            cnt.value = Math.round(clamp(value, -9999, 99999, cnt.value));
        }
        if (typeof label === 'string' && label.trim()) {
            cnt.label = label.trim().slice(0, 32);
        }
        if (typeof emoji === 'string' && emoji.trim()) {
            cnt.emoji = emoji.trim().slice(0, 6);
        }
        this.broadcastState(editor);
        return cnt;
    }

    removeCounter(id, editor = '') {
        this.state.counters = this.state.counters.filter(c => c.id !== id);
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Lista de Retos (Checklist) ──────────────────────────────────────────
    addChecklistItem(text, editor = '') {
        const clean = String(text || '').trim().slice(0, 80);
        if (!clean) return null;
        if (this.state.checklist.length >= MAX_CHECKLIST) {
            this.state.checklist.shift();
        }
        const item = {
            id: generateId('chk'),
            text: clean,
            done: false
        };
        this.state.checklist.push(item);
        this.broadcastState(editor);
        return item;
    }

    toggleChecklistItem(id, done, editor = '') {
        const item = this.state.checklist.find(i => i.id === id);
        if (!item) return null;
        item.done = typeof done === 'boolean' ? done : !item.done;
        this.broadcastState(editor);
        return item;
    }

    removeChecklistItem(id, editor = '') {
        this.state.checklist = this.state.checklist.filter(i => i.id !== id);
        this.broadcastState(editor);
        return this.getPublicState();
    }

    clearCompletedChecklist(editor = '') {
        this.state.checklist = this.state.checklist.filter(i => !i.done);
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Temporizador / Cuenta Regresiva ─────────────────────────────────────
    controlTimer({ action, durationSec, label } = {}, editor = '') {
        const now = Date.now();
        if (typeof label === 'string' && label.trim()) {
            this.state.timer.label = label.trim().slice(0, 40);
        }

        if (action === 'start') {
            const dur = Math.round(clamp(durationSec, 5, 7200, this.state.timer.durationSec || 300));
            this.state.timer.durationSec = dur;
            this.state.timer.active = true;
            this.state.timer.paused = false;
            this.state.timer.pausedRemainingSec = 0;
            this.state.timer.endsAt = now + (dur * 1000);
        } else if (action === 'pause') {
            if (this.state.timer.active && !this.state.timer.paused && this.state.timer.endsAt) {
                this.state.timer.paused = true;
                this.state.timer.pausedRemainingSec = Math.max(0, Math.ceil((this.state.timer.endsAt - now) / 1000));
                this.state.timer.endsAt = null;
            }
        } else if (action === 'resume') {
            if (this.state.timer.active && this.state.timer.paused) {
                const rem = Math.max(1, this.state.timer.pausedRemainingSec || 60);
                this.state.timer.paused = false;
                this.state.timer.endsAt = now + (rem * 1000);
                this.state.timer.pausedRemainingSec = 0;
            }
        } else if (action === 'add' && this.state.timer.active) {
            const extra = Math.round(clamp(durationSec, -3600, 3600, 60));
            if (this.state.timer.paused) {
                this.state.timer.pausedRemainingSec = Math.max(1, this.state.timer.pausedRemainingSec + extra);
            } else if (this.state.timer.endsAt) {
                this.state.timer.endsAt = Math.max(now + 1000, this.state.timer.endsAt + (extra * 1000));
            }
        } else if (action === 'stop') {
            this.state.timer.active = false;
            this.state.timer.paused = false;
            this.state.timer.endsAt = null;
            this.state.timer.pausedRemainingSec = 0;
        }

        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Efectos Efímeros de Dinamismo (Sonido, Reacción Pop, Confeti) ───────
    triggerEffect({ effectType = 'reaction', emoji = '👀', text = '', sound = '', color = '#9146ff', author = '' } = {}) {
        const payload = {
            type: 'pizarron_effect',
            effectType: String(effectType || 'reaction').slice(0, 24),
            emoji: String(emoji || '').trim().slice(0, 12),
            text: String(text || '').trim().slice(0, 80),
            sound: String(sound || '').trim().slice(0, 40),
            color: /^#[0-9a-fA-F]{3,8}$/.test(String(color || '').trim()) ? String(color).trim() : '#9146ff',
            author: String(author || '').trim().slice(0, 30),
            timestamp: Date.now()
        };

        if (this.broadcastOverlayFn) {
            this.broadcastOverlayFn(payload);
        }
        this.broadcastToMods(payload);
        return payload;
    }

    clearAllContent(editor = '') {
        this.state.strokes = [];
        this.state.stickers = [];
        this.state.note.enabled = false;
        this.state.note.text = '';
        this.state.counters = [];
        this.state.checklist = [];
        this.state.timer.active = false;
        this.state.timer.paused = false;
        this.state.timer.endsAt = null;
        this.state.timer.pausedRemainingSec = 0;
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Publicar Borrador Completo (Staging -> Live) ────────────────────────
    publishFullState(draftState, editor = '') {
        if (!draftState || typeof draftState !== 'object') return this.getPublicState();
        this.hydrateState(draftState);
        this.broadcastState(editor);
        return this.getPublicState();
    }

    // ─── Almacén Temporal de Imágenes/GIFs Subidos o Pegados ─────────────────
    saveMedia(buffer, mimeType = 'image/png') {
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;
        const allowed = ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp'];
        const cleanMime = String(mimeType || '').toLowerCase().split(';')[0].trim();
        if (!allowed.includes(cleanMime)) return null;

        const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
        this.mediaStore.set(id, { buffer, mimeType: cleanMime, createdAt: Date.now() });

        // LRU cap at 30 items
        while (this.mediaStore.size > 30) {
            const oldestKey = this.mediaStore.keys().next().value;
            this.mediaStore.delete(oldestKey);
        }
        return `/api/pizarron/media/${id}`;
    }

    getMedia(id) {
        if (!id || typeof id !== 'string') return null;
        return this.mediaStore.get(id.trim()) || null;
    }
}

module.exports = new PizarronManager();
