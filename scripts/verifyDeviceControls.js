// scripts/verifyDeviceControls.js - Testes unitários de Wake Lock (KeepAwake) e Trava do Botão Voltar
const assert = require('assert');
const path = require('path');

async function run() {
  let keepAwakeCalls = 0;
  let allowSleepCalls = 0;
  let webWakeLockRequests = 0;
  let webWakeLockReleases = 0;
  let exitAppCalls = 0;
  let backListener = null;
  let visibilityListener = null;

  const mockSentinel = {
    addEventListener: () => {},
    release: async () => {
      webWakeLockReleases++;
    }
  };

  global.document = {
    visibilityState: 'visible',
    addEventListener: (ev, fn) => {
      if (ev === 'visibilitychange') visibilityListener = fn;
    }
  };

  Object.defineProperty(global, 'navigator', {
    configurable: true,
    writable: true,
    value: {
      wakeLock: {
        request: async (type) => {
          assert.strictEqual(type, 'screen');
          webWakeLockRequests++;
          return mockSentinel;
        }
      }
    }
  });

  global.window = {
    Capacitor: {
      Plugins: {
        KeepAwake: {
          keepAwake: async () => { keepAwakeCalls++; },
          allowSleep: async () => { allowSleepCalls++; }
        },
        App: {
          addListener: (ev, fn) => {
            if (ev === 'backButton') backListener = fn;
          },
          exitApp: async () => { exitAppCalls++; }
        }
      }
    }
  };

  const modPath = path.join(__dirname, '..', 'public', 'deviceControls.js');
  delete require.cache[require.resolve(modPath)];
  const DeviceControls = require(modPath);

  // 1. Teste de contagem de referências (refCount 0 -> 1 -> 2 -> 1 -> 0)
  await DeviceControls.adquirirTelaLigada('FAST_LOADER');
  assert.strictEqual(keepAwakeCalls, 1, 'Deve chamar keepAwake na transição 0 -> 1');
  assert.strictEqual(webWakeLockRequests, 1, 'Deve solicitar WakeLock web na transição 0 -> 1');
  assert.strictEqual(DeviceControls.getRefCount(), 1);
  assert.strictEqual(DeviceControls.isTelaMantidaLigada(), true);

  await DeviceControls.adquirirTelaLigada('CARGA_INVENTARIO');
  assert.strictEqual(keepAwakeCalls, 1, 'Chamada aninhada 1 -> 2 não deve duplicar keepAwake');
  assert.strictEqual(DeviceControls.getRefCount(), 2);

  await DeviceControls.liberarTelaLigada('CARGA_INVENTARIO');
  assert.strictEqual(allowSleepCalls, 0, 'Não deve liberar tela enquanto refCount > 0');
  assert.strictEqual(DeviceControls.getRefCount(), 1);
  assert.strictEqual(DeviceControls.isTelaMantidaLigada(), true);

  // Simular app voltando para primeiro plano enquanto carga ainda está ativa -> reaplica Wake Lock
  assert.ok(typeof visibilityListener === 'function', 'Listener visibilitychange deve estar registrado');
  global.document.visibilityState = 'visible';
  visibilityListener();
  await new Promise((r) => setTimeout(r, 20));
  assert.strictEqual(keepAwakeCalls, 2, 'Deve reaplicar keepAwake ao voltar para tela ativa com lock ativo');

  await DeviceControls.liberarTelaLigada('FAST_LOADER');
  assert.strictEqual(allowSleepCalls, 1, 'Deve chamar allowSleep quando refCount zerar');
  assert.strictEqual(webWakeLockReleases, 1, 'Deve liberar WakeLock web quando refCount zerar');
  assert.strictEqual(DeviceControls.getRefCount(), 0);
  assert.strictEqual(DeviceControls.isTelaMantidaLigada(), false);

  // 2. Teste de trava do Botão Voltar
  let cargaAtiva = true;
  let modalSaidaAberto = false;
  let modalAuxiliarAberto = false;
  let bloqueiosCarga = 0;
  let aberturasSaida = 0;
  let fechamentosSaida = 0;
  let fechamentosAux = 0;

  DeviceControls.initBackButtonGuard({
    isCargaEmAndamento: () => cargaAtiva,
    isModalSaidaAberto: () => modalSaidaAberto,
    fecharModalSaida: () => {
      modalSaidaAberto = false;
      fechamentosSaida++;
    },
    fecharModalAuxiliarAberto: () => {
      if (modalAuxiliarAberto) {
        modalAuxiliarAberto = false;
        fechamentosAux++;
        return true;
      }
      return false;
    },
    abrirModalSaida: () => {
      modalSaidaAberto = true;
      aberturasSaida++;
    },
    onBloqueioCarga: () => {
      bloqueiosCarga++;
    }
  });

  assert.ok(typeof backListener === 'function', 'Capacitor App backButton listener deve ser registrado');

  // 2a. Carga em andamento -> bloqueia saída e modal
  await DeviceControls.handleBackPress();
  assert.strictEqual(bloqueiosCarga, 1, 'Durante carga, deve alertar bloqueio');
  assert.strictEqual(aberturasSaida, 0, 'Durante carga, não deve abrir modal de saída');
  assert.strictEqual(exitAppCalls, 0, 'Nunca deve sair direto no Voltar');

  // 2b. Modal auxiliar aberto -> fecha apenas o modal auxiliar
  cargaAtiva = false;
  modalAuxiliarAberto = true;
  await DeviceControls.handleBackPress();
  assert.strictEqual(fechamentosAux, 1, 'Deve fechar modal auxiliar primeiro');
  assert.strictEqual(modalAuxiliarAberto, false);
  assert.strictEqual(aberturasSaida, 0, 'Ao fechar modal auxiliar, não deve abrir modal de saída');

  // 2c. Tela normal -> trava e abre modal de confirmação de saída
  await DeviceControls.handleBackPress();
  assert.strictEqual(aberturasSaida, 1, 'Em tela normal, Voltar deve abrir modal de confirmação de saída');
  assert.strictEqual(modalSaidaAberto, true);
  assert.strictEqual(exitAppCalls, 0, 'Não deve chamar exitApp sem confirmação');

  // 2d. Segundo toque no Voltar com modal de saída aberto -> fecha modal de saída (não fecha app!)
  await DeviceControls.handleBackPress();
  assert.strictEqual(fechamentosSaida, 1, 'Segundo toque no Voltar deve fechar modal de confirmação');
  assert.strictEqual(modalSaidaAberto, false);
  assert.strictEqual(exitAppCalls, 0);

  // 2e. Confirmação explícita de saída -> libera tela e chama App.exitApp()
  await DeviceControls.adquirirTelaLigada('TESTE_SAIDA');
  const resExit = await DeviceControls.sairDoAplicativo();
  assert.strictEqual(resExit.exited, true);
  assert.strictEqual(resExit.mode, 'NATIVE');
  assert.strictEqual(DeviceControls.getRefCount(), 0, 'sairDoAplicativo deve zerar wake locks');
  assert.strictEqual(exitAppCalls, 1, 'sairDoAplicativo deve chamar Capacitor App.exitApp');

  console.log('✓ Todos os testes unitários de DeviceControls passaram (WakeLock refCount, visibilitychange, trava backButton, exitApp).');
  process.exit(0);
}

run().catch((err) => {
  console.error('✗ Falha nos testes DeviceControls:', err);
  process.exit(1);
});
