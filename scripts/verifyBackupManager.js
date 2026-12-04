// scripts/verifyBackupManager.js - Testes automatizados do BackupManager (Capacitor Filesystem + Share)
const assert = require('assert');
const path = require('path');

function createMockEnv() {
  const store = new Map(); // key: event_uuid -> record
  const fsFiles = new Map(); // key: `${directory}::${path}` -> string content
  const dirs = new Set();
  const fsOps = [];
  const shareCalls = [];
  const storage = new Map();
  let forceDocumentsPermissionError = false;

  global.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };

  global.DB = {
    getAlias: () => 'santacolombat',
    normalizarEmpresa: (e) => String(e || '001').trim().padStart(3, '0'),
    async gravarEventoAuditoria(ev, emp) {
      const copy = { ...ev, codEmpresa: emp, backedUp: 0 };
      store.set(copy.event_uuid, copy);
      return copy;
    },
    async getEventosAuditoriaPendentesBackup() {
      return Array.from(store.values())
        .filter((r) => Number(r.backedUp || 0) === 0)
        .sort((a, b) => String(a.dtEvento).localeCompare(String(b.dtEvento)));
    },
    async marcarEventosAuditoriaBackedUp(uuids, meta) {
      let c = 0;
      for (const id of uuids) {
        const rec = store.get(id);
        if (rec) {
          rec.backedUp = 1;
          rec.backupPath = meta.path;
          rec.backupDirectory = meta.directory;
          rec.backedUpEm = new Date().toISOString();
          c++;
        }
      }
      return c;
    },
    async getEventosAuditoria(emp) {
      return Array.from(store.values())
        .filter((r) => !emp || r.codEmpresa === emp)
        .sort((a, b) => String(b.dtEvento).localeCompare(String(a.dtEvento)));
    },
    async getResumoAuditoria(emp) {
      const all = await this.getEventosAuditoria(emp);
      const gravadosEmArquivo = all.filter((r) => Number(r.backedUp || 0) === 1).length;
      return {
        total: all.length,
        pendentesBackup: all.length - gravadosEmArquivo,
        gravadosEmArquivo
      };
    }
  };

  const Filesystem = {
    async checkPermissions() {
      return { publicStorage: 'granted' };
    },
    async requestPermissions() {
      return { publicStorage: 'granted' };
    },
    async mkdir({ path: p, directory }) {
      if (forceDocumentsPermissionError && directory === 'DOCUMENTS') {
        throw new Error('EACCES: permission denied on DOCUMENTS');
      }
      dirs.add(`${directory}::${p}`);
      fsOps.push({ op: 'mkdir', directory, path: p });
    },
    async appendFile({ path: p, data, directory }) {
      if (forceDocumentsPermissionError && directory === 'DOCUMENTS') {
        throw new Error('EACCES: permission denied on DOCUMENTS');
      }
      const key = `${directory}::${p}`;
      const prev = fsFiles.get(key) || '';
      fsFiles.set(key, prev + data);
      fsOps.push({ op: 'appendFile', directory, path: p, bytes: data.length, lines: data.trim().split('\n').length });
    },
    async writeFile({ path: p, data, directory }) {
      if (forceDocumentsPermissionError && directory === 'DOCUMENTS') {
        throw new Error('EACCES: permission denied on DOCUMENTS');
      }
      const key = `${directory}::${p}`;
      fsFiles.set(key, data);
      fsOps.push({ op: 'writeFile', directory, path: p, bytes: data.length });
    },
    async readFile({ path: p, directory }) {
      const key = `${directory}::${p}`;
      if (!fsFiles.has(key)) throw new Error('File does not exist');
      return { data: fsFiles.get(key) };
    },
    async stat({ path: p, directory }) {
      const key = `${directory}::${p}`;
      if (!fsFiles.has(key)) throw new Error('File does not exist');
      return { size: fsFiles.get(key).length };
    },
    async getUri({ path: p, directory }) {
      return { uri: `content://com.quali.coletor.fileprovider/${directory}/${p}` };
    }
  };

  const Share = {
    async share(opts) {
      shareCalls.push(opts);
      return { activityType: 'com.whatsapp' };
    }
  };

  global.window = {
    Capacitor: {
      Plugins: { Filesystem, Share }
    },
    addEventListener: () => {}
  };
  global.document = {
    visibilityState: 'visible',
    addEventListener: () => {}
  };

  return {
    store,
    fsFiles,
    fsOps,
    shareCalls,
    setForceDocumentsError: (v) => { forceDocumentsPermissionError = v; }
  };
}

async function run() {
  const env = createMockEnv();
  delete require.cache[require.resolve(path.join(__dirname, '..', 'public', 'backupManager.js'))];
  const BackupManager = require(path.join(__dirname, '..', 'public', 'backupManager.js'));

  assert.strictEqual(BackupManager.FLUSH_THRESHOLD, 20, 'Threshold deve ser 20');
  assert.strictEqual(BackupManager.FLUSH_INTERVAL_MS, 120000, 'Intervalo deve ser 2 minutos (120000ms)');
  assert.strictEqual(BackupManager.isNativeFilesystemAvailable(), true, 'Filesystem nativo deve ser detectado');
  assert.strictEqual(BackupManager.isNativeShareAvailable(), true, 'Share nativo deve ser detectado');

  // Inicializar contexto com sessionProvider
  BackupManager.init(() => ({
    alias: 'SantaColombaT',
    codEmpresa: '002',
    codEstabel: '2100',
    codUsuario: 'matheus.st',
    codMobile: 'COL-9901'
  }));

  const hojeLocal = BackupManager.obterDataLocalIso(new Date());
  const metaEsperado = BackupManager.obterCaminhoArquivo('SantaColombaT', new Date(), 'COL-9901', 'jsonl');
  assert.strictEqual(
    metaEsperado.fullPath,
    `ColetorQuali/santacolombat/${hojeLocal}/backup_santacolombat_${hojeLocal}_COL-9901.jsonl`,
    'Caminho físico deve seguir ColetorQuali/<alias>/<data>/backup_<alias>_<data>_<codMobile>.jsonl'
  );

  // 1. Registrar 19 eventos -> NÃO deve disparar flush automático
  for (let i = 1; i <= 19; i++) {
    await BackupManager.registrarEvento({
      modulo: 'INVENTARIO',
      acao: 'APURACAO_FICHA',
      statusSync: 'PENDENTE_OFFLINE',
      chave: { nrFicha: i, itCodigo: `ITEM-${i}` },
      valores: { qtApurada: i * 10 }
    });
  }
  await new Promise((r) => setTimeout(r, 30));
  assert.strictEqual(env.fsFiles.size, 0, 'Com 19 eventos, nenhum arquivo deve ter sido gravado ainda');
  let st = await BackupManager.obterStatus('002');
  assert.strictEqual(st.pendentesBackup, 19, 'Devem existir 19 pendentes antes da 20ª leitura');

  // 2. Registrar o 20º evento -> DEVE disparar flush automático com 20 linhas válidas
  await BackupManager.registrarEvento({
    modulo: 'INVENTARIO',
    acao: 'APURACAO_FICHA',
    statusSync: 'SINCRONIZADO',
    chave: { nrFicha: 20, itCodigo: 'ITEM-20' },
    valores: { qtApurada: 200 }
  });
  await new Promise((r) => setTimeout(r, 60));

  const keyDoc = `DOCUMENTS::${metaEsperado.fullPath}`;
  assert.ok(env.fsFiles.has(keyDoc), '20º evento deve criar/anexar arquivo em DOCUMENTS');
  const linhas20 = env.fsFiles.get(keyDoc).trim().split('\n');
  assert.strictEqual(linhas20.length, 20, 'Arquivo .jsonl deve conter exatamente 20 linhas após o 20º evento');
  linhas20.forEach((l, idx) => {
    const obj = JSON.parse(l);
    assert.strictEqual(obj.alias, 'santacolombat');
    assert.strictEqual(obj.chave.nrFicha, idx + 1);
  });

  st = await BackupManager.obterStatus('002');
  assert.strictEqual(st.pendentesBackup, 0, 'Após flush automático, pendentesBackup deve zerar');
  assert.strictEqual(st.gravadosEmArquivo, 20, 'gravadosEmArquivo deve ser 20');

  // 3. Registrar 21º evento e simular ciclo do timer de 2 minutos -> apenas 1 linha anexada (sem duplicar as 20)
  await BackupManager.registrarEvento({
    modulo: 'TRANSFERENCIA',
    acao: 'EFETIVAR_TRANSFERENCIA',
    statusSync: 'SINCRONIZADO',
    chave: { itCodigo: 'ITEM-21' },
    valores: { quantidade: 5 }
  });
  const resTimer = await BackupManager.flush({ motivo: 'TIMER_2_MINUTOS' });
  assert.strictEqual(resTimer.success, true);
  assert.strictEqual(resTimer.gravados, 1, 'Flush do timer deve gravar apenas o 21º evento');
  const linhas21 = env.fsFiles.get(keyDoc).trim().split('\n');
  assert.strictEqual(linhas21.length, 21, 'Total de linhas no .jsonl deve ser exatamente 21 (sem duplicação)');

  // 4. Testar fallback automático para EXTERNAL se DOCUMENTS negar permissão
  env.setForceDocumentsError(true);
  await BackupManager.registrarEvento({
    modulo: 'PRODUCAO',
    acao: 'REPORTE_ORDEM_PRODUCAO',
    statusSync: 'PENDENTE_OFFLINE',
    chave: { nrOrdProdu: 279059, itCodigo: 'PROD-01' },
    valores: { qtReporte: 12 }
  });
  const resFallback = await BackupManager.flush({ motivo: 'MANUAL_MODAL', forcar: true });
  assert.strictEqual(resFallback.success, true, 'Fallback EXTERNAL deve ter sucesso');
  assert.strictEqual(resFallback.directory, 'EXTERNAL', 'Deve cair automaticamente para EXTERNAL');
  const keyExt = `EXTERNAL::${metaEsperado.fullPath}`;
  assert.ok(env.fsFiles.has(keyExt), 'Arquivo deve ser gravado em EXTERNAL no fallback');

  // 5. Testar compartilhamento nativo (@capacitor/share)
  env.setForceDocumentsError(false);
  localStorage.setItem('coletor_backup_dir_pref', 'DOCUMENTS');
  const resShare = await BackupManager.compartilharBackup({ formato: 'JSONL', codEmpresa: '002' });
  assert.strictEqual(resShare.success, true, 'compartilharBackup deve concluir com sucesso');
  assert.strictEqual(resShare.modo, 'NATIVE_SHARE', 'Deve usar NATIVE_SHARE no Android');
  assert.strictEqual(env.shareCalls.length, 1, 'Share.share deve ser chamado 1 vez');
  assert.ok(
    Array.isArray(env.shareCalls[0].files) && env.shareCalls[0].files[0].includes(metaEsperado.fullPath),
    'Share.share deve receber URI do arquivo .jsonl em files[]'
  );

  console.log('✓ Todos os testes unitários de BackupManager passaram (20 leituras, append-only 21ª, fallback EXTERNAL, Share URI).');
  process.exit(0);
}

run().catch((err) => {
  console.error('✗ Falha nos testes BackupManager:', err);
  process.exit(1);
});
