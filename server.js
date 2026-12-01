/**
 * Yocapi Birthday System v2.0 — Backend Server
 * Nick de Twitch + PIN (Sin OAuth de Twitch) + Firebase Firestore + OBS Overlay
 */

require('dotenv').config();
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const https = require('https');
const db = require('./db');

const app = express();
app.set('trust proxy', 1);
const PORT = process.env.PORT || 3001;

// Configuración general
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
const STREAMER_LOGIN = (process.env.STREAMER_LOGIN || 'yocapi_pr').toLowerCase();
const OVERLAY_TOKEN = process.env.OVERLAY_TOKEN || '33c98a5e7659ee191e539ec5cbb7a1b131266643dbd752b6';
const DASHBOARD_SECRET_PATH = process.env.DASHBOARD_PATH || 'panel-streamer-yocapi-9842';
const DASHBOARD_KEY = process.env.DASHBOARD_KEY || 'yocapi_dash_auth_8492';

const BIRTHDAY_GRACE_DAYS = 14;
const ALERT_COOLDOWN_MS = 30_000; // 30 segundos entre alertas del mismo usuario

// Configuración persistente (Felicitaciones en directo activadas por la streamer, etc.)
const settingsFile = path.join(__dirname, 'data', 'settings.json');
const DEFAULT_PINATA_CONFIG = {
    posX: 50,
    posY: 25,
    scale: 0.85
};

const DEFAULT_OVERLAY_CONFIG = {
    posX: 50,
    posY: 85,
    scale: 0.85,
    animation: 'slide-up',
    volume: 0.85,
    pinata: { ...DEFAULT_PINATA_CONFIG }
};

// Si las variables de entorno del bot están presentes, auto-habilitarlo
// (permite que funcione en Render sin necesitar un settings.json preexistente)
const _botAutoEnabled = !!(process.env.TWITCH_BOT_USERNAME && process.env.TWITCH_BOT_TOKEN);

let appSettings = { 
    birthday_alerts_enabled: true,
    felicitations_enabled: false,
    alerts_paused: false,
    overlay_config: { ...DEFAULT_OVERLAY_CONFIG },
    stream_state: {
        is_live: false,
        stream_live_only: true,
        announce_on_stream_start: true,
        detector_bot: 'streamelements',
        keywords: [
            'ya está en directo',
            'está en directo',
            'ya está en vivo',
            'está en vivo',
            'acaba de prender',
            'is now live',
            'went live'
        ]
    },
    twitch_bot: {
        bot_username: process.env.TWITCH_BOT_USERNAME || '',
        oauth_token: process.env.TWITCH_BOT_TOKEN || '',
        channel: process.env.TWITCH_BOT_CHANNEL || STREAMER_LOGIN || 'yocapi_pr',
        enabled: _botAutoEnabled, // true si están definidas las vars de entorno
        timer_enabled: false, // Desactivado: sin spam periódico, solo anuncio único al prender
        timer_minutes: 60
    }
};

const twitchBot = require('./twitchBot');
const pinataManager = require('./pinataManager');
const pizarronManager = require('./pizarronManager');

const pausedAlertsQueue = []; // Alertas en cola cuando la streamer pausa las alertas en vivo

function saveAppSettings() {
    try {
        const dir = path.dirname(settingsFile);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(settingsFile, JSON.stringify(appSettings, null, 2));
    } catch (e) {
        console.error('Error guardando settings.json local:', e);
    }

    // Persistencia permanente en la nube (Firestore / SQLite) — nunca se pierde en Render
    db.saveAppSettings(appSettings).catch(err => {
        console.error('⚠️ [Config] Error sincronizando appSettings en la nube:', err);
    });
}

// Carga asíncrona de configuración: primero intenta Firestore (nube), luego local de respaldo
async function loadInitialSettings() {
    // 1. Cargar archivo local settings.json si existe
    try {
        if (fs.existsSync(settingsFile)) {
            const loaded = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
            appSettings = { 
                ...appSettings, 
                ...loaded,
                overlay_config: { ...DEFAULT_OVERLAY_CONFIG, ...(loaded.overlay_config || {}) },
                stream_state: { ...appSettings.stream_state, ...(loaded.stream_state || {}) },
                twitch_bot: { ...appSettings.twitch_bot, ...(loaded.twitch_bot || {}) },
                bot_cmd_responses: { ...(appSettings.bot_cmd_responses || {}), ...(loaded.bot_cmd_responses || {}) }
            };
        }
    } catch (e) {
        console.error('Error cargando settings.json local:', e);
    }

    // 2. Cargar desde la nube (Firestore sobrevive a cualquier redeploy de Render)
    try {
        const cloudConfig = await db.getAppSettings();
        if (cloudConfig) {
            console.log(`☁️ [Config] Configuración de streamer restaurada desde ${db.getMode() === 'firestore' ? 'Firebase Firestore (Nube)' : 'Base de datos'}`);
            appSettings = {
                ...appSettings,
                ...cloudConfig,
                overlay_config: { ...DEFAULT_OVERLAY_CONFIG, ...(cloudConfig.overlay_config || {}) },
                stream_state: { ...appSettings.stream_state, ...(cloudConfig.stream_state || {}) },
                twitch_bot: { ...appSettings.twitch_bot, ...(cloudConfig.twitch_bot || {}) },
                bot_cmd_responses: { ...(appSettings.bot_cmd_responses || {}), ...(cloudConfig.bot_cmd_responses || {}) }
            };
            // Guardar copia local actualizada
            try {
                const dir = path.dirname(settingsFile);
                if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
                fs.writeFileSync(settingsFile, JSON.stringify(appSettings, null, 2));
            } catch (_) {}
        } else {
            console.log('ℹ️ [Config] No se encontró configuración previa en la nube. Creando respaldo inicial en la base de datos...');
            await db.saveAppSettings(appSettings);
        }
    } catch (err) {
        console.error('⚠️ [Config] Error al consultar configuración en la base de datos:', err.message);
    }

    // 3. Variables de entorno tienen prioridad si están definidas
    if (process.env.TWITCH_BOT_USERNAME) appSettings.twitch_bot.bot_username = process.env.TWITCH_BOT_USERNAME;
    if (process.env.TWITCH_BOT_TOKEN)    appSettings.twitch_bot.oauth_token  = process.env.TWITCH_BOT_TOKEN;
    if (process.env.TWITCH_BOT_CHANNEL)  appSettings.twitch_bot.channel       = process.env.TWITCH_BOT_CHANNEL;
    if (_botAutoEnabled)                  appSettings.twitch_bot.enabled        = true;

    // Asegurar que el temporizador periódico esté desactivado por defecto (solo aviso al prender directo)
    appSettings.twitch_bot.timer_enabled = false;
    appSettings.stream_state.is_live = false;
    appSettings.stream_state.keywords = [
        'ya está en directo',
        'está en directo',
        'ya está en vivo',
        'está en vivo',
        'acaba de prender',
        'is now live',
        'went live'
    ];
}

// ─── Middleware ─────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '8mb' }));
app.use(express.urlencoded({ extended: true, limit: '8mb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Endpoints de Health / Ping para Keep-Alive & Anti-Sleep (Render / Uptime) ─
app.get(['/ping', '/health', '/api/ping', '/api/health'], (req, res) => {
    res.status(200).type('text/plain').send('pong');
});

// ─── Estado en Memoria para OBS Overlay ──────────────────────────────────────
const sseClients = new Set();
const recentAlertsCache = new Map(); // username -> timestamp

// ─── Mutex de Música: solo una canción de cumpleaños a la vez ─────────────────
let musicLock = null; // { lockedAt: Date, expiresAt: Date, lockedBy: string }
const MUSIC_LOCK_DURATION_MS = 25_000; // 25 segundos (duración de la alerta + margen de fade-out)

function getMusicLockStatus() {
    if (!musicLock) return { locked: false };
    if (Date.now() >= musicLock.expiresAt) {
        musicLock = null;
        return { locked: false };
    }
    return {
        locked: true,
        lockedBy: musicLock.lockedBy,
        remainingMs: musicLock.expiresAt - Date.now()
    };
}

function acquireMusicLock(username) {
    const status = getMusicLockStatus();
    if (status.locked) return false;
    musicLock = {
        lockedAt: Date.now(),
        expiresAt: Date.now() + MUSIC_LOCK_DURATION_MS,
        lockedBy: username
    };
    return true;
}

// ─── Cache y Helper Multi-Fuente para Avatar de Twitch ────────────────────────
const twitchAvatarCache = new Map(); // username -> { url, expires }
const AVATAR_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hora de caché

function fetchHttpJson(url, options = {}) {
    return new Promise((resolve) => {
        const req = https.get(url, {
            timeout: 4000,
            headers: { 'User-Agent': 'Yocapi-Birthday-System/2.0', ...(options.headers || {}) }
        }, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) return resolve(null);
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                } catch (e) {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
    });
}

function fetchTwitchGQL(cleanName) {
    return new Promise((resolve) => {
        const postData = JSON.stringify({ query: `{ user(login: "${cleanName}") { profileImageURL(width: 300) } }` });
        const req = https.request('https://gql.twitch.tv/gql', {
            method: 'POST',
            timeout: 4000,
            headers: {
                'Client-ID': 'kimne78kx3ncx6brgo4mv6wki5h1ko',
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(postData),
                'User-Agent': 'Mozilla/5.0'
            }
        }, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) return resolve(null);
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    const url = json?.data?.user?.profileImageURL;
                    if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
                        resolve(url);
                    } else {
                        resolve(null);
                    }
                } catch (e) {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
        req.write(postData);
        req.end();
    });
}

function fetchDecapi(cleanName) {
    return new Promise((resolve) => {
        const req = https.get(`https://decapi.me/twitch/avatar/${cleanName}`, {
            headers: { 'User-Agent': 'Yocapi-Birthday-System/2.0' },
            timeout: 4000
        }, (res) => {
            if (res.statusCode < 200 || res.statusCode >= 300) return resolve(null);
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                const url = data.trim();
                if (url.startsWith('http://') || url.startsWith('https://')) {
                    resolve(url);
                } else {
                    resolve(null);
                }
            });
        });
        req.on('error', () => resolve(null));
        req.on('timeout', () => { req.destroy(); resolve(null); });
    });
}

async function fetchPublicTwitchAvatar(username) {
    const cleanName = (username || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanName) return null;

    const cached = twitchAvatarCache.get(cleanName);
    if (cached && Date.now() < cached.expires && cached.url) {
        return cached.url;
    }

    // Fuente 1: IVR API (CDN Oficial Twitch 600x600 de alta resolución)
    try {
        const ivrData = await fetchHttpJson(`https://api.ivr.fi/v2/twitch/user?login=${cleanName}`);
        const ivrLogo = ivrData && Array.isArray(ivrData) && ivrData[0]?.logo;
        if (ivrLogo && (ivrLogo.startsWith('http://') || ivrLogo.startsWith('https://'))) {
            twitchAvatarCache.set(cleanName, { url: ivrLogo, expires: Date.now() + AVATAR_CACHE_TTL_MS });
            return ivrLogo;
        }
    } catch (e) {}

    // Fuente 2: Twitch GQL Oficial
    try {
        const gqlLogo = await fetchTwitchGQL(cleanName);
        if (gqlLogo) {
            twitchAvatarCache.set(cleanName, { url: gqlLogo, expires: Date.now() + AVATAR_CACHE_TTL_MS });
            return gqlLogo;
        }
    } catch (e) {}

    // Fuente 3: DecAPI
    try {
        const decapiLogo = await fetchDecapi(cleanName);
        if (decapiLogo) {
            twitchAvatarCache.set(cleanName, { url: decapiLogo, expires: Date.now() + AVATAR_CACHE_TTL_MS });
            return decapiLogo;
        }
    } catch (e) {}

    return null;
}

// Obtener información completa de usuario de Twitch (ID permanente, login, displayName, avatar)
async function fetchTwitchUserInfo(username) {
    const cleanName = (username || '').toLowerCase().replace(/[^a-z0-9_]/g, '');
    if (!cleanName) return null;
    try {
        const ivrData = await fetchHttpJson(`https://api.ivr.fi/v2/twitch/user?login=${cleanName}`);
        if (ivrData && Array.isArray(ivrData) && ivrData[0] && ivrData[0].id) {
            const u = ivrData[0];
            return {
                id: String(u.id).trim(),
                login: (u.login || cleanName).toLowerCase().trim(),
                displayName: u.displayName || u.login || cleanName,
                avatar: (u.logo && u.logo.startsWith('http')) ? u.logo : null
            };
        }
    } catch (_) {}
    return null;
}

// ─── Helper Cálculo de Cumpleaños & Gracia ──────────────────────────────────
function getNowDate() {
    const tz = process.env.TIMEZONE || 'America/Mexico_City';
    try {
        const now = new Date();
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
            hour12: false
        });
        const parts = formatter.formatToParts(now);
        let year, month, day, hour = 0, minute = 0, second = 0;
        for (const p of parts) {
            if (p.type === 'year') year = parseInt(p.value, 10);
            else if (p.type === 'month') month = parseInt(p.value, 10);
            else if (p.type === 'day') day = parseInt(p.value, 10);
            else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
            else if (p.type === 'minute') minute = parseInt(p.value, 10);
            else if (p.type === 'second') second = parseInt(p.value, 10);
        }
        if (year && month && day) {
            return new Date(year, month - 1, day, hour, minute, second);
        }
        return new Date();
    } catch (_) {
        return new Date();
    }
}

// Máximo de días reales por mes (permite 29 de febrero para años bisiestos)
function getMaxDaysInMonth(month) {
    const m = parseInt(month, 10);
    if (m === 2) return 29;
    if ([4, 6, 9, 11].includes(m)) return 30;
    return 31;
}

function getBirthdayStatus(birthMonth, birthDay) {
    const now = getNowDate();
    const currentYear = now.getFullYear();

    for (const year of [currentYear, currentYear - 1]) {
        const bdayDate = new Date(year, birthMonth - 1, birthDay, 0, 0, 0, 0);
        const endDate = new Date(bdayDate.getTime() + (BIRTHDAY_GRACE_DAYS + 1) * 24 * 60 * 60 * 1000);
        if (now >= bdayDate && now < endDate) {
            const isToday = (now.getMonth() + 1 === birthMonth) && (now.getDate() === birthDay);
            const daysLeft = Math.ceil((endDate - now) / (24 * 60 * 60 * 1000));
            return {
                canCelebrate: true,
                isToday,
                isGracePeriod: !isToday,
                daysRemainingInGrace: daysLeft,
                celebrationYear: year
            };
        }
    }

    let nextBday = new Date(currentYear, birthMonth - 1, birthDay, 0, 0, 0, 0);
    const graceEnd = new Date(nextBday.getTime() + (BIRTHDAY_GRACE_DAYS + 1) * 24 * 60 * 60 * 1000);
    if (now > graceEnd) {
        nextBday = new Date(currentYear + 1, birthMonth - 1, birthDay, 0, 0, 0, 0);
    }
    const diffDays = Math.max(0, Math.ceil((nextBday - now) / (24 * 60 * 60 * 1000)));

    return {
        canCelebrate: false,
        isToday: false,
        isGracePeriod: false,
        daysUntilBirthday: diffDays
    };
}

// ─── Helper de Detección Robusta: ¿El usuario ya celebró su cumpleaños este año? ──
function isUserCelebratedThisYear(user, status) {
    if (!user) return false;
    const celebrationYear = status?.celebrationYear || new Date().getFullYear();
    const lastCelebratedYear = parseInt(user.last_celebrated_year, 10) || 0;
    if (lastCelebratedYear >= celebrationYear) return true;

    // Respaldo de detección: si ya tiene fecha de reproducción o activación registrada del año en curso
    const yearStr = String(celebrationYear);
    if (user.last_played_date && String(user.last_played_date).startsWith(yearStr)) {
        return true;
    }
    if (user.last_activated && String(user.last_activated).startsWith(yearStr)) {
        return true;
    }
    return false;
}

// ─── Inicialización del Motor de Piñata de Capibara & Bot Oficial ──────────
pinataManager.init({
    broadcastToOverlay: (data) => broadcastToOverlay(data),
    sendChat: (msg) => twitchBot.sendChat(msg)
});

function initPizarronService() {
    pizarronManager.init({
        broadcastToOverlay: (data) => broadcastToOverlay(data),
        initialData: appSettings.pizarron_state || null,
        modPin: process.env.MOD_BOARD_PIN || appSettings.pizarron_mod_pin || 'yocapimod',
        saveSettings: (partial) => {
            appSettings = { ...appSettings, ...partial };
            saveAppSettings();
        }
    });
}

function initBotService() {
    twitchBot.initTwitchBot({
        db,
        getBirthdayStatus,
        isUserCelebratedThisYear,
        APP_URL,
        initialConfig: appSettings.twitch_bot,
        streamConfig: appSettings.stream_state,
        cmdResponses: appSettings.bot_cmd_responses || {},
        broadcastToOverlay: (data) => broadcastToOverlay(data),
        getAppSettings: () => appSettings,
        acquireMusicLock: (u) => acquireMusicLock(u),
        getMusicLockStatus: () => getMusicLockStatus(),
        pausedAlertsQueue,
        pinataManager,
        pizarronManager,
        saveSettings: (partial) => {
            appSettings = { ...appSettings, ...partial };
            saveAppSettings();
        }
    });
}

// ─── Middleware Autenticación de Usuario ────────────────────────────────────
async function authenticateUser(req, res, next) {
    try {
        const token = req.cookies?.yocapi_session || req.headers.authorization?.replace('Bearer ', '').trim();
        if (!token) return res.status(401).json({ error: 'No autenticado' });

        const session = await db.getSession(token);
        if (!session) return res.status(401).json({ error: 'Sesión expirada o inválida' });

        req.user = session;
        next();
    } catch (err) {
        console.error('Error en authenticateUser:', err);
        return res.status(401).json({ error: 'Error de autenticación' });
    }
}

// ─── API DE AUTENTICACIÓN (SOLO NICK DE TWITCH) ─────────────────────────────

// Vista previa de avatar en tiempo real
app.get('/api/avatar/:username', async (req, res) => {
    const avatar = await fetchPublicTwitchAvatar(req.params.username);
    res.json({ avatar });
});

// Registro de usuario nuevo (solo nick + fecha de cumpleaños con prevención de duplicados por cambio de nick)
app.post('/api/auth/register', async (req, res) => {
    try {
        const { username, birth_month, birth_day, custom_message, selected_sound } = req.body;

        if (!username || username.trim().length < 2) {
            return res.status(400).json({ error: 'Ingresa tu nombre de Twitch válido' });
        }

        const cleanName = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
        const month = parseInt(birth_month, 10);
        const day = parseInt(birth_day, 10);
        if (isNaN(month) || month < 1 || month > 12) {
            return res.status(400).json({ error: 'Selecciona un mes válido' });
        }
        const maxDay = getMaxDaysInMonth(month);
        if (isNaN(day) || day < 1 || day > maxDay) {
            return res.status(400).json({ error: `Día inválido para el mes seleccionado (máximo ${maxDay})` });
        }

        // Consultar info oficial de Twitch para obtener Twitch ID permanente y avatar
        const twitchInfo = await fetchTwitchUserInfo(cleanName);
        const twitchId = twitchInfo?.id || (req.body.twitch_id ? String(req.body.twitch_id).trim() : '');
        const displayName = twitchInfo?.displayName || username.trim();
        const avatarUrl = twitchInfo?.avatar || await fetchPublicTwitchAvatar(cleanName) || '/img/yocapi.png';

        // 1. Verificar si ya existe exactamente con este nombre de usuario
        const existing = await db.getUser(cleanName);
        if (existing) {
            return res.status(400).json({ error: 'Este usuario ya está registrado. Usa la pestaña "Ya tengo cuenta" e ingresa tu usuario.' });
        }

        // 2. DETECCIÓN DE CAMBIO DE NOMBRE: Si tiene twitch_id permanente, verificar si ya estaba registrado con su nombre anterior
        if (twitchId) {
            const oldRecord = await db.getUserByTwitchId(twitchId);
            if (oldRecord && oldRecord.username !== cleanName) {
                console.log(`[Auth/Register] 🔄 Cambio de nombre en Twitch detectado: @${oldRecord.username} -> @${cleanName}. Actualizando registro existente sin duplicar...`);
                const updatedUser = await db.migrateUser(oldRecord.username, cleanName, {
                    display_name: displayName,
                    profile_image: avatarUrl,
                    birth_month: month,
                    birth_day: day,
                    custom_message: custom_message || oldRecord.custom_message || '',
                    selected_sound: selected_sound || oldRecord.selected_sound || 'HBSilbato.mp3',
                    twitch_id: twitchId
                });

                const token = crypto.randomBytes(32).toString('hex');
                await db.createSession(token, updatedUser);

                res.cookie('yocapi_session', token, {
                    httpOnly: true,
                    maxAge: 60 * 24 * 60 * 60 * 1000,
                    sameSite: 'lax',
                    secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER
                });

                return res.json({ success: true, user: updatedUser, token, migrated: true, previousUsername: oldRecord.username });
            }
        }

        // 3. Crear nuevo usuario
        const nowIso = new Date().toISOString();
        const newUser = await db.saveUser({
            username: cleanName,
            display_name: displayName,
            pin_hash: '',  // Ya no se usa
            recovery_hash: '', // Ya no se usa
            profile_image: avatarUrl,
            birth_month: month,
            birth_day: day,
            custom_message: custom_message || '',
            selected_sound: selected_sound || 'HBSilbato.mp3',
            birthday_unlocked: false,
            created_at: nowIso,
            registered_at: nowIso,
            birthday_locked_at: nowIso,
            twitch_id: twitchId
        });

        // Limpiar duplicados residuales si existieran
        db.deduplicateUsers().catch(() => {});

        const token = crypto.randomBytes(32).toString('hex');
        await db.createSession(token, newUser);

        res.cookie('yocapi_session', token, {
            httpOnly: true,
            maxAge: 60 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER
        });

        res.json({ success: true, user: newUser, token });
    } catch (err) {
        console.error('Error en registro:', err);
        res.status(500).json({ error: 'Error al registrar: ' + (err.message || 'Error del servidor') });
    }
});

// Recuperación de contraseña — ya no aplica, ruta deprecada
app.post('/api/auth/reset-pin', async (req, res) => {
    res.status(410).json({ error: 'Esta función ya no está disponible. Ahora solo necesitas tu nombre de Twitch para acceder.' });
});

// Inicio de sesión — solo con el nombre de Twitch (con detección de cambio de nick)
app.post('/api/auth/login', async (req, res) => {
    try {
        const { username } = req.body;
        if (!username || !username.trim()) {
            return res.status(400).json({ error: 'Ingresa tu nombre de Twitch' });
        }

        const cleanName = username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
        let user = await db.getUser(cleanName);

        // Si no se encuentra con el nuevo nombre, comprobar si cambió de nombre en Twitch buscando por Twitch ID permanente
        if (!user) {
            const twitchInfo = await fetchTwitchUserInfo(cleanName);
            if (twitchInfo && twitchInfo.id) {
                const oldUser = await db.getUserByTwitchId(twitchInfo.id);
                if (oldUser) {
                    console.log(`[Auth/Login] 🔄 Inicio de sesión con nick actualizado de Twitch: @${oldUser.username} -> @${cleanName}. Migrando...`);
                    user = await db.migrateUser(oldUser.username, cleanName, {
                        display_name: twitchInfo.displayName || cleanName,
                        profile_image: twitchInfo.avatar || oldUser.profile_image,
                        twitch_id: twitchInfo.id
                    });
                }
            }
        }

        if (!user) {
            return res.status(404).json({ error: 'Usuario no encontrado. ¿Aún no estás registrado? Usa la pestaña "Registrarme".' });
        }

        const token = crypto.randomBytes(32).toString('hex');
        await db.createSession(token, user);

        res.cookie('yocapi_session', token, {
            httpOnly: true,
            maxAge: 60 * 24 * 60 * 60 * 1000,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production' || !!process.env.RENDER
        });

        res.json({ success: true, user, token });
    } catch (err) {
        console.error('Error en login:', err);
        res.status(500).json({ error: 'Error del servidor al iniciar sesión' });
    }
});

// Cerrar sesión
app.post('/api/auth/logout', async (req, res) => {
    const token = req.cookies?.yocapi_session || req.headers.authorization?.replace('Bearer ', '').trim();
    if (token) await db.deleteSession(token);
    res.clearCookie('yocapi_session');
    res.json({ success: true });
});

// ─── API DE USUARIO (DATOS & CUMPLEAÑOS) ────────────────────────────────────

function isUserDateLocked(user) {
    if (!user) return false;
    // SQLite almacena 1/0, Firestore almacena true/false
    if (user.birthday_unlocked === true || user.birthday_unlocked === 1) return false;
    if (!user.birth_month || !user.birth_day) return false;

    // Buscar fecha de bloqueo de cumpleaños o fecha de registro inicial (NUNCA last_changed_at)
    const dateStr = user.birthday_locked_at || user.created_at || user.registered_at;
    const regTime = dateStr ? new Date(dateStr).getTime() : 0;
    // Si ya tiene fecha registrada pero no hay timestamp, por defecto está bloqueado por 1 año
    if (!regTime) return true;

    const oneYearMs = 365 * 24 * 60 * 60 * 1000;
    return (Date.now() - regTime < oneYearMs);
}

app.get('/api/me', authenticateUser, async (req, res) => {
    try {
        const user = await db.getUser(req.user.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        // Auto-heal avatar si es default o falta
        if (!user.profile_image || user.profile_image === '/img/yocapi.png' || !user.profile_image.startsWith('http')) {
            fetchPublicTwitchAvatar(user.username).then(async (fresh) => {
                if (fresh && fresh.startsWith('http')) {
                    user.profile_image = fresh;
                    await db.saveUser(user);
                }
            }).catch(() => {});
        }

        const isLocked = isUserDateLocked(user);
        const status = (!isLocked || !user.birth_month || !user.birth_day)
            ? { canCelebrate: false, isToday: false, isGracePeriod: false, daysUntilBirthday: 0 }
            : getBirthdayStatus(user.birth_month, user.birth_day);

        // Determine if the user already launched their celebration this year
        const alreadyCelebrated = status.canCelebrate && isUserCelebratedThisYear(user, status);

        res.json({
            user: {
                username: user.username,
                display_name: user.display_name,
                profile_image: user.profile_image,
                birth_month: user.birth_month,
                birth_day: user.birth_day,
                custom_message: user.custom_message,
                selected_sound: user.selected_sound,
                is_date_locked: isLocked,
                last_celebrated_year: parseInt(user.last_celebrated_year, 10) || 0
            },
            status,
            alreadyCelebrated,
            streamer_login: STREAMER_LOGIN
        });
    } catch (err) {
        console.error('Error en /api/me:', err);
        res.status(500).json({ error: 'Error del servidor al obtener datos' });
    }
});

// Actualizar cumpleaños o configuración
app.post('/api/birthday/update', authenticateUser, async (req, res) => {
    try {
        const { birth_month, birth_day, custom_message, selected_sound, new_pin } = req.body;
        const user = await db.getUser(req.user.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        let month = user.birth_month;
        let day = user.birth_day;

        // Si se envió mes o día para actualizar
        if (birth_month !== undefined && birth_day !== undefined) {
            const m = parseInt(birth_month, 10);
            const d = parseInt(birth_day, 10);
            if (isNaN(m) || m < 1 || m > 12) {
                return res.status(400).json({ error: 'Mes inválido' });
            }
            const maxDay = getMaxDaysInMonth(m);
            if (isNaN(d) || d < 1 || d > maxDay) {
                return res.status(400).json({ error: `Día inválido para el mes seleccionado (máximo ${maxDay})` });
            }

            // Validar restricción de cambio de fecha por 1 año
            if (user.birth_month && user.birth_day && (user.birth_month !== m || user.birth_day !== d)) {
                if (isUserDateLocked(user)) {
                    return res.status(400).json({
                        error: 'Tu fecha de cumpleaños está fijada por 1 año. Si necesitas corregirla, contacta a la streamer para que te la desbloquee.'
                    });
                }
            }

            month = m;
            day = d;
            user.birth_month = m;
            user.birth_day = d;
            user.birthday_unlocked = false; // Se vuelve a bloquear por 1 año al actualizarla
            user.birthday_locked_at = new Date().toISOString();
        }

        if (custom_message !== undefined) {
            user.custom_message = (custom_message || '').slice(0, 100);
        }
        if (selected_sound) {
            user.selected_sound = selected_sound;
        }

        if (req.body.display_name && typeof req.body.display_name === 'string' && req.body.display_name.trim().length >= 2) {
            user.display_name = req.body.display_name.trim().slice(0, 30);
        }

        // Refrescar avatar de Twitch por si cambió (sin sobreescribir si la API falla)
        const freshAvatar = await fetchPublicTwitchAvatar(user.username);
        if (freshAvatar && freshAvatar.startsWith('http')) {
            user.profile_image = freshAvatar;
        } else if (!user.profile_image) {
            user.profile_image = '/img/yocapi.png';
        }

        await db.saveUser(user);
        const status = getBirthdayStatus(month, day);

        res.json({ success: true, user, status });
    } catch (err) {
        console.error('Error al actualizar:', err);
        res.status(500).json({ error: 'Error al actualizar datos' });
    }
});

// Cambiar nombre en la aplicación (Seguidor)
app.post('/api/user/change-name', authenticateUser, async (req, res) => {
    try {
        const { display_name } = req.body;
        if (!display_name || typeof display_name !== 'string' || display_name.trim().length === 0) {
            return res.status(400).json({ error: 'El nombre no puede estar vacío' });
        }
        const cleanName = display_name.trim().slice(0, 30);
        if (cleanName.length < 2) {
            return res.status(400).json({ error: 'El nombre debe tener al menos 2 caracteres' });
        }
        const user = await db.getUser(req.user.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        user.display_name = cleanName;
        await db.saveUser(user);

        res.json({
            success: true,
            message: `¡Tu nombre se actualizó a "${cleanName}"!`,
            display_name: cleanName
        });
    } catch (err) {
        console.error('Error al cambiar nombre de usuario:', err);
        res.status(500).json({ error: 'Error al cambiar nombre' });
    }
});

// Lanzar alerta al overlay de OBS (Seguidor)
app.post('/api/birthday/alert', authenticateUser, async (req, res) => {
    const user = await db.getUser(req.user.username);
    if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

    // Si la fecha fue desbloqueada para corrección, no se puede lanzar alerta hasta confirmar la nueva fecha
    if (!isUserDateLocked(user)) {
        return res.status(400).json({
            error: 'Tu fecha de cumpleaños está desbloqueada para corrección. Por favor selecciona tu fecha correcta y guárdala para confirmarla antes de lanzar alertas.'
        });
    }

    const status = getBirthdayStatus(user.birth_month, user.birth_day);
    if (!status.canCelebrate) {
        return res.status(400).json({
            error: `Aún no es tu período de cumpleaños. Faltan ${status.daysUntilBirthday} días.`
        });
    }

    // ── Restricción: solo una celebración por cumpleaños (por año) ──────────
    if (isUserCelebratedThisYear(user, status)) {
        return res.status(400).json({
            error: '🎂 ¡Ya lanzaste tu felicitación de cumpleaños este año! Solo puedes hacerlo una vez. ¡Hasta el próximo año!'
        });
    }

    // Cooldown check
    const lastAlert = recentAlertsCache.get(user.username) || 0;
    const now = Date.now();
    if (now - lastAlert < ALERT_COOLDOWN_MS) {
        const remainingSeconds = Math.ceil((ALERT_COOLDOWN_MS - (now - lastAlert)) / 1000);
        return res.status(429).json({
            error: `Espera ${remainingSeconds}s antes de enviar otra alerta.`
        });
    }

    recentAlertsCache.set(user.username, now);

    // ── Mutex de música si el usuario eligió MBMusica.mp3 ──────────────────
    if (user.selected_sound === 'MBMusica.mp3') {
        if (!acquireMusicLock(user.username)) {
            const lockInfo = getMusicLockStatus();
            const secsLeft = Math.ceil((lockInfo.remainingMs || 5000) / 1000);
            return res.status(429).json({
                error: `🎵 La música de fiesta ya está sonando en stream (${secsLeft}s restantes). ¡Espera que termine para que tu rola suene completa!`
            });
        }
        broadcastToOverlay({ type: 'music_lock_update', music_lock: getMusicLockStatus() });
    }

    // Auto-heal avatar si es default o falta antes de lanzar alerta
    if (!user.profile_image || user.profile_image === '/img/yocapi.png' || !user.profile_image.startsWith('http')) {
        const freshAvatar = await fetchPublicTwitchAvatar(user.username);
        if (freshAvatar && freshAvatar.startsWith('http')) {
            user.profile_image = freshAvatar;
            await db.saveUser(user);
        }
    }

    // Actualizar registro — marcar año de celebración para evitar duplicados
    user.last_activated = new Date().toISOString();
    user.last_played_date = new Date().toISOString().split('T')[0];
    user.last_celebrated_year = status.celebrationYear;
    await db.saveUser(user);

    // Registrar en log
    await db.logAlert({
        username: user.username,
        display_name: user.display_name,
        sound_file: user.selected_sound,
        message: user.custom_message
    });

    // Enviar a todos los overlays de OBS conectados (o poner en cola si la streamer pausó)
    const alertPayload = {
        type: 'alert',
        user: user.display_name,
        avatar: user.profile_image,
        sound: user.selected_sound,
        message: user.custom_message,
        isToday: status.isToday,
        isGrace: status.isGracePeriod,
        theme: 'purple',
        timestamp: Date.now()
    };

    if (appSettings.alerts_paused) {
        pausedAlertsQueue.push({
            id: `alert_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            user: user.display_name,
            avatar: user.profile_image,
            message: user.custom_message,
            sound: user.selected_sound,
            time: new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
            payload: alertPayload
        });

        return res.json({
            success: true,
            queued: true,
            message: '🎂 ¡Tu alerta fue guardada! La streamer tiene las alertas pausadas momentáneamente; saldrá en cuanto reanude.',
            activeOverlayCount: sseClients.size
        });
    }

    broadcastToOverlay(alertPayload);

    res.json({
        success: true,
        queued: false,
        message: '¡Alerta enviada al directo con éxito!',
        activeOverlayCount: sseClients.size
    });
});

// ─── API PÚBLICA: Estado del mutex de música (polling para el frontend) ────────
app.get('/api/birthday/music-status', (req, res) => {
    res.json(getMusicLockStatus());
});

// ─── API PÚBLICA: Cumpleañeros actuales + próximos 14 días ──────────────────
// Acepta ?exclude=username para excluir al propio cumpleañero de la lista "Felicitar"
app.get('/api/birthday/public-today', async (req, res) => {
    try {
        const allUsers = await db.getAllUsers();
        const today = new Date();
        const todayMonth = today.getMonth() + 1;
        const todayDay = today.getDate();

        const result = {
            today: [],
            upcoming: []
        };

        // ?exclude=username — excluir al propio cumpleañero (para que no se autofelicite)
        const excludeUser = (req.query.exclude || '').toLowerCase().trim();

        for (const u of allUsers) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked === true || u.birthday_unlocked === 1) continue;
            const status = getBirthdayStatus(u.birth_month, u.birth_day);

            const entry = {
                username: u.username,
                display_name: u.display_name,
                profile_image: u.profile_image || '/img/yocapi.png',
                birth_month: u.birth_month,
                birth_day: u.birth_day,
                selected_sound: u.selected_sound || 'HBSilbato.mp3'
            };

            if (status.canCelebrate) {
                // No incluir al propio cumpleañero en la lista de "a felicitar"
                if (u.username !== excludeUser) {
                    result.today.push({ ...entry, status });
                }
            } else {
                // Calcular días hasta cumpleaños en los próximos 14 días
                const days = status.daysUntilBirthday;
                if (days > 0 && days <= 14) {
                    result.upcoming.push({ ...entry, daysUntil: days });
                }
            }
        }

        // Ordenar próximos por días
        result.upcoming.sort((a, b) => a.daysUntil - b.daysUntil);

        res.json({
            ...result,
            felicitations_enabled: !!appSettings.felicitations_enabled,
            music_lock: getMusicLockStatus()
        });
    } catch (err) {
        console.error('Error en /api/birthday/public-today:', err);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// ─── API PÚBLICA: Calendario Completo de la Comunidad ──────────────────────
app.get('/api/birthday/calendar', async (req, res) => {
    try {
        const allUsers = await db.getAllUsers();
        const users = [];

        for (const u of allUsers) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked === true || u.birthday_unlocked === 1) continue;
            const status = getBirthdayStatus(u.birth_month, u.birth_day);
            users.push({
                username: u.username,
                display_name: u.display_name,
                profile_image: u.profile_image || '/img/yocapi.png',
                birth_month: parseInt(u.birth_month, 10),
                birth_day: parseInt(u.birth_day, 10),
                custom_message: u.custom_message || '',
                selected_sound: u.selected_sound || 'HBSilbato.mp3',
                isToday: status.isToday,
                isGrace: status.isGracePeriod,
                canCelebrate: status.canCelebrate,
                daysUntilBirthday: status.daysUntilBirthday
            });
        }

        users.sort((a, b) => a.birth_month - b.birth_month || a.birth_day - b.birth_day);

        res.json({
            success: true,
            total: users.length,
            felicitations_enabled: !!appSettings.felicitations_enabled,
            users
        });
    } catch (err) {
        console.error('Error en /api/birthday/calendar:', err);
        res.status(500).json({ error: 'Error del servidor al obtener el calendario' });
    }
});

// Cooldown de felicitaciones: username -> timestamp último envío
const felicitationCooldown = new Map();
const FELICITATION_COOLDOWN_MS = 5_000; // 5 segundos entre felicitaciones del mismo usuario

// Enviar felicitación al overlay (usuario autenticado felicita a un cumpleañero)
app.post('/api/birthday/send-felicitation', authenticateUser, async (req, res) => {
    try {
        if (!appSettings.felicitations_enabled) {
            return res.status(403).json({
                error: 'Las felicitaciones en vivo están desactivadas por la streamer en este momento.'
            });
        }

        const { target_username, sound } = req.body;
        if (!target_username || !sound) {
            return res.status(400).json({ error: 'Faltan parámetros: target_username y sound' });
        }

        const validSounds = ['HBSilbato.mp3', 'HBVoz.mp3', 'MBMusica.mp3'];
        if (!validSounds.includes(sound)) {
            return res.status(400).json({ error: 'Sonido no válido' });
        }

        // Verificar que el target está de cumpleaños hoy
        const target = await db.getUser(target_username);
        if (!target) return res.status(404).json({ error: 'Usuario no encontrado' });

        const status = getBirthdayStatus(target.birth_month, target.birth_day);
        if (!status.canCelebrate) {
            return res.status(400).json({ error: 'Este usuario no está de cumpleaños hoy' });
        }

        // ── Bloquear auto-felicitación ──────────────────────────────────────────
        if (req.user.username === target_username) {
            return res.status(400).json({ error: 'No puedes felicitarte a ti mismo.' });
        }

        // ── Mutex de música (MBMusica.mp3): solo una a la vez ────────────────────
        if (sound === 'MBMusica.mp3') {
            if (!acquireMusicLock(req.user.username)) {
                const lockInfo = getMusicLockStatus();
                const secsLeft = Math.ceil(lockInfo.remainingMs / 1000);
                return res.status(429).json({
                    error: `🎵 La canción de cumpleaños ya está sonando (${secsLeft}s restantes). ¡Espera que termine!`
                });
            }
        }

        // Cooldown por usuario que felicita
        const senderKey = `${req.user.username}_${target_username}`;
        const lastFelic = felicitationCooldown.get(senderKey) || 0;
        const now = Date.now();
        if (now - lastFelic < FELICITATION_COOLDOWN_MS) {
            const remaining = Math.ceil((FELICITATION_COOLDOWN_MS - (now - lastFelic)) / 1000);
            // Si adquirimos el lock y va a fallar el cooldown, liberamos el lock
            if (sound === 'MBMusica.mp3') musicLock = null;
            return res.status(429).json({ error: `Espera ${remaining}s antes de volver a felicitar` });
        }
        felicitationCooldown.set(senderKey, now);

        // Obtener avatar del remitente
        const sender = await db.getUser(req.user.username);
        const senderAvatar = sender?.profile_image || '/img/yocapi.png';
        const senderName = sender?.display_name || req.user.username;

        const customMsg = (req.body.message || '').trim().slice(0, 60);

        // Broadcast al overlay como evento de felicitación
        broadcastToOverlay({
            type: 'felicitation',
            from: senderName,
            fromAvatar: senderAvatar,
            to: target.display_name,
            sound,
            message: customMsg,
            timestamp: Date.now()
        });

        // Si es música, broadcast del estado del lock a todos los clientes del portal
        if (sound === 'MBMusica.mp3') {
            broadcastToOverlay({ type: 'music_lock_update', music_lock: getMusicLockStatus() });
        }

        res.json({
            success: true,
            message: `¡Felicitación enviada a ${target.display_name}!`,
            music_lock: getMusicLockStatus()
        });
    } catch (err) {
        console.error('Error en send-felicitation:', err);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Lista de sonidos disponibles
app.get('/api/sounds', (req, res) => {
    const musicDir = path.join(__dirname, 'public', 'music');
    try {
        if (!fs.existsSync(musicDir)) return res.json([]);
        const files = fs.readdirSync(musicDir).filter(f => f.endsWith('.mp3'));
        const soundList = files.map(file => {
            let label = file.replace('.mp3', '');
            if (label === 'HBSilbato') label = '🎺 Silbato Festivo';
            else if (label === 'HBVoz') label = '🎤 Felicitación de Voz';
            else if (label === 'MBMusica') label = '🎵 Música de Fiesta';
            return { file, label };
        });
        res.json(soundList);
    } catch {
        res.json([]);
    }
});

// ─── OBS OVERLAY SSE (Server-Sent Events) ────────────────────────────────────

function broadcastToOverlay(data) {
    const message = `data: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
        try {
            client.write(message);
        } catch {
            sseClients.delete(client);
        }
    }
}

app.get('/api/overlay/stream', (req, res) => {
    const token = req.query.token;
    if (token !== OVERLAY_TOKEN) {
        return res.status(403).send('Token de OBS inválido');
    }

    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'Access-Control-Allow-Origin': '*'
    });

    res.write(`data: ${JSON.stringify({ 
        type: 'connected', 
        time: Date.now(),
        config: appSettings.overlay_config || DEFAULT_OVERLAY_CONFIG,
        pizarron: pizarronManager.getPublicState()
    })}\n\n`);
    sseClients.add(res);

    req.on('close', () => {
        sseClients.delete(res);
    });
});

// Obtener configuración visual del overlay
app.get('/api/overlay/config', (req, res) => {
    res.json(appSettings.overlay_config || DEFAULT_OVERLAY_CONFIG);
});

// Obtener estado actual del Pizarrón para el overlay
app.get('/api/overlay/pizarron', (req, res) => {
    res.json(pizarronManager.getPublicState());
});

setInterval(() => {
    if (sseClients.size > 0) {
        broadcastToOverlay({ type: 'ping', time: Date.now() });
    }
    pizarronManager.broadcastToMods({ type: 'ping', time: Date.now() });
}, 20_000);

// ─── Middleware de Seguridad para el Dashboard ──────────────────────────────
function authenticateDashboard(req, res, next) {
    if (req.cookies?.yocapi_dashboard_auth === DASHBOARD_KEY) {
        return next();
    }
    if (req.headers['x-dashboard-key'] === DASHBOARD_KEY || req.headers.authorization === `Bearer ${DASHBOARD_KEY}`) {
        return next();
    }
    return res.status(403).json({ error: 'Acceso no autorizado al panel de streamer' });
}

// ─── API DASHBOARD STREAMER (PROTEGIDA) ──────────────────────────────────────

app.get('/api/dashboard/stats', authenticateDashboard, async (req, res) => {
    const allUsers = await db.getAllUsers();
    const alertLogs = await db.getAlertLogs(100);

    let todayCount = 0;
    let graceCount = 0;

    for (const u of allUsers) {
        const status = getBirthdayStatus(u.birth_month, u.birth_day);
        if (status.isToday) todayCount++;
        else if (status.isGracePeriod) graceCount++;
    }

    res.json({
        totalRegistered: allUsers.length,
        todayCount,
        graceCount,
        totalAlertsSent: alertLogs.length,
        activeOverlayConnections: sseClients.size,
        databaseMode: db.getMode(),
        overlayToken: OVERLAY_TOKEN,
        appUrl: APP_URL
    });
});

// ─── API DASHBOARD: MINIJUEGO PIÑATA DE CAPIBARA ────────────────────────────

app.get('/api/dashboard/pinata/status', authenticateDashboard, (req, res) => {
    res.json(pinataManager.getStatus());
});

app.post('/api/dashboard/pinata/start', authenticateDashboard, async (req, res) => {
    try {
        const { targetUser, targetAvatar, maxHp, durationSec } = req.body;
        const status = await pinataManager.start({
            targetUser: (targetUser || '').trim() || 'la Comunidad',
            targetAvatar: targetAvatar || '/img/yocapi.png',
            maxHp: parseInt(maxHp, 10) || 30,
            durationSec: parseInt(durationSec, 10) || 35,
            initiatedBy: 'streamer_dashboard'
        });
        res.json({ success: true, status });
    } catch (err) {
        console.error('Error iniciando piñata:', err);
        res.status(500).json({ error: 'Error al iniciar la piñata' });
    }
});

app.post('/api/dashboard/pinata/stop', authenticateDashboard, (req, res) => {
    try {
        const stopped = pinataManager.stop(true);
        res.json({ success: true, stopped });
    } catch (err) {
        res.status(500).json({ error: 'Error al detener la piñata' });
    }
});

app.post('/api/dashboard/pinata/hit', authenticateDashboard, async (req, res) => {
    try {
        const { user, avatar } = req.body;
        const result = await pinataManager.hit({
            username: (user || 'Streamer').toLowerCase(),
            displayName: user || 'Streamer',
            avatar: avatar || '/img/yocapi.png'
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: 'Error al golpear piñata' });
    }
});

app.get('/api/dashboard/today', authenticateDashboard, async (req, res) => {
    const allUsers = await db.getAllUsers();
    const todayList = [];

    for (const u of allUsers) {
        if (!u.birth_month || !u.birth_day || u.birthday_unlocked === true || u.birthday_unlocked === 1) continue;
        const status = getBirthdayStatus(u.birth_month, u.birth_day);
        if (status.canCelebrate) {
            todayList.push({
                ...u,
                status,
                alreadyCelebrated: isUserCelebratedThisYear(u, status)
            });
        }
    }

    res.json(todayList);
});

app.get('/api/dashboard/birthdays', authenticateDashboard, async (req, res) => {
    try {
        const month = req.query.month ? parseInt(req.query.month, 10) : null;
        const search = (req.query.search || '').toLowerCase().trim();

        // Limpiar automáticamente posibles duplicados por cambio de nombre de Twitch
        await db.deduplicateUsers();

        let all = await db.getAllUsers();

        if (month && !isNaN(month)) {
            all = all.filter(u => u.birth_month === month);
        }
        if (search) {
            all = all.filter(u =>
                (u.display_name && u.display_name.toLowerCase().includes(search)) ||
                (u.username && u.username.toLowerCase().includes(search))
            );
        }

        const mapped = all.map(u => {
            const status = (u.birth_month && u.birth_day) ? getBirthdayStatus(u.birth_month, u.birth_day) : null;
            return {
                ...u,
                alreadyCelebrated: isUserCelebratedThisYear(u, status)
            };
        });

        res.json(mapped);
    } catch (err) {
        console.error('Error en /api/dashboard/birthdays:', err);
        res.status(500).json({ error: 'Error al consultar cumpleaños' });
    }
});

app.delete('/api/dashboard/birthdays/:username', authenticateDashboard, async (req, res) => {
    await db.deleteUser(req.params.username);
    res.json({ success: true });
});

// Cambiar o restablecer Contraseña de un usuario desde el Dashboard
app.post('/api/dashboard/users/:username/reset-pin', authenticateDashboard, async (req, res) => {
    try {
        const { new_pin, new_password } = req.body;
        const candidate = (new_password || new_pin) ? String(new_password || new_pin).trim() : '';
        const password = (candidate.length >= 6 && candidate.length <= 15) ? candidate : 'yocapi123';
        await db.updatePin(req.params.username, password);
        res.json({ success: true, message: `Contraseña de ${req.params.username} cambiada a: ${password}`, new_pin: password });
    } catch (err) {
        res.status(500).json({ error: 'Error al cambiar contraseña' });
    }
});

// Desbloquear fecha de cumpleaños para que el seguidor pueda corregirla
app.post('/api/dashboard/users/:username/unlock-date', authenticateDashboard, async (req, res) => {
    try {
        const user = await db.getUser(req.params.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        user.birthday_unlocked = true;
        user.birth_month = 0;
        user.birth_day = 0;
        user.birthday_locked_at = '';
        await db.saveUser(user);

        res.json({ success: true, message: `¡Fecha de @${user.username} desbloqueada y reseteada! Ya puede elegir y confirmar su fecha correcta en su perfil.` });
    } catch (err) {
        res.status(500).json({ error: 'Error al desbloquear fecha' });
    }
});

// Modificar directamente la fecha de un usuario desde el Dashboard
app.post('/api/dashboard/users/:username/change-date', authenticateDashboard, async (req, res) => {
    try {
        const { birth_month, birth_day, reset_celebration } = req.body;
        const m = parseInt(birth_month, 10);
        const d = parseInt(birth_day, 10);
        if (isNaN(m) || m < 1 || m > 12) {
            return res.status(400).json({ error: 'Mes inválido' });
        }
        const maxDay = getMaxDaysInMonth(m);
        if (isNaN(d) || d < 1 || d > maxDay) {
            return res.status(400).json({ error: `Día inválido para el mes seleccionado (máximo ${maxDay})` });
        }

        const user = await db.getUser(req.params.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        user.birth_month = m;
        user.birth_day = d;
        user.birthday_unlocked = false;
        user.birthday_locked_at = new Date().toISOString();

        // Si se solicita o por defecto al cambiar la fecha, permitir volver a celebrar este año
        if (reset_celebration !== false) {
            user.last_celebrated_year = 0;
            user.last_played_date = null;
            user.last_activated = null;
        }

        await db.saveUser(user);

        const extraMsg = reset_celebration !== false ? ' ¡Se habilitó para volver a lanzar su alerta!' : '';
        res.json({ success: true, message: `Fecha de @${user.username} cambiada a ${d}/${m} con éxito.${extraMsg}` });
    } catch (err) {
        res.status(500).json({ error: 'Error al cambiar fecha' });
    }
});

// Permitir volver a lanzar alerta aunque ya haya lanzado este año (resetear celebración)
app.post('/api/dashboard/users/:username/reset-celebration', authenticateDashboard, async (req, res) => {
    try {
        const user = await db.getUser(req.params.username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        user.last_celebrated_year = 0;
        user.last_played_date = null;
        user.last_activated = null;
        await db.saveUser(user);

        res.json({
            success: true,
            message: `¡Celebración de @${user.display_name || user.username} reseteada! Ya puede volver a lanzar su alerta (con !hoyesmicumple o desde la web).`
        });
    } catch (err) {
        console.error('Error al resetear celebración:', err);
        res.status(500).json({ error: 'Error al resetear celebración' });
    }
});

// Marcar manualmente a un usuario como YA CELEBRADO este año (Dashboard)
app.post('/api/dashboard/users/:username/mark-celebrated', authenticateDashboard, async (req, res) => {
    try {
        const username = req.params.username.toLowerCase().trim();
        const user = await db.getUser(username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        const status = (user.birth_month && user.birth_day)
            ? getBirthdayStatus(user.birth_month, user.birth_day)
            : { celebrationYear: new Date().getFullYear() };

        const year = status.celebrationYear || new Date().getFullYear();
        user.last_celebrated_year = year;
        user.last_played_date = new Date().toISOString().split('T')[0];
        user.last_activated = new Date().toISOString();
        await db.saveUser(user);

        res.json({
            success: true,
            message: `✅ @${user.display_name || user.username} marcado como YA CELEBRADO este año (${year}). ¡El bot ya no recordará su cumpleaños!`,
            user
        });
    } catch (err) {
        console.error('Error al marcar como celebrado:', err);
        res.status(500).json({ error: 'Error al marcar como celebrado' });
    }
});

// Modificar usuario / nombre / nick / avatar desde el Dashboard
app.post('/api/dashboard/users/:username/change-name', authenticateDashboard, async (req, res) => {
    try {
        const { display_name, new_username, avatar_url, refresh_avatar } = req.body;
        const oldUsername = req.params.username.toLowerCase().trim();
        const existing = await db.getUser(oldUsername);
        if (!existing) return res.status(404).json({ error: 'Usuario no encontrado' });

        const targetUsername = (new_username && typeof new_username === 'string' && new_username.trim().length >= 2)
            ? new_username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '')
            : oldUsername;

        const cleanDisplayName = (display_name && typeof display_name === 'string' && display_name.trim().length >= 2)
            ? display_name.trim().slice(0, 30)
            : targetUsername;

        // Si cambió el username y el destino ya existe en otro usuario distinto
        if (targetUsername !== oldUsername) {
            const checkCollision = await db.getUser(targetUsername);
            if (checkCollision) {
                return res.status(400).json({ error: `El nick @${targetUsername} ya está registrado para otro usuario` });
            }
        }

        // Determinar avatar
        let finalAvatar = existing.profile_image;
        if (avatar_url && typeof avatar_url === 'string' && avatar_url.startsWith('http')) {
            finalAvatar = avatar_url.trim();
        } else if (refresh_avatar || targetUsername !== oldUsername || !finalAvatar || finalAvatar === '/img/yocapi.png' || !finalAvatar.startsWith('http')) {
            // Intentar re-obtener foto fresca de Twitch para el nuevo nick
            twitchAvatarCache.delete(targetUsername);
            const freshAvatar = await fetchPublicTwitchAvatar(targetUsername);
            if (freshAvatar && freshAvatar.startsWith('http')) {
                finalAvatar = freshAvatar;
            } else if (!finalAvatar) {
                finalAvatar = '/img/yocapi.png';
            }
        }

        const updated = await db.migrateUser(oldUsername, targetUsername, {
            display_name: cleanDisplayName,
            profile_image: finalAvatar
        });

        res.json({
            success: true,
            message: `Usuario @${targetUsername} actualizado con éxito.`,
            user: updated,
            display_name: cleanDisplayName,
            username: targetUsername,
            profile_image: finalAvatar
        });
    } catch (err) {
        console.error('Error al actualizar usuario:', err);
        res.status(500).json({ error: 'Error al cambiar datos del usuario' });
    }
});

// Estado de sincronización de Twitch ID (detección de cambios de nombre)
app.get('/api/dashboard/twitch-sync-status', authenticateDashboard, async (req, res) => {
    try {
        const allUsers = await db.getAllUsers();
        const withId = allUsers.filter(u => u.twitch_id && u.twitch_id.trim() !== '');
        const withoutId = allUsers.filter(u => !u.twitch_id || u.twitch_id.trim() === '');
        res.json({
            total: allUsers.length,
            synced: withId.length,
            unsynced: withoutId.length,
            unsynced_users: withoutId.map(u => ({ username: u.username, display_name: u.display_name }))
        });
    } catch (err) {
        res.status(500).json({ error: 'Error al obtener estado de sincronización' });
    }
});

// Endpoint avanzado de edición de usuario
app.post('/api/dashboard/users/:username/edit', authenticateDashboard, async (req, res) => {
    req.url = `/api/dashboard/users/${req.params.username}/change-name`;
    return app._router.handle(req, res);
});

// Refrescar Avatar desde Twitch CDN bajo demanda
app.post('/api/dashboard/users/:username/refresh-avatar', authenticateDashboard, async (req, res) => {
    try {
        const username = req.params.username.toLowerCase().trim();
        const user = await db.getUser(username);
        if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });

        twitchAvatarCache.delete(username);
        const fresh = await fetchPublicTwitchAvatar(user.username) || await fetchPublicTwitchAvatar(user.display_name);

        if (fresh && fresh.startsWith('http')) {
            user.profile_image = fresh;
            await db.saveUser(user);
            return res.json({
                success: true,
                message: `¡Foto de @${user.display_name || user.username} actualizada desde Twitch!`,
                profile_image: fresh
            });
        }

        res.json({
            success: false,
            message: 'No se encontró foto personalizada en Twitch (cuenta usa avatar default o no existe)',
            profile_image: user.profile_image || '/img/yocapi.png'
        });
    } catch (err) {
        res.status(500).json({ error: 'Error al refrescar avatar desde Twitch' });
    }
});

// ─── API: Deduplicación manual de usuarios (DASHBOARD) ───────────────────────
app.post('/api/dashboard/deduplicate', authenticateDashboard, async (req, res) => {
    try {
        const result = await db.deduplicateUsers();
        if (result.merged === 0) {
            return res.json({ success: true, merged: 0, message: 'No se encontraron cuentas duplicadas.' });
        }
        const details = result.removed.map(r => `@${r.old} → @${r.kept}`).join(', ');
        return res.json({
            success: true,
            merged: result.merged,
            message: `✅ ${result.merged} cuenta(s) duplicada(s) fusionada(s): ${details}`
        });
    } catch (err) {
        console.error('Error en deduplicación manual:', err);
        res.status(500).json({ error: 'Error al deduplicar: ' + (err.message || 'desconocido') });
    }
});

// ─── API DE GESTIÓN DEL BOT DE TWITCH (DASHBOARD) ───────────────────────────
app.get('/api/dashboard/bot/status', authenticateDashboard, (req, res) => {
    res.json(twitchBot.getBotStatus());
});

app.post('/api/dashboard/bot/config', authenticateDashboard, async (req, res) => {
    try {
        const updated = await twitchBot.updateBotConfig(req.body);
        res.json({ success: true, bot: updated, message: 'Configuración del bot guardada' });
    } catch (err) {
        res.status(500).json({ error: 'Error al guardar configuración del bot' });
    }
});

app.post('/api/dashboard/bot/connect', authenticateDashboard, async (req, res) => {
    try {
        if (req.body && Object.keys(req.body).length > 0) {
            await twitchBot.updateBotConfig(req.body);
        }
        const result = await twitchBot.connectBot();
        res.json(result);
    } catch (err) {
        res.status(500).json({ success: false, error: err.message || 'Error al conectar bot' });
    }
});

app.post('/api/dashboard/bot/disconnect', authenticateDashboard, async (req, res) => {
    try {
        const result = await twitchBot.disconnectBot();
        res.json(result);
    } catch (err) {
        res.status(500).json({ success: false, error: err.message || 'Error al desconectar bot' });
    }
});

app.post('/api/dashboard/bot/test-message', authenticateDashboard, async (req, res) => {
    try {
        const customMsg = (req.body.message || '').trim();
        const msg = customMsg || `🤖 [Yocapi Bot]: ¡Conexión con el chat de Twitch establecida exitosamente! Recordatorios de cumpleaños activos 🎉✨`;
        await twitchBot.sendChat(msg);
        res.json({ success: true, message: '¡Mensaje de prueba enviado con éxito a tu chat de Twitch!' });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message || 'Error enviando mensaje al chat' });
    }
});

app.post('/api/dashboard/bot/trigger-timer', authenticateDashboard, async (req, res) => {
    try {
        await twitchBot.runTimerTick();
        res.json({ success: true, message: 'Recordatorio enviado a tu chat de Twitch' });
    } catch (err) {
        res.status(400).json({ success: false, error: err.message || 'Error ejecutando recordatorio' });
    }
});

// ─── Conmutar Modo Pruebas / Silencio de Chat ────────────────────────────────
app.post('/api/dashboard/bot/toggle-silent', authenticateDashboard, async (req, res) => {
    try {
        const currentStatus = twitchBot.getBotStatus();
        const currentSilent = !!currentStatus.config.silent_mode;
        const newSilent = req.body && typeof req.body.silent_mode === 'boolean'
            ? req.body.silent_mode
            : !currentSilent;

        const updated = await twitchBot.updateBotConfig({ silent_mode: newSilent });
        res.json({
            success: true,
            silent_mode: updated.config.silent_mode,
            message: updated.config.silent_mode
                ? '🧪 Modo Pruebas activado: el bot NO enviará mensajes a Twitch'
                : '🔊 Modo Normal activado: el bot volverá a responder en Twitch'
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message || 'Error conmutando modo pruebas' });
    }
});

// ─── Simular Comando de Chat para Pruebas (Sin necesidad de usar Twitch) ─────
app.post('/api/dashboard/bot/simulate-command', authenticateDashboard, async (req, res) => {
    try {
        const { command, sender = 'capiluisxavihdx', isMod = true } = req.body;
        if (!command || typeof command !== 'string' || !command.trim()) {
            return res.status(400).json({ error: 'Debes indicar un comando a simular (ej: !cumple, !hoyesmicumple, !piñata)' });
        }
        const result = await twitchBot.simulateChatMessage(sender, command.trim(), !!isMod);
        res.json({ success: true, result });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message || 'Error al simular comando' });
    }
});

// ─── Obtener Registro de Mensajes Recientes Emitidos por el Bot ──────────────
app.get('/api/dashboard/bot/recent-messages', authenticateDashboard, (req, res) => {
    const status = twitchBot.getBotStatus();
    res.json({
        silent_mode: !!status.config.silent_mode,
        messages: twitchBot.getRecentBotMessages ? twitchBot.getRecentBotMessages() : []
    });
});

// ─── Obtener respuestas personalizadas de comandos del bot ──────────────────
app.get('/api/dashboard/bot/cmd-responses', authenticateDashboard, (req, res) => {
    res.json({ responses: appSettings.bot_cmd_responses || {} });
});

// ─── Guardar respuesta personalizada de un comando del bot ─────────────────
app.post('/api/dashboard/bot/cmd-response', authenticateDashboard, (req, res) => {
    const { cmd, response } = req.body;
    const allowedCmds = ['regcumple', 'felicitar'];
    if (!cmd || !allowedCmds.includes(cmd)) {
        return res.status(400).json({ error: 'Comando no válido o no editable' });
    }
    if (!response || response.trim().length < 5) {
        return res.status(400).json({ error: 'La respuesta no puede estar vacía' });
    }
    if (!appSettings.bot_cmd_responses) appSettings.bot_cmd_responses = {};
    appSettings.bot_cmd_responses[cmd] = response.trim();
    saveAppSettings();
    // Pasar la respuesta actualizada al bot en memoria
    twitchBot.updateCmdResponse(cmd, response.trim());
    res.json({ success: true, message: `Respuesta de !${cmd} guardada` });
});

// ─── API GESTOR DE COMANDOS ESTILO STREAMELEMENTS ───────────────────────────
// Listar todos los comandos
app.get('/api/commands', async (req, res) => {
    try {
        let commands = twitchBot.getCustomCommandsList ? twitchBot.getCustomCommandsList() : [];
        if (!commands || commands.length === 0) {
            commands = await db.getAllCustomCommands();
        }
        const isAuth = req.cookies?.yocapi_dashboard_auth === DASHBOARD_KEY ||
                       req.headers['x-dashboard-key'] === DASHBOARD_KEY;
        
        res.json({
            success: true,
            authenticated: isAuth,
            total: commands.length,
            commands
        });
    } catch (err) {
        console.error('Error obteniendo comandos:', err);
        res.status(500).json({ success: false, error: 'Error al obtener comandos' });
    }
});

// Crear o editar comando (Protegido)
app.post('/api/commands', authenticateDashboard, async (req, res) => {
    try {
        const { name, response, user_level, category, cooldown, enabled, aliases } = req.body;
        if (!name || !name.trim()) {
            return res.status(400).json({ success: false, error: 'El nombre del comando es obligatorio' });
        }
        if (!response || !response.trim()) {
            return res.status(400).json({ success: false, error: 'La respuesta del comando es obligatoria' });
        }

        let cleanName = name.trim().toLowerCase();
        if (!cleanName.startsWith('!')) cleanName = '!' + cleanName;

        const cmdData = {
            name: cleanName,
            response: response.trim(),
            user_level: ['everyone', 'moderator', 'streamer'].includes(user_level) ? user_level : 'everyone',
            category: category ? String(category).trim() : 'general',
            cooldown: Math.max(1, parseInt(cooldown, 10) || 5),
            enabled: enabled !== false,
            aliases: aliases ? String(aliases).trim() : ''
        };

        const saved = await twitchBot.saveCustomCommandCached(cmdData);
        if (!saved) {
            return res.status(500).json({ success: false, error: 'No se pudo guardar el comando' });
        }

        res.json({
            success: true,
            message: `Comando ${cleanName} guardado con éxito`,
            command: saved
        });
    } catch (err) {
        console.error('Error guardando comando:', err);
        res.status(500).json({ success: false, error: err.message || 'Error al guardar comando' });
    }
});

// Eliminar comando (Protegido)
app.delete('/api/commands/:name', authenticateDashboard, async (req, res) => {
    try {
        const cmdName = req.params.name;
        const ok = await twitchBot.deleteCustomCommandCached(cmdName);
        if (!ok) {
            return res.status(404).json({ success: false, error: 'El comando no fue encontrado' });
        }
        res.json({ success: true, message: `Comando ${cmdName} eliminado con éxito` });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al eliminar comando' });
    }
});

// Alternar estado activo / inactivo de un comando (Protegido)
app.post('/api/commands/:name/toggle', authenticateDashboard, async (req, res) => {
    try {
        const cmdName = req.params.name;
        const existing = twitchBot.findCustomCommand(cmdName);
        if (!existing) {
            return res.status(404).json({ success: false, error: 'Comando no encontrado' });
        }
        const newEnabled = typeof req.body.enabled === 'boolean' ? req.body.enabled : !existing.enabled;
        existing.enabled = newEnabled;
        const saved = await twitchBot.saveCustomCommandCached(existing);
        res.json({
            success: true,
            enabled: saved.enabled,
            message: `Comando ${cmdName} ${saved.enabled ? 'activado' : 'desactivado'}`
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al cambiar estado del comando' });
    }
});

// Probar simulación de un comando con variables y niveles de permiso
app.post('/api/commands/test', async (req, res) => {
    try {
        const { commandName, template, userLevel, testRole, query } = req.body;
        const testUser = testRole === 'streamer' ? 'yocapi_pr' : (testRole === 'moderator' ? 'ModCapibara' : 'SeguidorFeliz');
        const role = testRole || 'everyone';
        const required = userLevel || 'everyone';

        let hasPerm = true;
        if (required === 'streamer' && role !== 'streamer') hasPerm = false;
        if (required === 'moderator' && role !== 'moderator' && role !== 'streamer') hasPerm = false;

        if (!hasPerm) {
            return res.json({
                success: false,
                permissionDenied: true,
                message: required === 'streamer' 
                    ? `⛔ @${testUser}, este comando es exclusivo de la streamer @yocapi_pr 👑` 
                    : `⛔ @${testUser}, este comando es exclusivo de moderadores 🛡️`
            });
        }

        const rawTemplate = template || '¡Hola {user}! Directo de {channel}';
        let parsed = rawTemplate
            .replace(/\{user\}|\$\{user\}/gi, `@${testUser}`)
            .replace(/\{touser\}|\$\{touser\}|\$\{1\}|\{1\}/gi, query ? `@${query.replace(/^@/, '')}` : `@${testUser}`)
            .replace(/\{channel\}|\$\{channel\}/gi, 'yocapi_pr')
            .replace(/\{count\}|\$\{count\}/gi, '42')
            .replace(/\{query\}|\$\{query\}/gi, query || '')
            .replace(/\{random\s*(\d+)?(?:-(\d+))?\}|\$\{random\s*(\d+)?(?:-(\d+))?\}/gi, '77');

        res.json({
            success: true,
            permissionDenied: false,
            rendered: parsed,
            testUser,
            role
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al simular comando' });
    }
});

// ─── API CONTROL DE STREAM Y DETECCIÓN DE STREAMELEMENTS ─────────────────────
// Obtener estado actual del stream y StreamElements
app.get('/api/stream/status', (req, res) => {
    try {
        const status = twitchBot.getStreamStatus ? twitchBot.getStreamStatus() : { is_live: false };
        res.json({ success: true, ...status });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error obteniendo estado de stream' });
    }
});

// Cambiar estado En Vivo manualmente (Protegido)
app.post('/api/stream/set-live', authenticateDashboard, (req, res) => {
    try {
        const { is_live, reason } = req.body;
        const updated = twitchBot.setStreamLive(!!is_live, reason || 'Modificado manualmente en dashboard', 'dashboard');
        res.json({
            success: true,
            is_live: updated.is_live,
            message: updated.is_live ? '🔴 Modo En Vivo activado. ¡Recordatorios de cumpleaños activos!' : '⚪ Modo Offline activado. Recordatorios en pausa.',
            stream_state: updated
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al modificar estado de stream' });
    }
});

// Actualizar configuración de detección de StreamElements (Protegido)
app.post('/api/stream/config', authenticateDashboard, (req, res) => {
    try {
        const updated = twitchBot.updateStreamConfig(req.body);
        appSettings.stream_state = updated;
        saveAppSettings();
        res.json({
            success: true,
            message: 'Configuración de detección de StreamElements guardada',
            stream_state: updated
        });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al actualizar configuración de stream' });
    }
});

// Simular aviso de StreamElements (Yocapi prende stream)
app.post('/api/stream/simulate-streamelements', authenticateDashboard, async (req, res) => {
    try {
        const { message, sender } = req.body;
        const simMsg = message || '¡@yocapi_pr ya está en directo transmitiendo Just Chatting! 🎉✨';
        const simSender = sender || 'StreamElements';
        const result = await twitchBot.simulateStreamOnline(simMsg, simSender);
        res.json(result);
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error al simular aviso de StreamElements' });
    }
});

// Obtener estado de felicitaciones en directo
app.get('/api/dashboard/felicitations-status', authenticateDashboard, (req, res) => {
    res.json({ enabled: !!appSettings.felicitations_enabled });
});

// Habilitar / Desactivar felicitaciones en directo
app.post('/api/dashboard/felicitations-toggle', authenticateDashboard, (req, res) => {
    if (typeof req.body.enabled === 'boolean') {
        appSettings.felicitations_enabled = req.body.enabled;
    } else {
        appSettings.felicitations_enabled = !appSettings.felicitations_enabled;
    }
    saveAppSettings();
    broadcastToOverlay({
        type: 'felicitations_status',
        enabled: !!appSettings.felicitations_enabled
    });
    res.json({
        success: true,
        enabled: appSettings.felicitations_enabled,
        message: appSettings.felicitations_enabled ? '¡Felicitaciones en directo activadas!' : 'Felicitaciones en directo desactivadas.'
    });
});

// Obtener estado de alertas del cumpleañero (!hoyesmicumple)
app.get('/api/dashboard/birthday-alerts-status', authenticateDashboard, (req, res) => {
    res.json({ enabled: appSettings.birthday_alerts_enabled !== false });
});

// Habilitar / Desactivar alertas del cumpleañero (!hoyesmicumple)
app.post('/api/dashboard/birthday-alerts-toggle', authenticateDashboard, (req, res) => {
    if (typeof req.body.enabled === 'boolean') {
        appSettings.birthday_alerts_enabled = req.body.enabled;
    } else {
        appSettings.birthday_alerts_enabled = (appSettings.birthday_alerts_enabled === false) ? true : false;
    }
    saveAppSettings();
    broadcastToOverlay({
        type: 'birthday_alerts_status',
        enabled: appSettings.birthday_alerts_enabled !== false
    });
    res.json({
        success: true,
        enabled: appSettings.birthday_alerts_enabled !== false,
        message: appSettings.birthday_alerts_enabled !== false 
            ? '¡Alertas de cumpleaños del cumpleañero activadas!' 
            : 'Alertas de cumpleaños desactivadas (Modo Cero Interrupciones).'
    });
});

// Lanzar alerta manual o de prueba desde el Dashboard
app.post('/api/dashboard/trigger-alert', authenticateDashboard, async (req, res) => {
    const { username, user, sound, message, avatar, theme, isTest, markCelebrated } = req.body;

    const targetNick = (username || user || 'capiluisxavihdx').toLowerCase().trim();
    let finalAvatar = avatar;
    if (!finalAvatar || finalAvatar === '/img/yocapi.png' || !finalAvatar.startsWith('http')) {
        const fetched = await fetchPublicTwitchAvatar(targetNick);
        finalAvatar = (fetched && fetched.startsWith('http')) ? fetched : '/img/yocapi.png';
    }

    const alertPayload = {
        type: 'alert',
        user: user || targetNick,
        avatar: finalAvatar,
        sound: sound || 'HBSilbato.mp3',
        message: message || '¡Festejando en directo con la comunidad! 🎂✨',
        isToday: true,
        isGrace: false,
        theme: theme || 'purple',
        timestamp: Date.now()
    };

    broadcastToOverlay(alertPayload);

    // Solo guardar en base de datos si NO es una prueba
    if (!isTest) {
        let dbUser = await db.getUser(targetNick);
        if (!dbUser && user) {
            dbUser = await db.getUser(String(user).toLowerCase().trim());
        }

        if (dbUser && markCelebrated !== false) {
            const status = (dbUser.birth_month && dbUser.birth_day)
                ? getBirthdayStatus(dbUser.birth_month, dbUser.birth_day)
                : { celebrationYear: new Date().getFullYear() };
            dbUser.last_celebrated_year = status.celebrationYear || new Date().getFullYear();
            dbUser.last_played_date = new Date().toISOString().split('T')[0];
            dbUser.last_activated = new Date().toISOString();
            await db.saveUser(dbUser);
        }

        await db.logAlert({
            username: dbUser ? dbUser.username : targetNick,
            display_name: alertPayload.user,
            sound_file: alertPayload.sound,
            message: alertPayload.message
        });
    }

    res.json({
        success: true,
        message: 'Alerta enviada a OBS',
        activeOverlayConnections: sseClients.size
    });
});

app.get('/api/dashboard/logs', authenticateDashboard, async (req, res) => {
    const logs = await db.getAlertLogs(30);
    res.json(logs);
});

// Obtener configuración del Overlay (Dashboard)
app.get('/api/dashboard/overlay-config', authenticateDashboard, (req, res) => {
    res.json(appSettings.overlay_config || DEFAULT_OVERLAY_CONFIG);
});

// Guardar y Aplicar en tiempo real la configuración del Overlay (Dashboard)
app.post('/api/dashboard/overlay-config', authenticateDashboard, (req, res) => {
    try {
        const { posX, posY, scale, animation, volume, pinata } = req.body;
        const cleanX = Math.max(5, Math.min(95, parseFloat(posX) || 50));
        const cleanY = Math.max(5, Math.min(95, parseFloat(posY) || 85));
        const cleanScale = Math.max(0.4, Math.min(1.5, parseFloat(scale) || 0.85));
        const validAnims = ['slide-up', 'slide-down', 'slide-left', 'slide-right', 'pop-zoom', 'bounce-drop', 'fade-glow'];
        const cleanAnim = validAnims.includes(animation) ? animation : 'slide-up';
        const cleanVol = Math.max(0, Math.min(1, parseFloat(volume) !== undefined && !isNaN(parseFloat(volume)) ? parseFloat(volume) : 0.85));

        let cleanPinata = appSettings.overlay_config?.pinata || { ...DEFAULT_PINATA_CONFIG };
        if (pinata && typeof pinata === 'object') {
            const pinX = Math.max(5, Math.min(95, parseFloat(pinata.posX) !== undefined ? parseFloat(pinata.posX) : 50));
            const pinY = Math.max(5, Math.min(95, parseFloat(pinata.posY) !== undefined ? parseFloat(pinata.posY) : 25));
            const pinScale = Math.max(0.4, Math.min(1.5, parseFloat(pinata.scale) !== undefined ? parseFloat(pinata.scale) : 0.85));
            cleanPinata = {
                posX: Math.round(pinX * 10) / 10,
                posY: Math.round(pinY * 10) / 10,
                scale: Math.round(pinScale * 100) / 100
            };
        }

        appSettings.overlay_config = {
            posX: Math.round(cleanX * 10) / 10,
            posY: Math.round(cleanY * 10) / 10,
            scale: Math.round(cleanScale * 100) / 100,
            animation: cleanAnim,
            volume: Math.round(cleanVol * 100) / 100,
            pinata: cleanPinata,
            updatedAt: Date.now()
        };

        saveAppSettings();

        // Broadcast instantáneo a todas las conexiones de OBS activas
        broadcastToOverlay({
            type: 'overlay_config',
            config: appSettings.overlay_config
        });

        res.json({
            success: true,
            message: '¡Configuración guardada y transmitida a OBS Studio en tiempo real!',
            config: appSettings.overlay_config
        });
    } catch (err) {
        console.error('Error guardando overlay-config:', err);
        res.status(500).json({ error: 'Error del servidor al guardar configuración' });
    }
});

// ─── RESPALDO Y RESTAURACIÓN DE CONFIGURACIÓN ─────────────────────────────
// Exportar configuración completa como respaldo JSON
app.get('/api/dashboard/backup-config', authenticateDashboard, (req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="yocapi_config_backup.json"');
    res.json({
        exportDate: new Date().toISOString(),
        version: '2.0',
        config: appSettings
    });
});

// Importar y restaurar configuración desde archivo JSON
app.post('/api/dashboard/restore-config', authenticateDashboard, async (req, res) => {
    try {
        const imported = req.body.config || req.body;
        if (!imported || typeof imported !== 'object') {
            return res.status(400).json({ error: 'Formato de configuración inválido' });
        }

        if (imported.overlay_config) {
            appSettings.overlay_config = {
                ...DEFAULT_OVERLAY_CONFIG,
                ...imported.overlay_config
            };
        }
        if (imported.twitch_bot) {
            appSettings.twitch_bot = {
                ...appSettings.twitch_bot,
                ...imported.twitch_bot
            };
            if (twitchBot && typeof twitchBot.updateBotConfig === 'function') {
                await twitchBot.updateBotConfig(appSettings.twitch_bot);
            }
        }
        if (imported.bot_cmd_responses) {
            appSettings.bot_cmd_responses = {
                ...(appSettings.bot_cmd_responses || {}),
                ...imported.bot_cmd_responses
            };
            if (twitchBot) {
                Object.entries(appSettings.bot_cmd_responses).forEach(([cmd, resp]) => {
                    twitchBot.updateCmdResponse(cmd, resp);
                });
            }
        }
        if (typeof imported.birthday_alerts_enabled === 'boolean') {
            appSettings.birthday_alerts_enabled = imported.birthday_alerts_enabled;
        }
        if (typeof imported.felicitations_enabled === 'boolean') {
            appSettings.felicitations_enabled = imported.felicitations_enabled;
        }
        if (imported.pizarron_state && typeof imported.pizarron_state === 'object') {
            appSettings.pizarron_state = imported.pizarron_state;
            pizarronManager.hydrateState(imported.pizarron_state);
            pizarronManager.broadcastState('restore');
        }
        if (typeof imported.pizarron_mod_pin === 'string' && imported.pizarron_mod_pin.trim().length >= 4) {
            appSettings.pizarron_mod_pin = imported.pizarron_mod_pin.trim();
            pizarronManager.setModPin(appSettings.pizarron_mod_pin);
        }

        saveAppSettings();

        // Broadcast a OBS
        broadcastToOverlay({
            type: 'overlay_config',
            config: appSettings.overlay_config
        });
        broadcastToOverlay({
            type: 'felicitations_status',
            enabled: !!appSettings.felicitations_enabled
        });
        broadcastToOverlay({
            type: 'birthday_alerts_status',
            enabled: appSettings.birthday_alerts_enabled !== false
        });

        res.json({
            success: true,
            message: '¡Configuración restaurada y sincronizada en la nube con éxito!',
            config: appSettings
        });
    } catch (err) {
        console.error('Error restaurando configuración:', err);
        res.status(500).json({ error: 'Error al procesar la configuración: ' + err.message });
    }
});

// ─── BOTÓN DE PÁNICO (DETENER / OCULTAR ALERTA EN OBS) ──────────────────────
app.post('/api/dashboard/stop-alert', authenticateDashboard, (req, res) => {
    broadcastToOverlay({ type: 'stop_alert' });
    res.json({
        success: true,
        message: '🛑 Alerta detenida y silenciada en OBS de emergencia'
    });
});

// ─── PAUSAR / REANUDAR ENTRADA DE ALERTAS (MODO PARTIDA) ────────────────────
app.post('/api/dashboard/toggle-pause-alerts', authenticateDashboard, (req, res) => {
    if (typeof req.body.paused === 'boolean') {
        appSettings.alerts_paused = req.body.paused;
    } else {
        appSettings.alerts_paused = !appSettings.alerts_paused;
    }
    saveAppSettings();
    res.json({
        success: true,
        alerts_paused: appSettings.alerts_paused,
        message: appSettings.alerts_paused ? '⏸️ Alertas pausadas (se guardarán en cola)' : '▶️ Alertas reanudadas'
    });
});

app.get('/api/dashboard/paused-queue', authenticateDashboard, (req, res) => {
    res.json({
        alerts_paused: !!appSettings.alerts_paused,
        queue: pausedAlertsQueue
    });
});

app.post('/api/dashboard/release-paused-alert', authenticateDashboard, (req, res) => {
    const { id, releaseAll } = req.body;
    if (releaseAll) {
        const released = [...pausedAlertsQueue];
        pausedAlertsQueue.length = 0;
        released.forEach((item, index) => {
            setTimeout(() => {
                broadcastToOverlay(item.payload);
            }, index * 2500);
        });
        return res.json({ success: true, releasedCount: released.length, message: `Se liberaron ${released.length} alertas a OBS` });
    }

    const idx = pausedAlertsQueue.findIndex(a => a.id === id);
    if (idx !== -1) {
        const item = pausedAlertsQueue.splice(idx, 1)[0];
        broadcastToOverlay(item.payload);
        return res.json({ success: true, message: `Alerta de ${item.user} enviada a OBS` });
    }
    res.status(404).json({ error: 'Alerta no encontrada en la cola' });
});

// ─── EXPORTAR RESPALDO A CSV PARA EXCEL ────────────────────────────────────
app.get('/api/dashboard/export-csv', authenticateDashboard, async (req, res) => {
    try {
        const users = await db.getAllUsers();
        const monthNames = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

        let csv = '\uFEFF'; // BOM para que Excel abra UTF-8 con tildes y caracteres especiales
        csv += 'Usuario,Nombre_Pantalla,Mes,Dia,Mensaje,Sonido,Fecha_Registro,Fecha_Fijada\n';

        for (const u of users) {
            const m = monthNames[u.birth_month] || u.birth_month || '';
            const d = u.birth_day || '';
            const msg = `"${(u.custom_message || '').replace(/"/g, '""')}"`;
            const sound = u.selected_sound || 'HBSilbato.mp3';
            const regDate = u.created_at ? new Date(u.created_at).toLocaleDateString('es-ES') : '';
            const rawLock = u.birthday_locked_at || u.created_at || u.registered_at;
            const lockDate = rawLock ? new Date(rawLock).toLocaleDateString('es-ES') : '';

            csv += `"${u.username}","${u.display_name || u.username}","${m}",${d},${msg},"${sound}","${regDate}","${lockDate}"\n`;
        }

        const dateStr = new Date().toISOString().split('T')[0];
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="yocapi_cumpleanos_${dateStr}.csv"`);
        res.send(csv);
    } catch (err) {
        console.error('Error exportando CSV:', err);
        res.status(500).send('Error exportando archivo CSV');
    }
});

// ─── API PARA NIGHTBOT & BOTS DE TWITCH (PLAIN TEXT) ─────────────────────────
app.get('/api/bot/today', async (req, res) => {
    res.type('text/plain; charset=utf-8');
    try {
        const users = await db.getAllUsers();
        const todayBirthdays = [];   // cumpleaños exacto hoy
        const graceNotLaunched = []; // en gracia, aún no han lanzado su alerta
        const graceLaunched = [];    // en gracia, ya lanzaron su alerta

        for (const u of users) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked) continue;
            const status = getBirthdayStatus(u.birth_month, u.birth_day);
            if (!status.canCelebrate) continue;
            const alreadyCelebrated = isUserCelebratedThisYear(u, status);
            const name = u.display_name || u.username;
            if (status.isToday) {
                todayBirthdays.push(name);
            } else if (alreadyCelebrated) {
                graceLaunched.push(name);
            } else {
                graceNotLaunched.push(name);
            }
        }

        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const host = req.headers.host || `localhost:${PORT}`;
        const siteUrl = `${protocol}://${host}`;

        const parts = [];
        if (todayBirthdays.length > 0) {
            const list = todayBirthdays.map(n => `@${n}`).join(', ');
            parts.push(`🎂 ¡HOY de cumpleaños: ${list}! ¡Lanza tu alerta ahora en ${siteUrl} 🎉`);
        }
        if (graceNotLaunched.length > 0) {
            const list = graceNotLaunched.map(n => `@${n}`).join(', ');
            parts.push(`🎈 ¡Aún en período de gracia: ${list}! ¡Entra y lanza tu alerta antes de que expire! 👉 ${siteUrl}`);
        }
        if (graceLaunched.length > 0) {
            const list = graceLaunched.map(n => `@${n}`).join(', ');
            parts.push(`🥳 ¡Feliz cumple tardío a ${list}! ¡Ya celebraron este año! 🎊`);
        }

        if (parts.length > 0) {
            return res.send(parts.join(' | '));
        } else {
            return res.send(`✨ Hoy no hay cumpleaños registrados en la comunidad. ¡Registra el tuyo para que te festejemos en stream! 👉 ${siteUrl}`);
        }
    } catch (err) {
        res.send('⚠️ Error consultando cumpleaños.');
    }
});

app.get('/api/bot/check', async (req, res) => {
    res.type('text/plain; charset=utf-8');
    try {
        let rawUser = req.query.user || req.query.q || '';
        let sender = (req.query.sender || '').trim().replace(/^@/, '');

        // Limpiar parámetros si vienen como variables sin evaluar de Nightbot o StreamElements
        if (rawUser.includes('$(query)') || rawUser.includes('${1:}') || rawUser.includes('${query}') || rawUser === 'null' || rawUser === 'undefined') {
            rawUser = '';
        }
        if (sender.includes('$(user)') || sender.includes('${user.name}') || sender === 'null' || sender === 'undefined') {
            sender = '';
        }

        rawUser = rawUser.trim().replace(/^@/, '');

        // Determinar si consulta su propio cumpleaños o el de un amigo
        const isSelf = !rawUser || (sender && rawUser.toLowerCase() === sender.toLowerCase());
        const targetLogin = (rawUser || sender).toLowerCase();

        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const host = req.headers.host || `localhost:${PORT}`;
        const siteUrl = `${protocol}://${host}`;

        if (!targetLogin) {
            return res.send(`ℹ️ Consulta tu cumpleaños con !cumple o el de un amigo con !cumple @usuario | Regístrate gratis en: ${siteUrl} 🎂`);
        }

        const user = await db.getUser(targetLogin);
        if (!user || !user.birth_month || !user.birth_day || user.birthday_unlocked) {
            if (isSelf) {
                return res.send(`⚠️ @${sender || targetLogin}, aún no has registrado tu cumpleaños. ¡Hazlo gratis para festejarte con tu alerta en directo! 👉 ${siteUrl} 🎂`);
            } else {
                return res.send(`⚠️ @${rawUser} aún no tiene su cumpleaños registrado en la plataforma. ¡Dile que se registre gratis en ${siteUrl}! 🎈`);
            }
        }

        const status = getBirthdayStatus(user.birth_month, user.birth_day);
        const monthNames = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const monthText = monthNames[user.birth_month] || user.birth_month;
        const displayName = user.display_name || user.username;

        if (status.canCelebrate) {
            const alreadyCelebrated = isUserCelebratedThisYear(user, status);

            if (status.isToday) {
                if (isSelf) {
                    if (alreadyCelebrated) {
                        return res.send(`🥳 ¡Feliz cumpleaños @${displayName}! 🎊 Ya lanzaste tu alerta especial hoy. ¡Esperamos que estés disfrutando tu día en el stream de yocapi_pr! 🎂✨`);
                    } else {
                        return res.send(`🎂 ¡HOY ES TU CUMPLEAÑOS @${displayName}! 🎉 ¡Entra y lanza tu alerta con sonido y confeti en directo ahora mismo! 👉 ${siteUrl}`);
                    }
                } else {
                    if (alreadyCelebrated) {
                        return res.send(`🎂 ¡Hoy es el cumpleaños de @${displayName} y ya celebró en directo con su alerta! 🥳 ¡Déjale mucho amor en el chat! 🎊✨`);
                    } else {
                        return res.send(`🎂 ¡ATENCIÓN CHAT! ¡HOY es el cumpleaños de @${displayName}! 🎉 Dile que entre a lanzar su alerta en directo con música y confeti 👉 ${siteUrl}`);
                    }
                }
            } else {
                // Período de gracia (14 días)
                const daysLeft = status.daysRemainingInGrace;
                const daysLeftText = daysLeft === 1 ? 'solo 1 día' : `${daysLeft} días`;

                if (isSelf) {
                    if (alreadyCelebrated) {
                        return res.send(`🥳 ¡Feliz cumple tardío @${displayName}! Ya celebraste tu alerta este año. ¡Hasta tu próximo cumpleaños! 🎈🎂`);
                    } else {
                        return res.send(`🎈 @${displayName}, tu cumpleaños fue el ${user.birth_day} de ${monthText} y ¡aún estás en período de gracia! Te quedan ${daysLeftText} para lanzar tu alerta en directo. ¡Aprovéchalo aquí! 👉 ${siteUrl}`);
                    }
                } else {
                    if (alreadyCelebrated) {
                        return res.send(`🎈 @${displayName} cumplió años el ${user.birth_day} de ${monthText} y ya celebró en directo este año. 🥳 ¡Déjale sus felicitaciones en el chat!`);
                    } else {
                        return res.send(`🎈 @${displayName} cumplió años el ${user.birth_day} de ${monthText} y aún está en período de gracia (${daysLeftText} restantes). ¡Dile que entre a lanzar su alerta! 👉 ${siteUrl}`);
                    }
                }
            }
        }

        const days = status.daysUntilBirthday;
        if (days === 1) {
            if (isSelf) {
                return res.send(`🎉 @${displayName}, ¡MAÑANA (${user.birth_day} de ${monthText}) es tu cumpleaños! 🎂 ¡Prepárate para lanzar tu alerta en stream mañana! 👉 ${siteUrl}`);
            } else {
                return res.send(`🎉 ¡MAÑANA (${user.birth_day} de ${monthText}) es el cumpleaños de @${displayName}! 🎂 ¡No se olviden de felicitarle en stream!`);
            }
        } else if (days <= 7) {
            if (isSelf) {
                return res.send(`🗓️ @${displayName}, ¡ya casi! Faltan solo ${days} días para tu cumpleaños (${user.birth_day} de ${monthText}). ¡Se viene la fiesta en stream! 🥳`);
            } else {
                return res.send(`🗓️ ¡El cumpleaños de @${displayName} es muy pronto! Faltan solo ${days} días (${user.birth_day} de ${monthText}). ¡Anoten la fecha en el chat! 🎂`);
            }
        } else {
            if (isSelf) {
                return res.send(`🗓️ @${displayName}, tu cumpleaños está registrado para el ${user.birth_day} de ${monthText} (faltan ${days} días). ¡Te esperamos en stream para festejarte! 🎂✨`);
            } else {
                return res.send(`🗓️ El cumpleaños de @${displayName} es el ${user.birth_day} de ${monthText} (faltan ${days} días). ¡Anoten la fecha para felicitarle! 🎂✨`);
            }
        }
    } catch (err) {
        res.send('⚠️ Error consultando cumpleaños.');
    }
});

// ─── API PARA TIMERS / ANUNCIOS AUTOMÁTICOS (NIGHTBOT & STREAMELEMENTS) ─────────
app.get('/api/bot/timer', async (req, res) => {
    res.type('text/plain; charset=utf-8');
    try {
        const users = await db.getAllUsers();
        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const host = req.headers.host || `localhost:${PORT}`;
        const siteUrl = `${protocol}://${host}`;

        const todayBirthdays = [];
        const graceBirthdays = [];
        const upcomingVerySoon = []; // 1 a 3 días

        const monthNames = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

        for (const u of users) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked) continue;
            const status = getBirthdayStatus(u.birth_month, u.birth_day);
            const name = u.display_name || u.username;

            if (status.canCelebrate) {
                const alreadyCelebrated = isUserCelebratedThisYear(u, status);

                if (status.isToday) {
                    todayBirthdays.push({ name, alreadyCelebrated });
                } else if (!alreadyCelebrated) {
                    graceBirthdays.push({ name, daysLeft: status.daysRemainingInGrace });
                }
            } else if (status.daysUntilBirthday > 0 && status.daysUntilBirthday <= 3) {
                upcomingVerySoon.push({
                    name,
                    day: u.birth_day,
                    month: monthNames[u.birth_month],
                    days: status.daysUntilBirthday
                });
            }
        }

        // 1. Prioridad Máxima: Cumpleaños de HOY — distinguir pendientes vs ya celebrados
        if (todayBirthdays.length > 0) {
            const pending   = todayBirthdays.filter(b => !b.alreadyCelebrated);
            const celebrated = todayBirthdays.filter(b => b.alreadyCelebrated);
            const parts = [];
            if (pending.length > 0) {
                const list = pending.map(b => `@${b.name}`).join(', ');
                parts.push(`🎂 ¡ATENCIÓN CHAT! ¡HOY es el cumpleaños de ${list}! 🥳 ¡Dile que entre a lanzar su alerta con confeti y música en directo! 👉 ${siteUrl} 🎉`);
            }
            if (celebrated.length > 0) {
                const list = celebrated.map(b => `@${b.name}`).join(', ');
                parts.push(`🥳 ¡Feliz cumpleaños a ${list}! ¡Ya celebraron en directo con su alerta especial! 🎊 ¡Déjales mucho amor en el chat!`);
            }
            return res.send(parts.join(' | '));
        }

        // 2. Prioridad: Cumpleaños en Período de Gracia (que aún no han lanzado su alerta)
        if (graceBirthdays.length > 0) {
            const list = graceBirthdays.map(b => `@${b.name}`).join(', ');
            return res.send(`🎈 ¡Aviso de Cumpleaños! ${list} está en período de gracia. ¡Entra a lanzar tu alerta en directo antes de que expire tu plazo! 👉 ${siteUrl} ✨`);
        }

        // 3. Prioridad: Cumpleaños en los próximos 1 a 3 días
        if (upcomingVerySoon.length > 0) {
            upcomingVerySoon.sort((a, b) => a.days - b.days);
            const list = upcomingVerySoon.map(u => {
                const when = u.days === 1 ? '¡MAÑANA!' : `en ${u.days} días (${u.day} de ${u.month})`;
                return `@${u.name} (${when})`;
            }).join(' · ');
            return res.send(`🎈 ¡SE ACERCA UN CUMPLEAÑOS! ${list} 🎂 ¡Vayan preparando sus felicitaciones para el stream! 🎉`);
        }

        // 4. Si no hay cumpleaños hoy ni en 3 días: invitación amistosa a registrarse
        if (req.query.silent === 'true' || req.query.silent === '1') {
            return res.send(''); // Modo silencioso: no manda nada si no hay cumple cercano
        }

        return res.send(`✨ ¿Cumples años pronto? ¡Regístrate gratis para que el stream de yocapi_pr te festeje en vivo con tu música y alerta favorita en pantalla! 👉 ${siteUrl} 🎂🎈`);
    } catch (err) {
        res.send('⚠️ Error consultando temporizador de cumpleaños.');
    }
});

// ─── API NIGHTBOT: Próximos cumpleaños en 15 días ───────────────────────────
app.get('/api/bot/next', async (req, res) => {
    res.type('text/plain; charset=utf-8');
    try {
        const users = await db.getAllUsers();
        const monthNames = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
            'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const host = req.headers.host || `localhost:${PORT}`;
        const siteUrl = `${protocol}://${host}`;

        const upcoming = [];
        for (const u of users) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked) continue;
            const status = getBirthdayStatus(u.birth_month, u.birth_day);
            if (!status.canCelebrate && status.daysUntilBirthday > 0 && status.daysUntilBirthday <= 15) {
                upcoming.push({ name: u.display_name || u.username, day: u.birth_day, month: u.birth_month, days: status.daysUntilBirthday });
            }
        }
        upcoming.sort((a, b) => a.days - b.days);

        if (upcoming.length === 0) {
            return res.send(`📅 No hay cumpleaños registrados en los próximos 15 días en la comunidad. ¡Registra el tuyo aquí! 👉 ${siteUrl}`);
        }

        const list = upcoming.map(u => {
            const daysText = u.days === 1 ? '¡mañana!' : `en ${u.days} días`;
            return `@${u.name} (${u.day} de ${monthNames[u.month]}, ${daysText})`;
        }).join(' · ');
        return res.send(`📅 Próximos cumpleaños (15 días): ${list} 🎂 ¡Regístrate en ${siteUrl}!`);
    } catch (err) {
        res.send('⚠️ Error consultando próximos cumpleaños.');
    }
});

// ─── API NIGHTBOT: Cumpleaños de todo el mes en curso ───────────────────────
app.get('/api/bot/month', async (req, res) => {
    res.type('text/plain; charset=utf-8');
    try {
        const users = await db.getAllUsers();
        const now = new Date();
        const currentMonth = now.getMonth() + 1;
        const monthNames = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
            'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
        const monthTitle = monthNames[currentMonth];
        const protocol = req.headers['x-forwarded-proto'] || 'http';
        const host = req.headers.host || `localhost:${PORT}`;
        const siteUrl = `${protocol}://${host}`;

        const inMonth = [];
        for (const u of users) {
            if (!u.birth_month || !u.birth_day || u.birthday_unlocked) continue;
            if (parseInt(u.birth_month, 10) === currentMonth) {
                inMonth.push({ name: u.display_name || u.username, day: parseInt(u.birth_day, 10) });
            }
        }
        inMonth.sort((a, b) => a.day - b.day);

        if (inMonth.length === 0) {
            return res.send(`🗓️ No hay cumpleaños registrados en ${monthTitle}. ¡Registra el tuyo en ${siteUrl}! 🎈`);
        }

        const list = inMonth.map(u => `@${u.name} (día ${u.day})`).join(', ');
        return res.send(`🗓️ Cumpleaños de ${monthTitle} (${inMonth.length}): ${list} 🎂 ¡Festejemos en stream!`);
    } catch (err) {
        res.send('⚠️ Error consultando cumpleaños del mes.');
    }
});

// ─── API DEL PIZARRÓN INTERACTIVO EN VIVO (STREAMER & MODS) ─────────────────
function getBoardAuthRole(req) {
    const modPin = pizarronManager.getModPin();
    if (
        req.cookies?.yocapi_dashboard_auth === DASHBOARD_KEY ||
        req.headers['x-dashboard-key'] === DASHBOARD_KEY ||
        req.cookies?.yocapi_board_auth === DASHBOARD_KEY ||
        req.headers['x-board-key'] === DASHBOARD_KEY
    ) {
        return 'streamer';
    }
    if (
        req.cookies?.yocapi_board_auth === modPin ||
        req.headers['x-board-key'] === modPin ||
        (req.query?.key && req.query.key === modPin) ||
        (req.query?.key && req.query.key === DASHBOARD_KEY)
    ) {
        return req.query?.key === DASHBOARD_KEY ? 'streamer' : 'mod';
    }
    return null;
}

function authenticateBoard(req, res, next) {
    const role = getBoardAuthRole(req);
    if (!role) {
        return res.status(403).json({ error: 'Acceso no autorizado al Pizarrón. Ingresa la clave de moderador.' });
    }
    req.boardRole = role;
    req.boardEditor = (req.headers['x-board-editor'] || req.cookies?.yocapi_board_nick || (role === 'streamer' ? STREAMER_LOGIN : 'Moderador')).toString().slice(0, 30);
    next();
}

app.get('/api/pizarron/auth-status', (req, res) => {
    const role = getBoardAuthRole(req);
    res.json({
        authenticated: !!role,
        role,
        nick: req.cookies?.yocapi_board_nick || (role === 'streamer' ? STREAMER_LOGIN : ''),
        activeOverlayCount: sseClients.size
    });
});

app.post('/api/pizarron/login', (req, res) => {
    const { key, nick } = req.body || {};
    const trimmed = String(key || '').trim();
    const modPin = pizarronManager.getModPin();
    let role = null;
    if (trimmed && trimmed === DASHBOARD_KEY) role = 'streamer';
    else if (trimmed && trimmed === modPin) role = 'mod';

    if (!role) {
        return res.status(403).json({ success: false, error: 'Clave incorrecta. Solicítala a la streamer.' });
    }

    const cleanNick = String(nick || '').trim().slice(0, 30) || (role === 'streamer' ? STREAMER_LOGIN : 'Moderador');
    res.cookie('yocapi_board_auth', trimmed, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
    res.cookie('yocapi_board_nick', cleanNick, {
        httpOnly: false,
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
    res.json({ success: true, role, nick: cleanNick });
});

app.post('/api/pizarron/logout', (req, res) => {
    res.clearCookie('yocapi_board_auth');
    res.clearCookie('yocapi_board_nick');
    res.json({ success: true });
});

app.get('/api/pizarron/stream', authenticateBoard, (req, res) => {
    res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive'
    });
    res.write(`data: ${JSON.stringify({
        type: 'pizarron_connected',
        state: pizarronManager.getPublicState(),
        activeOverlayCount: sseClients.size
    })}\n\n`);
    pizarronManager.addModClient(res);
    req.on('close', () => pizarronManager.removeModClient(res));
});

app.get('/api/pizarron/state', authenticateBoard, (req, res) => {
    res.json({
        success: true,
        state: pizarronManager.getPublicState(),
        activeOverlayCount: sseClients.size
    });
});

app.post('/api/pizarron/config', authenticateBoard, (req, res) => {
    const state = pizarronManager.updateConfig(req.body || {}, req.boardEditor);
    res.json({ success: true, state });
});

app.post('/api/pizarron/stroke', authenticateBoard, (req, res) => {
    const { action, stroke } = req.body || {};
    if (action === 'undo') {
        return res.json({ success: true, state: pizarronManager.undoStroke(req.boardEditor) });
    }
    if (action === 'clear') {
        return res.json({ success: true, state: pizarronManager.clearStrokes(req.boardEditor) });
    }
    const added = pizarronManager.addStroke(stroke, req.boardEditor);
    if (!added) {
        return res.status(400).json({ success: false, error: 'Trazo inválido' });
    }
    res.json({ success: true, stroke: added });
});

app.post('/api/pizarron/stickers', authenticateBoard, (req, res) => {
    const { action, id, sticker } = req.body || {};
    if (action === 'clear') {
        return res.json({ success: true, state: pizarronManager.clearStickers(req.boardEditor) });
    }
    if (action === 'remove' && id) {
        return res.json({ success: true, state: pizarronManager.removeSticker(id, req.boardEditor) });
    }
    if (action === 'update' && id) {
        const updated = pizarronManager.updateSticker(id, sticker || req.body, req.boardEditor);
        return res.json({ success: !!updated, sticker: updated, state: pizarronManager.getPublicState() });
    }
    const added = pizarronManager.addSticker(sticker || req.body, req.boardEditor);
    if (!added) {
        return res.status(400).json({ success: false, error: 'Sticker o imagen inválida (usa URL http/https)' });
    }
    res.json({ success: true, sticker: added, state: pizarronManager.getPublicState() });
});

app.post('/api/pizarron/note', authenticateBoard, (req, res) => {
    const state = pizarronManager.updateNote(req.body || {}, req.boardEditor);
    res.json({ success: true, state });
});

app.post('/api/pizarron/counters', authenticateBoard, (req, res) => {
    const { action, id, label, emoji, value, delta } = req.body || {};
    if (action === 'add') {
        const added = pizarronManager.addCounter({ label, emoji, value }, req.boardEditor);
        if (!added) return res.status(400).json({ success: false, error: 'Nombre de contador requerido' });
        return res.json({ success: true, counter: added, state: pizarronManager.getPublicState() });
    }
    if (action === 'remove' && id) {
        return res.json({ success: true, state: pizarronManager.removeCounter(id, req.boardEditor) });
    }
    if (action === 'update' && id) {
        const updated = pizarronManager.updateCounter(id, { delta, value, label, emoji }, req.boardEditor);
        if (!updated) return res.status(404).json({ success: false, error: 'Contador no encontrado' });
        return res.json({ success: true, counter: updated, state: pizarronManager.getPublicState() });
    }
    res.status(400).json({ success: false, error: 'Acción inválida' });
});

app.post('/api/pizarron/checklist', authenticateBoard, (req, res) => {
    const { action, id, text, done } = req.body || {};
    if (action === 'add') {
        const item = pizarronManager.addChecklistItem(text, req.boardEditor);
        if (!item) return res.status(400).json({ success: false, error: 'Escribe el texto del reto' });
        return res.json({ success: true, item, state: pizarronManager.getPublicState() });
    }
    if (action === 'toggle' && id) {
        const item = pizarronManager.toggleChecklistItem(id, done, req.boardEditor);
        return res.json({ success: !!item, state: pizarronManager.getPublicState() });
    }
    if (action === 'remove' && id) {
        return res.json({ success: true, state: pizarronManager.removeChecklistItem(id, req.boardEditor) });
    }
    if (action === 'clear_done') {
        return res.json({ success: true, state: pizarronManager.clearCompletedChecklist(req.boardEditor) });
    }
    res.status(400).json({ success: false, error: 'Acción inválida' });
});

app.post('/api/pizarron/timer', authenticateBoard, (req, res) => {
    const state = pizarronManager.controlTimer(req.body || {}, req.boardEditor);
    res.json({ success: true, state });
});

app.post('/api/pizarron/effect', authenticateBoard, (req, res) => {
    const payload = pizarronManager.triggerEffect({ ...(req.body || {}), author: req.boardEditor });
    res.json({ success: true, effect: payload });
});

app.post('/api/pizarron/clear-all', authenticateBoard, (req, res) => {
    const state = pizarronManager.clearAllContent(req.boardEditor);
    res.json({ success: true, state });
});

app.post('/api/pizarron/publish', authenticateBoard, (req, res) => {
    const state = pizarronManager.publishFullState(req.body?.state, req.boardEditor);
    res.json({ success: true, state });
});

app.post('/api/pizarron/media/upload', authenticateBoard, (req, res) => {
    try {
        const dataUrl = String(req.body?.dataUrl || '');
        const match = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=]+)$/i);
        if (!match) {
            return res.status(400).json({ success: false, error: 'Formato de imagen no soportado (usa PNG, JPG, GIF o WebP).' });
        }
        const mimeType = match[1].toLowerCase();
        const buffer = Buffer.from(match[2], 'base64');
        if (buffer.length > 5 * 1024 * 1024) {
            return res.status(400).json({ success: false, error: 'La imagen supera el límite de 5 MB.' });
        }
        const url = pizarronManager.saveMedia(buffer, mimeType);
        if (!url) {
            return res.status(400).json({ success: false, error: 'No se pudo procesar la imagen.' });
        }
        res.json({ success: true, url });
    } catch (err) {
        res.status(500).json({ success: false, error: 'Error subiendo imagen' });
    }
});

app.get('/api/pizarron/media/:id', (req, res) => {
    const item = pizarronManager.getMedia(req.params.id);
    if (!item) return res.status(404).send('Imagen no encontrada');
    res.setHeader('Content-Type', item.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(item.buffer);
});

// Proxy inteligente + resolvedor de imágenes/GIFs (Tenor, Giphy, Imgur, Wikia/Fandom, etc.)
const dns = require('dns').promises;
const net = require('net');
const http = require('http');

function isPrivateIp(ip) {
    if (!ip) return true;
    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number);
        if (a === 10 || a === 127 || a === 0) return true;
        if (a === 169 && b === 254) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        return false;
    }
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
        return true;
    }
    if (lower.startsWith('::ffff:')) {
        return isPrivateIp(lower.slice(7));
    }
    return false;
}

async function validateExternalUrl(rawUrl) {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
        return null;
    }
    if (net.isIP(host)) {
        return isPrivateIp(host) ? null : parsed;
    }
    try {
        const records = await dns.lookup(host, { all: true });
        if (!records || records.length === 0) return null;
        for (const r of records) {
            if (isPrivateIp(r.address)) return null;
        }
        return parsed;
    } catch {
        return null;
    }
}

function fetchUrlBuffer(targetUrl, redirectsLeft = 4) {
    return new Promise(async (resolve, reject) => {
        const valid = await validateExternalUrl(targetUrl);
        if (!valid) return reject(new Error('URL no permitida o inválida'));

        const client = valid.protocol === 'https:' ? https : http;
        const req = client.get(valid.href, {
            timeout: 8000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
                'Accept': 'image/avif,image/webp,image/apng,image/gif,image/*,text/html;q=0.8,*/*;q=0.5'
            }
        }, (res) => {
            if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                if (redirectsLeft <= 0) return reject(new Error('Demasiadas redirecciones'));
                const nextUrl = new URL(res.headers.location, valid.href).href;
                return fetchUrlBuffer(nextUrl, redirectsLeft - 1).then(resolve).catch(reject);
            }
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
            }
            const chunks = [];
            let total = 0;
            const maxBytes = 8 * 1024 * 1024;
            res.on('data', (chunk) => {
                total += chunk.length;
                if (total > maxBytes) {
                    req.destroy();
                    return reject(new Error('Archivo demasiado grande (>8MB)'));
                }
                chunks.push(chunk);
            });
            res.on('end', () => {
                resolve({
                    contentType: (res.headers['content-type'] || '').split(';')[0].trim().toLowerCase(),
                    buffer: Buffer.concat(chunks),
                    finalUrl: valid.href
                });
            });
        });
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Tiempo de espera agotado'));
        });
    });
}

function extractImageFromHtml(html, baseUrl) {
    const patterns = [
        /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
        /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
        /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
        /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
        /"contentUrl"\s*:\s*"(https?:\/\/[^"]+\.(?:gif|webp|png|jpe?g)[^"]*)"/i
    ];
    for (const rx of patterns) {
        const m = html.match(rx);
        if (m && m[1]) {
            try {
                const decoded = m[1].replace(/&amp;/g, '&');
                return new URL(decoded, baseUrl).href;
            } catch {}
        }
    }
    return null;
}

app.get('/api/pizarron/image-proxy', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) return res.status(400).send('Falta parámetro url');

    try {
        let result = await fetchUrlBuffer(rawUrl);

        // Si el enlace era una página HTML (Tenor, Giphy, Imgur, etc.), extraer og:image/GIF real
        if (result.contentType.includes('text/html')) {
            const html = result.buffer.toString('utf8').slice(0, 200_000);
            const extractedUrl = extractImageFromHtml(html, result.finalUrl);
            if (!extractedUrl) {
                return res.status(422).send('La URL no apunta a una imagen o GIF válido');
            }
            result = await fetchUrlBuffer(extractedUrl);
        }

        if (!result.contentType.startsWith('image/') || result.contentType === 'image/svg+xml') {
            return res.status(415).send('El recurso no es una imagen compatible (PNG, JPG, GIF, WebP)');
        }

        res.setHeader('Content-Type', result.contentType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(result.buffer);
    } catch (err) {
        res.status(502).send(`No se pudo cargar la imagen: ${err.message}`);
    }
});

// Gestión de clave de moderadores desde el Dashboard de Streamer
app.get('/api/dashboard/pizarron-access', authenticateDashboard, (req, res) => {
    const modPin = pizarronManager.getModPin();
    res.json({
        success: true,
        modPin,
        boardUrl: '/pizarron',
        invitePath: `/pizarron?key=${encodeURIComponent(modPin)}`,
        state: pizarronManager.getPublicState()
    });
});

app.post('/api/dashboard/pizarron-pin', authenticateDashboard, (req, res) => {
    const result = pizarronManager.setModPin(req.body?.modPin);
    if (!result.success) {
        return res.status(400).json(result);
    }
    res.json({
        success: true,
        modPin: result.modPin,
        invitePath: `/pizarron?key=${encodeURIComponent(result.modPin)}`,
        message: '🔑 Clave de Pizarrón para moderadores actualizada y guardada'
    });
});

// ─── Rutas Frontend ─────────────────────────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/overlay', (req, res) => res.sendFile(path.join(__dirname, 'public', 'overlay.html')));
app.get('/calendario', (req, res) => res.sendFile(path.join(__dirname, 'public', 'calendario.html')));
app.get('/comandos', (req, res) => res.sendFile(path.join(__dirname, 'public', 'comandos.html')));
app.get('/ayuda', (req, res) => res.sendFile(path.join(__dirname, 'public', 'comandos.html')));
app.get(['/gestor-comandos', '/comandos-manager', '/bot-comandos', '/streamelements'], (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'gestor-comandos', 'index.html'));
});
app.get(['/pizarron', '/pizarra', '/board'], (req, res) => {
    const queryKey = String(req.query?.key || '').trim();
    const modPin = pizarronManager.getModPin();
    if (queryKey && (queryKey === modPin || queryKey === DASHBOARD_KEY)) {
        res.cookie('yocapi_board_auth', queryKey, {
            httpOnly: true,
            sameSite: 'lax',
            maxAge: 30 * 24 * 60 * 60 * 1000
        });
        return res.redirect('/pizarron');
    }
    res.sendFile(path.join(__dirname, 'public', 'pizarron.html'));
});

// Ruta secreta del Dashboard
app.get(`/${DASHBOARD_SECRET_PATH}`, (req, res) => {
    res.cookie('yocapi_dashboard_auth', DASHBOARD_KEY, {
        httpOnly: true,
        sameSite: 'lax',
        maxAge: 30 * 24 * 60 * 60 * 1000 // 30 días
    });
    res.sendFile(path.join(__dirname, 'private', 'dashboard.html'));
});

// Bloquear rutas comunes de dashboard con 404 para evitar que curiosos las encuentren
app.get(['/dashboard', '/dashboard.html', '/admin', '/panel'], (req, res) => {
    res.status(404).send('Página no encontrada');
});

// ─── Inicio del Servidor con Carga Asíncrona de Firestore ──────────────────
async function startServer() {
    await loadInitialSettings();
    initPizarronService();
    initBotService();

    // Consolidar automáticamente cuentas duplicadas por cambio de nombre
    try {
        const dedupRes = await db.deduplicateUsers();
        if (dedupRes.merged > 0) {
            console.log(`[Startup] 🔄 ${dedupRes.merged} cuentas duplicadas consolidadas con éxito.`);
        }
    } catch (e) {
        console.warn('[Startup] Advertencia en comprobación de duplicados:', e.message);
    }

    app.listen(PORT, '0.0.0.0', () => {
        console.log(`\n==================================================`);
        console.log(`🎂 Yocapi Birthday Platform v2.0 (Nick + PIN)`);
        console.log(`🌐 Servidor: http://localhost:${PORT}`);
        console.log(`📺 Overlay OBS: http://localhost:${PORT}/overlay?token=${OVERLAY_TOKEN}`);
        console.log(`⚙️  Dashboard Secreto: http://localhost:${PORT}/${DASHBOARD_SECRET_PATH}`);
        console.log(`💾 Base de datos: ${db.getMode().toUpperCase()}`);
        console.log(`☁️  Configuración OBS & Bot: PERSISTENTE EN ${db.getMode() === 'firestore' ? 'FIRESTORE CLOUD' : 'SQLITE'}`);
        console.log(`==================================================\n`);

        // Anti-Sleep Keep-Alive para Render (ping cada 8 min para evitar que Render lo apague)
        const rawTargetUrl = process.env.RENDER_EXTERNAL_URL || process.env.APP_URL || '';
        if (rawTargetUrl && rawTargetUrl.startsWith('http') && !rawTargetUrl.includes('localhost')) {
            const pingUrl = `${rawTargetUrl.replace(/\/$/, '')}/ping`;
            console.log(`[Keep-Alive] ⏰ Anti-sleep activo para Render: ping cada 8 min a ${pingUrl}`);
            setInterval(() => {
                try {
                    const client = pingUrl.startsWith('https') ? https : require('http');
                    const req = client.get(pingUrl, { timeout: 10000 }, (res) => {});
                    req.on('error', () => {});
                    req.on('timeout', () => { req.destroy(); });
                } catch (_) {}
            }, 8 * 60 * 1000);
        }
    });
}

startServer().catch(err => {
    console.error('❌ Error fatal al iniciar el servidor:', err);
    process.exit(1);
});
