/**
 * Yocapi Stream System — Controlador del Pizarrón Interactivo en Vivo 🎨
 */

(function () {
  let boardState = null;
  let lastServerState = null;
  let draftMode = false;
  let authRole = null;
  let editorNick = 'Moderador';
  let eventSource = null;

  // Estado del previsualizador de imagen antes del stream
  let previewVerifiedSrc = '';
  let stagedImages = [];
  try {
    stagedImages = JSON.parse(localStorage.getItem('yocapi_piz_staged_media') || '[]');
    if (!Array.isArray(stagedImages)) stagedImages = [];
  } catch {
    stagedImages = [];
  }

  // Herramienta activa de dibujo
  let activeTool = 'pen';
  let activeColor = '#ffffff';
  let activeSize = 5;
  let activeNoteStyle = 'purple';

  // Estado de dibujo local
  let isDrawing = false;
  let currentPoints = [];
  let previewSnapshot = null;
  let pendingTextPoint = null;

  // Referencias DOM
  const authGate = document.getElementById('piz-auth-gate');
  const studioEl = document.getElementById('piz-studio');
  const loginForm = document.getElementById('piz-login-form');
  const loginNickInput = document.getElementById('piz-login-nick');
  const loginKeyInput = document.getElementById('piz-login-key');
  const loginErrorEl = document.getElementById('piz-login-error');

  const roleBadge = document.getElementById('piz-role-badge');
  const lastEditorEl = document.getElementById('piz-last-editor');
  const obsPill = document.getElementById('piz-obs-pill');
  const obsText = document.getElementById('piz-obs-text');

  const btnToggleLive = document.getElementById('btn-toggle-live-board');
  const liveBtnText = document.getElementById('piz-live-btn-text');
  const btnModeBoard = document.getElementById('btn-mode-board');
  const btnModeTransparent = document.getElementById('btn-mode-transparent');

  const stageViewport = document.getElementById('piz-stage-viewport');
  const drawCanvas = document.getElementById('piz-draw-canvas');
  const stageStickers = document.getElementById('piz-stage-stickers');
  const widgetsPreview = document.getElementById('piz-stage-widgets-preview');
  const strokesCountEl = document.getElementById('piz-strokes-count');
  const stageModeHint = document.getElementById('piz-stage-mode-hint');

  const inlineTextBox = document.getElementById('piz-inline-text-box');
  const inlineTextInput = document.getElementById('piz-inline-text-input');

  const LOGICAL_W = 960;
  const LOGICAL_H = 540;
  drawCanvas.width = LOGICAL_W;
  drawCanvas.height = LOGICAL_H;
  const ctx = drawCanvas.getContext('2d');

  // ─── Toast & Helpers ──────────────────────────────────────────────────
  function showToast(msg, icon = '✨') {
    const cont = document.getElementById('piz-toast-container');
    if (!cont) return;
    const t = document.createElement('div');
    t.className = 'piz-toast';
    t.textContent = `${icon} ${msg}`;
    cont.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity 0.25s ease';
      setTimeout(() => t.remove(), 260);
    }, 3000);
  }

  function applyDraftMutation(url, body = {}) {
    if (!boardState) return { success: false };
    const s = boardState;

    if (url === '/api/pizarron/config') {
      if (typeof body.visible === 'boolean') s.visible = body.visible;
      if (body.displayMode) s.displayMode = body.displayMode;
      if (body.theme) s.theme = body.theme;
      if (typeof body.title === 'string') s.title = body.title.slice(0, 60);
      if (body.position) s.position = { ...(s.position || {}), ...body.position };
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/stroke') {
      if (body.action === 'undo') {
        s.strokes = (s.strokes || []).slice(0, -1);
      } else if (body.action === 'clear') {
        s.strokes = [];
      } else if (body.stroke) {
        const st = { ...body.stroke, id: `draft_st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
        s.strokes = [...(s.strokes || []), st];
        syncUIWithState(s);
        return { success: true, stroke: st };
      }
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/stickers') {
      if (body.action === 'clear') {
        s.stickers = [];
      } else if (body.action === 'remove') {
        s.stickers = (s.stickers || []).filter(k => k.id !== body.id);
      } else if (body.action === 'update') {
        const t = (s.stickers || []).find(k => k.id === body.id);
        if (t) Object.assign(t, body);
      } else {
        const content = body.kind === 'emoji' ? body.content : (body.src || body.content);
        const stk = {
          id: `draft_stk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          kind: body.kind || 'image',
          content,
          label: body.label || '',
          x: body.x ?? 0.5,
          y: body.y ?? 0.5,
          scale: body.scale ?? 1,
          rotation: body.rotation ?? 0
        };
        s.stickers = [...(s.stickers || []), stk];
      }
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/note') {
      s.note = { ...(s.note || {}), ...body };
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/counters') {
      s.counters = s.counters || [];
      if (body.action === 'add') {
        s.counters.push({
          id: `draft_cnt_${Date.now()}`,
          emoji: body.emoji || '🔢',
          label: body.label || 'Contador',
          value: body.value || 0
        });
      } else if (body.action === 'remove') {
        s.counters = s.counters.filter(c => c.id !== body.id);
      } else if (body.action === 'update') {
        const c = s.counters.find(x => x.id === body.id);
        if (c) {
          if (typeof body.delta === 'number') c.value += body.delta;
          else if (body.value !== undefined) c.value = body.value;
        }
      }
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/checklist') {
      s.checklist = s.checklist || [];
      if (body.action === 'add') {
        s.checklist.push({ id: `draft_chk_${Date.now()}`, text: body.text, done: false });
      } else if (body.action === 'toggle') {
        const it = s.checklist.find(x => x.id === body.id);
        if (it) it.done = typeof body.done === 'boolean' ? body.done : !it.done;
      } else if (body.action === 'remove') {
        s.checklist = s.checklist.filter(x => x.id !== body.id);
      } else if (body.action === 'clear_done') {
        s.checklist = s.checklist.filter(x => !x.done);
      }
      syncUIWithState(s);
      return { success: true, state: s };
    }
    if (url === '/api/pizarron/clear-all') {
      s.strokes = [];
      s.stickers = [];
      s.note = { ...(s.note || {}), enabled: false, text: '' };
      s.counters = [];
      s.checklist = [];
      syncUIWithState(s);
      return { success: true, state: s };
    }
    return null;
  }

  async function apiPost(url, body = {}) {
    if (draftMode && !['/api/pizarron/effect', '/api/pizarron/publish', '/api/pizarron/media/upload'].includes(url)) {
      const handled = applyDraftMutation(url, body);
      if (handled) return handled;
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Board-Editor': editorNick || 'Moderador'
      },
      body: JSON.stringify(body)
    });
    if (res.status === 403) {
      showAuthGate();
      throw new Error('Sesión expirada');
    }
    return res.json();
  }

  function sanitizeImgSrc(src) {
    if (!src || typeof src !== 'string') return '';
    const trimmed = src.trim();
    if ((trimmed.startsWith('/img/') || trimmed.startsWith('/api/pizarron/media/')) && !trimmed.includes('..')) {
      return trimmed;
    }
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      return `/api/pizarron/image-proxy?url=${encodeURIComponent(trimmed)}`;
    }
    return '';
  }

  function updateObsBadge(count) {
    if (!obsPill || !obsText) return;
    if (count > 0) {
      obsPill.className = 'piz-obs-pill online';
      obsText.textContent = `OBS: Conectado (${count})`;
    } else {
      obsPill.className = 'piz-obs-pill offline';
      obsText.textContent = 'OBS: Desconectado';
    }
  }

  // ─── Auth Flow ────────────────────────────────────────────────────────
  function showAuthGate() {
    if (eventSource) {
      eventSource.close();
      eventSource = null;
    }
    studioEl.style.display = 'none';
    authGate.style.display = 'flex';
  }

  function showStudio(role, nick) {
    authRole = role;
    editorNick = nick || (role === 'streamer' ? 'yocapi_pr' : 'Moderador');
    authGate.style.display = 'none';
    studioEl.style.display = 'flex';
    roleBadge.textContent = role === 'streamer' ? `👑 Streamer (${editorNick})` : `🛡️ Mod (${editorNick})`;
    connectBoardSSE();
  }

  async function checkAuth() {
    try {
      const res = await fetch('/api/pizarron/auth-status');
      const data = await res.json();
      updateObsBadge(data.activeOverlayCount || 0);
      if (data.authenticated) {
        showStudio(data.role, data.nick);
      } else {
        showAuthGate();
      }
    } catch {
      showAuthGate();
    }
  }

  document.getElementById('btn-toggle-key-vis')?.addEventListener('click', () => {
    loginKeyInput.type = loginKeyInput.type === 'password' ? 'text' : 'password';
  });

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginErrorEl.style.display = 'none';
    const key = loginKeyInput.value.trim();
    const nick = loginNickInput.value.trim();
    try {
      const res = await fetch('/api/pizarron/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, nick })
      });
      const data = await res.json();
      if (data.success) {
        loginKeyInput.value = '';
        showStudio(data.role, data.nick);
        showToast('¡Bienvenido al Pizarrón en Vivo!', '🎨');
      } else {
        loginErrorEl.textContent = data.error || 'Clave incorrecta';
        loginErrorEl.style.display = 'block';
      }
    } catch {
      loginErrorEl.textContent = 'Error de conexión con el servidor';
      loginErrorEl.style.display = 'block';
    }
  });

  document.getElementById('btn-piz-logout')?.addEventListener('click', async () => {
    await fetch('/api/pizarron/logout', { method: 'POST' });
    showAuthGate();
  });

  // ─── SSE Real-time Sync ───────────────────────────────────────────────
  function connectBoardSSE() {
    if (eventSource) eventSource.close();
    eventSource = new EventSource('/api/pizarron/stream');

    eventSource.onmessage = (ev) => {
      try {
        const data = JSON.parse(ev.data);
        if (data.type === 'ping') return;
        if (data.type === 'pizarron_connected') {
          updateObsBadge(data.activeOverlayCount || 0);
          if (data.state) {
            lastServerState = JSON.parse(JSON.stringify(data.state));
            if (!draftMode) syncUIWithState(data.state);
          }
          return;
        }
        if (data.type === 'pizarron_state' && data.state) {
          lastServerState = JSON.parse(JSON.stringify(data.state));
          if (!draftMode) syncUIWithState(data.state);
          return;
        }
        if (data.type === 'pizarron_stroke_add' && data.stroke) {
          if (lastServerState) {
            if (!Array.isArray(lastServerState.strokes)) lastServerState.strokes = [];
            if (!lastServerState.strokes.some(s => s.id === data.stroke.id)) {
              lastServerState.strokes.push(data.stroke);
            }
          }
          if (!draftMode && boardState) {
            if (!Array.isArray(boardState.strokes)) boardState.strokes = [];
            if (!boardState.strokes.some(s => s.id === data.stroke.id)) {
              boardState.strokes.push(data.stroke);
              drawStroke(ctx, data.stroke, LOGICAL_W, LOGICAL_H);
              updateCountsBadge();
            }
          }
          return;
        }
        if (data.type === 'pizarron_sticker_move' && data.id) {
          if (lastServerState && Array.isArray(lastServerState.stickers)) {
            const ls = lastServerState.stickers.find(s => s.id === data.id);
            if (ls) { ls.x = data.x; ls.y = data.y; }
          }
          if (!draftMode && boardState && Array.isArray(boardState.stickers)) {
            const bs = boardState.stickers.find(s => s.id === data.id);
            if (bs) { bs.x = data.x; bs.y = data.y; }
            const el = stageStickers?.querySelector(`[data-sticker-id="${CSS.escape(data.id)}"]`);
            if (el && !el.dataset.dragging) {
              el.style.left = `${data.x * 100}%`;
              el.style.top = `${data.y * 100}%`;
              const inside = data.x >= 0 && data.x <= 1 && data.y >= 0 && data.y <= 1;
              el.classList.toggle('is-onscreen', inside);
              el.classList.toggle('is-backstage', !inside);
              const pill = el.querySelector('.piz-stk-state-pill');
              if (pill) pill.textContent = inside ? '🟢 En vivo' : '🙈 Fuera';
            }
          }
          return;
        }
      } catch (_) {}
    };

    eventSource.onerror = () => {
      eventSource.close();
      setTimeout(() => {
        if (studioEl.style.display !== 'none') connectBoardSSE();
      }, 4000);
    };
  }

  // Periodically refresh OBS connection count
  setInterval(async () => {
    if (studioEl.style.display === 'none') return;
    try {
      const res = await fetch('/api/pizarron/auth-status');
      const data = await res.json();
      updateObsBadge(data.activeOverlayCount || 0);
    } catch (_) {}
  }, 15000);

  // ─── Renderizado Canvas & Estado ──────────────────────────────────────
  function drawStroke(targetCtx, stroke, w, h) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
    const pts = stroke.points;
    targetCtx.save();
    targetCtx.lineCap = 'round';
    targetCtx.lineJoin = 'round';

    if (stroke.tool === 'eraser') {
      targetCtx.globalCompositeOperation = 'destination-out';
      targetCtx.strokeStyle = 'rgba(0,0,0,1)';
      targetCtx.lineWidth = (stroke.size || 10) * 2.2;
    } else if (stroke.tool === 'highlighter') {
      targetCtx.globalAlpha = 0.38;
      targetCtx.strokeStyle = stroke.color || '#fbbf24';
      targetCtx.lineWidth = (stroke.size || 8) * 2.4;
    } else {
      targetCtx.strokeStyle = stroke.color || '#ffffff';
      targetCtx.lineWidth = stroke.size || 4;
    }

    if (stroke.tool === 'text' && stroke.text) {
      const p = pts[0];
      const fontSize = Math.max(16, Math.round((stroke.size || 6) * 4.2));
      targetCtx.font = `800 ${fontSize}px "Outfit", sans-serif`;
      targetCtx.fillStyle = stroke.color || '#ffffff';
      targetCtx.shadowColor = 'rgba(0,0,0,0.8)';
      targetCtx.shadowBlur = 5;
      targetCtx.fillText(stroke.text, p.x * w, p.y * h);
      targetCtx.restore();
      return;
    }

    if (stroke.tool === 'rect' && pts.length >= 2) {
      const s = pts[0], e = pts[pts.length - 1];
      targetCtx.strokeRect(s.x * w, s.y * h, (e.x - s.x) * w, (e.y - s.y) * h);
      targetCtx.restore();
      return;
    }

    if (stroke.tool === 'circle' && pts.length >= 2) {
      const s = pts[0], e = pts[pts.length - 1];
      const cx = ((s.x + e.x) / 2) * w;
      const cy = ((s.y + e.y) / 2) * h;
      const rx = Math.abs(e.x - s.x) * w / 2;
      const ry = Math.abs(e.y - s.y) * h / 2;
      targetCtx.beginPath();
      targetCtx.ellipse(cx, cy, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
      targetCtx.stroke();
      targetCtx.restore();
      return;
    }

    if (stroke.tool === 'arrow' && pts.length >= 2) {
      const s = pts[0], e = pts[pts.length - 1];
      const x1 = s.x * w, y1 = s.y * h;
      const x2 = e.x * w, y2 = e.y * h;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const headLen = Math.max(12, (stroke.size || 4) * 3.5);
      targetCtx.beginPath();
      targetCtx.moveTo(x1, y1);
      targetCtx.lineTo(x2, y2);
      targetCtx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
      targetCtx.moveTo(x2, y2);
      targetCtx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
      targetCtx.stroke();
      targetCtx.restore();
      return;
    }

    targetCtx.beginPath();
    targetCtx.moveTo(pts[0].x * w, pts[0].y * h);
    if (pts.length === 1) {
      targetCtx.lineTo(pts[0].x * w + 0.5, pts[0].y * h + 0.5);
    } else {
      for (let i = 1; i < pts.length; i++) {
        targetCtx.lineTo(pts[i].x * w, pts[i].y * h);
      }
    }
    targetCtx.stroke();
    targetCtx.restore();
  }

  function redrawAllStrokes() {
    ctx.clearRect(0, 0, LOGICAL_W, LOGICAL_H);
    const strokes = boardState?.strokes || [];
    strokes.forEach(s => drawStroke(ctx, s, LOGICAL_W, LOGICAL_H));
  }

  function updateCountsBadge() {
    const sCount = boardState?.strokes?.length || 0;
    const stkCount = boardState?.stickers?.length || 0;
    if (strokesCountEl) {
      strokesCountEl.textContent = `${sCount} trazos · ${stkCount} stickers`;
    }
  }

  function syncUIWithState(state) {
    boardState = state;

    // Master Live Button
    btnToggleLive.classList.toggle('is-live', !!state.visible);
    btnToggleLive.classList.toggle('is-hidden', !state.visible);
    liveBtnText.textContent = state.visible
      ? '🟢 EN STREAM (Clic para Ocultar)'
      : '🙈 Oculto — Clic para Mostrar en OBS';

    // Last editor
    if (lastEditorEl && state.lastEditedBy) {
      lastEditorEl.textContent = `Última edición por ${state.lastEditedBy}`;
    }

    // Mode Switch & Stage classes
    const isTransp = state.displayMode === 'transparent';
    btnModeBoard.classList.toggle('active', !isTransp);
    btnModeTransparent.classList.toggle('active', isTransp);

    const themes = ['theme-neon-twitch', 'theme-chalkboard', 'theme-glass-dark', 'theme-whiteboard', 'theme-cyber-pink'];
    stageViewport.classList.remove(...themes);
    stageViewport.classList.add(`theme-${state.theme || 'neon-twitch'}`);
    stageViewport.classList.toggle('mode-transparent', isTransp);

    if (stageModeHint) {
      stageModeHint.innerHTML = isTransp
        ? '✨ <strong>Modo Transparente 16:9:</strong> Tus dibujos y stickers salen directo encima de toda la pantalla de OBS.'
        : '📋 <strong>Modo Pizarrón:</strong> Todo se muestra dentro de una pizarra elegante posicionable en OBS.';
    }

    // Inputs sync (avoid overwriting while actively focused)
    const titleInp = document.getElementById('piz-board-title-input');
    if (titleInp && document.activeElement !== titleInp) {
      titleInp.value = state.title || '📌 Pizarrón del Stream';
    }

    const noteEnabled = document.getElementById('piz-note-enabled');
    const noteTitle = document.getElementById('piz-note-title');
    const noteText = document.getElementById('piz-note-text');
    if (noteEnabled) noteEnabled.checked = !!state.note?.enabled;
    if (noteTitle && document.activeElement !== noteTitle) noteTitle.value = state.note?.title || '';
    if (noteText && document.activeElement !== noteText) noteText.value = state.note?.text || '';

    activeNoteStyle = state.note?.style || 'purple';
    document.querySelectorAll('.piz-note-style-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.style === activeNoteStyle);
    });

    // Style & Position sliders
    document.querySelectorAll('.piz-theme-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.theme === (state.theme || 'neon-twitch'));
    });

    const pos = state.position || {};
    const px = Math.round(pos.posX ?? 82);
    const py = Math.round(pos.posY ?? 32);
    const pw = Math.round(pos.widthPct ?? 28);
    const pop = Math.round((pos.opacity ?? 0.94) * 100);
    document.getElementById('rng-pos-x').value = px;
    document.getElementById('val-pos-x').textContent = `${px}%`;
    document.getElementById('rng-pos-y').value = py;
    document.getElementById('val-pos-y').textContent = `${py}%`;
    document.getElementById('rng-width-pct').value = pw;
    document.getElementById('val-width-pct').textContent = `${pw}%`;
    document.getElementById('rng-opacity').value = pop;
    document.getElementById('val-opacity').textContent = `${pop}%`;

    // Render Widgets preview chips on stage
    renderStageWidgetsPreview(state);
    renderCountersList(state.counters || []);
    renderChecklist(state.checklist || []);
    renderStageStickers(state.stickers || []);
    redrawAllStrokes();
    updateCountsBadge();
  }

  function renderStageWidgetsPreview(state) {
    if (!widgetsPreview) return;
    widgetsPreview.innerHTML = '';

    if (state.note?.enabled && state.note?.text) {
      const chip = document.createElement('div');
      chip.className = 'piz-preview-chip';
      chip.textContent = `📌 ${state.note.text}`;
      widgetsPreview.appendChild(chip);
    }
    (state.counters || []).forEach(c => {
      const chip = document.createElement('div');
      chip.className = 'piz-preview-chip';
      chip.textContent = `${c.emoji} ${c.label}: ${c.value}`;
      widgetsPreview.appendChild(chip);
    });
    if (state.timer?.active) {
      const chip = document.createElement('div');
      chip.className = 'piz-preview-chip';
      chip.textContent = `${state.timer.label || '⏱️'} Activo`;
      widgetsPreview.appendChild(chip);
    }
    const doneCnt = (state.checklist || []).filter(i => i.done).length;
    if ((state.checklist || []).length > 0) {
      const chip = document.createElement('div');
      chip.className = 'piz-preview-chip';
      chip.textContent = `✅ Retos: ${doneCnt}/${state.checklist.length}`;
      widgetsPreview.appendChild(chip);
    }
  }

  function renderCountersList(counters) {
    const listEl = document.getElementById('piz-counters-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (counters.length === 0) {
      listEl.innerHTML = '<p style="font-size:0.78rem; color:var(--text-muted); text-align:center; padding:8px;">Sin contadores activos. Usa un preset arriba.</p>';
      return;
    }

    counters.forEach(c => {
      const card = document.createElement('div');
      card.className = 'piz-counter-card';

      const info = document.createElement('div');
      info.className = 'piz-counter-info';
      const em = document.createElement('span');
      em.textContent = c.emoji || '🔢';
      const lbl = document.createElement('span');
      lbl.textContent = c.label;
      info.append(em, lbl);

      const actions = document.createElement('div');
      actions.className = 'piz-counter-actions';

      const btnMinus = document.createElement('button');
      btnMinus.type = 'button';
      btnMinus.className = 'piz-btn-sm';
      btnMinus.textContent = '-1';
      btnMinus.onclick = () => apiPost('/api/pizarron/counters', { action: 'update', id: c.id, delta: -1 });

      const valBadge = document.createElement('span');
      valBadge.className = 'piz-counter-val-badge';
      valBadge.textContent = String(c.value);

      const btnPlus = document.createElement('button');
      btnPlus.type = 'button';
      btnPlus.className = 'piz-btn-sm';
      btnPlus.textContent = '+1';
      btnPlus.onclick = () => apiPost('/api/pizarron/counters', { action: 'update', id: c.id, delta: 1 });

      const btnReset = document.createElement('button');
      btnReset.type = 'button';
      btnReset.className = 'piz-btn-sm';
      btnReset.textContent = '0';
      btnReset.title = 'Reiniciar a 0';
      btnReset.onclick = () => apiPost('/api/pizarron/counters', { action: 'update', id: c.id, value: 0 });

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'piz-btn-sm warn';
      btnDel.textContent = '🗑️';
      btnDel.onclick = () => apiPost('/api/pizarron/counters', { action: 'remove', id: c.id });

      actions.append(btnMinus, valBadge, btnPlus, btnReset, btnDel);
      card.append(info, actions);
      listEl.appendChild(card);
    });
  }

  function renderChecklist(items) {
    const listEl = document.getElementById('piz-checklist-list');
    if (!listEl) return;
    listEl.innerHTML = '';

    if (items.length === 0) {
      listEl.innerHTML = '<p style="font-size:0.78rem; color:var(--text-muted); text-align:center; padding:8px;">Agrega retos u objetivos para tacharlos en vivo.</p>';
      return;
    }

    items.forEach(item => {
      const card = document.createElement('div');
      card.className = `piz-chk-card${item.done ? ' done' : ''}`;

      const left = document.createElement('label');
      left.className = 'piz-chk-left';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!item.done;
      cb.onchange = () => apiPost('/api/pizarron/checklist', { action: 'toggle', id: item.id, done: cb.checked });
      const txt = document.createElement('span');
      txt.textContent = item.text;
      left.append(cb, txt);

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'piz-btn-sm warn';
      del.textContent = '✕';
      del.onclick = () => apiPost('/api/pizarron/checklist', { action: 'remove', id: item.id });

      card.append(left, del);
      listEl.appendChild(card);
    });
  }

  function isInsideStreamFrame(x, y) {
    return x >= 0 && x <= 1 && y >= 0 && y <= 1;
  }

  function getBackstageSpawnCoords() {
    const side = Math.floor(Math.random() * 4);
    if (side === 0) return { x: -0.10, y: 0.18 + Math.random() * 0.64 }; // izquierda
    if (side === 1) return { x: 1.10, y: 0.18 + Math.random() * 0.64 };  // derecha
    if (side === 2) return { x: 0.18 + Math.random() * 0.64, y: -0.10 }; // arriba
    return { x: 0.18 + Math.random() * 0.64, y: 1.10 };                  // abajo
  }

  function renderStageStickers(stickers) {
    if (!stageStickers) return;
    stageStickers.innerHTML = '';

    stickers.forEach(stk => {
      const sx = stk.x !== undefined ? stk.x : 0.5;
      const sy = stk.y !== undefined ? stk.y : 0.5;
      const inside = isInsideStreamFrame(sx, sy);

      const item = document.createElement('div');
      item.className = `piz-stage-stk-item ${inside ? 'is-onscreen' : 'is-backstage'}`;
      item.dataset.stickerId = stk.id;
      item.style.left = `${sx * 100}%`;
      item.style.top = `${sy * 100}%`;
      item.style.transform = `translate(-50%, -50%) scale(${stk.scale || 1})`;

      const statePill = document.createElement('span');
      statePill.className = 'piz-stk-state-pill';
      statePill.textContent = inside ? '🟢 En vivo' : '🙈 Fuera';
      item.appendChild(statePill);

      if (stk.kind === 'image') {
        const safe = sanitizeImgSrc(stk.content);
        if (safe) {
          const img = document.createElement('img');
          img.referrerPolicy = 'no-referrer';
          img.src = safe;
          img.alt = stk.label || 'Sticker';
          img.onerror = () => {
            img.alt = '⚠️ Error de carga';
          };
          item.appendChild(img);
        }
      } else {
        const em = document.createElement('span');
        em.className = 'stk-emoji';
        em.textContent = stk.content || '✨';
        item.appendChild(em);
      }

      if (stk.label) {
        const lbl = document.createElement('span');
        lbl.className = 'stk-lbl';
        lbl.textContent = stk.label;
        item.appendChild(lbl);
      }

      // Controles flotantes del sticker
      const ctrls = document.createElement('div');
      ctrls.className = 'piz-stk-controls';

      const btnGrow = document.createElement('button');
      btnGrow.type = 'button';
      btnGrow.className = 'piz-stk-mini-btn';
      btnGrow.textContent = '+';
      btnGrow.title = 'Agrandar';
      btnGrow.onclick = (e) => {
        e.stopPropagation();
        apiPost('/api/pizarron/stickers', { action: 'update', id: stk.id, scale: Math.min(2.4, (stk.scale || 1) + 0.2) });
      };

      const btnShrink = document.createElement('button');
      btnShrink.type = 'button';
      btnShrink.className = 'piz-stk-mini-btn';
      btnShrink.textContent = '-';
      btnShrink.title = 'Achicar';
      btnShrink.onclick = (e) => {
        e.stopPropagation();
        apiPost('/api/pizarron/stickers', { action: 'update', id: stk.id, scale: Math.max(0.4, (stk.scale || 1) - 0.2) });
      };

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'piz-stk-mini-btn del';
      btnDel.textContent = '✕';
      btnDel.title = 'Quitar';
      btnDel.onclick = (e) => {
        e.stopPropagation();
        apiPost('/api/pizarron/stickers', { action: 'remove', id: stk.id });
      };

      ctrls.append(btnShrink, btnGrow, btnDel);
      item.appendChild(ctrls);

      // Drag & Drop del sticker en tiempo real (desde el backstage hacia el marco OBS)
      item.addEventListener('pointerdown', (e) => {
        if (e.target.closest('.piz-stk-controls')) return;
        e.stopPropagation();
        item.dataset.dragging = '1';
        item.setPointerCapture(e.pointerId);
        const rect = stageViewport.getBoundingClientRect();
        let lastLiveSent = 0;

        const onMove = (mv) => {
          const nx = Math.max(-0.32, Math.min(1.32, (mv.clientX - rect.left) / rect.width));
          const ny = Math.max(-0.32, Math.min(1.32, (mv.clientY - rect.top) / rect.height));
          item.style.left = `${nx * 100}%`;
          item.style.top = `${ny * 100}%`;
          item.dataset.nx = nx;
          item.dataset.ny = ny;

          const nowInside = isInsideStreamFrame(nx, ny);
          item.classList.toggle('is-onscreen', nowInside);
          item.classList.toggle('is-backstage', !nowInside);
          statePill.textContent = nowInside ? '🟢 En vivo' : '🙈 Fuera';

          const now = Date.now();
          if (!draftMode && now - lastLiveSent >= 65) {
            lastLiveSent = now;
            apiPost('/api/pizarron/stickers', {
              action: 'update',
              id: stk.id,
              x: nx,
              y: ny,
              live: true
            }).catch(() => {});
          }
        };

        const onUp = () => {
          delete item.dataset.dragging;
          item.removeEventListener('pointermove', onMove);
          item.removeEventListener('pointerup', onUp);
          const nx = parseFloat(item.dataset.nx);
          const ny = parseFloat(item.dataset.ny);
          if (!isNaN(nx) && !isNaN(ny)) {
            apiPost('/api/pizarron/stickers', { action: 'update', id: stk.id, x: nx, y: ny });
          }
        };

        item.addEventListener('pointermove', onMove);
        item.addEventListener('pointerup', onUp);
      });

      stageStickers.appendChild(item);
    });
  }

  // ─── Dibujo Interactivo en Canvas ─────────────────────────────────────
  function getNormalizedPoint(e) {
    const rect = drawCanvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
    };
  }

  drawCanvas.addEventListener('pointerdown', (e) => {
    if (activeTool === 'move') return;

    if (activeTool === 'text') {
      const pt = getNormalizedPoint(e);
      pendingTextPoint = pt;
      inlineTextBox.style.left = `${pt.x * 100}%`;
      inlineTextBox.style.top = `${pt.y * 100}%`;
      inlineTextBox.style.display = 'flex';
      inlineTextInput.value = '';
      setTimeout(() => inlineTextInput.focus(), 20);
      return;
    }

    inlineTextBox.style.display = 'none';
    isDrawing = true;
    drawCanvas.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e);
    currentPoints = [pt];

    if (['arrow', 'rect', 'circle'].includes(activeTool)) {
      previewSnapshot = ctx.getImageData(0, 0, LOGICAL_W, LOGICAL_H);
    }
  });

  drawCanvas.addEventListener('pointermove', (e) => {
    if (!isDrawing) return;
    const pt = getNormalizedPoint(e);

    if (['arrow', 'rect', 'circle'].includes(activeTool)) {
      if (previewSnapshot) ctx.putImageData(previewSnapshot, 0, 0);
      drawStroke(ctx, {
        tool: activeTool,
        color: activeColor,
        size: activeSize,
        points: [currentPoints[0], pt]
      }, LOGICAL_W, LOGICAL_H);
      currentPoints = [currentPoints[0], pt];
    } else {
      const prev = currentPoints[currentPoints.length - 1];
      const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      if (dist < 0.0025) return;
      currentPoints.push(pt);
      redrawAllStrokes();
      drawStroke(ctx, {
        tool: activeTool,
        color: activeColor,
        size: activeSize,
        points: currentPoints
      }, LOGICAL_W, LOGICAL_H);
    }
  });

  async function finishDrawing() {
    if (!isDrawing) return;
    isDrawing = false;
    previewSnapshot = null;

    if (currentPoints.length === 0) return;
    const stroke = {
      tool: activeTool,
      color: activeColor,
      size: activeSize,
      points: currentPoints
    };
    currentPoints = [];

    try {
      const data = await apiPost('/api/pizarron/stroke', { stroke });
      if (data.success && data.stroke && boardState) {
        if (!Array.isArray(boardState.strokes)) boardState.strokes = [];
        if (!boardState.strokes.some(s => s.id === data.stroke.id)) {
          boardState.strokes.push(data.stroke);
        }
        redrawAllStrokes();
        updateCountsBadge();
      }
    } catch (_) {}
  }

  drawCanvas.addEventListener('pointerup', finishDrawing);
  drawCanvas.addEventListener('pointercancel', finishDrawing);

  async function commitInlineText() {
    const text = inlineTextInput.value.trim();
    inlineTextBox.style.display = 'none';
    if (!text || !pendingTextPoint) return;

    const stroke = {
      tool: 'text',
      color: activeColor,
      size: activeSize,
      points: [pendingTextPoint],
      text
    };
    pendingTextPoint = null;
    const data = await apiPost('/api/pizarron/stroke', { stroke });
    if (data.success && data.stroke && boardState) {
      if (!boardState.strokes.some(s => s.id === data.stroke.id)) {
        boardState.strokes.push(data.stroke);
      }
      redrawAllStrokes();
      updateCountsBadge();
    }
  }

  document.getElementById('btn-inline-text-ok')?.addEventListener('click', commitInlineText);
  document.getElementById('btn-inline-text-cancel')?.addEventListener('click', () => {
    inlineTextBox.style.display = 'none';
    pendingTextPoint = null;
  });
  inlineTextInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitInlineText();
    } else if (e.key === 'Escape') {
      inlineTextBox.style.display = 'none';
      pendingTextPoint = null;
    }
  });

  // ─── Eventos Barra de Herramientas ────────────────────────────────────
  document.querySelectorAll('.piz-tool-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.piz-tool-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeTool = btn.dataset.tool;
      stageViewport.classList.toggle('move-mode', activeTool === 'move');
    });
  });

  document.querySelectorAll('.piz-color-swatch').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.piz-color-swatch').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeColor = btn.dataset.color;
      document.getElementById('piz-color-picker').value = activeColor;
    });
  });

  document.getElementById('piz-color-picker')?.addEventListener('input', (e) => {
    activeColor = e.target.value;
    document.querySelectorAll('.piz-color-swatch').forEach(b => b.classList.remove('active'));
  });

  document.getElementById('piz-brush-size')?.addEventListener('input', (e) => {
    activeSize = parseInt(e.target.value, 10) || 5;
    document.getElementById('piz-brush-val').textContent = `${activeSize}px`;
  });

  document.getElementById('btn-undo-stroke')?.addEventListener('click', async () => {
    await apiPost('/api/pizarron/stroke', { action: 'undo' });
  });

  document.getElementById('btn-clear-strokes')?.addEventListener('click', async () => {
    await apiPost('/api/pizarron/stroke', { action: 'clear' });
    showToast('Dibujo borrado', '🧹');
  });

  // ─── Eventos Topbar (Visibilidad, Modo, Limpiar) ──────────────────────
  btnToggleLive?.addEventListener('click', async () => {
    const nextVisible = !(boardState && boardState.visible);
    await apiPost('/api/pizarron/config', { visible: nextVisible });
    showToast(nextVisible ? '¡Pizarrón visible en el stream!' : 'Pizarrón ocultado del stream', nextVisible ? '🟢' : '🙈');
  });

  btnModeBoard?.addEventListener('click', async () => {
    await apiPost('/api/pizarron/config', { displayMode: 'board' });
    showToast('Modo Pizarrón Enmarcado activado', '📋');
  });

  btnModeTransparent?.addEventListener('click', async () => {
    await apiPost('/api/pizarron/config', { displayMode: 'transparent' });
    showToast('Modo Lienzo Transparente 16:9 activado', '✨');
  });

  document.getElementById('btn-clear-all-board')?.addEventListener('click', async () => {
    if (!confirm('¿Limpiar dibujos, stickers, notas, contadores y retos del pizarrón?')) return;
    await apiPost('/api/pizarron/clear-all');
    showToast('Pizarrón completamente limpio', '🧹');
  });

  // ─── Tabs del Dock Derecho ────────────────────────────────────────────
  document.querySelectorAll('.piz-dock-tab').forEach(tab => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.piz-dock-tab').forEach(t => t.classList.remove('active'));
      document.querySelectorAll('.piz-dock-pane').forEach(p => p.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`dock-${tab.dataset.dock}`)?.classList.add('active');
    });
  });

  // ─── Tab 1: Título & Nota Fijada ──────────────────────────────────────
  document.getElementById('btn-save-title')?.addEventListener('click', async () => {
    const title = document.getElementById('piz-board-title-input').value.trim();
    await apiPost('/api/pizarron/config', { title });
    showToast('Título actualizado', '📌');
  });

  document.querySelectorAll('.piz-note-style-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.piz-note-style-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeNoteStyle = btn.dataset.style;
    });
  });

  document.getElementById('piz-note-enabled')?.addEventListener('change', async (e) => {
    await apiPost('/api/pizarron/note', {
      enabled: e.target.checked,
      title: document.getElementById('piz-note-title').value,
      text: document.getElementById('piz-note-text').value,
      style: activeNoteStyle
    });
  });

  document.getElementById('btn-save-note')?.addEventListener('click', async () => {
    const enabled = document.getElementById('piz-note-enabled');
    if (enabled) enabled.checked = true;
    await apiPost('/api/pizarron/note', {
      enabled: true,
      title: document.getElementById('piz-note-title').value,
      text: document.getElementById('piz-note-text').value,
      style: activeNoteStyle
    });
    showToast('Nota aplicada en el Pizarrón', '📌');
  });

  document.querySelectorAll('.piz-preset-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      document.getElementById('piz-note-enabled').checked = true;
      document.getElementById('piz-note-title').value = btn.dataset.ntitle;
      document.getElementById('piz-note-text').value = btn.dataset.ntext;
      activeNoteStyle = btn.dataset.nstyle || 'purple';
      await apiPost('/api/pizarron/note', {
        enabled: true,
        title: btn.dataset.ntitle,
        text: btn.dataset.ntext,
        style: activeNoteStyle
      });
      showToast('Plantilla aplicada', '⚡');
    });
  });

  // ─── Tab 2: Contadores & Timer ────────────────────────────────────────
  document.querySelectorAll('.piz-quick-counter').forEach(btn => {
    btn.addEventListener('click', async () => {
      await apiPost('/api/pizarron/counters', {
        action: 'add',
        emoji: btn.dataset.emoji,
        label: btn.dataset.label,
        value: 0
      });
      showToast(`Contador "${btn.dataset.label}" agregado`, '🔢');
    });
  });

  document.getElementById('btn-add-counter')?.addEventListener('click', async () => {
    const emoji = document.getElementById('piz-cnt-emoji').value.trim() || '🔢';
    const label = document.getElementById('piz-cnt-label').value.trim();
    if (!label) return showToast('Escribe el nombre del contador', '⚠️');
    await apiPost('/api/pizarron/counters', { action: 'add', emoji, label, value: 0 });
    document.getElementById('piz-cnt-label').value = '';
    showToast(`Contador "${label}" añadido`, '🔢');
  });

  document.querySelectorAll('.piz-timer-preset').forEach(btn => {
    btn.addEventListener('click', async () => {
      const sec = parseInt(btn.dataset.sec, 10) || 60;
      const label = document.getElementById('piz-timer-label').value.trim() || '⏱️ Tiempo';
      await apiPost('/api/pizarron/timer', { action: 'start', durationSec: sec, label });
      showToast(`Temporizador iniciado (${Math.round(sec / 60)}m)`, '⏱️');
    });
  });

  document.getElementById('btn-timer-start')?.addEventListener('click', async () => {
    const mins = Math.max(1, parseInt(document.getElementById('piz-timer-custom-min').value, 10) || 2);
    const label = document.getElementById('piz-timer-label').value.trim() || '⏱️ Tiempo';
    await apiPost('/api/pizarron/timer', { action: 'start', durationSec: mins * 60, label });
    showToast(`Temporizador iniciado (${mins} min)`, '⏱️');
  });

  document.getElementById('btn-timer-pause')?.addEventListener('click', () => apiPost('/api/pizarron/timer', { action: 'pause' }));
  document.getElementById('btn-timer-resume')?.addEventListener('click', () => apiPost('/api/pizarron/timer', { action: 'resume' }));
  document.getElementById('btn-timer-plus1')?.addEventListener('click', () => apiPost('/api/pizarron/timer', { action: 'add', durationSec: 60 }));
  document.getElementById('btn-timer-stop')?.addEventListener('click', () => apiPost('/api/pizarron/timer', { action: 'stop' }));

  // ─── Tab 3: Checklist / Retos ─────────────────────────────────────────
  async function addChallenge() {
    const inp = document.getElementById('piz-chk-input');
    const text = inp.value.trim();
    if (!text) return;
    await apiPost('/api/pizarron/checklist', { action: 'add', text });
    inp.value = '';
  }

  document.getElementById('btn-add-chk')?.addEventListener('click', addChallenge);
  document.getElementById('piz-chk-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addChallenge();
    }
  });

  document.getElementById('btn-clear-done-chk')?.addEventListener('click', () => {
    apiPost('/api/pizarron/checklist', { action: 'clear_done' });
  });

  // ─── Tab 4: Stickers & Efectos Instantáneos ───────────────────────────
  document.querySelectorAll('.piz-sfx-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await apiPost('/api/pizarron/effect', {
        effectType: btn.dataset.effect,
        emoji: btn.dataset.emoji,
        text: btn.dataset.text,
        sound: btn.dataset.sound,
        color: btn.dataset.color
      });
      showToast(`Efecto "${btn.dataset.text}" lanzado`, btn.dataset.emoji || '⚡');
    });
  });

  document.getElementById('btn-send-pop')?.addEventListener('click', async () => {
    const emoji = document.getElementById('piz-pop-emoji').value.trim() || '🔥';
    const text = document.getElementById('piz-pop-text').value.trim();
    if (!text && !emoji) return;
    await apiPost('/api/pizarron/effect', {
      effectType: 'reaction',
      emoji,
      text,
      sound: 'pop',
      color: '#9146ff'
    });
    document.getElementById('piz-pop-text').value = '';
    showToast('Reacción lanzada al stream', emoji);
  });

  document.querySelectorAll('.piz-stk-img-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const useBackstage = document.getElementById('piz-spawn-backstage')?.checked;
      const coords = useBackstage
        ? getBackstageSpawnCoords()
        : { x: 0.3 + Math.random() * 0.4, y: 0.3 + Math.random() * 0.4 };
      await apiPost('/api/pizarron/stickers', {
        kind: 'image',
        src: btn.dataset.src,
        x: coords.x,
        y: coords.y,
        scale: 1
      });
      showToast(useBackstage ? 'Sticker listo afuera del marco — arrástralo dentro' : 'Sticker agregado al stream', '🦫');
    });
  });

  document.querySelectorAll('.piz-stk-emoji-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const useBackstage = document.getElementById('piz-spawn-backstage')?.checked;
      const coords = useBackstage
        ? getBackstageSpawnCoords()
        : { x: 0.3 + Math.random() * 0.4, y: 0.3 + Math.random() * 0.4 };
      await apiPost('/api/pizarron/stickers', {
        kind: 'emoji',
        content: btn.dataset.emoji,
        x: coords.x,
        y: coords.y,
        scale: 1
      });
    });
  });

  // ─── Previsualización y Bandeja Pre-Stream de Imágenes / GIFs ──────────
  const imgUrlInput = document.getElementById('piz-img-url');
  const imgFileInput = document.getElementById('piz-img-file');
  const imgPreviewEl = document.getElementById('piz-img-preview-el');
  const imgPreviewEmpty = document.getElementById('piz-img-preview-empty');
  const imgPreviewStatus = document.getElementById('piz-img-preview-status');
  const imgScaleRange = document.getElementById('piz-img-scale');
  const imgScaleVal = document.getElementById('val-img-scale');
  const imgLabelInput = document.getElementById('piz-img-label');
  const btnStageImg = document.getElementById('btn-stage-img');
  const btnAddImgSticker = document.getElementById('btn-add-img-sticker');
  const btnAddImgBackstage = document.getElementById('btn-add-img-backstage');
  const stagedListEl = document.getElementById('piz-staged-list');

  function setPreviewState(statusText, type = 'idle') {
    if (!imgPreviewStatus) return;
    imgPreviewStatus.textContent = statusText;
    imgPreviewStatus.className = `piz-img-preview-status${type === 'ok' ? ' ok' : (type === 'err' ? ' err' : '')}`;
  }

  function loadPreviewImage(rawSource) {
    const trimmed = String(rawSource || '').trim();
    previewVerifiedSrc = '';
    if (btnStageImg) btnStageImg.disabled = true;
    if (btnAddImgSticker) btnAddImgSticker.disabled = true;
    if (btnAddImgBackstage) btnAddImgBackstage.disabled = true;

    if (!trimmed) {
      if (imgPreviewEl) {
        imgPreviewEl.style.display = 'none';
        imgPreviewEl.removeAttribute('src');
      }
      if (imgPreviewEmpty) imgPreviewEmpty.style.display = 'flex';
      setPreviewState('Esperando imagen o URL...', 'idle');
      return;
    }

    const displaySrc = sanitizeImgSrc(trimmed);
    if (!displaySrc) {
      if (imgPreviewEl) imgPreviewEl.style.display = 'none';
      if (imgPreviewEmpty) imgPreviewEmpty.style.display = 'flex';
      setPreviewState('❌ URL inválida. Debe iniciar con http:// o https://', 'err');
      return;
    }

    setPreviewState('⏳ Cargando vista previa antes del stream...', 'idle');
    if (imgPreviewEmpty) imgPreviewEmpty.style.display = 'none';
    if (imgPreviewEl) {
      imgPreviewEl.style.display = 'block';
      imgPreviewEl.onload = () => {
        previewVerifiedSrc = trimmed;
        if (btnStageImg) btnStageImg.disabled = false;
        if (btnAddImgSticker) btnAddImgSticker.disabled = false;
        if (btnAddImgBackstage) btnAddImgBackstage.disabled = false;
        setPreviewState(`✅ Lista (${imgPreviewEl.naturalWidth}×${imgPreviewEl.naturalHeight}) — aún NO se ve en stream`, 'ok');
      };
      imgPreviewEl.onerror = () => {
        previewVerifiedSrc = '';
        imgPreviewEl.style.display = 'none';
        if (imgPreviewEmpty) imgPreviewEmpty.style.display = 'flex';
        setPreviewState('❌ No se pudo cargar esta imagen/GIF (enlace caído o bloqueado)', 'err');
      };
      imgPreviewEl.src = displaySrc;
    }
  }

  let imgPreviewDebounce = null;
  imgUrlInput?.addEventListener('input', () => {
    if (imgPreviewDebounce) clearTimeout(imgPreviewDebounce);
    imgPreviewDebounce = setTimeout(() => {
      loadPreviewImage(imgUrlInput.value);
    }, 350);
  });

  imgScaleRange?.addEventListener('input', () => {
    if (imgScaleVal) imgScaleVal.textContent = `${imgScaleRange.value}%`;
  });

  async function uploadLocalImageFile(file) {
    if (!file || !file.type.startsWith('image/')) return;
    if (file.size > 5 * 1024 * 1024) {
      return showToast('La imagen supera el límite de 5 MB', '⚠️');
    }
    setPreviewState('⏳ Subiendo imagen para vista previa...', 'idle');
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await apiPost('/api/pizarron/media/upload', { dataUrl: reader.result });
        if (res.success && res.url) {
          if (imgUrlInput) imgUrlInput.value = res.url;
          loadPreviewImage(res.url);
          showToast('Imagen cargada en vista previa', '🖼️');
        } else {
          setPreviewState(`❌ ${res.error || 'Error subiendo imagen'}`, 'err');
        }
      } catch {
        setPreviewState('❌ Error de red al subir imagen', 'err');
      }
    };
    reader.readAsDataURL(file);
  }

  imgFileInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) uploadLocalImageFile(file);
    imgFileInput.value = '';
  });

  // Pegar imagen directa con Ctrl+V desde portapapeles
  document.addEventListener('paste', (e) => {
    if (studioEl.style.display === 'none') return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          // Cambiar a la pestaña de Stickers/Imágenes automáticamente
          document.querySelector('.piz-dock-tab[data-dock="media"]')?.click();
          uploadLocalImageFile(file);
          break;
        }
      }
    }
  });

  function saveStagedImages() {
    try {
      localStorage.setItem('yocapi_piz_staged_media', JSON.stringify(stagedImages.slice(0, 15)));
    } catch (_) {}
  }

  function renderStagedList() {
    if (!stagedListEl) return;
    stagedListEl.innerHTML = '';
    if (stagedImages.length === 0) {
      stagedListEl.innerHTML = '<p style="font-size:0.74rem; color:var(--text-muted); text-align:center; padding:6px;">Sin imágenes guardadas. Previsualiza una arriba y guárdala aquí.</p>';
      return;
    }

    stagedImages.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'piz-staged-card';

      const thumb = document.createElement('img');
      thumb.className = 'piz-staged-thumb';
      thumb.referrerPolicy = 'no-referrer';
      thumb.src = sanitizeImgSrc(item.src);
      thumb.alt = item.label || 'Preview';

      const meta = document.createElement('div');
      meta.className = 'piz-staged-meta';
      meta.textContent = item.label || 'Imagen lista';

      const btnLaunch = document.createElement('button');
      btnLaunch.type = 'button';
      btnLaunch.className = 'piz-btn-accent';
      btnLaunch.style.padding = '5px 9px';
      btnLaunch.style.fontSize = '0.72rem';
      btnLaunch.textContent = '🚀 Poner';
      btnLaunch.onclick = async () => {
        await apiPost('/api/pizarron/stickers', {
          kind: 'image',
          src: item.src,
          label: item.label || '',
          x: 0.5,
          y: 0.5,
          scale: item.scale || 1
        });
        showToast('Imagen enviada al pizarrón', '🖼️');
      };

      const btnDel = document.createElement('button');
      btnDel.type = 'button';
      btnDel.className = 'piz-btn-sm warn';
      btnDel.textContent = '✕';
      btnDel.onclick = () => {
        stagedImages.splice(idx, 1);
        saveStagedImages();
        renderStagedList();
      };

      card.append(thumb, meta, btnLaunch, btnDel);
      stagedListEl.appendChild(card);
    });
  }

  btnStageImg?.addEventListener('click', () => {
    if (!previewVerifiedSrc) return;
    const scale = (parseInt(imgScaleRange?.value || '100', 10) || 100) / 100;
    const label = (imgLabelInput?.value || '').trim();
    stagedImages.unshift({ src: previewVerifiedSrc, label, scale });
    stagedImages = stagedImages.slice(0, 15);
    saveStagedImages();
    renderStagedList();
    if (imgUrlInput) imgUrlInput.value = '';
    if (imgLabelInput) imgLabelInput.value = '';
    loadPreviewImage('');
    showToast('Guardada en Bandeja Pre-Stream', '🗂️');
  });

  async function placeVerifiedImage(toBackstage = false) {
    if (!previewVerifiedSrc) return;
    const scale = (parseInt(imgScaleRange?.value || '100', 10) || 100) / 100;
    const label = (imgLabelInput?.value || '').trim();
    const coords = toBackstage ? getBackstageSpawnCoords() : { x: 0.5, y: 0.5 };
    const res = await apiPost('/api/pizarron/stickers', {
      kind: 'image',
      src: previewVerifiedSrc,
      label,
      x: coords.x,
      y: coords.y,
      scale
    });
    if (res.success) {
      if (imgUrlInput) imgUrlInput.value = '';
      if (imgLabelInput) imgLabelInput.value = '';
      loadPreviewImage('');
      showToast(toBackstage ? 'Imagen lista afuera del marco — arrástrala al stream' : 'Imagen añadida al stream', '🖼️');
    } else {
      showToast(res.error || 'No se pudo agregar imagen', '⚠️');
    }
  }

  btnAddImgBackstage?.addEventListener('click', () => placeVerifiedImage(true));
  btnAddImgSticker?.addEventListener('click', () => placeVerifiedImage(false));

  renderStagedList();

  // ─── Modo Borrador (Pre-Stream) vs En Vivo ────────────────────────────
  const btnToggleDraft = document.getElementById('btn-toggle-draft-mode');
  const draftBtnLabel = document.getElementById('piz-draft-btn-label');
  const draftBanner = document.getElementById('piz-draft-banner');
  const btnPublishDraft = document.getElementById('btn-publish-draft');
  const btnDiscardDraft = document.getElementById('btn-discard-draft');

  function setDraftMode(enabled) {
    draftMode = !!enabled;
    btnToggleDraft?.classList.toggle('active', draftMode);
    if (draftBtnLabel) draftBtnLabel.textContent = draftMode ? 'Modo Borrador: ON' : 'Modo Borrador: OFF';
    if (draftBanner) draftBanner.style.display = draftMode ? 'flex' : 'none';
  }

  btnToggleDraft?.addEventListener('click', () => {
    if (!draftMode) {
      if (boardState) lastServerState = JSON.parse(JSON.stringify(boardState));
      setDraftMode(true);
      showToast('Modo Borrador activado: edita sin afectar OBS hasta publicar', '📝');
    } else {
      setDraftMode(false);
      if (lastServerState) syncUIWithState(JSON.parse(JSON.stringify(lastServerState)));
      showToast('Modo En Vivo activado', '⚡');
    }
  });

  btnPublishDraft?.addEventListener('click', async () => {
    if (!boardState) return;
    const res = await apiPost('/api/pizarron/publish', { state: boardState });
    if (res.success && res.state) {
      lastServerState = JSON.parse(JSON.stringify(res.state));
      setDraftMode(false);
      syncUIWithState(res.state);
      showToast('¡Cambios publicados en el stream de OBS!', '🚀');
    }
  });

  btnDiscardDraft?.addEventListener('click', () => {
    setDraftMode(false);
    if (lastServerState) {
      syncUIWithState(JSON.parse(JSON.stringify(lastServerState)));
    }
    showToast('Borrador descartado', '↩️');
  });

  document.getElementById('btn-clear-stickers')?.addEventListener('click', () => {
    apiPost('/api/pizarron/stickers', { action: 'clear' });
  });

  // ─── Tab 5: Diseño & Posición ─────────────────────────────────────────
  document.querySelectorAll('.piz-theme-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await apiPost('/api/pizarron/config', { theme: btn.dataset.theme });
    });
  });

  document.querySelectorAll('.piz-snap-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const posX = parseFloat(btn.dataset.x);
      const posY = parseFloat(btn.dataset.y);
      await apiPost('/api/pizarron/config', {
        position: {
          ...(boardState?.position || {}),
          posX,
          posY
        }
      });
    });
  });

  let posDebounce = null;
  function pushPositionSliders() {
    const posX = parseFloat(document.getElementById('rng-pos-x').value);
    const posY = parseFloat(document.getElementById('rng-pos-y').value);
    const widthPct = parseFloat(document.getElementById('rng-width-pct').value);
    const opacity = parseFloat(document.getElementById('rng-opacity').value) / 100;

    document.getElementById('val-pos-x').textContent = `${posX}%`;
    document.getElementById('val-pos-y').textContent = `${posY}%`;
    document.getElementById('val-width-pct').textContent = `${widthPct}%`;
    document.getElementById('val-opacity').textContent = `${Math.round(opacity * 100)}%`;

    if (posDebounce) clearTimeout(posDebounce);
    posDebounce = setTimeout(() => {
      apiPost('/api/pizarron/config', {
        position: { posX, posY, widthPct, opacity }
      });
    }, 180);
  }

  ['rng-pos-x', 'rng-pos-y', 'rng-width-pct', 'rng-opacity'].forEach(id => {
    document.getElementById(id)?.addEventListener('input', pushPositionSliders);
  });

  // Inicializar
  checkAuth();
})();
