/**
 * Yocapi Birthday System — Streamer Dashboard Controller
 */

let dashboardKey = '';
let currentTab = 'overview';

// Constantes globales accesibles en todo el script
const MONTH_NAMES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function updateNightbotHost() {
  const origin = window.location.origin;
  document.querySelectorAll('.nb-host-url').forEach(el => {
    el.textContent = origin;
  });
  const label = document.getElementById('nightbot-host-label');
  if (label) label.textContent = origin;
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  if (type === 'error') icon = '❌';

  toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

async function authFetch(url, options = {}) {
  return fetch(url, options);
}

// Cambiar de Pestaña con soporte para sub-secciones y scroll automático
function switchTab(tabId, targetSectionId = null) {
  currentTab = tabId;
  document.querySelectorAll('.nav-item').forEach(item => {
    item.classList.toggle('active', item.dataset.tab === tabId);
  });
  document.querySelectorAll('.dash-tab-content').forEach(content => {
    content.style.display = 'none';
  });

  const activeContent = document.getElementById(`tab-${tabId}`);
  if (activeContent) activeContent.style.display = 'block';

  // Sincronizar hash en la URL sin recargar
  if (window.location.hash !== `#${tabId}` && history.pushState) {
    history.pushState(null, null, `#${tabId}`);
  }

  // Título e indicador de contexto
  const titleEl = document.getElementById('page-title');
  const contextEl = document.getElementById('page-context-indicator');
  const hintEl = document.getElementById('page-hint-text');

  if (tabId === 'overview') {
    if (titleEl) titleEl.innerHTML = '<span>📊</span> Resumen del Sistema & Cockpit en Directo';
    if (contextEl) contextEl.textContent = 'En Vivo';
    if (hintEl) hintEl.textContent = 'Monitoreo general, KPIs y mandos de stream';
  }
  if (tabId === 'today') {
    if (titleEl) titleEl.innerHTML = '<span>🎉</span> Cumpleañeros de Hoy & Período de Gracia';
    if (contextEl) contextEl.textContent = 'Celebraciones';
    if (hintEl) hintEl.textContent = 'Festejos activos y próximas 2 semanas';
    loadTodayCelebrants();
  }
  if (tabId === 'birthdays') {
    if (titleEl) titleEl.innerHTML = '<span>👥</span> Registro Completo de Cumpleaños';
    if (contextEl) contextEl.textContent = 'Comunidad';
    if (hintEl) hintEl.textContent = 'Búsqueda, filtros, edición y exportación';
    loadBirthdays();
  }
  if (tabId === 'overlay-test') {
    if (titleEl) titleEl.innerHTML = '<span>🚀</span> Lanzador y Pruebas de Overlay';
    if (contextEl) contextEl.textContent = 'OBS Studio';
    if (hintEl) hintEl.textContent = 'Simulación de tarjetas, temas y sonido';
  }
  if (tabId === 'nightbot') {
    if (titleEl) titleEl.innerHTML = '<span>🤖</span> YocapiBot & Automatización de Twitch';
    if (contextEl) contextEl.textContent = 'Twitch IRC';
    if (hintEl) hintEl.textContent = '16 comandos, respuestas editables y banners';
    updateNightbotHost();
    if (typeof window._loadTwitchBotStatus === 'function') window._loadTwitchBotStatus();
  }
  if (tabId === 'logs') {
    if (titleEl) titleEl.innerHTML = '<span>📜</span> Historial de Alertas en Stream';
    if (contextEl) contextEl.textContent = 'Auditoría';
    if (hintEl) hintEl.textContent = 'Registro de eventos detonados en stream';
    loadLogs();
  }

  // Scroll suave hacia sección específica si se solicitó
  if (targetSectionId) {
    setTimeout(() => {
      const targetEl = document.getElementById(targetSectionId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        targetEl.classList.remove('highlight-pulse');
        void targetEl.offsetWidth; // forzar reflow
        targetEl.classList.add('highlight-pulse');
        setTimeout(() => targetEl.classList.remove('highlight-pulse'), 1800);
      }
    }, 120);
  }
}

let baseObsToken = '';

// La URL de OBS solo lleva el token — tamaño, posición y animación
// se configuran desde el Simulador Visual y se aplican via SSE en tiempo real.
function updateObsUrlDisplay() {
  if (!baseObsToken) return;
  const obsUrl = `${window.location.origin}/overlay?token=${encodeURIComponent(baseObsToken)}`;
  const input = document.getElementById('obs-url-display');
  if (input) input.value = obsUrl;
}

// Cargar Estadísticas y OBS URL
async function loadStats() {
  try {
    const res = await authFetch('/api/dashboard/stats');
    const data = await res.json();

    document.getElementById('stat-total').textContent = data.totalRegistered;
    document.getElementById('stat-today').textContent = data.todayCount;
    document.getElementById('stat-grace').textContent = data.graceCount;
    document.getElementById('stat-alerts').textContent = data.totalAlertsSent;

    // Estado OBS
    const obsDot = document.getElementById('obs-dot');
    const obsText = document.getElementById('obs-status-text');
    if (data.activeOverlayConnections > 0) {
      obsDot.style.background = '#10b981';
      obsDot.style.boxShadow = '0 0 8px #10b981';
      obsText.textContent = `OBS: Conectado (${data.activeOverlayConnections})`;
      obsText.style.color = '#10b981';
    } else {
      obsDot.style.background = '#64748b';
      obsDot.style.boxShadow = 'none';
      obsText.textContent = 'OBS: Desconectado';
      obsText.style.color = '#94a3b8';
    }

    // URL OBS (solo token, sin parámetros de posición/escala)
    baseObsToken = data.overlayToken;
    updateObsUrlDisplay();

    // Estado de felicitaciones y alertas del cumpleañero
    loadFelicitationStatus();
    loadBirthdayAlertsStatus();
    loadPinataStatus();
  } catch (err) {
    console.error('Error cargando estadísticas:', err);
  }
}

// Cargar y gestionar estado de la piñata de capibara
async function loadPinataStatus() {
  try {
    const res = await authFetch('/api/dashboard/pinata/status');
    const data = await res.json();
    updatePinataUI(data);
  } catch (err) {
    console.error('Error cargando estado de piñata:', err);
  }
}

function updatePinataUI(status) {
  const badge = document.getElementById('pinata-status-badge');
  const btnStart = document.getElementById('btn-start-pinata');
  if (!badge) return;

  if (status && status.active) {
    badge.textContent = `🟢 Activa (${status.currentHp}/${status.maxHp} HP - ${status.remainingSec}s)`;
    badge.style.background = 'rgba(16, 185, 129, 0.2)';
    badge.style.color = '#34d399';
    badge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
    if (btnStart) btnStart.textContent = '🔄 Reiniciar Piñata';
  } else {
    badge.textContent = '⚪ Inactiva';
    badge.style.background = 'rgba(148, 163, 184, 0.2)';
    badge.style.color = '#94a3b8';
    badge.style.borderColor = 'rgba(148, 163, 184, 0.4)';
    if (btnStart) btnStart.textContent = '🪅 Iniciar Piñata';
  }
}

// Cargar y gestionar estado de alertas del cumpleañero (!hoyesmicumple)
async function loadBirthdayAlertsStatus() {
  try {
    const res = await authFetch('/api/dashboard/birthday-alerts-status');
    const data = await res.json();
    updateBirthdayAlertsUI(data.enabled);
  } catch (err) {
    console.error('Error cargando estado de alertas de cumpleaños:', err);
  }
}

function updateBirthdayAlertsUI(enabled) {
  const badge = document.getElementById('bday-alerts-status-badge');
  const btn = document.getElementById('btn-toggle-bday-alerts');
  const btnRec = document.getElementById('btn-quick-rec-mode');
  if (!badge || !btn) return;

  if (enabled) {
    badge.textContent = '🟢 Permitidas';
    badge.style.background = 'rgba(16, 185, 129, 0.2)';
    badge.style.color = '#34d399';
    badge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
    btn.textContent = '🔒 Bloquear Alertas';
    btn.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
    btn.style.boxShadow = '0 4px 15px rgba(239, 68, 68, 0.3)';
    if (btnRec) {
      btnRec.textContent = '🎬 Modo Grabación';
      btnRec.style.borderColor = 'rgba(239, 68, 68, 0.5)';
      btnRec.style.color = '#fca5a5';
    }
  } else {
    badge.textContent = '🔒 Bloqueadas';
    badge.style.background = 'rgba(239, 68, 68, 0.2)';
    badge.style.color = '#f87171';
    badge.style.borderColor = 'rgba(239, 68, 68, 0.4)';
    btn.textContent = '👑 Permitir Alertas';
    btn.style.background = 'linear-gradient(135deg, var(--c-purple), var(--c-pink))';
    btn.style.boxShadow = '0 4px 15px rgba(145, 70, 255, 0.3)';
    if (btnRec) {
      btnRec.textContent = '🟢 Terminar Grabación';
      btnRec.style.borderColor = 'rgba(16, 185, 129, 0.5)';
      btnRec.style.color = '#34d399';
    }
  }
}

// Cargar y gestionar estado de felicitaciones en directo
async function loadFelicitationStatus() {
  try {
    const res = await authFetch('/api/dashboard/felicitations-status');
    const data = await res.json();
    updateFelicitationUI(data.enabled);
  } catch (err) {
    console.error('Error cargando estado de felicitaciones:', err);
  }
}

function updateFelicitationUI(enabled) {
  const badge = document.getElementById('felic-status-badge');
  const btn = document.getElementById('btn-toggle-felic');
  if (!badge || !btn) return;

  if (enabled) {
    badge.textContent = '🟢 Activas';
    badge.style.background = 'rgba(16, 185, 129, 0.2)';
    badge.style.color = '#10b981';
    badge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
    btn.textContent = '🛑 Desactivar Felicitaciones';
    btn.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
    btn.style.boxShadow = '0 4px 15px rgba(239, 68, 68, 0.3)';
  } else {
    badge.textContent = '🔴 Desactivadas';
    badge.style.background = 'rgba(239, 68, 68, 0.2)';
    badge.style.color = '#f87171';
    badge.style.borderColor = 'rgba(239, 68, 68, 0.4)';
    btn.textContent = '🎊 Activar Felicitaciones';
    btn.style.background = 'linear-gradient(135deg, var(--c-purple), var(--c-pink))';
    btn.style.boxShadow = '0 4px 15px rgba(145, 70, 255, 0.3)';
  }
}

// Cargar Cumpleañeros de Hoy & Próximos
async function loadTodayCelebrants() {
  const container = document.getElementById('today-celebrants-list');
  const upContainer = document.getElementById('upcoming-celebrants-list');
  if (container) container.innerHTML = '<p style="color:#94a3b8; padding: 12px 0;">Cargando cumpleañeros...</p>';
  if (upContainer) upContainer.innerHTML = '<p style="color:#94a3b8; padding: 12px 0;">Cargando próximos cumpleaños...</p>';

  // 1. Celebrantes Activos (Hoy y Período de Gracia)
  try {
    const res = await authFetch('/api/dashboard/today');
    const list = await res.json();

    if (!list || list.length === 0) {
      if (container) {
        container.innerHTML = `
          <div class="glass-card" style="text-align:center; padding: 32px 20px;">
            <div style="font-size:2rem; margin-bottom:8px;">☕</div>
            <h4 style="font-size:1.1rem; font-weight:700;">No hay cumpleaños para hoy</h4>
            <p style="color:#94a3b8; font-size:0.85rem; margin-top:4px;">Ningún seguidor cumple años hoy ni está dentro del período de gracia de 14 días.</p>
          </div>
        `;
      }
    } else {
      if (container) {
        container.innerHTML = '';
        list.forEach(c => {
          const card = document.createElement('div');
          card.className = 'today-item-card';

          const tagText = c.status.isToday ? '🎂 ¡CUMPLEAÑOS HOY!' : `🎈 Período de Gracia (${c.status.daysRemainingInGrace} días rest.)`;
          const tagColor = c.status.isToday ? 'var(--c-pink)' : 'var(--c-gold)';

          const currentCelebrationYear = c.status?.celebrationYear || new Date().getFullYear();
          const hasCelebrated = c.alreadyCelebrated !== undefined
            ? !!c.alreadyCelebrated
            : ((parseInt(c.last_celebrated_year, 10) || 0) >= currentCelebrationYear);
          const celebBadge = hasCelebrated
            ? '<span class="today-status-badge" style="color:#f87171; background:rgba(239,68,68,0.18); border-color:rgba(239,68,68,0.35);">✅ Ya festejó</span>'
            : '<span class="today-status-badge" style="color:#34d399; background:rgba(16,185,129,0.18); border-color:rgba(16,185,129,0.35);">⏳ Listo</span>';

          const celebActionButton = hasCelebrated
            ? `<button class="btn-copy btn-quick-reset-celebration" data-username="${c.username}" style="padding:7px 10px; font-size:0.78rem; background:rgba(239,68,68,0.15); border-color:rgba(239,68,68,0.35); color:#fca5a5; font-weight:700;" title="Permite que este usuario pueda volver a lanzar su alerta con !cumplehoy o desde la web">
                🔄 Relanzar
              </button>`
            : `<button class="btn-copy btn-quick-mark-celebrated" data-username="${c.username}" style="padding:7px 10px; font-size:0.78rem; background:rgba(16,185,129,0.2); border-color:rgba(16,185,129,0.5); color:#34d399; font-weight:700;" title="Marcar como ya celebrado este año (silencia recordatorios del bot)">
                ✅ Ya celebró
              </button>`;

          card.innerHTML = `
            <div class="today-card-header">
              <img src="${c.profile_image || '/img/yocapi.png'}" onerror="this.src='/img/yocapi.png'" alt="${c.display_name}" class="today-avatar">
              <div class="today-info">
                <div class="today-name-row">
                  <span class="today-display-name">${c.display_name}</span>
                  <span class="today-username-sub">@${c.username}</span>
                </div>
                <div class="today-badges-row">
                  <span class="today-status-badge" style="color:${tagColor}; background:${c.status.isToday ? 'rgba(244,63,94,0.15)' : 'rgba(245,158,11,0.15)'}; border-color:${c.status.isToday ? 'rgba(244,63,94,0.35)' : 'rgba(245,158,11,0.35)'};">
                    ${tagText}
                  </span>
                  ${celebBadge}
                </div>
              </div>
            </div>

            <div class="today-card-body">
              <div class="today-phrase">
                ${c.custom_message ? `💬 "${c.custom_message}"` : '<span style="color:#64748b; font-style:italic;">Sin mensaje personalizado</span>'}
              </div>
            </div>

            <div class="today-card-actions">
              <div class="today-sound-row">
                <select class="today-sound-select">
                  <option value="HBSilbato.mp3" ${c.selected_sound === 'HBSilbato.mp3' ? 'selected' : ''}>🎺 Silbato Festivo</option>
                  <option value="HBVoz.mp3" ${c.selected_sound === 'HBVoz.mp3' ? 'selected' : ''}>🎤 Felicitación de Voz</option>
                  <option value="MBMusica.mp3" ${c.selected_sound === 'MBMusica.mp3' ? 'selected' : ''}>🎵 Música de Fiesta</option>
                </select>
              </div>
              <div class="today-btn-group">
                <button class="btn-alert-direct" data-username="${c.username}" data-user="${c.display_name}" data-avatar="${c.profile_image}" data-sound="${c.selected_sound}" data-msg="${c.custom_message || ''}">
                  🎉 Lanzar OBS
                </button>
                ${celebActionButton}
              </div>
            </div>
          `;

          const soundSel = card.querySelector('.today-sound-select');

          card.querySelector('.btn-alert-direct').addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            const selectedSound = soundSel.value;
            btn.disabled = true;
            btn.textContent = 'Enviando...';

            try {
              const postRes = await authFetch('/api/dashboard/trigger-alert', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  username: btn.dataset.username || c.username,
                  user: btn.dataset.user,
                  avatar: btn.dataset.avatar,
                  sound: selectedSound,
                  message: btn.dataset.msg,
                  markCelebrated: true
                })
              });
              const resData = await postRes.json();
              if (resData.success) {
                showToast(`¡Alerta de ${btn.dataset.user} enviada a OBS!`, 'success');
                loadToday();
                loadBirthdays();
              } else {
                showToast(resData.error || 'Error al enviar', 'error');
              }
            } catch {
              showToast('Error conectando con el servidor', 'error');
            } finally {
              btn.disabled = false;
              btn.innerHTML = '🎉 Lanzar a OBS';
            }
          });

          card.querySelector('.btn-quick-mark-celebrated')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'Marcando...';
            try {
              const rRes = await authFetch(`/api/dashboard/users/${c.username}/mark-celebrated`, { method: 'POST' });
              const rData = await rRes.json();
              if (rData.success) {
                showToast(rData.message, 'success');
                loadToday();
                loadBirthdays();
              } else {
                showToast(rData.error || 'Error al marcar como celebrado', 'error');
              }
            } catch {
              showToast('Error de conexión', 'error');
            } finally {
              btn.disabled = false;
              btn.textContent = '✅ Ya celebró';
            }
          });

          card.querySelector('.btn-quick-reset-celebration')?.addEventListener('click', async (e) => {
            const btn = e.currentTarget;
            btn.disabled = true;
            btn.textContent = 'Reseteando...';
            try {
              const rRes = await authFetch(`/api/dashboard/users/${c.username}/reset-celebration`, { method: 'POST' });
              const rData = await rRes.json();
              if (rData.success) {
                showToast(rData.message, 'success');
                loadToday();
                loadBirthdays();
              } else {
                showToast(rData.error || 'Error al resetear', 'error');
              }
            } catch {
              showToast('Error de conexión', 'error');
            } finally {
              btn.disabled = false;
              btn.textContent = '🔄 Permitir Relanzar';
            }
          });

          container.appendChild(card);
        });
      }
    }
  } catch (err) {
    if (container) container.innerHTML = '<p style="color:var(--c-pink);">Error al obtener celebrantes.</p>';
  }

  // 2. Próximos Celebrantes (siguientes 14 días) — Carga SIEMPRE
  if (upContainer) {
    try {
      const pubRes = await fetch('/api/birthday/public-today');
      const pubData = await pubRes.json();
      if (!pubData.upcoming || pubData.upcoming.length === 0) {
        upContainer.innerHTML = `
          <div class="glass-card" style="text-align:center; padding: 24px;">
            <p style="color:#94a3b8; font-size:0.85rem; margin: 0;">🎈 No hay cumpleaños registrados en los próximos 14 días.</p>
          </div>
        `;
      } else {
        upContainer.innerHTML = '';
        const monthShortNames = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
        pubData.upcoming.forEach(u => {
          const card = document.createElement('div');
          card.className = 'today-item-card';
          const daysBadge = u.daysUntil === 1 ? '¡Mañana!' : `En ${u.daysUntil} días`;
          card.innerHTML = `
            <div class="today-card-header">
              <img src="${u.profile_image || '/img/yocapi.png'}" onerror="this.src='/img/yocapi.png'" alt="${u.display_name}" class="today-avatar">
              <div class="today-info">
                <div class="today-name-row">
                  <span class="today-display-name">${u.display_name}</span>
                  <span class="today-username-sub">@${u.username}</span>
                </div>
                <div class="today-badges-row">
                  <span class="today-status-badge" style="background:rgba(168, 85, 247, 0.2); color:#c084fc; border-color:rgba(168, 85, 247, 0.45);">
                    ${daysBadge} (${u.birth_day} de ${monthShortNames[u.birth_month]})
                  </span>
                </div>
              </div>
            </div>
            <div class="today-card-body">
              <div class="today-phrase" style="color:#94a3b8; font-size:0.8rem;">
                📅 Fecha: <strong>${u.birth_day} de ${MONTH_NAMES[u.birth_month]}</strong> &bull; Sonido: <strong>${u.selected_sound || 'HBSilbato.mp3'}</strong>
              </div>
            </div>
            <div class="today-card-actions">
              <div class="today-btn-group">
                <button type="button" class="btn-copy btn-launch-upcoming" style="width:100%; background:rgba(145,70,255,0.2); border-color:rgba(145,70,255,0.4); color:#bf94ff; font-size:0.82rem; padding:8px 14px; font-weight:700; display:inline-flex; align-items:center; justify-content:center; gap:6px;">
                  <span>🚀 Lanzar a OBS por adelantado</span>
                </button>
              </div>
            </div>
          `;

          card.querySelector('.btn-launch-upcoming')?.addEventListener('click', () => {
            showLaunchAlertModal(u.username, u.display_name, u.profile_image, `¡Festejando por adelantado con @${u.display_name}! 🎂🎉`, u.selected_sound || 'HBSilbato.mp3');
          });

          upContainer.appendChild(card);
        });
      }
    } catch {
      upContainer.innerHTML = '<p style="color:#94a3b8;">No se pudieron cargar próximos cumpleaños.</p>';
    }
  }
}

// Cargar Base de Datos de Cumpleaños
async function loadBirthdays() {
  const tbody = document.getElementById('bday-table-body');
  const search = document.getElementById('filter-search').value;
  const month = document.getElementById('filter-month').value;

  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:24px;">Cargando registros...</td></tr>';

  try {
    const query = new URLSearchParams();
    if (search) query.set('search', search);
    if (month) query.set('month', month);

    const res = await authFetch(`/api/dashboard/birthdays?${query.toString()}`);
    const list = await res.json();

    if (!list || list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:24px;">No se encontraron registros.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    list.forEach(b => {
      const tr = document.createElement('tr');
      const regDate = b.registered_at ? new Date(b.registered_at).toLocaleDateString() : '-';
      const isLocked = b.birthday_unlocked !== true && b.birth_month && b.birth_day;
      const hasCelebrated = b.alreadyCelebrated !== undefined
        ? !!b.alreadyCelebrated
        : ((parseInt(b.last_celebrated_year, 10) || 0) >= (new Date().getFullYear()));

      const celebActionBtn = hasCelebrated
        ? `<button class="btn-act btn-act-reset" title="Permitir volver a lanzar alerta este año (resetea celebración)" data-reset-celebration="${b.username}">
            🔄 Relanzar
          </button>`
        : `<button class="btn-act btn-act-mark-done" title="Marcar como ya celebrado este año (silencia recordatorios del bot)" data-mark-celebrated="${b.username}">
            ✅ Ya celebró
          </button>`;

      tr.innerHTML = `
        <td class="col-user">
          <div class="user-cell">
            <div style="position:relative;display:inline-block;">
              <img src="${b.profile_image || '/img/yocapi.png'}" alt="${b.display_name}" class="user-avatar-sm" onerror="this.src='/img/yocapi.png'">
              <button type="button" class="btn-quick-refresh-avatar" data-username="${b.username}" title="Actualizar foto desde Twitch" style="position:absolute;bottom:-3px;right:-3px;background:#9146ff;border:none;border-radius:50%;width:18px;height:18px;color:#fff;font-size:10px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;box-shadow:0 2px 6px rgba(0,0,0,0.5);">🔄</button>
            </div>
            <div class="user-meta">
              <strong>${b.display_name}</strong>
              <small>@${b.username}</small>
            </div>
          </div>
        </td>
        <td class="col-bday">
          <strong>${b.birth_day} de ${MONTH_NAMES[b.birth_month]}</strong>
          ${isLocked ? '<span title="Fecha bloqueada por 1 año" class="lock-indicator locked">🔒</span>' : '<span title="Fecha libre para editar" class="lock-indicator unlocked">🔓</span>'}
        </td>
        <td class="col-msg" title="${b.custom_message || ''}">${b.custom_message || '—'}</td>
        <td class="col-sound"><span class="sound-badge">${b.selected_sound || 'HBSilbato.mp3'}</span></td>
        <td class="col-reg">${regDate}</td>
        <td class="col-actions">
          <div class="actions-group">
            <button class="btn-act btn-act-launch" title="Lanzar alerta en directo a OBS" data-launch-alert="${b.username}">
              🚀 Lanzar
            </button>
            ${celebActionBtn}
            <button class="btn-act ${isLocked ? 'btn-act-unlock' : 'btn-act-free'}" title="${isLocked ? 'Desbloquear fecha de este usuario' : 'Fecha ya desbloqueada'}" data-unlock="${b.username}">
              ${isLocked ? '🔓 Abrir' : '✅ Libre'}
            </button>
            <button class="btn-act btn-act-name" title="Modificar nombre y foto de perfil" data-change-name="${b.username}">
              ✏️ Nombre
            </button>
            <button class="btn-act btn-act-date" title="Modificar fecha de cumpleaños" data-change-date="${b.username}">
              📅 Fecha
            </button>
            <button class="btn-act btn-act-del btn-del" title="Eliminar registro" data-id="${b.username}">
              🗑️
            </button>
          </div>
        </td>
      `;

      // Refrescar Avatar individual desde Twitch
      tr.querySelector('.btn-quick-refresh-avatar')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = '⏳';
        try {
          const res = await authFetch(`/api/dashboard/users/${b.username}/refresh-avatar`, { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            showToast(data.message, 'success');
            loadBirthdays();
          } else {
            showToast(data.message || 'No se pudo actualizar foto', 'info');
          }
        } catch {
          showToast('Error conectando con el servidor', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = '🔄';
        }
      });

      // Resetear celebración (permitir relanzar)
      tr.querySelector('[data-reset-celebration]')?.addEventListener('click', async () => {
        try {
          const res = await authFetch(`/api/dashboard/users/${b.username}/reset-celebration`, { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            showToast(data.message, 'success');
            loadBirthdays();
            loadToday();
          } else {
            showToast(data.error || 'Error al resetear celebración', 'error');
          }
        } catch {
          showToast('Error de conexión', 'error');
        }
      });

      // Marcar celebración manualmente (silencia recordatorios del bot)
      tr.querySelector('[data-mark-celebrated]')?.addEventListener('click', async () => {
        try {
          const res = await authFetch(`/api/dashboard/users/${b.username}/mark-celebrated`, { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            showToast(data.message, 'success');
            loadBirthdays();
            loadToday();
          } else {
            showToast(data.error || 'Error al marcar como celebrado', 'error');
          }
        } catch {
          showToast('Error de conexión', 'error');
        }
      });

      // Desbloquear fecha
      tr.querySelector('[data-unlock]')?.addEventListener('click', async () => {
        try {
          const res = await authFetch(`/api/dashboard/users/${b.username}/unlock-date`, { method: 'POST' });
          const data = await res.json();
          if (data.success) {
            showToast(data.message, 'success');
            loadBirthdays();
          } else {
            showToast(data.error || 'Error al desbloquear', 'error');
          }
        } catch {
          showToast('Error de conexión', 'error');
        }
      });

      // Cambiar Fecha directamente
      tr.querySelector('[data-change-date]')?.addEventListener('click', () => {
        showChangeDateModal(b.username, b.display_name, b.birth_month, b.birth_day);
      });

      // Cambiar Nombre y Foto del seguidor
      tr.querySelector('[data-change-name]')?.addEventListener('click', () => {
        showChangeNameModal(b.username, b.display_name, b.profile_image);
      });

      // Lanzar alerta con selección de audio
      tr.querySelector('[data-launch-alert]')?.addEventListener('click', () => {
        showLaunchAlertModal(b.username, b.display_name, b.profile_image, b.custom_message, b.selected_sound);
      });

      // Eliminar seguidor
      tr.querySelector('.btn-act-del, .btn-del, [data-id]')?.addEventListener('click', async () => {
        if (!confirm(`¿Eliminar el registro de ${b.display_name}?`)) return;
        try {
          const delRes = await authFetch(`/api/dashboard/birthdays/${b.username}`, { method: 'DELETE' });
          if (delRes.ok) {
            showToast('Registro eliminado', 'success');
            loadBirthdays();
            loadStats();
          }
        } catch {
          showToast('Error eliminando registro', 'error');
        }
      });

      tbody.appendChild(tr);
    });

  } catch (err) {
    console.error('Error al cargar base de datos de cumpleaños:', err);
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--c-pink);padding:24px;">⚠️ Error al cargar datos: ${err.message || 'Revisa la conexión'}</td></tr>`;
  }
}

// Cargar Historial
async function loadLogs() {
  const tbody = document.getElementById('logs-table-body');
  tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:24px;">Cargando historial...</td></tr>';

  try {
    const res = await authFetch('/api/dashboard/logs');
    const logs = await res.json();

    if (!logs || logs.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:#94a3b8;padding:24px;">Aún no se han registrado alertas en stream.</td></tr>';
      return;
    }

    tbody.innerHTML = '';
    logs.forEach(l => {
      const tr = document.createElement('tr');
      const time = new Date(l.launched_at).toLocaleString();
      tr.innerHTML = `
        <td><strong>${l.display_name}</strong></td>
        <td><span style="font-size:0.75rem;background:rgba(255,255,255,0.06);padding:3px 8px;border-radius:6px;">${l.sound_file}</span></td>
        <td style="color:#cbd5e1;">${l.message || '-'}</td>
        <td style="color:#64748b;font-size:0.8rem;">${time}</td>
      `;
      tbody.appendChild(tr);
    });
  } catch {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--c-pink);padding:24px;">Error cargando logs.</td></tr>';
  }
}

// ─── Modales del Dashboard ───────────────────────────────────────────────────

function createDashboardModal(html) {
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:1000;backdrop-filter:blur(4px);';
  const box = document.createElement('div');
  box.style.cssText = 'background:#1a1035;border:1px solid rgba(145,70,255,0.3);border-radius:20px;padding:32px;max-width:420px;width:90%;box-shadow:0 20px 60px rgba(0,0,0,0.6);';
  box.innerHTML = html;
  backdrop.appendChild(box);
  document.body.appendChild(backdrop);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.remove(); });
  return { backdrop, box };
}

const MONTH_NAMES_ES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

function showChangeDateModal(username, displayName, currentMonth, currentDay) {
  const { backdrop, box } = createDashboardModal(`
    <h3 style="font-size:1.2rem;font-weight:800;margin-bottom:8px;">📅 Cambiar Fecha de @${displayName}</h3>
    <p style="color:#94a3b8;font-size:0.85rem;margin-bottom:20px;">La nueva fecha quedará fijada por 1 año nuevamente.</p>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px;">
      <div>
        <label style="display:block;font-size:0.75rem;color:#94a3b8;margin-bottom:6px;">MES</label>
        <select id="modal-change-month" style="width:100%;background:#120e1e;border:1px solid rgba(145,70,255,0.3);color:#e2e8f0;border-radius:10px;padding:10px 12px;font-size:0.9rem;">
          ${MONTH_NAMES_ES.slice(1).map((m, i) => `<option value="${i + 1}" ${(i + 1) === currentMonth ? 'selected' : ''}>${m}</option>`).join('')}
        </select>
      </div>
      <div>
        <label style="display:block;font-size:0.75rem;color:#94a3b8;margin-bottom:6px;">DÍA</label>
        <input type="number" id="modal-change-day" min="1" max="31" value="${currentDay}" style="width:100%;background:#120e1e;border:1px solid rgba(145,70,255,0.3);color:#e2e8f0;border-radius:10px;padding:10px 12px;font-size:0.9rem;box-sizing:border-box;">
      </div>
    </div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:4px;margin-bottom:16px;cursor:pointer;font-size:0.83rem;color:#cbd5e1;">
      <input type="checkbox" id="modal-change-reset-celebration" checked style="accent-color:#9146ff;width:16px;height:16px;">
      <span>Permitir volver a lanzar alerta este año (Resetear celebración previa)</span>
    </label>
    <div style="display:flex;gap:10px;">
      <button id="modal-change-cancel" style="flex:1;padding:12px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#94a3b8;border-radius:12px;cursor:pointer;font-weight:600;">Cancelar</button>
      <button id="modal-change-confirm" style="flex:2;padding:12px;background:linear-gradient(135deg,#9146ff,#7c3aed);border:none;color:white;border-radius:12px;cursor:pointer;font-weight:700;">✅ Guardar Fecha</button>
    </div>
  `);

  box.querySelector('#modal-change-cancel').onclick = () => backdrop.remove();
  box.querySelector('#modal-change-confirm').onclick = async () => {
    const m = parseInt(box.querySelector('#modal-change-month').value, 10);
    const d = parseInt(box.querySelector('#modal-change-day').value, 10);
    const resetCelebration = box.querySelector('#modal-change-reset-celebration')?.checked ?? true;
    if (isNaN(m) || isNaN(d) || d < 1 || d > 31) {
      showToast('Mes o día inválido', 'error');
      return;
    }
    try {
      const res = await authFetch(`/api/dashboard/users/${username}/change-date`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ birth_month: m, birth_day: d, reset_celebration: resetCelebration })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        backdrop.remove();
        loadBirthdays();
        loadToday();
      } else {
        showToast(data.error || 'Error al cambiar fecha', 'error');
      }
    } catch {
      showToast('Error de conexión', 'error');
    }
  };
}

function showChangeNameModal(username, currentDisplayName, currentAvatar) {
  let pendingAvatar = currentAvatar || '/img/yocapi.png';

  const { backdrop, box } = createDashboardModal(`
    <h3 style="font-size:1.2rem;font-weight:800;margin-bottom:8px;display:flex;align-items:center;gap:8px;">
      <span>✏️</span> <span>Editar Usuario y Foto: @${username}</span>
    </h3>
    <p style="color:#94a3b8;font-size:0.85rem;margin-bottom:18px;">
      Corrige faltas de ortografía en el Nick de Twitch, ajusta su nombre visible o actualiza su foto de perfil.
    </p>

    <!-- Vista previa de Foto / Avatar -->
    <div style="display:flex;align-items:center;gap:16px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:12px;padding:12px 16px;margin-bottom:16px;">
      <img id="modal-edit-avatar-preview" src="${pendingAvatar}" onerror="this.src='/img/yocapi.png'" style="width:56px;height:56px;border-radius:50%;object-fit:cover;border:2px solid #9146ff;box-shadow:0 0 12px rgba(145,70,255,0.4);">
      <div style="flex:1;">
        <div style="font-size:0.8rem;font-weight:700;color:#e2e8f0;margin-bottom:4px;">Foto de Perfil</div>
        <div style="font-size:0.75rem;color:#94a3b8;margin-bottom:8px;" id="modal-edit-avatar-status">Sincronizada con Twitch</div>
        <button type="button" id="modal-btn-fetch-twitch-avatar" style="padding:6px 12px;font-size:0.75rem;font-weight:700;background:rgba(145,70,255,0.2);border:1px solid rgba(145,70,255,0.5);color:#c084fc;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:6px;">
          <span>🔄</span> <span>Obtener Foto de Twitch</span>
        </button>
      </div>
    </div>

    <!-- Campo: Nick de Twitch -->
    <div style="margin-bottom:14px;">
      <label style="display:flex;align-items:center;justify-content:space-between;font-size:0.75rem;color:#94a3b8;margin-bottom:6px;font-weight:700;">
        <span>NICK DE TWITCH (CUENTA)</span>
        <span style="font-size:0.7rem;color:#64748b;">(Modifícalo si el usuario escribió mal su nick)</span>
      </label>
      <input type="text" id="modal-change-username-input" maxlength="25" value="${username}" style="width:100%;background:#120e1e;border:1px solid rgba(145,70,255,0.4);color:#e2e8f0;border-radius:10px;padding:10px 14px;font-size:0.92rem;box-sizing:border-box;">
    </div>

    <!-- Campo: Nombre Visible -->
    <div style="margin-bottom:14px;">
      <label style="display:block;font-size:0.75rem;color:#94a3b8;margin-bottom:6px;font-weight:700;">NOMBRE PARA MOSTRAR EN STREAM</label>
      <input type="text" id="modal-change-name-input" maxlength="30" value="${currentDisplayName || username}" style="width:100%;background:#120e1e;border:1px solid rgba(145,70,255,0.4);color:#e2e8f0;border-radius:10px;padding:10px 14px;font-size:0.92rem;box-sizing:border-box;">
    </div>

    <!-- Campo: URL Personalizada (Opcional) -->
    <div style="margin-bottom:20px;">
      <label style="display:block;font-size:0.75rem;color:#94a3b8;margin-bottom:6px;font-weight:700;">URL DE FOTO PERSONALIZADA (OPCIONAL)</label>
      <input type="url" id="modal-change-avatar-input" placeholder="https://ejemplo.com/foto.jpg (o déjalo vacío para usar Twitch)" value="${pendingAvatar.startsWith('http') && !pendingAvatar.includes('static-cdn.jtvnw.net') ? pendingAvatar : ''}" style="width:100%;background:#120e1e;border:1px solid rgba(255,255,255,0.1);color:#e2e8f0;border-radius:10px;padding:9px 12px;font-size:0.82rem;box-sizing:border-box;">
    </div>

    <div style="display:flex;gap:10px;">
      <button id="modal-name-cancel" style="flex:1;padding:12px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#94a3b8;border-radius:12px;cursor:pointer;font-weight:600;">Cancelar</button>
      <button id="modal-name-confirm" style="flex:2;padding:12px;background:linear-gradient(135deg,#06b6d4,#9146ff);border:none;color:white;border-radius:12px;cursor:pointer;font-weight:700;">💾 Guardar Cambios</button>
    </div>
  `);

  const previewImg = box.querySelector('#modal-edit-avatar-preview');
  const avatarStatus = box.querySelector('#modal-edit-avatar-status');
  const usernameInput = box.querySelector('#modal-change-username-input');
  const nameInput = box.querySelector('#modal-change-name-input');
  const customAvatarInput = box.querySelector('#modal-change-avatar-input');
  const btnFetchAvatar = box.querySelector('#modal-btn-fetch-twitch-avatar');

  // Preview de URL personalizada
  customAvatarInput.addEventListener('input', () => {
    const val = customAvatarInput.value.trim();
    if (val && val.startsWith('http')) {
      previewImg.src = val;
      pendingAvatar = val;
      avatarStatus.textContent = 'Usando URL personalizada';
    }
  });

  // Botón para consultar foto de Twitch al instante
  btnFetchAvatar.addEventListener('click', async () => {
    const targetNick = (usernameInput.value || '').trim().replace(/^@/, '');
    if (!targetNick) {
      showToast('Escribe un Nick de Twitch primero', 'info');
      return;
    }
    btnFetchAvatar.disabled = true;
    btnFetchAvatar.innerHTML = '<span>⏳</span> <span>Buscando...</span>';
    avatarStatus.textContent = `Consultando Twitch para @${targetNick}...`;

    try {
      const res = await fetch(`/api/avatar/${encodeURIComponent(targetNick)}`);
      const data = await res.json();
      if (data.avatar && data.avatar.startsWith('http')) {
        previewImg.src = data.avatar;
        pendingAvatar = data.avatar;
        customAvatarInput.value = '';
        avatarStatus.textContent = '✅ Foto encontrada en Twitch';
        showToast('Foto de Twitch obtenida', 'success');
      } else {
        avatarStatus.textContent = '⚠️ Twitch no tiene foto personalizada para este nick';
        showToast('No se encontró foto personalizada en Twitch', 'info');
      }
    } catch {
      avatarStatus.textContent = '❌ Error de red';
    } finally {
      btnFetchAvatar.disabled = false;
      btnFetchAvatar.innerHTML = '<span>🔄</span> <span>Obtener Foto de Twitch</span>';
    }
  });

  box.querySelector('#modal-name-cancel').onclick = () => backdrop.remove();
  box.querySelector('#modal-name-confirm').onclick = async () => {
    const newUsername = usernameInput.value.trim().toLowerCase().replace(/[^a-z0-9_]/g, '');
    const newName = nameInput.value.trim();
    const customAvatar = customAvatarInput.value.trim();

    if (!newUsername || newUsername.length < 2) {
      showToast('El Nick de Twitch debe tener al menos 2 caracteres', 'error');
      return;
    }
    if (!newName || newName.length < 2) {
      showToast('El nombre visible debe tener al menos 2 caracteres', 'error');
      return;
    }

    const confirmBtn = box.querySelector('#modal-name-confirm');
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Guardando...';

    try {
      const res = await authFetch(`/api/dashboard/users/${username}/change-name`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          new_username: newUsername,
          display_name: newName,
          avatar_url: customAvatar || (pendingAvatar.startsWith('http') ? pendingAvatar : ''),
          refresh_avatar: true
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(data.message, 'success');
        backdrop.remove();
        loadBirthdays();
      } else {
        showToast(data.error || 'Error al guardar cambios', 'error');
        confirmBtn.disabled = false;
        confirmBtn.textContent = '💾 Guardar Cambios';
      }
    } catch {
      showToast('Error de conexión', 'error');
      confirmBtn.disabled = false;
      confirmBtn.textContent = '💾 Guardar Cambios';
    }
  };
}


function showLaunchAlertModal(username, displayName, avatar, message, defaultSound) {
  const { backdrop, box } = createDashboardModal(`
    <h3 style="font-size:1.2rem;font-weight:800;margin-bottom:8px;">🚀 Lanzar Alerta de @${displayName}</h3>
    <p style="color:#94a3b8;font-size:0.85rem;margin-bottom:20px;">Elige el audio con el que se lanzará la alerta en OBS.</p>
    <div style="margin-bottom:16px;">
      <label style="display:block;font-size:0.75rem;color:#94a3b8;margin-bottom:8px;">EFECTO DE SONIDO</label>
      <div id="modal-sound-options" style="display:flex;flex-direction:column;gap:8px;">
        <label style="display:flex;align-items:center;gap:10px;background:rgba(145,70,255,0.08);border:1px solid rgba(145,70,255,0.2);border-radius:10px;padding:12px;cursor:pointer;">
          <input type="radio" name="modal-launch-sound" value="HBSilbato.mp3" ${defaultSound === 'HBSilbato.mp3' ? 'checked' : ''}> <span>🎺 Silbato Festivo</span>
        </label>
        <label style="display:flex;align-items:center;gap:10px;background:rgba(145,70,255,0.08);border:1px solid rgba(145,70,255,0.2);border-radius:10px;padding:12px;cursor:pointer;">
          <input type="radio" name="modal-launch-sound" value="HBVoz.mp3" ${defaultSound === 'HBVoz.mp3' ? 'checked' : ''}> <span>🎤 Felicitación de Voz</span>
        </label>
        <label style="display:flex;align-items:center;gap:10px;background:rgba(145,70,255,0.08);border:1px solid rgba(145,70,255,0.2);border-radius:10px;padding:12px;cursor:pointer;">
          <input type="radio" name="modal-launch-sound" value="MBMusica.mp3" ${defaultSound === 'MBMusica.mp3' ? 'checked' : ''}> <span>🎵 Música de Fiesta</span>
        </label>
      </div>
    </div>
    <div style="display:flex;gap:10px;">
      <button id="modal-launch-cancel" style="flex:1;padding:12px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);color:#94a3b8;border-radius:12px;cursor:pointer;font-weight:600;">Cancelar</button>
      <button id="modal-launch-confirm" style="flex:2;padding:12px;background:linear-gradient(135deg,#f43f5e,#e11d48);border:none;color:white;border-radius:12px;cursor:pointer;font-weight:700;">🎉 Lanzar Ahora</button>
    </div>
  `);

  box.querySelector('#modal-launch-cancel').onclick = () => backdrop.remove();
  box.querySelector('#modal-launch-confirm').onclick = async () => {
    const soundRadio = box.querySelector('input[name="modal-launch-sound"]:checked');
    const sound = soundRadio ? soundRadio.value : 'HBSilbato.mp3';
    const btn = box.querySelector('#modal-launch-confirm');
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    try {
      const res = await authFetch('/api/dashboard/trigger-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username,
          user: displayName,
          avatar,
          sound,
          message: message || '¡Felicidades en tu día especial!',
          markCelebrated: true
        })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`¡Alerta de ${displayName} enviada a OBS!`, 'success');
        backdrop.remove();
        loadStats();
        loadBirthdays();
        loadToday();
      } else {
        showToast(data.error || 'Error al lanzar alerta', 'error');
        btn.disabled = false;
        btn.textContent = '🎉 Lanzar Ahora';
      }
    } catch {
      showToast('Error de conexión', 'error');
      btn.disabled = false;
      btn.textContent = '🎉 Lanzar Ahora';
    }
  };
}

document.addEventListener('DOMContentLoaded', () => {
  // Manejo de tabs principales
  document.querySelectorAll('.nav-item[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Soporte para items de mega-dropdowns con data-target-tab y data-target-sec
  document.querySelectorAll('.nav-dropdown-item[data-target-tab]').forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const tab = item.dataset.targetTab;
      const sec = item.dataset.targetSec;
      switchTab(tab, sec);
      if (document.activeElement) document.activeElement.blur();
    });
  });

  // Atajos directos de dropdown
  const ddCsv = document.getElementById('dd-action-export-csv');
  if (ddCsv) {
    ddCsv.addEventListener('click', () => {
      switchTab('birthdays');
      const btnExport = document.getElementById('btn-export-csv');
      if (btnExport) btnExport.click();
    });
  }

  const ddRefreshLogs = document.getElementById('dd-action-refresh-logs');
  if (ddRefreshLogs) {
    ddRefreshLogs.addEventListener('click', () => {
      switchTab('logs');
      loadLogs();
      showToast('Historial actualizado', 'info');
    });
  }

  // Soporte para Hash URL routing (ej: #today, #birthdays, #nightbot, etc.)
  function handleUrlHash() {
    const hash = (window.location.hash || '').replace('#', '').trim();
    const validTabs = ['overview', 'today', 'birthdays', 'overlay-test', 'nightbot', 'logs'];
    if (hash && validTabs.includes(hash)) {
      switchTab(hash);
    }
  }
  handleUrlHash();
  window.addEventListener('hashchange', handleUrlHash);

  // Copiar URL de OBS
  document.getElementById('btn-copy-obs').addEventListener('click', () => {
    const urlInput = document.getElementById('obs-url-display');
    urlInput.select();
    navigator.clipboard.writeText(urlInput.value).then(() => {
      showToast('¡URL de OBS copiada al portapapeles!', 'success');
    }).catch(() => {
      showToast('Selecciona y copia la URL manualmente', 'info');
    });
  });

  // Copiar CSS Anti-Render para OBS
  const btnCopyAntiRender = document.getElementById('btn-copy-anti-render-css');
  if (btnCopyAntiRender) {
    btnCopyAntiRender.addEventListener('click', () => {
      const code = document.getElementById('obs-anti-render-css')?.textContent || '';
      navigator.clipboard.writeText(code).then(() => {
        showToast('🛡️ ¡CSS Anti-Render copiado! Pégalo en OBS > CSS Personalizado', 'success');
      }).catch(() => {
        showToast('Selecciona y copia el CSS manualmente', 'info');
      });
    });
  }

  // Copiar URL de Ping (/ping) para cron-job / UptimeRobot
  const btnCopyPing = document.getElementById('btn-copy-ping-url');
  if (btnCopyPing) {
    btnCopyPing.addEventListener('click', () => {
      const pingUrl = `${window.location.origin}/ping`;
      navigator.clipboard.writeText(pingUrl).then(() => {
        showToast(`⏰ URL copiada: ${pingUrl} (Pégala en cron-job.org o UptimeRobot)`, 'success');
      }).catch(() => {
        showToast(`URL de Ping: ${window.location.origin}/ping`, 'info');
      });
    });
  }

  // Botón directo para lanzar alerta de prueba a OBS
  const btnTestObsDirect = document.getElementById('btn-test-obs-direct');
  if (btnTestObsDirect) {
    btnTestObsDirect.addEventListener('click', async () => {
      btnTestObsDirect.disabled = true;
      btnTestObsDirect.innerHTML = '<span>📡</span><span>Enviando...</span>';
      try {
        const res = await authFetch('/api/dashboard/trigger-alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            isTest: true,
            user: 'capiluisxavihdx',
            message: '¡Prueba en vivo de la tarjeta en OBS! 🎂✨',
            sound: 'HBSilbato.mp3'
          })
        });
        const data = await res.json();
        if (data.success) {
          if (data.activeOverlayConnections > 0) {
            showToast(`🎉 ¡Alerta de prueba lanzada a OBS! (${data.activeOverlayConnections} conectado)`, 'success');
          } else {
            showToast('⚠️ Prueba enviada, pero no hay ninguna fuente de OBS abierta en este momento', 'warning');
          }
        } else {
          showToast(data.error || 'Error al lanzar prueba', 'error');
        }
      } catch (err) {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnTestObsDirect.disabled = false;
        btnTestObsDirect.innerHTML = '<span>🚀</span><span>Probar en OBS</span>';
      }
    });
  }

  // Botón refrescar
  document.getElementById('btn-refresh').addEventListener('click', () => {
    loadStats();
    if (currentTab === 'today') loadTodayCelebrants();
    if (currentTab === 'birthdays') loadBirthdays();
    if (currentTab === 'logs') loadLogs();
    showToast('Datos actualizados', 'info');
  });

  // Filtros de tabla
  document.getElementById('filter-search').addEventListener('input', () => loadBirthdays());
  document.getElementById('filter-month').addEventListener('change', () => loadBirthdays());

  // Formulario de prueba
  document.getElementById('test-alert-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const user = document.getElementById('test-user').value;
    const message = document.getElementById('test-message').value;
    const sound = document.getElementById('test-sound').value;
    const theme = document.getElementById('test-theme').value;

    try {
      const res = await authFetch('/api/dashboard/trigger-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ user, message, sound, theme })
      });
      const data = await res.json();
      if (data.success) {
        showToast('¡Alerta de prueba enviada a OBS!', 'success');
        loadStats();
      } else {
        showToast(data.error || 'Error al enviar alerta', 'error');
      }
    } catch {
      showToast('Error conectando con el servidor', 'error');
    }
  });

  // Toggle Felicitaciones en Directo
  const btnToggleFelic = document.getElementById('btn-toggle-felic');
  if (btnToggleFelic) {
    btnToggleFelic.addEventListener('click', async () => {
      btnToggleFelic.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/felicitations-toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        if (data.success) {
          updateFelicitationUI(data.enabled);
          showToast(data.message, data.enabled ? 'success' : 'info');
        } else {
          showToast('Error al cambiar estado de felicitaciones', 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnToggleFelic.disabled = false;
      }
    });
  }

  // Toggle Alertas del Cumpleañero (!hoyesmicumple)
  const btnToggleBdayAlerts = document.getElementById('btn-toggle-bday-alerts');
  if (btnToggleBdayAlerts) {
    btnToggleBdayAlerts.addEventListener('click', async () => {
      btnToggleBdayAlerts.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/birthday-alerts-toggle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json();
        if (data.success) {
          updateBirthdayAlertsUI(data.enabled);
          showToast(data.message, data.enabled ? 'success' : 'warning');
        } else {
          showToast('Error al cambiar estado de alertas', 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnToggleBdayAlerts.disabled = false;
      }
    });
  }

  // Botón Rápido Modo Grabación (Cero Interrupciones para Videos)
  const btnQuickRec = document.getElementById('btn-quick-rec-mode');
  if (btnQuickRec) {
    btnQuickRec.addEventListener('click', async () => {
      btnQuickRec.disabled = true;
      try {
        const resAlerts = await authFetch('/api/dashboard/birthday-alerts-status');
        const dataAlerts = await resAlerts.json();
        const targetAlerts = !dataAlerts.enabled;

        const [r1, r2] = await Promise.all([
          authFetch('/api/dashboard/birthday-alerts-toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: targetAlerts })
          }),
          authFetch('/api/dashboard/felicitations-toggle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: targetAlerts })
          })
        ]);

        const d1 = await r1.json();
        const d2 = await r2.json();

        updateBirthdayAlertsUI(d1.enabled);
        updateFelicitationUI(d2.enabled);

        if (!targetAlerts) {
          showToast('🎬 Modo Grabación ACTIVADO: Alertas y felicitaciones bloqueadas para video sin interrupciones.', 'warning');
        } else {
          showToast('🎉 Modo Grabación FINALIZADO: Alertas y felicitaciones reactivadas para el stream.', 'success');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnQuickRec.disabled = false;
      }
    });
  }

  // ─── Minijuego Piñata Comunitaria de Capibara ──────────────────────────────
  const btnStartPinata = document.getElementById('btn-start-pinata');
  const btnStopPinata = document.getElementById('btn-stop-pinata');
  const btnTestHitPinata = document.getElementById('btn-test-hit-pinata');
  const inputPinataTarget = document.getElementById('dash-pinata-target');
  const selectPinataHp = document.getElementById('dash-pinata-hp');

  if (btnStartPinata) {
    btnStartPinata.addEventListener('click', async () => {
      btnStartPinata.disabled = true;
      try {
        const target = (inputPinataTarget?.value || '').trim() || 'la Comunidad';
        const hp = parseInt(selectPinataHp?.value, 10) || 35;
        const res = await authFetch('/api/dashboard/pinata/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            targetUser: target,
            maxHp: hp,
            durationSec: 35
          })
        });
        const data = await res.json();
        if (data.success) {
          updatePinataUI(data.status);
          showToast(`🪅 ¡Piñata de Capibara iniciada en directo para @${target} (${hp} HP)!`, 'success');
        } else {
          showToast(data.error || 'Error iniciando piñata', 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnStartPinata.disabled = false;
      }
    });
  }

  if (btnStopPinata) {
    btnStopPinata.addEventListener('click', async () => {
      btnStopPinata.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/pinata/stop', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          updatePinataUI({ active: false });
          showToast('🛑 Piñata de Capibara detenida y retirada de OBS.', 'warning');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnStopPinata.disabled = false;
      }
    });
  }

  if (btnTestHitPinata) {
    btnTestHitPinata.addEventListener('click', async () => {
      try {
        const res = await authFetch('/api/dashboard/pinata/hit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ user: 'Yocapi (Streamer)' })
        });
        const data = await res.json();
        if (data.success) {
          if (data.broken) {
            showToast('💥 ¡Golpe asestado! ¡La piñata se rompió!', 'success');
          } else {
            showToast(`🏏 ¡Golpe asestado! Le quedan ${data.currentHp} HP`, 'info');
          }
          loadPinataStatus();
        } else {
          if (data.reason === 'no_active') {
            showToast('⚠️ No hay ninguna piñata activa. Presiona "Iniciar Piñata" primero.', 'warning');
          } else {
            showToast('Espera un instante antes de volver a batear.', 'info');
          }
        }
      } catch {
        showToast('Error de conexión', 'error');
      }
    });
  }

  // ─── Botón de Pánico: Detener Alerta de Emergencia en OBS ────────────────
  const btnPanic = document.getElementById('btn-panic-stop');
  if (btnPanic) {
    btnPanic.addEventListener('click', async () => {
      btnPanic.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/stop-alert', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          showToast('🛑 Alerta detenida y silenciada en OBS de emergencia', 'success');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnPanic.disabled = false;
      }
    });
  }

  // ─── Pausar / Reanudar Alertas Entrantes (Modo Partida) ────────────────────
  const btnPause = document.getElementById('btn-pause-alerts');
  const pauseLabel = document.getElementById('pause-alerts-label');

  function updatePauseUI(isPaused) {
    if (!btnPause || !pauseLabel) return;
    const iconSpan = btnPause.querySelector('span:first-child');
    if (isPaused) {
      if (iconSpan) iconSpan.textContent = '▶️';
      pauseLabel.textContent = 'Reanudar';
      btnPause.style.background = 'rgba(239, 68, 68, 0.25)';
      btnPause.style.borderColor = 'rgba(239, 68, 68, 0.6)';
      btnPause.style.color = '#fca5a5';
      btnPause.title = 'Reanudar la aparición de alertas en directo';
    } else {
      if (iconSpan) iconSpan.textContent = '⏸️';
      pauseLabel.textContent = 'Pausar';
      btnPause.style.background = 'rgba(245, 158, 11, 0.15)';
      btnPause.style.borderColor = 'rgba(245, 158, 11, 0.4)';
      btnPause.style.color = '#fcd34d';
      btnPause.title = 'Pausar la aparición de alertas en stream (se guardarán en cola)';
    }
  }

  async function loadPausedQueue() {
    try {
      const res = await authFetch('/api/dashboard/paused-queue');
      const data = await res.json();
      updatePauseUI(data.alerts_paused);
      const banner = document.getElementById('paused-queue-banner');
      const countEl = document.getElementById('paused-queue-count');
      const itemsEl = document.getElementById('paused-queue-items');
      if (!banner) return;

      if (data.queue && data.queue.length > 0) {
        banner.style.display = 'block';
        if (countEl) countEl.textContent = data.queue.length;
        if (itemsEl) {
          itemsEl.innerHTML = '';
          data.queue.forEach(item => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;background:rgba(0,0,0,0.3);padding:8px 12px;border-radius:8px;font-size:0.82rem;gap:10px;flex-wrap:wrap;';
            row.innerHTML = `
              <div style="flex:1;">
                <strong style="color:#fff;">${item.user}</strong> <span style="color:#94a3b8;font-size:0.75rem;">(${item.time})</span>: 
                <span style="color:#fde047;">"${item.message || 'Sin mensaje'}"</span>
              </div>
              <button type="button" class="btn-copy btn-release-single" data-id="${item.id}" style="padding:4px 10px;font-size:0.75rem;background:rgba(16,185,129,0.2);color:#34d399;border-color:rgba(16,185,129,0.4);cursor:pointer;">
                ▶️ Soltar a OBS
              </button>
            `;
            row.querySelector('.btn-release-single').addEventListener('click', async () => {
              await authFetch('/api/dashboard/release-paused-alert', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: item.id })
              });
              showToast(`Alerta de ${item.user} enviada a OBS`, 'success');
              loadPausedQueue();
            });
            itemsEl.appendChild(row);
          });
        }
      } else {
        banner.style.display = 'none';
      }
    } catch (e) {
      console.warn('Error cargando cola de alertas:', e);
    }
  }

  if (btnPause) {
    btnPause.addEventListener('click', async () => {
      btnPause.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/toggle-pause-alerts', { method: 'POST' });
        const data = await res.json();
        updatePauseUI(data.alerts_paused);
        showToast(data.message, data.alerts_paused ? 'warning' : 'success');
        loadPausedQueue();
      } catch {
        showToast('Error cambiando estado de pausa', 'error');
      } finally {
        btnPause.disabled = false;
      }
    });
  }

  const btnReleaseAll = document.getElementById('btn-release-all-alerts');
  if (btnReleaseAll) {
    btnReleaseAll.addEventListener('click', async () => {
      const res = await authFetch('/api/dashboard/release-paused-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseAll: true })
      });
      const data = await res.json();
      showToast(data.message || 'Alertas liberadas a OBS', 'success');
      loadPausedQueue();
    });
  }

  const btnReleaseNext = document.getElementById('btn-release-next-alert');
  if (btnReleaseNext) {
    btnReleaseNext.addEventListener('click', async () => {
      const qRes = await authFetch('/api/dashboard/paused-queue');
      const qData = await qRes.json();
      if (qData.queue && qData.queue.length > 0) {
        const first = qData.queue[0];
        await authFetch('/api/dashboard/release-paused-alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: first.id })
        });
        showToast(`Alerta de ${first.user} enviada a OBS`, 'success');
        loadPausedQueue();
      } else {
        showToast('No hay alertas en cola', 'info');
      }
    });
  }

  // ─── Exportar Base de Datos a CSV (Excel) ─────────────────────────────────
  const btnExportCsv = document.getElementById('btn-export-csv');
  if (btnExportCsv) {
    btnExportCsv.addEventListener('click', () => {
      window.location.href = '/api/dashboard/export-csv';
      showToast('📥 Descargando archivo CSV de cumpleaños...', 'info');
    });
  }

  // ─── Fusionar Duplicados por Cambio de Nick en Twitch ─────────────────────
  const btnDeduplicate = document.getElementById('btn-deduplicate');
  if (btnDeduplicate) {
    btnDeduplicate.addEventListener('click', async () => {
      if (!confirm('¿Deseas analizar y fusionar automáticamente cuentas duplicadas por cambio de nombre en Twitch?')) return;
      btnDeduplicate.disabled = true;
      const origHtml = btnDeduplicate.innerHTML;
      btnDeduplicate.innerHTML = '<span>⏳</span><span>Analizando...</span>';
      try {
        const res = await authFetch('/api/dashboard/deduplicate', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          if (data.merged > 0) {
            showToast(data.message, 'success');
            loadBirthdays();
            loadStats();
          } else {
            showToast('No se encontraron cuentas duplicadas.', 'info');
          }
        } else {
          showToast(data.error || 'Error al fusionar duplicados', 'error');
        }
      } catch {
        showToast('Error de conexión al fusionar duplicados', 'error');
      } finally {
        btnDeduplicate.disabled = false;
        btnDeduplicate.innerHTML = origHtml;
      }
    });
  }

  // ─── Pestaña y Funcionalidades de Nightbot & StreamElements ─────────────
  const btnGotoNightbot = document.getElementById('btn-goto-nightbot');
  if (btnGotoNightbot) {
    btnGotoNightbot.addEventListener('click', () => switchTab('nightbot'));
  }

  let currentBotPlatform = 'nightbot';

  function renderBotCommands(platform) {
    currentBotPlatform = platform;
    const origin = window.location.origin;

    // Actualizar botones de selector
    document.querySelectorAll('.btn-bot-platform').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.platform === platform);
    });

    // Actualizar líneas de código
    document.querySelectorAll('.nightbot-code-line').forEach(codeEl => {
      const template = platform === 'streamelements' ? codeEl.dataset.se : codeEl.dataset.nb;
      if (template) {
        const rendered = template.replace(/{HOST}/g, origin);
        codeEl.textContent = rendered;
      }
    });

    // Actualizar labels según la plataforma
    const upper = platform === 'streamelements' ? 'STREAMELEMENTS' : 'NIGHTBOT';
    const checkLbl = document.getElementById('label-code-check');
    if (checkLbl) checkLbl.textContent = `COMANDO DE TWITCH (${upper}):`;

    const timerLbl = document.getElementById('label-code-timer');
    if (timerLbl) timerLbl.textContent = `TEXTO PARA EL TIMER (${upper}):`;

    const nextLbl = document.getElementById('label-code-next');
    if (nextLbl) nextLbl.textContent = `COMANDO DE TWITCH (${upper}):`;

    const monthLbl = document.getElementById('label-code-month');
    if (monthLbl) monthLbl.textContent = `COMANDO DE TWITCH (${upper}):`;

    // Actualizar botón de copia de pack completo
    const copyPackLabel = document.getElementById('btn-copy-all-label');
    if (copyPackLabel) {
      copyPackLabel.textContent = platform === 'streamelements'
        ? 'Copiar Pack de Comandos (StreamElements)'
        : 'Copiar Pack de Comandos (Nightbot)';
    }

    // Actualizar banner de guía
    const banner = document.getElementById('bot-guide-banner');
    const guideText = document.getElementById('bot-guide-text');
    if (platform === 'streamelements') {
      if (banner) {
        banner.style.borderLeftColor = '#ef4444';
        banner.style.background = 'rgba(239, 68, 68, 0.08)';
      }
      if (guideText) {
        guideText.innerHTML = `<strong>Instalación con StreamElements:</strong> <span style="color: #cbd5e1;">(1) Asegúrate que StreamElements sea moderador escribiendo <code>/mod streamelements</code> en Twitch. (2) Copia cualquiera de los comandos <code>!cmd add</code> de abajo y pégalo directamente en tu chat de Twitch, o agrégalo desde el panel de StreamElements &gt; Bot &gt; Chat Commands. (3) Para el <strong>Timer de avisos automáticos</strong>, ve a StreamElements Dashboard &gt; Chat Bot &gt; Timers &gt; Add New Timer y pega el texto del Timer en el mensaje. ¡Listo!</span>`;
      }
    } else {
      if (banner) {
        banner.style.borderLeftColor = '#9146ff';
        banner.style.background = 'rgba(145, 70, 255, 0.06)';
      }
      if (guideText) {
        guideText.innerHTML = `<strong>Instalación con Nightbot:</strong> <span style="color: #cbd5e1;">(1) Asegúrate que Nightbot sea moderador en tu chat escribiendo <code>/mod nightbot</code> en Twitch. (2) Copia cualquiera de los comandos <code>!addcom</code> de abajo y pégalo en tu chat de Twitch. (3) Para el <strong>Timer de avisos automáticos</strong>, ve a Nightbot Dashboard &gt; Timers &gt; Add Timer y pega el texto del Timer en el campo Message. ¡Listo!</span>`;
      }
    }
  }

  // Event listeners para tabs de plataforma
  document.querySelectorAll('.btn-bot-platform').forEach(btn => {
    btn.addEventListener('click', () => {
      renderBotCommands(btn.dataset.platform);
    });
  });

  // Inicializar host y comandos
  updateNightbotHost();
  renderBotCommands('nightbot');

  // Copiar Comandos (botón individual)
  document.querySelectorAll('.btn-copy-cmd').forEach(btn => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.target;
      const codeEl = document.getElementById(targetId);
      if (codeEl) {
        const text = codeEl.textContent.replace(/\s+/g, ' ').trim();
        navigator.clipboard.writeText(text).then(() => {
          showToast('📋 ¡Comando copiado! Pégalo en tu chat de Twitch', 'success');
        }).catch(() => {
          showToast('Selecciona y copia el comando manualmente', 'info');
        });
      }
    });
  });

  // Copiar URL directa del API
  document.querySelectorAll('.btn-copy-url').forEach(btn => {
    btn.addEventListener('click', () => {
      const endpoint = btn.dataset.url || '';
      const fullUrl = `${window.location.origin}${endpoint}`;
      navigator.clipboard.writeText(fullUrl).then(() => {
        showToast('🔗 ¡URL del API copiada al portapapeles!', 'success');
      }).catch(() => {
        showToast('No se pudo copiar la URL', 'error');
      });
    });
  });

  // Probar Respuesta en Vivo del API
  document.querySelectorAll('.btn-test-nb').forEach(btn => {
    btn.addEventListener('click', async () => {
      const endpoint = btn.dataset.endpoint;
      const previewId = btn.dataset.preview;
      const previewEl = document.getElementById(previewId);
      if (!previewEl || !endpoint) return;

      const originalBtnText = btn.innerHTML;
      btn.innerHTML = '⏳ Consultando...';
      btn.disabled = true;
      previewEl.textContent = 'Consultando al servidor en vivo...';

      try {
        const res = await fetch(endpoint);
        const text = await res.text();
        previewEl.textContent = text;
        showToast('✅ Respuesta obtenida en vivo', 'success');
      } catch (err) {
        previewEl.textContent = '❌ Error al consultar endpoint: ' + err.message;
        showToast('Error al probar endpoint', 'error');
      } finally {
        btn.innerHTML = originalBtnText;
        btn.disabled = false;
      }
    });
  });

  // Probar usuario personalizado para !cumple [usuario]
  const btnTestCustom = document.getElementById('btn-test-check-custom');
  const inputTestUser = document.getElementById('input-test-user');
  const previewCheck = document.getElementById('preview-check');

  async function testCustomUserCheck() {
    const rawNick = (inputTestUser?.value || '').trim().replace(/^@/, '');
    const isSelfSim = !rawNick;
    const testSender = 'capiluisxavihdx';

    if (previewCheck) {
      previewCheck.textContent = isSelfSim
        ? `Simulando !cumple propio de @${testSender}...`
        : `Consultando cumpleaños de @${rawNick}...`;
    }
    if (btnTestCustom) {
      btnTestCustom.disabled = true;
      btnTestCustom.textContent = '⏳ Probando...';
    }

    try {
      const q = isSelfSim
        ? `/api/bot/check?user=&sender=${encodeURIComponent(testSender)}`
        : `/api/bot/check?user=${encodeURIComponent(rawNick)}&sender=${encodeURIComponent(testSender)}`;
      const res = await fetch(q);
      const text = await res.text();
      if (previewCheck) previewCheck.textContent = text;
    } catch (err) {
      if (previewCheck) previewCheck.textContent = '❌ Error: ' + err.message;
    } finally {
      if (btnTestCustom) {
        btnTestCustom.disabled = false;
        btnTestCustom.textContent = '▶️ Probar Nick';
      }
    }
  }

  if (btnTestCustom) {
    btnTestCustom.addEventListener('click', testCustomUserCheck);
  }
  if (inputTestUser) {
    inputTestUser.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        testCustomUserCheck();
      }
    });
  }

  // Copiar Pack Completo de Comandos (Texto multi-línea)
  const btnCopyAll = document.getElementById('btn-copy-all-commands');
  if (btnCopyAll) {
    btnCopyAll.addEventListener('click', () => {
      const origin = window.location.origin;
      const isSE = currentBotPlatform === 'streamelements';

      let allText = '';
      if (isSE) {
        allText = [
          `# ==============================================================`,
          `# COMANDOS DE CUMPLEAÑOS PARA STREAMELEMENTS — ${origin}`,
          `# ==============================================================`,
          ``,
          `# 1. Comando Dinámico !cumple (consulta tu fecha o la de otro usuario !cumple @amigo):`,
          `!cmd add !cumple \${customapi ${origin}/api/bot/check?user=\${query}&sender=\${user.name}}`,
          ``,
          `# 2. Timer de Avisos Automáticos (Avisa en stream si hay cumpleaños hoy o en 1 a 3 días):`,
          `# Ve a StreamElements > Bot > Timers > Add New Timer y en "Message" pega:`,
          `\${customapi ${origin}/api/bot/timer}`,
          ``,
          `# 3. Próximos cumpleaños en 15 días:`,
          `!cmd add !proximos \${customapi ${origin}/api/bot/next}`,
          ``,
          `# 4. Cumpleaños de todo el mes actual:`,
          `!cmd add !cumplemes \${customapi ${origin}/api/bot/month}`,
          ``,
          `# 5. Enlace para registrarse en la plataforma:`,
          `!cmd add !regcumple ¡Registra tu cumpleaños para que te festejemos con alerta en directo en tu día especial! 🎂 Entra gratis aquí 👉 ${origin} 🎈`,
          ``,
          `# 6. Felicitar en pantalla con sonido y confeti:`,
          `!cmd add !felicitar 🎊 ¡Mándale una felicitación en directo al cumpleañero con música y tarjetas en pantalla entrando a: ${origin} 🎉`,
          ``,
          `# 7. Resumen de comandos de ayuda:`,
          `!cmd add !cumpleinfo 🎂 Comandos: !cumple [usuario] · !proximos · !cumplemes · !regcumple · !felicitar`
        ].join('\n');
      } else {
        allText = [
          `# ==============================================================`,
          `# COMANDOS DE CUMPLEAÑOS PARA NIGHTBOT — ${origin}`,
          `# ==============================================================`,
          ``,
          `# 1. Comando Dinámico !cumple (consulta tu fecha o la de otro usuario !cumple @amigo):`,
          `!addcom !cumple $(urlfetch ${origin}/api/bot/check?user=$(query)&sender=$(user))`,
          ``,
          `# 2. Timer de Avisos Automáticos (Avisa en stream si hay cumpleaños hoy o en 1 a 3 días):`,
          `# Ve a Nightbot > Timers > Add Timer y en "Message" pega:`,
          `$(urlfetch ${origin}/api/bot/timer)`,
          ``,
          `# 3. Próximos cumpleaños en 15 días:`,
          `!addcom !proximos $(urlfetch ${origin}/api/bot/next)`,
          ``,
          `# 4. Cumpleaños de todo el mes actual:`,
          `!addcom !cumplemes $(urlfetch ${origin}/api/bot/month)`,
          ``,
          `# 5. Enlace para registrarse en la plataforma:`,
          `!addcom !regcumple ¡Registra tu cumpleaños para que te festejemos con alerta en directo en tu día especial! 🎂 Entra gratis aquí 👉 ${origin} 🎈`,
          ``,
          `# 6. Felicitar en pantalla con sonido y confeti:`,
          `!addcom !felicitar 🎊 ¡Mándale una felicitación en directo al cumpleañero con música y tarjetas en pantalla entrando a: ${origin} 🎉`,
          ``,
          `# 7. Resumen de comandos de ayuda:`,
          `!addcom !cumpleinfo 🎂 Comandos: !cumple [usuario] · !proximos · !cumplemes · !regcumple · !felicitar`
        ].join('\n');
      }

      navigator.clipboard.writeText(allText).then(() => {
        showToast(`📋 ¡Pack de comandos (${isSE ? 'StreamElements' : 'Nightbot'}) copiado!`, 'success');
      }).catch(() => {
        showToast('No se pudo copiar el pack completo', 'error');
      });
    });
  }

  // ─── Control del Bot Oficial de Twitch (Conexión Directa IRC) ──────────────
  const badgeBotStatus = document.getElementById('twitch-bot-status-badge');
  const btnToggleBotConnect = document.getElementById('btn-bot-toggle-connect');
  const btnBotToggleLabel = document.getElementById('btn-bot-toggle-label');
  const btnBotTestMsg = document.getElementById('btn-bot-test-msg');
  const btnBotTriggerTimer = document.getElementById('btn-bot-trigger-timer');
  const btnSaveBotConfig = document.getElementById('btn-save-bot-config');
  const btnToggleTokenVis = document.getElementById('btn-toggle-token-vis');

  const inputBotUser = document.getElementById('bot-input-username');
  const inputBotToken = document.getElementById('bot-input-token');
  const inputBotChannel = document.getElementById('bot-input-channel');
  const selectBotInterval = document.getElementById('bot-select-interval');
  const checkBotTimer = document.getElementById('bot-check-timer-enabled');
  const checkBotSilent = document.getElementById('bot-check-silent-mode');
  const btnToggleSilent = document.getElementById('btn-bot-toggle-silent');
  const btnBotSilentLabel = document.getElementById('btn-bot-silent-label');
  const badgeSilentIndicator = document.getElementById('badge-silent-indicator');
  const simCmdInput = document.getElementById('sim-cmd-input');
  const simCmdQuickSelect = document.getElementById('sim-cmd-quick-select');
  const btnRunSimCmd = document.getElementById('btn-run-sim-cmd');
  const simCmdTerminal = document.getElementById('sim-cmd-terminal');
  const btnClearSimLogs = document.getElementById('btn-clear-sim-logs');

  let twitchBotIsConnected = false;
  let isSilentMode = true; // inicialmente silencioso

  // Actualizar indicadores visuales del modo pruebas/silencioso
  function updateSilentModeUI(silent) {
    isSilentMode = !!silent;
    if (btnBotSilentLabel) {
      btnBotSilentLabel.textContent = silent ? 'Modo Pruebas: Silencioso' : 'Modo Pruebas: Desactivado';
    }
    if (btnToggleSilent) {
      btnToggleSilent.style.background = silent
        ? 'rgba(234, 179, 8, 0.3)'
        : 'rgba(100,116,139,0.15)';
      btnToggleSilent.style.borderColor = silent
        ? 'rgba(234, 179, 8, 0.6)'
        : 'rgba(100,116,139,0.3)';
      btnToggleSilent.style.color = silent ? '#fde047' : '#94a3b8';
    }
    if (badgeSilentIndicator) {
      badgeSilentIndicator.textContent = silent ? '🔇 MODO PRUEBAS ACTIVO' : '🔊 MODO NORMAL';
      badgeSilentIndicator.style.background = silent
        ? 'rgba(234, 179, 8, 0.2)'
        : 'rgba(100,116,139,0.15)';
      badgeSilentIndicator.style.color = silent ? '#fde047' : '#94a3b8';
      badgeSilentIndicator.style.borderColor = silent
        ? 'rgba(234, 179, 8, 0.5)'
        : 'rgba(100,116,139,0.3)';
    }
    if (checkBotSilent) checkBotSilent.checked = silent;
    if (simCmdTerminal && silent) {
      simCmdTerminal.style.borderColor = 'rgba(234,179,8,0.3)';
    } else if (simCmdTerminal) {
      simCmdTerminal.style.borderColor = 'rgba(255,255,255,0.08)';
    }
  }

  // Escribir linea en la consola del simulador
  function logToSimTerminal(line, color = '#6ee7b7') {
    if (!simCmdTerminal) return;
    const timestamp = new Date().toLocaleTimeString();
    const lineEl = document.createElement('div');
    lineEl.style.color = color;
    lineEl.style.borderBottom = '1px solid rgba(255,255,255,0.04)';
    lineEl.style.paddingBottom = '2px';
    lineEl.style.marginBottom = '2px';
    lineEl.textContent = `[${timestamp}] ${line}`;
    simCmdTerminal.appendChild(lineEl);
    simCmdTerminal.scrollTop = simCmdTerminal.scrollHeight;
  }

  // ─── loadTwitchBotStatus: expuesta globalmente para que switchTab la pueda llamar ──
  async function loadTwitchBotStatus() {
    if (!badgeBotStatus) return;
    try {
      const res = await authFetch('/api/dashboard/bot/status');
      const data = await res.json();
      twitchBotIsConnected = !!data.connected;

      if (data.connected) {
        badgeBotStatus.textContent = `🟢 Conectado (#${data.config.channel || 'yocapi_pr'})`;
        badgeBotStatus.style.background = 'rgba(16, 185, 129, 0.2)';
        badgeBotStatus.style.color = '#34d399';
        badgeBotStatus.style.borderColor = 'rgba(16, 185, 129, 0.4)';
        if (btnBotToggleLabel) btnBotToggleLabel.textContent = 'Desconectar Bot';
        if (btnToggleBotConnect) btnToggleBotConnect.style.background = 'linear-gradient(135deg, #ef4444, #dc2626)';
      } else if (data.status === 'connecting') {
        badgeBotStatus.textContent = '🟡 Conectando...';
        badgeBotStatus.style.background = 'rgba(245, 158, 11, 0.2)';
        badgeBotStatus.style.color = '#fcd34d';
        badgeBotStatus.style.borderColor = 'rgba(245, 158, 11, 0.4)';
        if (btnBotToggleLabel) btnBotToggleLabel.textContent = 'Conectando...';
      } else if (data.status === 'error') {
        badgeBotStatus.textContent = `⚠️ Error: ${data.last_error || 'Error de conexión'}`;
        badgeBotStatus.style.background = 'rgba(239, 68, 68, 0.2)';
        badgeBotStatus.style.color = '#f87171';
        badgeBotStatus.style.borderColor = 'rgba(239, 68, 68, 0.4)';
        if (btnBotToggleLabel) btnBotToggleLabel.textContent = 'Reintentar Conexión';
        if (btnToggleBotConnect) btnToggleBotConnect.style.background = 'linear-gradient(135deg, #10b981, #059669)';
      } else {
        badgeBotStatus.textContent = '🔴 Desconectado';
        badgeBotStatus.style.background = 'rgba(239, 68, 68, 0.2)';
        badgeBotStatus.style.color = '#f87171';
        badgeBotStatus.style.borderColor = 'rgba(239, 68, 68, 0.4)';
        if (btnBotToggleLabel) btnBotToggleLabel.textContent = 'Conectar Bot';
        if (btnToggleBotConnect) btnToggleBotConnect.style.background = 'linear-gradient(135deg, #10b981, #059669)';
      }

      if (data.config) {
        if (inputBotUser && !inputBotUser.value) inputBotUser.value = data.config.bot_username || '';
        if (inputBotChannel && !inputBotChannel.value) inputBotChannel.value = data.config.channel || 'yocapi_pr';
        if (selectBotInterval) {
          selectBotInterval.value = String(data.config.timer_minutes || 60);
          if (timerIntervalDisplay) {
            const val = parseInt(selectBotInterval.value, 10);
            if (val === 60) timerIntervalDisplay.textContent = '1 hora';
            else if (val === 90) timerIntervalDisplay.textContent = '1 hora y media';
            else if (val === 120) timerIntervalDisplay.textContent = '2 horas';
            else timerIntervalDisplay.textContent = `${val} minutos`;
          }
        }
        if (checkBotTimer) checkBotTimer.checked = !!data.config.timer_enabled;
        if (data.config.has_token && inputBotToken && !inputBotToken.value) {
          inputBotToken.placeholder = 'oauth:•••••••••••••••••••• (Guardado)';
        }
        // Sincronizar modo silencioso/pruebas desde el servidor
        if (typeof data.config.silent_mode === 'boolean') {
          updateSilentModeUI(data.config.silent_mode);
        }
      }
    } catch (e) {
      console.warn('Error al consultar estado del bot de Twitch:', e);
    }
  }

  // Exponer globalmente para que switchTab (scope global) pueda llamarla
  window._loadTwitchBotStatus = loadTwitchBotStatus;

  // Auto-refresh del estado del bot cada 15 segundos (actualiza el badge automáticamente)
  setInterval(() => {
    if (document.visibilityState === 'visible') loadTwitchBotStatus();
  }, 15000);

  // Toggle visibilidad del token
  if (btnToggleTokenVis && inputBotToken) {
    btnToggleTokenVis.addEventListener('click', () => {
      inputBotToken.type = inputBotToken.type === 'password' ? 'text' : 'password';
      btnToggleTokenVis.textContent = inputBotToken.type === 'password' ? '👁️' : '🙈';
    });
  }

  // Guardar configuración del Bot
  if (btnSaveBotConfig) {
    btnSaveBotConfig.addEventListener('click', async () => {
      const bot_username = (inputBotUser?.value || '').trim();
      const oauth_token = (inputBotToken?.value || '').trim();
      const channel = (inputBotChannel?.value || '').trim();
      const timer_minutes = parseInt(selectBotInterval?.value, 10) || 60;
      const timer_enabled = !!checkBotTimer?.checked;

      btnSaveBotConfig.disabled = true;
      btnSaveBotConfig.textContent = 'Guardando...';

      try {
        const payload = { bot_username, channel, timer_minutes, timer_enabled };
        if (oauth_token && !oauth_token.includes('•')) {
          payload.oauth_token = oauth_token;
        }
        // Incluir modo silencioso si el checkbox existe
        if (checkBotSilent) {
          payload.silent_mode = checkBotSilent.checked;
        }

        const res = await authFetch('/api/dashboard/bot/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (data.success) {
          showToast('Configuración del Bot guardada con éxito', 'success');
          loadTwitchBotStatus();
        } else {
          showToast(data.error || 'Error al guardar configuración', 'error');
        }
      } catch {
        showToast('Error de conexión', 'error');
      } finally {
        btnSaveBotConfig.disabled = false;
        btnSaveBotConfig.textContent = '💾 Guardar Configuración';
      }
    });
  }

  // Conectar / Desconectar Bot
  if (btnToggleBotConnect) {
    btnToggleBotConnect.addEventListener('click', async () => {
      btnToggleBotConnect.disabled = true;

      try {
        if (twitchBotIsConnected) {
          btnToggleBotConnect.textContent = 'Desconectando...';
          const res = await authFetch('/api/dashboard/bot/disconnect', { method: 'POST' });
          const data = await res.json();
          showToast(data.message || 'Bot desconectado', 'info');
        } else {
          btnToggleBotConnect.textContent = 'Conectando...';
          const bot_username = (inputBotUser?.value || '').trim();
          const oauth_token = (inputBotToken?.value || '').trim();
          const channel = (inputBotChannel?.value || '').trim();
          const timer_minutes = parseInt(selectBotInterval?.value, 10) || 60;
          const timer_enabled = !!checkBotTimer?.checked;

          const payload = { bot_username, channel, timer_minutes, timer_enabled, enabled: true };
          if (oauth_token && !oauth_token.includes('•')) {
            payload.oauth_token = oauth_token;
          }

          const res = await authFetch('/api/dashboard/bot/connect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json();
          if (data.success) {
            showToast('✅ ' + data.message, 'success');
          } else {
            showToast('❌ ' + (data.error || 'No se pudo conectar'), 'error');
          }
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnToggleBotConnect.disabled = false;
        loadTwitchBotStatus();
      }
    });
  }

  // Enviar mensaje de prueba al chat
  if (btnBotTestMsg) {
    btnBotTestMsg.addEventListener('click', async () => {
      btnBotTestMsg.disabled = true;
      btnBotTestMsg.textContent = '⏳ Enviando...';

      try {
        const res = await authFetch('/api/dashboard/bot/test-message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({})
        });
        const data = await res.json();
        if (data.success) {
          showToast('🎉 ¡Mensaje enviado a tu chat de Twitch!', 'success');
        } else {
          showToast('❌ ' + (data.error || 'Error al enviar mensaje'), 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnBotTestMsg.disabled = false;
        btnBotTestMsg.textContent = '🧪 Probar en Chat';
      }
    });
  }

  // Avisar ahora (disparar timer manualmente)
  if (btnBotTriggerTimer) {
    btnBotTriggerTimer.addEventListener('click', async () => {
      btnBotTriggerTimer.disabled = true;
      btnBotTriggerTimer.textContent = '⏰ Enviando...';

      try {
        const res = await authFetch('/api/dashboard/bot/trigger-timer', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          showToast('🎂 ¡Recordatorio de cumpleaños enviado al chat de Twitch!', 'success');
        } else {
          showToast('❌ ' + (data.error || 'Error al ejecutar recordatorio'), 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnBotTriggerTimer.disabled = false;
        btnBotTriggerTimer.textContent = '⏰ Avisar Ahora';
      }
    });
  }

  // ─── Botón duplicado "Disparar Ahora" en la card del Timer ──────────────────
  const btnBotTriggerTimer2 = document.getElementById('btn-bot-trigger-timer-2');
  if (btnBotTriggerTimer2) {
    btnBotTriggerTimer2.addEventListener('click', async () => {
      btnBotTriggerTimer2.disabled = true;
      btnBotTriggerTimer2.textContent = '⏰ Enviando...';
      try {
        const res = await authFetch('/api/dashboard/bot/trigger-timer', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          showToast('🎂 ¡Recordatorio enviado al chat de Twitch!', 'success');
        } else {
          showToast('❌ ' + (data.error || 'Error al ejecutar recordatorio'), 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnBotTriggerTimer2.disabled = false;
        btnBotTriggerTimer2.textContent = '⏰ Disparar Ahora';
      }
    });
  }

  // ─── Botón Toggle Modo Pruebas/Silencioso ────────────────────────────────────
  if (btnToggleSilent) {
    btnToggleSilent.addEventListener('click', async () => {
      btnToggleSilent.disabled = true;
      try {
        const res = await authFetch('/api/dashboard/bot/toggle-silent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ silent_mode: !isSilentMode })
        });
        const data = await res.json();
        if (data.success) {
          updateSilentModeUI(data.silent_mode);
          showToast(data.message, data.silent_mode ? 'warning' : 'success');
          logToSimTerminal(
            data.silent_mode
              ? '🔇 Modo Pruebas ACTIVADO — Sin mensajes a Twitch'
              : '🔊 Modo Normal ACTIVADO — Bot responderá en Twitch',
            data.silent_mode ? '#fde047' : '#6ee7b7'
          );
        } else {
          showToast(data.error || 'Error al cambiar modo', 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnToggleSilent.disabled = false;
      }
    });
  }

  // Checkbox modo silencioso sincronizado
  if (checkBotSilent) {
    checkBotSilent.addEventListener('change', () => updateSilentModeUI(checkBotSilent.checked));
  }

  // Quick select → rellena input del simulador
  if (simCmdQuickSelect && simCmdInput) {
    simCmdQuickSelect.addEventListener('change', () => {
      if (simCmdQuickSelect.value) {
        simCmdInput.value = simCmdQuickSelect.value;
        simCmdQuickSelect.value = '';
      }
    });
  }

  // Limpiar consola del simulador
  if (btnClearSimLogs && simCmdTerminal) {
    btnClearSimLogs.addEventListener('click', () => {
      simCmdTerminal.innerHTML = '<span style="color:#64748b">[Sistema]: Consola limpiada.</span>';
    });
  }

  // ▶ Ejecutar Comando Simulado
  if (btnRunSimCmd) {
    const runSimCmd = async () => {
      const cmd = (simCmdInput?.value || '').trim();
      if (!cmd) { showToast('Escribe un comando antes de ejecutar', 'warning'); return; }
      btnRunSimCmd.disabled = true;
      btnRunSimCmd.textContent = '⏳ Ejecutando...';
      logToSimTerminal(`💬 [capiluisxavihdx]: ${cmd}`, '#c4b5fd');
      try {
        const res = await authFetch('/api/dashboard/bot/simulate-command', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd, sender: 'capiluisxavihdx', isMod: true })
        });
        const data = await res.json();
        if (data.success) {
          const msgs = data.result?.recentResponses || [];
          if (msgs.length > 0) {
            msgs.forEach(m => logToSimTerminal(
              `🤖 [YocapiBot${m.silent ? ' (Sin enviar a Twitch)' : ''}]: ${m.text}`,
              m.silent ? '#fde047' : '#6ee7b7'
            ));
          } else {
            logToSimTerminal('✔ Comando ejecutado (sin respuesta — acción silenciosa o de OBS)', '#94a3b8');
          }
        } else {
          logToSimTerminal(`❌ Error: ${data.error || 'Error desconocido'}`, '#f87171');
          showToast(data.error || 'Error al simular', 'error');
        }
      } catch (err) {
        logToSimTerminal(`❌ Red: ${err.message}`, '#f87171');
        showToast('Error de red', 'error');
      } finally {
        btnRunSimCmd.disabled = false;
        btnRunSimCmd.textContent = '▶️ Probar Comando';
      }
    };
    btnRunSimCmd.addEventListener('click', runSimCmd);
    if (simCmdInput) simCmdInput.addEventListener('keydown', e => { if (e.key === 'Enter') runSimCmd(); });
  }

  // Sincronizar modo silencioso al cargar
  (async () => {
    try {
      const res = await authFetch('/api/dashboard/bot/recent-messages');
      if (res.ok) { const d = await res.json(); updateSilentModeUI(!!d.silent_mode); }
    } catch (_) { }
  })();

  // ─── Sincronizar display del intervalo del timer ──────────────────────────
  const timerIntervalDisplay = document.getElementById('timer-interval-display');
  if (selectBotInterval && timerIntervalDisplay) {
    const updateTimerDisplay = () => {
      const val = parseInt(selectBotInterval.value, 10) || 60;
      if (val === 60) timerIntervalDisplay.textContent = '1 hora';
      else if (val === 90) timerIntervalDisplay.textContent = '1 hora y media';
      else if (val === 120) timerIntervalDisplay.textContent = '2 horas';
      else timerIntervalDisplay.textContent = `${val} minutos`;
    };
    selectBotInterval.addEventListener('change', updateTimerDisplay);
    updateTimerDisplay();
  }

  // ─── Guardar respuestas editables de comandos (cmd-response-*) ────────────
  async function saveCmdResponse(cmdName, responseText) {
    try {
      const res = await authFetch('/api/dashboard/bot/cmd-response', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cmd: cmdName, response: responseText })
      });
      const data = await res.json();
      if (data.success) {
        showToast(`✅ Respuesta de !${cmdName} guardada`, 'success');
      } else {
        showToast(data.error || 'Error al guardar respuesta', 'error');
      }
    } catch {
      showToast('Error conectando con el servidor', 'error');
    }
  }

  // Cargar respuestas guardadas al iniciar
  async function loadCmdResponses() {
    try {
      const res = await authFetch('/api/dashboard/bot/cmd-responses');
      if (!res.ok) return;
      const data = await res.json();
      if (data.responses) {
        for (const [cmd, text] of Object.entries(data.responses)) {
          const ta = document.getElementById(`cmd-response-${cmd}`);
          if (ta && text) ta.value = text;
        }
      }
    } catch (e) {
      console.warn('No se pudieron cargar respuestas de comandos:', e);
    }
  }
  loadCmdResponses();

  // Listeners para botones "💾 Guardar" de cada comando
  document.querySelectorAll('.btn-save-cmd-response').forEach(btn => {
    btn.addEventListener('click', async () => {
      const cmd = btn.dataset.cmd;
      const ta = document.getElementById(`cmd-response-${cmd}`);
      if (!ta) return;
      btn.disabled = true;
      btn.textContent = '⏳ Guardando...';
      await saveCmdResponse(cmd, ta.value.trim());
      btn.disabled = false;
      btn.textContent = '💾 Guardar';
    });
  });

  // ─── Control del Menú Móvil (Drawer Superior) ──────────────────────────────
  const mobileToggle = document.getElementById('btn-mobile-sidebar-toggle');
  const drawer = document.getElementById('mobile-nav-drawer') || document.querySelector('.dash-sidebar');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');
  const btnCloseSidebar = document.getElementById('btn-close-sidebar-mobile');

  function openMobileSidebar() {
    if (drawer) drawer.classList.add('open');
    if (sidebarBackdrop) {
      sidebarBackdrop.style.display = 'block';
      sidebarBackdrop.classList.add('active');
    }
    document.body.classList.add('mobile-nav-open');
  }

  function closeMobileSidebar() {
    if (drawer) drawer.classList.remove('open');
    if (sidebarBackdrop) {
      sidebarBackdrop.style.display = 'none';
      sidebarBackdrop.classList.remove('active');
    }
    document.body.classList.remove('mobile-nav-open');
  }

  if (mobileToggle) {
    mobileToggle.addEventListener('click', () => {
      if (drawer && drawer.classList.contains('open')) closeMobileSidebar();
      else openMobileSidebar();
    });
  }
  if (btnCloseSidebar) btnCloseSidebar.addEventListener('click', closeMobileSidebar);
  if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileSidebar);

  // Cerrar el drawer en móvil al seleccionar cualquier pestaña
  document.querySelectorAll('.nav-item[data-tab], #mobile-nav-drawer .btn-act').forEach(item => {
    item.addEventListener('click', () => {
      closeMobileSidebar();
    });
  });

  // Cargar estado inicial
  loadStats();
  loadPausedQueue();
  loadTwitchBotStatus(); // carga inicial del estado del bot
});

// =============================================================================
// SIMULADOR Y DISEÑADOR VISUAL DE OBS (1920x1080)
// =============================================================================
(function initSimModal() {
  const modal = document.getElementById('obs-sim-modal');
  const btnOpen = document.getElementById('btn-open-sim-modal');
  const btnClose = document.getElementById('btn-close-sim-modal');
  const canvas = document.getElementById('sim-canvas');
  const cardWrapper = document.getElementById('sim-card-wrapper');
  const pinataWrapper = document.getElementById('sim-pinata-wrapper');
  const coordsBadge = document.getElementById('sim-coords-badge');
  const cardPosText = document.getElementById('sim-card-pos-text');
  const pinataPosText = document.getElementById('sim-pinata-pos-text');
  const scaleSlider = document.getElementById('sim-scale-slider');
  const scaleVal = document.getElementById('sim-scale-val');
  const pinataScaleSlider = document.getElementById('sim-pinata-scale-slider');
  const pinataScaleVal = document.getElementById('sim-pinata-scale-val');
  const animHint = document.getElementById('sim-anim-hint');
  const webcamToggle = document.getElementById('sim-toggle-webcam');
  const webcamBox = document.getElementById('sim-webcam-box');

  const tabSimCard = document.getElementById('tab-sim-card');
  const tabSimPinata = document.getElementById('tab-sim-pinata');
  const cardControls = document.getElementById('sim-card-controls');
  const pinataControls = document.getElementById('sim-pinata-controls');

  if (!modal || !btnOpen) return;

  // Estado del Simulador
  let simMode = 'card'; // 'card' | 'pinata'
  let simState = { posX: 50, posY: 85, scale: 0.85, animation: 'slide-up', volume: 0.85 };
  let pinataState = { posX: 50, posY: 25, scale: 0.85, maxHp: 30 };
  const volSlider = document.getElementById('sim-vol-slider');
  const volVal = document.getElementById('sim-vol-val');

  // ─── Control de Modo: Tarjeta vs Piñata ───────────────────────────────────
  function setSimMode(mode) {
    simMode = mode;
    if (simMode === 'card') {
      if (tabSimCard) {
        tabSimCard.style.background = '#9146ff';
        tabSimCard.style.color = '#fff';
      }
      if (tabSimPinata) {
        tabSimPinata.style.background = 'transparent';
        tabSimPinata.style.color = '#94a3b8';
      }
      if (cardControls) cardControls.style.display = 'block';
      if (pinataControls) pinataControls.style.display = 'none';
      if (cardWrapper) cardWrapper.style.display = 'block';
      if (pinataWrapper) pinataWrapper.style.display = 'none';
      if (coordsBadge) coordsBadge.textContent = `X: ${simState.posX}% | Y: ${simState.posY}%`;
      refreshAnimHint();
    } else {
      if (tabSimPinata) {
        tabSimPinata.style.background = '#f59e0b';
        tabSimPinata.style.color = '#1a1035';
      }
      if (tabSimCard) {
        tabSimCard.style.background = 'transparent';
        tabSimCard.style.color = '#94a3b8';
      }
      if (cardControls) cardControls.style.display = 'none';
      if (pinataControls) pinataControls.style.display = 'block';
      if (cardWrapper) cardWrapper.style.display = 'none';
      if (pinataWrapper) pinataWrapper.style.display = 'flex';
      if (coordsBadge) coordsBadge.textContent = `X: ${pinataState.posX}% | Y: ${pinataState.posY}%`;
      if (animHint) animHint.textContent = '🪅 La piñata se ubicará en esta posición y bajará desde el techo';
    }
  }

  if (tabSimCard) tabSimCard.addEventListener('click', () => setSimMode('card'));
  if (tabSimPinata) tabSimPinata.addEventListener('click', () => setSimMode('pinata'));

  // ─── Animación y Posicionamiento de la Piñata ─────────────────────────────
  function updatePinataScale(val) {
    const factor = Math.round(val * 100) / 100;
    if (pinataWrapper) pinataWrapper.style.transform = `translate(-50%, -50%) scale(${factor})`;
  }

  function movePinataTo(pctX, pctY) {
    pinataState.posX = Math.round(Math.max(5, Math.min(95, pctX)) * 10) / 10;
    pinataState.posY = Math.round(Math.max(10, Math.min(90, pctY)) * 10) / 10;
    if (pinataWrapper) {
      pinataWrapper.style.left = `${pinataState.posX}%`;
      pinataWrapper.style.top = `${pinataState.posY}%`;
    }
    if (simMode === 'pinata' && coordsBadge) {
      coordsBadge.textContent = `X: ${pinataState.posX}% | Y: ${pinataState.posY}%`;
    }
    if (pinataPosText) pinataPosText.textContent = `${pinataState.posX}%, ${pinataState.posY}%`;
    document.querySelectorAll('.btn-pinata-snap').forEach(b => {
      const bx = parseFloat(b.dataset.x);
      const by = parseFloat(b.dataset.y);
      b.classList.toggle('active', Math.abs(bx - pinataState.posX) < 3 && Math.abs(by - pinataState.posY) < 3);
    });
  }

  // ─── Animación Dinámica de la Tarjeta ──────────────────────────────────────
  function updateCardScale(val) {
    const factor = Math.round(val * 100) / 100;
    cardWrapper.style.transform = `translate(-50%, -50%) scale(${factor})`;
  }

  function moveCardTo(pctX, pctY) {
    simState.posX = Math.round(Math.max(5, Math.min(95, pctX)) * 10) / 10;
    simState.posY = Math.round(Math.max(5, Math.min(95, pctY)) * 10) / 10;
    cardWrapper.style.left = `${simState.posX}%`;
    cardWrapper.style.top = `${simState.posY}%`;
    const coordText = `X: ${simState.posX}% | Y: ${simState.posY}%`;
    if (coordsBadge) coordsBadge.textContent = coordText;
    if (cardPosText) cardPosText.textContent = `${simState.posX}%, ${simState.posY}%`;
    // Actualizar botón "snap" activo
    document.querySelectorAll('.btn-snap').forEach(b => {
      const bx = parseFloat(b.dataset.x);
      const by = parseFloat(b.dataset.y);
      b.classList.toggle('active', Math.abs(bx - simState.posX) < 3 && Math.abs(by - simState.posY) < 3);
    });
  }

  function refreshAnimHint() {
    const hints = {
      'slide-up': '⬆️  La tarjeta entrará subiendo desde abajo',
      'slide-down': '⬇️  La tarjeta entrará bajando desde arriba',
      'slide-right': '➡️  La tarjeta entrará desde la izquierda',
      'slide-left': '⬅️  La tarjeta entrará desde la derecha',
      'pop-zoom': '💥 La tarjeta aparecerá con zoom en el centro',
      'bounce-drop': '🎪 La tarjeta caerá con rebote elástico festivo',
      'fade-glow': '✨ La tarjeta se fundirá con resplandor suave',
    };
    if (animHint) animHint.textContent = hints[simState.animation] || '';
  }

  // ─── Carga configuración guardada del servidor ─────────────────────────────
  async function loadServerConfig() {
    try {
      const res = await authFetch('/api/dashboard/overlay-config');
      const cfg = await res.json();
      if (cfg && typeof cfg.posX === 'number') {
        simState = { ...simState, ...cfg };
        moveCardTo(simState.posX, simState.posY);
        const sliderPct = Math.round(simState.scale * 100);
        if (scaleSlider) scaleSlider.value = sliderPct;
        if (scaleVal) scaleVal.textContent = `${sliderPct}%`;
        updateCardScale(simState.scale);

        if (typeof cfg.volume === 'number' && volSlider && volVal) {
          const volPct = Math.round(cfg.volume * 100);
          volSlider.value = volPct;
          volVal.textContent = `${volPct}%`;
          simState.volume = cfg.volume;
        }

        // Cargar Piñata
        if (cfg.pinata) {
          pinataState = { ...pinataState, ...cfg.pinata };
          movePinataTo(pinataState.posX, pinataState.posY);
          const pinSliderPct = Math.round(pinataState.scale * 100);
          if (pinataScaleSlider) pinataScaleSlider.value = pinSliderPct;
          if (pinataScaleVal) pinataScaleVal.textContent = `${pinSliderPct}%`;
          updatePinataScale(pinataState.scale);
        }

        // Activar botón de animación correcta
        document.querySelectorAll('.btn-anim-choice').forEach(b => {
          b.classList.toggle('active', b.dataset.anim === simState.animation);
        });
        refreshAnimHint();
      }
    } catch (e) {
      console.warn('No se pudo cargar configuración del overlay:', e);
    }
  }

  // ─── Abrir / Cerrar Modal ──────────────────────────────────────────────────
  function openSimModalHandler() {
    modal.style.display = 'flex';
    setTimeout(() => {
      setSimMode('card');
      moveCardTo(simState.posX, simState.posY);
      movePinataTo(pinataState.posX, pinataState.posY);
      refreshAnimHint();
    }, 80);
    loadServerConfig();
  }

  document.querySelectorAll('#btn-open-sim-modal, #btn-hero-open-sim, #btn-tab-open-sim, #btn-card-open-sim, #mobile-btn-open-sim, #dd-action-open-sim').forEach(btn => {
    btn.addEventListener('click', openSimModalHandler);
  });

  function closeModal() {
    modal.style.animation = 'none';
    modal.style.opacity = '0';
    modal.style.transition = 'opacity 0.2s ease';
    setTimeout(() => {
      modal.style.display = 'none';
      modal.style.opacity = '';
      modal.style.animation = '';
      modal.style.transition = '';
    }, 200);
  }

  if (btnClose) btnClose.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal.style.display !== 'none') closeModal(); });

  // ─── Drag & Drop de la Tarjeta y Piñata en el Canvas ─────────────────────
  let isDragging = false;
  let activeDragTarget = 'card'; // 'card' | 'pinata'
  let dragStartX = 0, dragStartY = 0;
  let dragStartPctX = 0, dragStartPctY = 0;

  function getCanvasRect() { return canvas.getBoundingClientRect(); }

  function onDragStartCard(e) {
    e.preventDefault();
    setSimMode('card');
    isDragging = true;
    activeDragTarget = 'card';
    cardWrapper.classList.add('dragging');
    const pt = e.touches ? e.touches[0] : e;
    dragStartX = pt.clientX;
    dragStartY = pt.clientY;
    dragStartPctX = simState.posX;
    dragStartPctY = simState.posY;
  }

  function onDragStartPinata(e) {
    e.preventDefault();
    setSimMode('pinata');
    isDragging = true;
    activeDragTarget = 'pinata';
    if (pinataWrapper) pinataWrapper.classList.add('dragging');
    const pt = e.touches ? e.touches[0] : e;
    dragStartX = pt.clientX;
    dragStartY = pt.clientY;
    dragStartPctX = pinataState.posX;
    dragStartPctY = pinataState.posY;
  }

  function onDragMove(e) {
    if (!isDragging) return;
    const pt = e.touches ? e.touches[0] : e;
    const rect = getCanvasRect();
    const dx = ((pt.clientX - dragStartX) / rect.width) * 100;
    const dy = ((pt.clientY - dragStartY) / rect.height) * 100;
    if (activeDragTarget === 'pinata') {
      movePinataTo(dragStartPctX + dx, dragStartPctY + dy);
    } else {
      moveCardTo(dragStartPctX + dx, dragStartPctY + dy);
    }
  }

  function onDragEnd() {
    if (!isDragging) return;
    isDragging = false;
    cardWrapper.classList.remove('dragging');
    if (pinataWrapper) pinataWrapper.classList.remove('dragging');
  }

  // Mouse & Touch listeners para Tarjeta
  cardWrapper.addEventListener('mousedown', onDragStartCard);
  cardWrapper.addEventListener('touchstart', onDragStartCard, { passive: false });

  // Mouse & Touch listeners para Piñata
  if (pinataWrapper) {
    pinataWrapper.addEventListener('mousedown', onDragStartPinata);
    pinataWrapper.addEventListener('touchstart', onDragStartPinata, { passive: false });
  }

  window.addEventListener('mousemove', onDragMove);
  window.addEventListener('mouseup', onDragEnd);
  window.addEventListener('touchmove', onDragMove, { passive: false });
  window.addEventListener('touchend', onDragEnd);

  // ─── Botones de Anclaje Rápido (Tarjeta) ───────────────────────────────────
  document.querySelectorAll('.btn-snap').forEach(btn => {
    btn.addEventListener('click', () => {
      const x = parseFloat(btn.dataset.x);
      const y = parseFloat(btn.dataset.y);
      moveCardTo(x, y);
      // Animación de "bounce" visual en la tarjeta al hacer snap
      cardWrapper.style.transition = 'left 0.4s cubic-bezier(0.175,0.885,0.32,1.275), top 0.4s cubic-bezier(0.175,0.885,0.32,1.275)';
      setTimeout(() => { cardWrapper.style.transition = ''; }, 500);
    });
  });

  // ─── Botones de Anclaje Rápido (Piñata) ─────────────────────────────────────
  document.querySelectorAll('.btn-pinata-snap').forEach(btn => {
    btn.addEventListener('click', () => {
      const x = parseFloat(btn.dataset.x);
      const y = parseFloat(btn.dataset.y);
      movePinataTo(x, y);
      if (pinataWrapper) {
        pinataWrapper.style.transition = 'left 0.4s cubic-bezier(0.175,0.885,0.32,1.275), top 0.4s cubic-bezier(0.175,0.885,0.32,1.275)';
        setTimeout(() => { pinataWrapper.style.transition = ''; }, 500);
      }
    });
  });

  // ─── Slider de Escala (Tarjeta) ────────────────────────────────────────────
  scaleSlider.addEventListener('input', () => {
    const pct = parseInt(scaleSlider.value);
    simState.scale = pct / 100;
    scaleVal.textContent = `${pct}%`;
    updateCardScale(simState.scale);
    // Desactivar quick-buttons
    document.querySelectorAll('#obs-sim-modal .btn-scale-quick').forEach(b => b.classList.remove('active'));
  });

  document.querySelectorAll('#obs-sim-modal .btn-scale-quick').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = parseFloat(btn.dataset.scale);
      simState.scale = val;
      const pct = Math.round(val * 100);
      scaleSlider.value = pct;
      scaleVal.textContent = `${pct}%`;
      updateCardScale(val);
      document.querySelectorAll('#obs-sim-modal .btn-scale-quick').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // ─── Slider de Escala (Piñata) ─────────────────────────────────────────────
  if (pinataScaleSlider && pinataScaleVal) {
    pinataScaleSlider.addEventListener('input', () => {
      const pct = parseInt(pinataScaleSlider.value);
      pinataState.scale = pct / 100;
      pinataScaleVal.textContent = `${pct}%`;
      updatePinataScale(pinataState.scale);
      document.querySelectorAll('#obs-sim-modal .btn-pinata-scale-quick').forEach(b => b.classList.remove('active'));
    });
  }

  document.querySelectorAll('#obs-sim-modal .btn-pinata-scale-quick').forEach(btn => {
    btn.addEventListener('click', () => {
      const val = parseFloat(btn.dataset.scale);
      pinataState.scale = val;
      const pct = Math.round(val * 100);
      if (pinataScaleSlider) pinataScaleSlider.value = pct;
      if (pinataScaleVal) pinataScaleVal.textContent = `${pct}%`;
      updatePinataScale(val);
      document.querySelectorAll('#obs-sim-modal .btn-pinata-scale-quick').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    });
  });

  // ─── Selector de Golpes (HP) de la Piñata ─────────────────────────────────
  document.querySelectorAll('#obs-sim-modal .btn-pinata-hp').forEach(btn => {
    btn.addEventListener('click', () => {
      const hp = parseInt(btn.dataset.hp, 10);
      if (!isNaN(hp)) {
        pinataState.maxHp = hp;
        document.querySelectorAll('#obs-sim-modal .btn-pinata-hp').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        // Calcular duración estimada y mostrarla brevemente
        const estSec = Math.min(120, Math.max(20, Math.round(45 + (hp - 10) * 0.75)));
        const estLabel = estSec >= 60 ? `${Math.floor(estSec / 60)}m ${estSec % 60 > 0 ? estSec % 60 + 's' : ''}`.trim() : `${estSec}s`;
        showToast(`🪅 Piñata: ${hp} golpes · duración ~${estLabel}`, 'info');
      }
    });
  });

  // ─── Slider de Volumen ────────────────────────────────────────────────────
  if (volSlider && volVal) {
    volSlider.addEventListener('input', () => {
      const pct = parseInt(volSlider.value);
      simState.volume = pct / 100;
      volVal.textContent = `${pct}%`;
    });
  }

  // ─── Selección de Animación ────────────────────────────────────────────────
  document.querySelectorAll('.btn-anim-choice').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.btn-anim-choice').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      simState.animation = btn.dataset.anim;
      refreshAnimHint();
    });
  });

  // ─── Probar Animación en el Simulador ─────────────────────────────────────
  const btnTestAnim = document.getElementById('btn-sim-test-anim');
  if (btnTestAnim) {
    btnTestAnim.addEventListener('click', () => {
      if (simMode === 'pinata') {
        if (!pinataWrapper) return;
        // Animación de bamboleo / fiesta en el simulador
        const pinImg = pinataWrapper.querySelector('.sim-pinata-img');
        if (pinImg) {
          pinImg.style.transition = 'transform 0.15s ease-in-out';
          pinImg.style.transform = 'rotate(-15deg) scale(1.1)';
          setTimeout(() => { pinImg.style.transform = 'rotate(15deg) scale(0.95)'; }, 150);
          setTimeout(() => { pinImg.style.transform = 'rotate(-8deg)'; }, 300);
          setTimeout(() => { pinImg.style.transform = 'rotate(0deg)'; }, 450);
          setTimeout(() => { pinImg.style.transition = ''; pinImg.style.transform = ''; }, 600);
        }
        showToast('🪅 ¡Bamboleo de piñata probado en el simulador!', 'info');
        return;
      }

      // Ocultar la tarjeta momentáneamente y "reproducir" la entrada
      cardWrapper.style.transition = 'none';
      cardWrapper.style.opacity = '0';

      const directionOffsets = {
        'slide-up': { x: 0, y: 60 },
        'slide-down': { x: 0, y: -60 },
        'slide-right': { x: -80, y: 0 },
        'slide-left': { x: 80, y: 0 },
        'pop-zoom': { x: 0, y: 0 },
        'bounce-drop': { x: 0, y: -80 },
        'fade-glow': { x: 0, y: 0 },
      };

      const offset = directionOffsets[simState.animation] || { x: 0, y: 0 };
      const origLeft = `${simState.posX}%`;
      const origTop = `${simState.posY}%`;

      // Inicializar en posición fuera de pantalla
      const rect = getCanvasRect();
      const offX = (offset.x / rect.width) * 100;
      const offY = (offset.y / rect.height) * 100;
      cardWrapper.style.left = `${simState.posX + offX}%`;
      cardWrapper.style.top = `${simState.posY + offY}%`;

      const isZoom = simState.animation === 'pop-zoom' || simState.animation === 'fade-glow';
      if (isZoom) {
        const startScale = simState.animation === 'pop-zoom' ? 0.1 : simState.scale * 0.9;
        cardWrapper.style.transform = `translate(-50%, -50%) scale(${startScale})`;
      }

      requestAnimationFrame(() => {
        // Aplicar la transición y mostrar en posición final
        const easing = simState.animation === 'bounce-drop'
          ? 'cubic-bezier(0.34, 1.56, 0.64, 1)'
          : 'cubic-bezier(0.175, 0.885, 0.32, 1.275)';

        cardWrapper.style.transition = `left 0.75s ${easing}, top 0.75s ${easing}, transform 0.75s ${easing}, opacity 0.45s ease`;
        cardWrapper.style.opacity = '1';
        cardWrapper.style.left = origLeft;
        cardWrapper.style.top = origTop;
        cardWrapper.style.transform = `translate(-50%, -50%) scale(${simState.scale})`;

        // Limpiar transition después
        setTimeout(() => { cardWrapper.style.transition = ''; }, 850);
      });
    });
  }

  // ─── Toggle de Marco de Cámara ─────────────────────────────────────────────
  if (webcamToggle && webcamBox) {
    webcamToggle.addEventListener('change', () => {
      webcamBox.style.display = webcamToggle.checked ? 'flex' : 'none';
    });
  }

  // ─── Lanzar Prueba a OBS Studio desde el Simulador ──────────────────────────
  const btnTestObs = document.getElementById('btn-sim-test-obs');
  if (btnTestObs) {
    btnTestObs.addEventListener('click', async () => {
      btnTestObs.disabled = true;
      btnTestObs.innerHTML = '<span>📡 Enviando...</span>';
      try {
        // 1. Sincronizar en tiempo real tanto la tarjeta como la piñata al overlay de OBS
        await authFetch('/api/dashboard/overlay-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            posX: simState.posX,
            posY: simState.posY,
            scale: simState.scale,
            animation: simState.animation,
            volume: simState.volume,
            pinata: pinataState
          })
        });

        if (simMode === 'pinata') {
          // Activar la piñata en OBS y darle un golpe de prueba
          await authFetch('/api/dashboard/pinata/start', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ maxHp: pinataState.maxHp || 30, theme: 'cumple' })
          });
          const hitRes = await authFetch('/api/dashboard/pinata/hit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user: 'capiluisxavihdx', damage: 5 })
          });
          const hitData = await hitRes.json();
          if (hitData.success) {
            showToast('🪅 ¡Piñata capibara activada y golpeada de prueba en OBS!', 'success');
          } else {
            showToast(hitData.error || 'Piñata sincronizada en OBS', 'info');
          }
        } else {
          // 2. Disparar alerta de prueba de la tarjeta de cumpleaños con confeti y sonido
          const res = await authFetch('/api/dashboard/trigger-alert', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              isTest: true,
              user: 'capiluisxavihdx',
              message: '¡Prueba en vivo con tu diseño y animación! 🎂✨',
              sound: 'HBSilbato.mp3'
            })
          });
          const data = await res.json();
          if (data.success) {
            if (data.activeOverlayConnections > 0) {
              showToast(`🎉 ¡Prueba lanzada a OBS! (${data.activeOverlayConnections} conectado)`, 'success');
            } else {
              showToast('⚠️ Prueba enviada a OBS, pero no hay ninguna fuente de OBS abierta en este momento', 'warning');
            }
          } else {
            showToast(data.error || 'Error al lanzar prueba a OBS', 'error');
          }
        }
      } catch (err) {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnTestObs.disabled = false;
        btnTestObs.innerHTML = '🚀 Lanzar a OBS';
      }
    });
  }

  // ─── Guardar y Aplicar en OBS en Tiempo Real ──────────────────────────────
  const btnSave = document.getElementById('btn-sim-save');
  if (btnSave) {
    btnSave.addEventListener('click', async () => {
      btnSave.disabled = true;
      btnSave.textContent = '⏳ Guardando y aplicando en OBS...';
      try {
        const res = await authFetch('/api/dashboard/overlay-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            posX: simState.posX,
            posY: simState.posY,
            scale: simState.scale,
            animation: simState.animation,
            volume: simState.volume,
            pinata: pinataState
          })
        });
        const data = await res.json();
        if (data.success) {
          showToast('☁️ ¡Configuración guardada en la nube (Firestore) y aplicada en OBS!', 'success');
          setTimeout(() => closeModal(), 1200);
        } else {
          showToast(data.error || 'Error al guardar', 'error');
        }
      } catch {
        showToast('Error conectando con el servidor', 'error');
      } finally {
        btnSave.disabled = false;
        btnSave.innerHTML = '💾 Guardar y Aplicar en OBS en Tiempo Real';
      }
    });
  }

  // ─── Reset a posición inicial ──────────────────────────────────────────────
  const btnReset = document.getElementById('btn-sim-reset');
  if (btnReset) {
    btnReset.addEventListener('click', () => {
      if (simMode === 'pinata') {
        pinataState = { posX: 50, posY: 25, scale: 0.85, maxHp: 30 };
        movePinataTo(50, 25);
        if (pinataScaleSlider) pinataScaleSlider.value = 85;
        if (pinataScaleVal) pinataScaleVal.textContent = '85%';
        updatePinataScale(0.85);
        document.querySelectorAll('#obs-sim-modal .btn-pinata-scale-quick').forEach(b => b.classList.toggle('active', b.dataset.scale === '0.85'));
        document.querySelectorAll('#obs-sim-modal .btn-pinata-hp').forEach(b => b.classList.toggle('active', b.dataset.hp === '30'));
        showToast('🪅 Piñata restablecida a valores por defecto (50%, 25%, 85%, 30 golpes)', 'info');
      } else {
        simState = { posX: 50, posY: 85, scale: 0.85, animation: 'slide-up' };
        moveCardTo(50, 85);
        scaleSlider.value = 85;
        scaleVal.textContent = '85%';
        updateCardScale(0.85);
        document.querySelectorAll('.btn-anim-choice').forEach(b => b.classList.toggle('active', b.dataset.anim === 'slide-up'));
        document.querySelectorAll('#obs-sim-modal .btn-scale-quick').forEach(b => b.classList.toggle('active', b.dataset.scale === '0.85'));
        refreshAnimHint();
        showToast('🎂 Tarjeta restablecida a los valores por defecto', 'info');
      }
    });
  }

  // Inicializar escala visual al cargar
  updateCardScale(simState.scale);
  updatePinataScale(pinataState.scale);
  refreshAnimHint();
})();

// ============================================================================
// GENERADOR DE IMÁGENES DE COMANDOS (CANVAS EXPORTER HD)
// ============================================================================
(function () {
  const COMMUNITY_SECTION_REGISTRATION = {
    title: '1. Registro y Personalización (Antes del Cumpleaños)',
    icon: '✍️',
    color: '#10b981',
    items: [
      {
        name: '!registro DD-MM [usuario]',
        aliases: '!registrarme DD-MM [user]',
        desc: 'Registra tu cumpleaños o el de un compañero (Ej: !registro 11-06 o !registro 11-06 @amigo). ¡Sin contraseñas!',
        tag: '✨ REGISTRO',
        color: '#10b981'
      },
      {
        name: '!hbcambio <frase>',
        aliases: '!hbfrase · !micumplefrase',
        desc: 'Personaliza la dedicatoria o frase que se mostrará en pantalla al detonar tu alerta (máx. 60 letras).',
        tag: '💬 FRASE OBS',
        color: '#8b5cf6'
      },
      {
        name: '!hbsonido [1|2|3]',
        aliases: '!misonido · !cambiarsonido',
        desc: 'Selecciona el efecto de sonido que sonará en tu alerta festiva (Silbato, Campana, Trompeta, etc.).',
        tag: '🎵 AUDIO OBS',
        color: '#a855f7'
      }
    ]
  };

  const COMMUNITY_SECTION_ALERT = {
    title: '2. En Directo (Festejos, Piñata y Felicitaciones)',
    icon: '🎉',
    color: '#f59e0b',
    items: [
      {
        name: '!hoyesmicumple',
        aliases: '!hoyesmicum · !mialerta · !lanzarmicumple',
        desc: 'Detona tu alerta VIP en directo: despliega tarjeta en OBS con foto, confeti 3D y tu música seleccionada.',
        tag: '👑 EN OBS',
        color: '#f59e0b'
      },
      {
        name: '!dale',
        aliases: '!pegar · !hit · !palo · !golpe · !batear',
        desc: 'Batea la piñata de capibara activa en la pantalla. ¡Todo el chat puede batear para reventarla!',
        tag: '🪅 PIÑATA',
        color: '#eab308'
      },
      {
        name: '!felicidades [mensaje]',
        aliases: '!felicidades1 (Música) · !felicidades2 (Silbato) · !felicidades3 (Voz)',
        desc: 'Envía tarjeta flotante con tu mensaje y confeti en pantalla felicitando al cumpleañero festejado.',
        tag: '💌 EN VIVO',
        color: '#ec4899'
      }
    ]
  };

  const COMMUNITY_SECTION_INFO = {
    title: '3. Comandos de Información y Consultas',
    icon: '📊',
    color: '#3b82f6',
    items: [
      {
        name: '!cumple [@usuario]',
        aliases: '!micumple',
        desc: 'Consulta cuándo es tu cumpleaños o el de cualquier compañero del canal con días restantes.',
        tag: '📅 CONSULTA',
        color: '#3b82f6'
      },
      {
        name: '!proximos',
        aliases: '',
        desc: 'Muestra en el chat la lista de los próximos 5 cumpleaños que están por celebrarse.',
        tag: '🌟 PRÓXIMOS',
        color: '#06b6d4'
      },
      {
        name: '!cumplemes [mes]',
        aliases: '',
        desc: 'Consulta todos los miembros de la comunidad que cumplen años en el mes actual o especificado.',
        tag: '📆 MENSUAL',
        color: '#6366f1'
      },
      {
        name: '!cumpleinfo',
        aliases: '',
        desc: 'Verifica el estado de tu cuenta, tu fecha registrada y el enlace al panel interactivo.',
        tag: 'ℹ️ PERFIL',
        color: '#14b8a6'
      },
      {
        name: '!ayudacumple',
        aliases: '',
        desc: 'Despliega en el chat de Twitch la guía rápida con todos los comandos y su forma de uso.',
        tag: '💡 GUÍA',
        color: '#f97316'
      }
    ]
  };

  const MODS_SECTION = {
    title: 'Control Exclusivo para Streamer (@yocapi_pr) y Moderadores',
    icon: '🛡️',
    color: '#ef4444',
    items: [
      {
        name: '!hbpruebas [on|off]',
        aliases: '!hbsilencio · !hbsilent · !hbmodoprueba',
        desc: 'Modo Pruebas / Silencioso: Ejecuta comandos y alertas en OBS sin enviar mensajes a Twitch para evitar spam.',
        tag: '🧪 MODO PRUEBAS',
        color: '#eab308'
      },
      {
        name: '!piñata [nombre] [golpes]',
        aliases: '!piñata capiluisxavihdx 30 · !piñata 50',
        desc: 'Inicia el minijuego de la Piñata de Capibara con barra de vida en pantalla para festejar al cumpleañero.',
        tag: '🪅 INICIAR PIÑATA',
        color: '#f59e0b'
      },
      {
        name: '!piñata stop',
        aliases: '!piñatastop · !piñata detener · !piñata cancelar',
        desc: 'Detiene de forma inmediata la piñata de capibara activa en la pantalla.',
        tag: '⛔ DETENER PIÑATA',
        color: '#ef4444'
      },
      {
        name: '!hbgrabacion [on|off]',
        aliases: '!hbmodovideo · !hbcine · !hbpausa',
        desc: 'Modo Grabación Cero Interrupciones: Silencia alertas y tarjetas en pantalla para momentos de concentración en el stream de Twitch.',
        tag: '🎬 MODO VIDEO',
        color: '#ef4444'
      },
      {
        name: '!hbalertas [on|off]',
        aliases: '!cumplealertas · !alertascumple',
        desc: 'Habilita o pausa exclusivamente que el cumpleañero pueda detonar su alerta con !hoyesmicumple.',
        tag: '👑 ALERTAS OBS',
        color: '#f43f5e'
      },
      {
        name: '!hbfelicitar [on|off]',
        aliases: '!hbfelicitaciones · !felicitaciones on|off',
        desc: 'Abre o cierra la lluvia de tarjetas de felicitación enviadas por los espectadores con !felicidades.',
        tag: '💌 FELICITACIONES',
        color: '#ec4899'
      },
      {
        name: '!hbmod',
        aliases: '!hbadmin · !hbestado',
        desc: 'Muestra en el chat el estado en vivo de: Modo Grabación, Modo Pruebas, Alertas VIP, Felicitaciones y Timer.',
        tag: '🛡️ PANEL MOD',
        color: '#3b82f6'
      }
    ]
  };

  function drawRoundRect(ctx, x, y, width, height, radius, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    if (fill) ctx.fill();
    if (stroke) ctx.stroke();
  }

  function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
    const words = text.split(' ');
    let line = '';
    let currentY = y;
    for (let n = 0; n < words.length; n++) {
      const testLine = line + words[n] + ' ';
      const metrics = ctx.measureText(testLine);
      if (metrics.width > maxWidth && n > 0) {
        ctx.fillText(line.trim(), x, currentY);
        line = words[n] + ' ';
        currentY += lineHeight;
      } else {
        line = testLine;
      }
    }
    ctx.fillText(line.trim(), x, currentY);
    return currentY + lineHeight;
  }

  function renderCommandsCanvas(type) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const width = 1320;
    const padding = 50;
    const gap = 18;
    const cardW = (width - (padding * 2) - gap) / 2;
    const cardH = 130;

    let title = '';
    let subtitle = '';
    let icon = '';
    let sections = [];
    let accentGradient = ['#8b5cf6', '#ec4899'];

    if (type === 'community') {
      title = 'COMANDOS DE CUMPLEAÑOS · COMUNIDAD & CHAT';
      subtitle = 'Comandos organizados por fase: Registro previo, Festejo el gran día, y Consultas generales';
      icon = '🎉';
      accentGradient = ['#8b5cf6', '#3b82f6'];
      sections = [COMMUNITY_SECTION_REGISTRATION, COMMUNITY_SECTION_ALERT, COMMUNITY_SECTION_INFO];
    } else if (type === 'mods') {
      title = 'COMANDOS DE CONTROL · STREAMER & MODS';
      subtitle = 'Comandos protegidos exclusivos para @yocapi_pr y moderadores para pausar o activar alertas en directo';
      icon = '🛡️';
      accentGradient = ['#ef4444', '#f97316'];
      sections = [MODS_SECTION];
    } else {
      title = 'LISTA MAESTRA DE COMANDOS DEL BOT DE CUMPLEAÑOS';
      subtitle = 'Todos los comandos del bot organizados por secciones y permisos · Canal de Twitch @yocapi_pr';
      icon = '⚡';
      accentGradient = ['#9333ea', '#ef4444'];
      sections = [COMMUNITY_SECTION_REGISTRATION, COMMUNITY_SECTION_ALERT, COMMUNITY_SECTION_INFO, MODS_SECTION];
    }

    // Calcular altura total precisa
    let totalHeight = 180; // Header
    sections.forEach(sec => {
      totalHeight += 48; // Section title badge
      const rows = Math.ceil(sec.items.length / 2);
      totalHeight += rows * (cardH + gap) + 22;
    });
    totalHeight += 75; // Footer

    canvas.width = width;
    canvas.height = totalHeight;

    // 1. Fondo elegante con degradado espacial
    const bgGrad = ctx.createLinearGradient(0, 0, width, totalHeight);
    bgGrad.addColorStop(0, '#0c0817');
    bgGrad.addColorStop(0.5, '#120d24');
    bgGrad.addColorStop(1, '#07050d');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, totalHeight);

    // Resplandor de fondo en esquinas
    const radial1 = ctx.createRadialGradient(200, 100, 10, 200, 100, 500);
    radial1.addColorStop(0, type === 'mods' ? 'rgba(239,68,68,0.18)' : 'rgba(147,51,234,0.22)');
    radial1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = radial1;
    ctx.fillRect(0, 0, width, totalHeight);

    const radial2 = ctx.createRadialGradient(width - 200, totalHeight - 150, 10, width - 200, totalHeight - 150, 550);
    radial2.addColorStop(0, type === 'mods' ? 'rgba(185,28,28,0.15)' : 'rgba(59,130,246,0.18)');
    radial2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = radial2;
    ctx.fillRect(0, 0, width, totalHeight);

    // Marco exterior con brillo sutil
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    drawRoundRect(ctx, 16, 16, width - 32, totalHeight - 32, 20, null, true);

    // 2. Header
    // Badge de canal
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1;
    drawRoundRect(ctx, padding, 36, 320, 28, 14, true, true);

    ctx.font = 'bold 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#c084fc';
    ctx.fillText('🟣 CANAL TWITCH: twitch.tv/yocapi_pr', padding + 16, 54);

    // Título Principal
    ctx.font = '800 28px "Outfit", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.fillText(`${icon} ${title}`, padding, 98);

    // Subtítulo
    ctx.font = '14px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(subtitle, padding, 126);

    // Línea divisora con degradado
    const lineGrad = ctx.createLinearGradient(padding, 0, width - padding, 0);
    lineGrad.addColorStop(0, accentGradient[0]);
    lineGrad.addColorStop(0.5, accentGradient[1]);
    lineGrad.addColorStop(1, 'rgba(255,255,255,0.05)');
    ctx.fillStyle = lineGrad;
    ctx.fillRect(padding, 148, width - (padding * 2), 2);

    // 3. Renderizar Secciones y Tarjetas
    let currentY = 175;

    sections.forEach(sec => {
      // Título de sección con insignia visual destacada
      ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
      ctx.strokeStyle = sec.color ? (sec.color + '55') : 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1;
      drawRoundRect(ctx, padding, currentY, width - (padding * 2), 34, 8, true, true);

      // Acento lateral izquierdo del título
      ctx.fillStyle = sec.color || '#a855f7';
      drawRoundRect(ctx, padding, currentY, 6, 34, 3, true, false);

      ctx.font = 'bold 15px "Outfit", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`${sec.icon || '📌'} ${sec.title}`, padding + 18, currentY + 22);

      currentY += 46;

      for (let i = 0; i < sec.items.length; i++) {
        const item = sec.items[i];
        const col = i % 2;
        const row = Math.floor(i / 2);

        const cardX = padding + col * (cardW + gap);
        const cardY = currentY + row * (cardH + gap);

        // Fondo de tarjeta (Glassmorphism oscuro)
        ctx.fillStyle = 'rgba(18, 14, 28, 0.72)';
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
        ctx.lineWidth = 1;
        drawRoundRect(ctx, cardX, cardY, cardW, cardH, 12, true, true);

        // Acento lateral izquierdo con color del comando
        ctx.fillStyle = item.color || '#8b5cf6';
        drawRoundRect(ctx, cardX, cardY, 5, cardH, 3, true, false);

        // Badge con nombre del comando
        ctx.font = 'bold 15px "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';
        const nameMetrics = ctx.measureText(item.name);
        const badgeW = nameMetrics.width + 18;

        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.strokeStyle = item.color || '#8b5cf6';
        ctx.lineWidth = 1;
        drawRoundRect(ctx, cardX + 14, cardY + 12, badgeW, 26, 6, true, true);

        ctx.fillStyle = '#ffffff';
        ctx.fillText(item.name, cardX + 23, cardY + 29);

        // Pill con el Tag (a la derecha)
        if (item.tag) {
          ctx.font = 'bold 11px "Plus Jakarta Sans", sans-serif';
          const tagMetrics = ctx.measureText(item.tag);
          const tagW = tagMetrics.width + 16;
          const tagX = cardX + cardW - tagW - 14;

          ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
          drawRoundRect(ctx, tagX, cardY + 12, tagW, 24, 6, true, true);

          ctx.fillStyle = item.color || '#c084fc';
          ctx.fillText(item.tag, tagX + 8, cardY + 28);
        }

        // Aliases (si tiene)
        let textStartY = cardY + 54;
        if (item.aliases) {
          ctx.font = 'italic 11px "Plus Jakarta Sans", sans-serif';
          ctx.fillStyle = '#a78bfa';
          ctx.fillText(`Aliases: ${item.aliases}`, cardX + 16, textStartY);
          textStartY += 16;
        }

        // Descripción con ajuste de línea
        ctx.font = '13px "Plus Jakarta Sans", sans-serif';
        ctx.fillStyle = '#cbd5e1';
        wrapText(ctx, item.desc, cardX + 16, textStartY, cardW - 32, 17);
      }

      const rowsCount = Math.ceil(sec.items.length / 2);
      currentY += rowsCount * (cardH + gap) + 16;
    });

    // 4. Footer
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, totalHeight - 50);
    ctx.lineTo(width - padding, totalHeight - 50);
    ctx.stroke();

    ctx.font = '12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText('🎂 Sistema de Cumpleaños de CapiLuisXavi · Creado para @yocapi_pr · twitch.tv/yocapi_pr', padding, totalHeight - 26);

    ctx.font = 'bold 12px "Plus Jakarta Sans", sans-serif';
    ctx.fillStyle = '#94a3b8';
    const tagRight = '¡Escribe en el chat durante el directo! ✨';
    const tagRightW = ctx.measureText(tagRight).width;
    ctx.fillText(tagRight, width - padding - tagRightW, totalHeight - 26);

    return canvas.toDataURL('image/png');
  }

  // Elementos del Modal
  const modalPreview = document.getElementById('modal-cmd-image-preview');
  const imgPreviewTag = document.getElementById('cmd-img-preview-tag');
  const modalTitle = document.getElementById('cmd-img-modal-title');
  const modalSub = document.getElementById('cmd-img-modal-sub');
  const modalIcon = document.getElementById('cmd-img-modal-icon');
  const btnDownload = document.getElementById('btn-download-cmd-img');
  const btnCloseX = document.getElementById('btn-close-cmd-img-modal');
  const btnCloseBtn = document.getElementById('btn-close-cmd-img-modal-btn');

  let currentImageDataUrl = '';
  let currentDownloadFileName = 'comandos-twitch.png';

  function openImagePreviewModal(type) {
    if (!modalPreview || !imgPreviewTag) return;

    if (type === 'community') {
      modalIcon.textContent = '📸';
      modalTitle.textContent = 'Comandos de la Comunidad y Chat (PNG)';
      modalSub.textContent = 'Infografía con los comandos que pueden usar todos los espectadores en el chat (registro, alertas, consultas).';
      currentDownloadFileName = 'comandos-comunidad-yocapi.png';
    } else if (type === 'mods') {
      modalIcon.textContent = '🛡️';
      modalTitle.textContent = 'Comandos de Streamer y Moderadores (PNG)';
      modalSub.textContent = 'Infografía con los comandos protegidos para @yocapi_pr y mods (modo grabación, control de alertas).';
      currentDownloadFileName = 'comandos-mods-yocapi.png';
    } else {
      modalIcon.textContent = '🖼️';
      modalTitle.textContent = 'Lista Maestra Completa de Comandos (Banner HD)';
      modalSub.textContent = 'Infografía completa con ambas categorías separadas (Comunidad y Moderación).';
      currentDownloadFileName = 'comandos-twitch-yocapi-completo.png';
    }

    // Renderizar Canvas
    currentImageDataUrl = renderCommandsCanvas(type);
    imgPreviewTag.src = currentImageDataUrl;

    modalPreview.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    if (typeof showToast === 'function') {
      showToast('🎨 Imagen generada en alta resolución', 'success');
    }
  }

  function closeImagePreviewModal() {
    if (!modalPreview) return;
    modalPreview.style.display = 'none';
    document.body.style.overflow = '';
  }

  function triggerDownload() {
    if (!currentImageDataUrl) return;
    const link = document.createElement('a');
    link.download = currentDownloadFileName;
    link.href = currentImageDataUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    if (typeof showToast === 'function') {
      showToast('📥 ¡Descarga iniciada: ' + currentDownloadFileName + '!', 'success');
    }
  }

  // Event Listeners para los botones del header
  const btnExportChat = document.getElementById('btn-export-cmd-img-chat');
  if (btnExportChat) {
    btnExportChat.addEventListener('click', () => openImagePreviewModal('community'));
  }

  const btnExportMods = document.getElementById('btn-export-cmd-img-mods');
  if (btnExportMods) {
    btnExportMods.addEventListener('click', () => openImagePreviewModal('mods'));
  }

  const btnExportAll = document.getElementById('btn-export-cmd-img-all');
  if (btnExportAll) {
    btnExportAll.addEventListener('click', () => openImagePreviewModal('all'));
  }

  // Event Listeners del Modal
  if (btnDownload) {
    btnDownload.addEventListener('click', triggerDownload);
  }
  if (btnCloseX) {
    btnCloseX.addEventListener('click', closeImagePreviewModal);
  }
  if (btnCloseBtn) {
    btnCloseBtn.addEventListener('click', closeImagePreviewModal);
  }
  if (modalPreview) {
    modalPreview.addEventListener('click', (e) => {
      if (e.target === modalPreview) closeImagePreviewModal();
    });
  }
})();

// ─── PERSISTENCIA EN LA NUBE & RESPALDO DE CONFIGURACIÓN ─────────────────────
(function initCloudBackup() {
  const btnBackup = document.getElementById('btn-backup-config');
  const btnRestore = document.getElementById('btn-restore-config');
  const inputRestore = document.getElementById('input-restore-config');

  if (btnBackup) {
    btnBackup.addEventListener('click', async () => {
      try {
        btnBackup.disabled = true;
        btnBackup.innerHTML = '⏳ Descargando...';
        const res = await authFetch('/api/dashboard/backup-config');
        const data = await res.json();

        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const dateStr = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `yocapi_config_backup_${dateStr}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        showToast('📥 ¡Copia de seguridad descargada exitosamente!', 'success');
      } catch (err) {
        showToast('Error al descargar copia de seguridad', 'error');
      } finally {
        btnBackup.disabled = false;
        btnBackup.innerHTML = '<span>📥</span><span>Descargar Copia (.json)</span>';
      }
    });
  }

  if (btnRestore && inputRestore) {
    btnRestore.addEventListener('click', () => {
      inputRestore.click();
    });

    inputRestore.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;

      try {
        btnRestore.disabled = true;
        btnRestore.innerHTML = '⏳ Restaurando...';
        const text = await file.text();
        const json = JSON.parse(text);

        const res = await authFetch('/api/dashboard/restore-config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(json)
        });
        const result = await res.json();

        if (result.success) {
          showToast('☁️ ¡Configuración restaurada y guardada en Firestore!', 'success');
          if (typeof loadStats === 'function') loadStats();
          if (typeof loadFelicitationStatus === 'function') loadFelicitationStatus();
          if (typeof loadBirthdayAlertsStatus === 'function') loadBirthdayAlertsStatus();
        } else {
          showToast(result.error || 'Error al restaurar configuración', 'error');
        }
      } catch (err) {
        showToast('Archivo JSON no válido o dañado', 'error');
      } finally {
        btnRestore.disabled = false;
        btnRestore.innerHTML = '<span>📤</span><span>Restaurar Copia</span>';
        inputRestore.value = '';
      }
    });
  }

  // ─── Click-to-copy interactivo para comandos y ejemplos ──────────────────
  document.addEventListener('click', (e) => {
    const copyTarget = e.target.closest('.cmd-btn-copy') ||
      e.target.closest('.cmd-example-code') ||
      e.target.closest('.cmd-alias-pill');
    if (!copyTarget) return;

    let textToCopy = copyTarget.getAttribute('data-copy');
    if (!textToCopy) {
      textToCopy = copyTarget.textContent.trim().replace(/^📋\s*Copiar\s*/i, '');
    }
    if (!textToCopy) return;

    navigator.clipboard.writeText(textToCopy).then(() => {
      const isBtn = copyTarget.classList.contains('cmd-btn-copy');
      const originalHtml = copyTarget.innerHTML;
      copyTarget.classList.add('copied');
      if (isBtn) {
        copyTarget.innerHTML = '<span>✓</span> ¡Copiado!';
      }
      showToast(`Copiado: ${textToCopy}`, 'success');
      setTimeout(() => {
        copyTarget.classList.remove('copied');
        if (isBtn) copyTarget.innerHTML = originalHtml;
      }, 2000);
    }).catch(() => {
      showToast('No se pudo copiar al portapapeles', 'error');
    });
  });
})();

// ─── PIZARRÓN INTERACTIVO DE MODS (ACCESO Y CONTROL DESDE DASHBOARD) ─────────
async function loadPizarronAccess() {
  try {
    const res = await authFetch('/api/dashboard/pizarron-access');
    const data = await res.json();
    if (!data.success) return;

    const pinInp = document.getElementById('dash-piz-pin-input');
    const invInp = document.getElementById('dash-piz-invite-url');
    const badge = document.getElementById('dash-piz-status-badge');

    if (pinInp) pinInp.value = data.modPin || '';
    if (invInp) invInp.value = `${window.location.origin}${data.invitePath}`;
    if (badge && data.state) {
      if (data.state.visible) {
        badge.textContent = '🟢 Visible en Stream';
        badge.style.background = 'rgba(16, 185, 129, 0.2)';
        badge.style.color = '#34d399';
        badge.style.borderColor = 'rgba(16, 185, 129, 0.4)';
      } else {
        badge.textContent = '⚪ Oculto en Stream';
        badge.style.background = 'rgba(148, 163, 184, 0.2)';
        badge.style.color = '#94a3b8';
        badge.style.borderColor = 'rgba(148, 163, 184, 0.4)';
      }
    }
  } catch (err) {
    console.warn('Error cargando acceso del pizarrón:', err);
  }
}

(function initDashboardPizarron() {
  const btnSavePin = document.getElementById('btn-dash-piz-save-pin');
  const btnCopyInvite = document.getElementById('btn-dash-piz-copy-invite');
  const btnToggle = document.getElementById('btn-dash-piz-toggle');
  const btnClear = document.getElementById('btn-dash-piz-clear');

  btnSavePin?.addEventListener('click', async () => {
    const pin = document.getElementById('dash-piz-pin-input')?.value?.trim();
    if (!pin || pin.length < 4) {
      return showToast('La clave debe tener al menos 4 caracteres', 'error');
    }
    const res = await authFetch('/api/dashboard/pizarron-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modPin: pin })
    });
    const data = await res.json();
    if (data.success) {
      showToast(data.message, 'success');
      loadPizarronAccess();
    } else {
      showToast(data.error || 'Error guardando clave', 'error');
    }
  });

  btnCopyInvite?.addEventListener('click', () => {
    const url = document.getElementById('dash-piz-invite-url')?.value;
    if (!url) return;
    navigator.clipboard.writeText(url).then(() => {
      showToast('🔗 Link privado para moderadores copiado', 'success');
    }).catch(() => showToast('No se pudo copiar', 'error'));
  });

  btnToggle?.addEventListener('click', async () => {
    const stRes = await authFetch('/api/pizarron/state');
    const stData = await stRes.json();
    const nextVis = !(stData.state && stData.state.visible);
    await authFetch('/api/pizarron/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visible: nextVis })
    });
    showToast(nextVis ? '🎨 Pizarrón mostrado en OBS' : '🙈 Pizarrón ocultado de OBS', 'success');
    loadPizarronAccess();
  });

  btnClear?.addEventListener('click', async () => {
    await authFetch('/api/pizarron/clear-all', { method: 'POST' });
    showToast('🧹 Contenido del Pizarrón limpiado', 'success');
    loadPizarronAccess();
  });
})();

