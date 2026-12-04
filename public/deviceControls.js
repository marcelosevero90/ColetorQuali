// public/deviceControls.js - Controle de Tela Ligada (Wake Lock) e Trava do Botão Voltar
// Usa @capacitor-community/keep-awake e @capacitor/app no Android nativo, com fallback Web/PWA.

(function (root) {
  let refCount = 0;
  let motivosAtivos = [];
  let wakeLockSentinel = null;
  let screenKeptAwake = false;
  let visibilityListenerRegistered = false;
  let backGuardInitialized = false;
  let backCallbacks = {};

  function getCapacitor() {
    return (typeof window !== 'undefined' && window.Capacitor) || root?.Capacitor || null;
  }

  function getPlugins() {
    const cap = getCapacitor();
    const plugins = cap?.Plugins || {};
    return {
      App: plugins.App || null,
      KeepAwake: plugins.KeepAwake || null
    };
  }

  async function ativarKeepAwakeInterno() {
    const { KeepAwake } = getPlugins();

    if (KeepAwake && typeof KeepAwake.keepAwake === 'function') {
      try {
        await KeepAwake.keepAwake();
      } catch (e) {
        console.warn('[DeviceControls] KeepAwake.keepAwake falhou:', e?.message || e);
      }
    }

    if (
      typeof navigator !== 'undefined' &&
      navigator.wakeLock &&
      typeof navigator.wakeLock.request === 'function' &&
      !wakeLockSentinel
    ) {
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel = sentinel || null;
        if (wakeLockSentinel && typeof wakeLockSentinel.addEventListener === 'function') {
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
          });
        }
      } catch (eWeb) {
        // Navegador pode bloquear Wake Lock sem gesto do usuário ou em contexto não seguro (HTTP)
      }
    }

    screenKeptAwake = true;
  }

  async function desativarKeepAwakeInterno() {
    const { KeepAwake } = getPlugins();

    if (KeepAwake && typeof KeepAwake.allowSleep === 'function') {
      try {
        await KeepAwake.allowSleep();
      } catch (e) {
        console.warn('[DeviceControls] KeepAwake.allowSleep falhou:', e?.message || e);
      }
    }

    if (wakeLockSentinel && typeof wakeLockSentinel.release === 'function') {
      try {
        await wakeLockSentinel.release();
      } catch (eRel) {}
      wakeLockSentinel = null;
    }

    screenKeptAwake = false;
  }

  function registrarVisibilityListener() {
    if (visibilityListenerRegistered) return;
    if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;

    visibilityListenerRegistered = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && refCount > 0) {
        ativarKeepAwakeInterno().catch(() => {});
      }
    });
  }

  async function adquirirTelaLigada(motivo = 'GERAL') {
    registrarVisibilityListener();
    const estavaZerado = refCount === 0;
    refCount += 1;
    motivosAtivos.push(String(motivo || 'GERAL'));

    if (estavaZerado) {
      await ativarKeepAwakeInterno();
    }
    return { active: refCount > 0, refCount };
  }

  async function liberarTelaLigada(motivo = 'GERAL') {
    if (refCount <= 0) {
      refCount = 0;
      motivosAtivos = [];
      return { active: false, refCount: 0 };
    }

    refCount -= 1;
    const idx = motivosAtivos.lastIndexOf(String(motivo || 'GERAL'));
    if (idx !== -1) {
      motivosAtivos.splice(idx, 1);
    } else if (motivosAtivos.length > 0) {
      motivosAtivos.pop();
    }

    if (refCount === 0) {
      await desativarKeepAwakeInterno();
    }
    return { active: refCount > 0, refCount };
  }

  async function liberarTudo() {
    refCount = 0;
    motivosAtivos = [];
    await desativarKeepAwakeInterno();
    return { active: false, refCount: 0 };
  }

  function isTelaMantidaLigada() {
    return refCount > 0 || screenKeptAwake;
  }

  function getRefCount() {
    return refCount;
  }

  async function handleBackPress() {
    const cb = backCallbacks || {};

    try {
      if (typeof cb.isCargaEmAndamento === 'function' && cb.isCargaEmAndamento()) {
        if (typeof cb.onBloqueioCarga === 'function') {
          cb.onBloqueioCarga();
        }
        return { action: 'BLOQUEADO_CARGA' };
      }

      if (typeof cb.isModalSaidaAberto === 'function' && cb.isModalSaidaAberto()) {
        if (typeof cb.fecharModalSaida === 'function') {
          cb.fecharModalSaida();
        }
        return { action: 'FECHOU_MODAL_SAIDA' };
      }

      if (typeof cb.fecharModalAuxiliarAberto === 'function' && cb.fecharModalAuxiliarAberto()) {
        return { action: 'FECHOU_MODAL_AUXILIAR' };
      }

      if (typeof cb.abrirModalSaida === 'function') {
        await cb.abrirModalSaida();
        return { action: 'ABRIU_MODAL_SAIDA' };
      }
    } catch (e) {
      console.warn('[DeviceControls] Erro no tratamento do botão Voltar:', e?.message || e);
    }

    return { action: 'IGNORADO' };
  }

  function initBackButtonGuard(callbacks = {}) {
    backCallbacks = callbacks || {};
    if (backGuardInitialized) return;
    backGuardInitialized = true;

    const { App } = getPlugins();

    if (App && typeof App.addListener === 'function') {
      App.addListener('backButton', () => {
        handleBackPress().catch(() => {});
      });
      return;
    }

    // Fallback Web / PWA mobile: intercepta botão Voltar do navegador com estado sentinela
    if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
      try {
        window.history.pushState({ coletorBackGuard: true }, '', window.location.href);
        window.addEventListener('popstate', () => {
          try {
            window.history.pushState({ coletorBackGuard: true }, '', window.location.href);
          } catch (ePush) {}
          handleBackPress().catch(() => {});
        });
      } catch (eHist) {}
    }
  }

  async function sairDoAplicativo() {
    await liberarTudo();
    const { App } = getPlugins();

    if (App && typeof App.exitApp === 'function') {
      try {
        await App.exitApp();
        return { exited: true, mode: 'NATIVE' };
      } catch (e) {
        console.warn('[DeviceControls] App.exitApp falhou:', e?.message || e);
      }
    }

    if (typeof window !== 'undefined' && typeof window.close === 'function') {
      try {
        window.close();
      } catch (eClose) {}
    }

    return { exited: false, mode: 'WEB' };
  }

  const api = {
    adquirirTelaLigada,
    liberarTelaLigada,
    liberarTudo,
    isTelaMantidaLigada,
    getRefCount,
    handleBackPress,
    initBackButtonGuard,
    sairDoAplicativo
  };

  if (typeof window !== 'undefined') {
    window.DeviceControls = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
