// public/pushManager.js - Gerenciador Nativo de Notificações Push (FCM / Capacitor 8) Multi-Cliente
window.PushManager = (() => {
  // Feature flag de stand-by: mude para true quando o cliente aprovar, configurar google-services.json e reinstalar @capacitor/push-notifications
  const PUSH_ENABLED = false;

  const TOKEN_KEY = 'coletor_fcm_token';
  const DEVICE_ID_KEY = 'coletor_push_device_id';
  const CANAL_ID = 'coletor_aprovacoes';

  let inicializado = false;
  let registrandoListeners = false;
  let hooks = {
    getSession: () => ({}),
    navegar: null,
    mostrarAviso: null
  };
  let acaoPendente = null;

  function obterPluginPush() {
    return window.Capacitor?.Plugins?.PushNotifications || null;
  }

  function obterOuGerarDeviceId() {
    let devId = '';
    try {
      devId = (localStorage.getItem(DEVICE_ID_KEY) || '').trim();
      if (!devId) {
        const prefixo = (localStorage.getItem('datasul_cod_mobile') || 'AND').replace(/[^a-zA-Z0-9_-]/g, '');
        devId = `${prefixo}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem(DEVICE_ID_KEY, devId);
      }
    } catch (e) {
      devId = `AND-${Date.now().toString(36)}`;
    }
    return devId;
  }

  function obterTokenLocal() {
    try {
      return (localStorage.getItem(TOKEN_KEY) || '').trim();
    } catch (e) {
      return '';
    }
  }

  function salvarTokenLocal(tok) {
    try {
      if (tok) localStorage.setItem(TOKEN_KEY, String(tok).trim());
    } catch (e) {}
  }

  function processarAberturaNotificacao(notifData) {
    const data = notifData || {};
    const aliasAlvo = String(data.alias || '').trim().toLowerCase();
    const modulo = String(data.modulo || '').trim().toUpperCase();
    const sess = (typeof hooks.getSession === 'function' ? hooks.getSession() : {}) || {};
    const aliasAtual = String(sess.alias || '').trim().toLowerCase();

    if (!sess.codUsuario || !aliasAtual) {
      acaoPendente = { alias: aliasAlvo, modulo, chaveDoc: data.chaveDoc || '' };
      if (typeof hooks.mostrarAviso === 'function' && aliasAlvo) {
        hooks.mostrarAviso(`🔔 Notificação do alias '${aliasAlvo}'. Faça login para visualizar.`, 'info');
      }
      return;
    }

    if (aliasAlvo && aliasAtual !== aliasAlvo) {
      if (typeof hooks.mostrarAviso === 'function') {
        hooks.mostrarAviso(`🔔 Esta notificação pertence ao alias '${aliasAlvo}' (sessão atual: '${aliasAtual}').`, 'warning');
      }
      return;
    }

    if (typeof hooks.navegar === 'function') {
      if (modulo === 'MLA') {
        hooks.navegar('compras_mla');
      } else if (modulo === 'CREDITO') {
        hooks.navegar('pedidos_aval_cred');
      }
    }
  }

  async function init(opcoes = {}) {
    if (!PUSH_ENABLED) return;
    hooks = { ...hooks, ...opcoes };
    if (inicializado) return;
    inicializado = true;

    const Push = obterPluginPush();
    if (!Push) {
      // Ambiente Web / Browser desktop sem Capacitor Push nativo
      return;
    }

    try {
      if (!registrandoListeners) {
        registrandoListeners = true;

        if (typeof Push.createChannel === 'function') {
          await Push.createChannel({
            id: CANAL_ID,
            name: 'Aprovações Coletor Quali',
            description: 'Alertas de novas aprovações no MLA e Avaliação de Crédito',
            importance: 5,
            visibility: 1,
            sound: 'default',
            vibration: true
          }).catch(() => {});
        }

        await Push.addListener('registration', async (tokenObj) => {
          const tok = String(tokenObj?.value || '').trim();
          if (!tok) return;
          salvarTokenLocal(tok);
          const sessAtual = typeof hooks.getSession === 'function' ? hooks.getSession() : null;
          if (sessAtual && sessAtual.alias && sessAtual.codUsuario) {
            await registrarSessao(sessAtual);
          }
        });

        await Push.addListener('registrationError', (err) => {
          console.warn('[PushManager] Falha ao registrar FCM:', err?.error || err);
        });

        await Push.addListener('pushNotificationReceived', (notification) => {
          const data = notification?.data || {};
          const aliasNotif = String(data.alias || '').trim().toLowerCase();
          const sess = (typeof hooks.getSession === 'function' ? hooks.getSession() : {}) || {};
          const aliasAtual = String(sess.alias || '').trim().toLowerCase();

          // Isolamento visual: ignora banner em primeiro plano se for de outro alias
          if (aliasNotif && aliasAtual && aliasNotif !== aliasAtual) {
            return;
          }

          const tit = notification?.title || 'Coletor Quali';
          const body = notification?.body || 'Nova pendência recebida.';
          if (typeof hooks.mostrarAviso === 'function') {
            hooks.mostrarAviso(`🔔 ${tit}: ${body}`, 'info');
          }
        });

        await Push.addListener('pushNotificationActionPerformed', (action) => {
          const data = action?.notification?.data || {};
          processarAberturaNotificacao(data);
        });
      }

      let perm = await Push.checkPermissions();
      if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
        perm = await Push.requestPermissions();
      }
      if (perm.receive === 'granted') {
        await Push.register();
      } else {
        console.warn('[PushManager] Permissão de notificação negada pelo usuário:', perm.receive);
      }
    } catch (err) {
      console.warn('[PushManager] Erro na inicialização Push:', err.message);
    }
  }

  async function registrarSessao(session) {
    if (!PUSH_ENABLED) return false;
    const alias = String(session?.alias || '').trim().toLowerCase();
    const codUsuario = String(session?.codUsuario || '').trim().toLowerCase();
    if (!alias || !codUsuario || alias === 'demo') return false;

    const Push = obterPluginPush();
    let fcmToken = obterTokenLocal();

    if (!fcmToken && Push) {
      try {
        await Push.register();
        fcmToken = obterTokenLocal();
      } catch (e) {}
    }

    if (!fcmToken) return false;

    try {
      const res = await fetch('/api/push/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alias,
          codUsuario,
          codEmpresa: String(session.codEmpresa || '001').trim(),
          codEstabel: String(session.codEstabel || '').trim(),
          fcmToken,
          deviceId: obterOuGerarDeviceId(),
          plataforma: window.Capacitor?.getPlatform ? window.Capacitor.getPlatform() : 'android'
        })
      });
      if (acaoPendente && acaoPendente.alias === alias) {
        const pend = acaoPendente;
        acaoPendente = null;
        setTimeout(() => processarAberturaNotificacao(pend), 500);
      }
      return res.ok;
    } catch (err) {
      console.warn('[PushManager] Falha ao registrar sessão no Gateway Push:', err.message);
      return false;
    }
  }

  async function desregistrarSessao(session) {
    if (!PUSH_ENABLED) return false;
    const fcmToken = obterTokenLocal();
    const deviceId = obterOuGerarDeviceId();
    const alias = String(session?.alias || '').trim().toLowerCase();
    const codUsuario = String(session?.codUsuario || '').trim().toLowerCase();
    if (!fcmToken && !deviceId && !alias) return false;

    try {
      const res = await fetch('/api/push/unregister', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ alias, codUsuario, fcmToken, deviceId })
      });
      return res.ok;
    } catch (err) {
      console.warn('[PushManager] Falha ao desregistrar dispositivo:', err.message);
      return false;
    }
  }

  return {
    init,
    registrarSessao,
    desregistrarSessao,
    obterTokenLocal,
    obterOuGerarDeviceId,
    isEnabled: () => PUSH_ENABLED
  };
})();
