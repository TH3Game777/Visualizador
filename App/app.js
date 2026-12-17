(() => {
  const $ = (selector) => document.querySelector(selector);
  const construction = $('#construction-screen');
  const gallery = $('#gallery-screen');
  const viewportMeta = $('meta[name="viewport"]');
  const normalViewport = viewportMeta ? viewportMeta.content : '';
  const stage = $('#viewer-stage');
  const content = $('#viewer-content');
  const loading = $('#loading');
  const emptyState = $('#empty-state');
  const errorPanel = $('#error-panel');
  const errorMessage = $('#error-message');
  const state = {
    items: [],
    total: 0,
    currentIndex: -1,
    targetIndex: 0,
    seed: '',
    catalogKnown: false,
    pendingFetch: null,
  };
  // Retirar la ruta que podían conservar ediciones anteriores del visor.
  function clearLegacy() {
    try { localStorage.removeItem('visualizador-last-first'); } catch {}
    try { sessionStorage.removeItem('visualizador-last-first'); } catch {}
  }
  clearLegacy();
  let generation=0;
  let unlocked = false;
  let focusLost = false;
  let tapQueue = Promise.resolve();

  function lockForFocusLoss() {
    if (focusLost) return;
    focusLost = true;
    generation++;
    clearLegacy();
    performance.clearResourceTimings?.();
    state.seed='';
    press=null;
    errorMessage.textContent='';
    $('#viewer-position').textContent='';
    const active=content.querySelector('video');
    if(active) { active.pause(); active.removeAttribute('src'); active.load(); }
    if (unlocked) {
      unlocked = false;
      setZoomLock(true);
      gallery.hidden = true;
      construction.hidden = false;
      content.replaceChildren();
      loading.hidden = true;
      errorPanel.hidden = true;
      emptyState.hidden = true;
      state.items = [];
      state.total = 0;
      state.currentIndex = -1;
      state.targetIndex = 0;
      state.catalogKnown = false;
      state.pendingFetch = null;
    }
    fetch('/api/access/lock', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      keepalive: true,
    }).catch(() => {});
  }

  function restoreLockedPage() {
    if (!focusLost || document.visibilityState === 'hidden') return;
    focusLost = false;
    location.replace('/');
  }

  window.addEventListener('blur', lockForFocusLoss);
  window.addEventListener('pagehide', lockForFocusLoss);
  window.addEventListener('focus', restoreLockedPage);
  window.addEventListener('pageshow', restoreLockedPage);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') lockForFocusLoss();
    else restoreLockedPage();
  });

  function setZoomLock(active) {
    if (!viewportMeta) return;
    viewportMeta.content = active
      ? 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'
      : normalViewport;
  }

  function preventLockedZoom(event) {
    if (!unlocked && event.cancelable) event.preventDefault();
  }

  setZoomLock(true);
  ['touchend', 'gesturestart', 'gesturechange', 'gestureend'].forEach((eventName) => {
    construction.addEventListener(eventName, preventLockedZoom, { passive: false });
  });

  function makeSeed() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      return globalThis.crypto.randomUUID();
    }
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
  }

  function sendTap(time) {
    const visit=generation;
    tapQueue = tapQueue
      .then(async () => {
        if (visit!==generation || focusLost) return;
        const response = await fetch('/api/access/tap', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ time }),
        });
        const result = await response.json().catch(() => ({}));
        if (result.unlocked && visit===generation && !focusLost) openGallery();
      })
      .catch(() => {});
  }

  let press = null;
  construction.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    press = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      startedAt: performance.now(),
    };
  }, { passive: true });
  construction.addEventListener('pointerup', (event) => {
    if (!press || press.id !== event.pointerId) return;
    const currentPress = press;
    press = null;
    const moved = Math.hypot(event.clientX - currentPress.x, event.clientY - currentPress.y);
    const duration = performance.now() - currentPress.startedAt;
    if (moved <= 18 && duration <= 500) sendTap(performance.now());
  }, { passive: true });
  construction.addEventListener('pointercancel', () => { press = null; }, { passive: true });

  function openGallery() {
    if (unlocked) return;
    unlocked = true;
    setZoomLock(false);
    construction.hidden = true;
    gallery.hidden = false;
    state.seed = makeSeed();
    void showIndex(0);
  }

  async function request(url) {
    const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.error || ('Error ' + response.status));
    }
    return response;
  }

  async function fetchNextItem() {
    if (state.pendingFetch) return state.pendingFetch;
    const params = new URLSearchParams({
      seed: state.seed,
      offset: String(state.items.length),
      limit: '1',
    });

    const visit=generation;
    state.pendingFetch = (async () => {
      try {
        const response = await request('/api/images?' + params);
        const result = await response.json();
        if (!unlocked || visit!==generation) return;
        state.catalogKnown = true;
        state.total = result.total;
        state.items.push(...result.items);

      } catch (error) {
        if (!unlocked || visit!==generation) return;
        errorMessage.textContent = error.message;
        errorPanel.hidden = false;
        throw error;
      } finally {
        state.pendingFetch = null;
      }
    })();
    return state.pendingFetch;
  }

  async function ensureItem(index) {
    while (unlocked && state.items.length <= index && (!state.catalogKnown || state.items.length < state.total)) {
      try {
        await fetchNextItem();
      } catch {
        return false;
      }
    }
    return Boolean(state.items[index]);
  }

  function renderCurrent() {
    const item = state.items[state.currentIndex];
    if (!item) return;
    content.replaceChildren();
    loading.hidden = false;
    errorPanel.hidden = true;
    emptyState.hidden = true;

    const media = document.createElement(item.kind === 'video' ? 'video' : 'img');
    media.className = 'current-media';
    if (item.kind === 'video') {
      media.controls = true;
      media.playsInline = true;
      media.preload = 'metadata';
      media.setAttribute('aria-label', 'Reproductor de video');
      media.addEventListener('loadedmetadata', () => { loading.hidden = true; }, { once: true });
      let triedOriginal = false;
      media.addEventListener('error', () => {
        if (!media.isConnected) return;
        if (item.originalUrl && !triedOriginal) {
          triedOriginal = true;
          loading.hidden = false;
          media.addEventListener('loadedmetadata', () => { loading.hidden = true; }, { once: true });
          media.src = item.originalUrl;
          return;
        }
        loading.hidden = true;
        errorMessage.textContent = 'No se pudo reproducir este video en el navegador.';
        errorPanel.hidden = false;
      });
    } else {
      media.alt = '';
      media.decoding = 'async';
      media.addEventListener('load', () => { loading.hidden = true; }, { once: true });
      media.addEventListener('error', () => {
        loading.hidden = true;
        errorMessage.textContent = 'No se pudo cargar esta foto.';
        errorPanel.hidden = false;
      }, { once: true });
    }
    media.src = item.url;
    content.append(media);
    $('#viewer-position').textContent = (state.currentIndex + 1) + ' / ' + state.total;
    $('#viewer-prev').disabled = state.currentIndex <= 0;
    $('#viewer-next').disabled = state.currentIndex >= state.total - 1;
  }

  async function showIndex(index) {
    if (index < 0) return;
    state.targetIndex = index;
    errorPanel.hidden = true;
    loading.hidden = false;
    const exists = await ensureItem(index);
    if (!unlocked) return;
    if (!exists) {
      loading.hidden = true;
      if (state.catalogKnown && state.total === 0) emptyState.hidden = false;
      return;
    }
    state.currentIndex = index;
    renderCurrent();
  }

  function move(direction) {
    void showIndex(state.currentIndex + direction);
  }

  $('#viewer-prev').addEventListener('click', () => move(-1));
  $('#viewer-next').addEventListener('click', () => move(1));
  $('#retry').addEventListener('click', () => {
    errorPanel.hidden = true;
    loading.hidden = false;
    void showIndex(state.targetIndex);
  });
  document.addEventListener('keydown', (event) => {
    if (!unlocked) return;
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
  });

  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartedOnVideo = false;
  stage.addEventListener('touchstart', (event) => {
    touchStartX = event.changedTouches[0].clientX;
    touchStartY = event.changedTouches[0].clientY;
    touchStartedOnVideo = Boolean(event.target.closest('video'));
  }, { passive: true });
  stage.addEventListener('touchend', (event) => {
    if (touchStartedOnVideo) return;
    const distanceX = event.changedTouches[0].clientX - touchStartX;
    const distanceY = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(distanceX) > 60 && Math.abs(distanceX) > Math.abs(distanceY)) {
      move(distanceX < 0 ? 1 : -1);
    }
  }, { passive: true });

  // La galería se carga en openGallery() al acertar el patrón; antes no se pide nada (evita el 403 con la portada).
})();
