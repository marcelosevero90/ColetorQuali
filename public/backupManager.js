// public/backupManager.js - Auto-Backup Nativo Append-Only (.jsonl) & Auditoria de Eventos
// Grava eventos em lote a cada 20 leituras ou a cada 2 minutos via @capacitor/filesystem
// e permite compartilhamento nativo via @capacitor/share (com fallback gracioso em Web/PWA).

(function (root) {
  const FLUSH_THRESHOLD = 20;
  const FLUSH_INTERVAL_MS = 2 * 60 * 1000;
  const STORAGE_KEY_LAST_BACKUP = 'coletor_ultimo_backup_';
  const STORAGE_KEY_DIR_PREF = 'coletor_backup_dir_pref';

  let initialized = false;
  let contextProvider = () => ({});
  let flushTimerId = null;
  let flushInProgress = null;
  let flushReagendado = false;
  let statusListeners = [];
  let ultimoErroBackup = '';
  let ultimoResultadoFlush = null;

  function obterDataLocalIso(input) {
    if (typeof input === 'string') {
      const s = input.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s) && !s.endsWith('Z') && !/[+-]\d{2}:\d{2}$/.test(s)) {
        return s.slice(0, 10);
      }
    }
    const dt = input ? new Date(input) : new Date();
    const d = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const ano = d.getFullYear();
    const mes = String(d.getMonth() + 1).padStart(2, '0');
    const dia = String(d.getDate()).padStart(2, '0');
    return `${ano}-${mes}-${dia}`;
  }

  function obterDataHoraLocalStr(input) {
    const dt = input ? new Date(input) : new Date();
    const d = Number.isNaN(dt.getTime()) ? new Date() : dt;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss}`;
  }

  function getCapacitor() {
    return (typeof window !== 'undefined' && window.Capacitor) || root?.Capacitor || null;
  }

  function getPlugins() {
    const cap = getCapacitor();
    const plugins = cap?.Plugins || {};
    return {
      Filesystem: plugins.Filesystem || null,
      Share: plugins.Share || null
    };
  }

  function isNativeFilesystemAvailable() {
    const { Filesystem } = getPlugins();
    return Boolean(
      Filesystem &&
      typeof Filesystem.writeFile === 'function' &&
      (typeof Filesystem.appendFile === 'function' || typeof Filesystem.readFile === 'function')
    );
  }

  function isNativeShareAvailable() {
    const { Share } = getPlugins();
    return Boolean(Share && typeof Share.share === 'function');
  }

  function getContextoSeguro() {
    let ctx = {};
    try {
      ctx = (typeof contextProvider === 'function' ? contextProvider() : {}) || {};
    } catch (e) {
      ctx = {};
    }
    const aliasFromDb = typeof DB !== 'undefined' && typeof DB.getAlias === 'function' ? DB.getAlias() : 'default';
    const aliasFromStorage = typeof localStorage !== 'undefined' ? localStorage.getItem('coletor_db_alias') : '';
    const mobileFromStorage = typeof localStorage !== 'undefined' ? localStorage.getItem('datasul_cod_mobile') : '';
    const empresaFromStorage = typeof localStorage !== 'undefined' ? localStorage.getItem('datasul_company_id') : '';

    return {
      alias: ctx.alias || aliasFromDb || aliasFromStorage || 'default',
      codEmpresa: ctx.codEmpresa || empresaFromStorage || '001',
      codEstabel: ctx.codEstabel || '',
      codUsuario: ctx.codUsuario || '',
      codMobile: ctx.codMobile || mobileFromStorage || 'COLETOR'
    };
  }

  function obterCaminhoArquivo(alias, dataIso, codMobile, extensao = 'jsonl') {
    const ctx = getContextoSeguro();
    const aliasClean = String(alias || ctx.alias || 'default')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '_') || 'default';
    const dia = obterDataLocalIso(dataIso);
    const deviceClean = String(codMobile || ctx.codMobile || 'COLETOR')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_') || 'COLETOR';
    const ext = String(extensao || 'jsonl').replace(/^\./, '').toLowerCase();

    const dirPath = `ColetorQuali/${aliasClean}/${dia}`;
    const fileName = `backup_${aliasClean}_${dia}_${deviceClean}.${ext}`;
    const fullPath = `${dirPath}/${fileName}`;

    return {
      aliasClean,
      dia,
      deviceClean,
      dirPath,
      fileName,
      fullPath
    };
  }

  function obterDiretorioPreferido() {
    try {
      const pref = typeof localStorage !== 'undefined' && localStorage.getItem(STORAGE_KEY_DIR_PREF);
      if (pref === 'EXTERNAL' || pref === 'DOCUMENTS') return pref;
    } catch (e) {}
    return 'DOCUMENTS';
  }

  function definirDiretorioPreferido(dir) {
    try {
      if (typeof localStorage !== 'undefined' && (dir === 'DOCUMENTS' || dir === 'EXTERNAL')) {
        localStorage.setItem(STORAGE_KEY_DIR_PREF, dir);
      }
    } catch (e) {}
  }

  async function garantirPermissaoDiretorio(Filesystem) {
    const pref = obterDiretorioPreferido();
    if (!Filesystem) return pref;

    try {
      if (typeof Filesystem.checkPermissions === 'function') {
        const perm = await Filesystem.checkPermissions();
        if (perm && perm.publicStorage && perm.publicStorage !== 'granted') {
          if (typeof Filesystem.requestPermissions === 'function') {
            const reqPerm = await Filesystem.requestPermissions();
            if (reqPerm && reqPerm.publicStorage && reqPerm.publicStorage !== 'granted') {
              return 'DOCUMENTS';
            }
          }
        }
      }
    } catch (e) {
      // Em Android 11+ Scoped Storage o checkPermissions pode retornar/ignorar sem bloquear Documents próprios do app
    }
    return pref;
  }

  function erroIndicaPermissaoOuScopedStorage(err) {
    const msg = String(err?.message || err || '').toLowerCase();
    return (
      msg.includes('permission') ||
      msg.includes('eacces') ||
      msg.includes('denied') ||
      msg.includes('scoped') ||
      msg.includes('security') ||
      msg.includes('read-only') ||
      msg.includes('not permitted') ||
      msg.includes('unable to save')
    );
  }

  async function escreverBlocoComFallback(Filesystem, dirPath, fullPath, bloco, modoAppend = true) {
    const dirInicial = await garantirPermissaoDiretorio(Filesystem);
    const tentativas = dirInicial === 'DOCUMENTS' ? ['DOCUMENTS', 'EXTERNAL'] : ['EXTERNAL', 'DOCUMENTS'];
    let ultimoErro = null;

    for (const directory of tentativas) {
      try {
        if (typeof Filesystem.mkdir === 'function') {
          try {
            await Filesystem.mkdir({
              path: dirPath,
              directory,
              recursive: true
            });
          } catch (eMkdir) {
            const msgMk = String(eMkdir?.message || '').toLowerCase();
            if (!msgMk.includes('exist') && erroIndicaPermissaoOuScopedStorage(eMkdir)) {
              throw eMkdir;
            }
          }
        }

        if (modoAppend && typeof Filesystem.appendFile === 'function') {
          try {
            await Filesystem.appendFile({
              path: fullPath,
              data: bloco,
              directory,
              encoding: 'utf8'
            });
          } catch (eAppend) {
            // Se o arquivo ainda não existe em determinadas versões do Android, tenta criar via writeFile
            let existingData = '';
            try {
              if (typeof Filesystem.readFile === 'function') {
                const readRes = await Filesystem.readFile({ path: fullPath, directory, encoding: 'utf8' });
                existingData = readRes?.data || '';
              }
            } catch (eRead) {}

            await Filesystem.writeFile({
              path: fullPath,
              data: existingData ? (existingData.endsWith('\n') ? `${existingData}${bloco}` : `${existingData}\n${bloco}`) : bloco,
              directory,
              encoding: 'utf8',
              recursive: true
            });
          }
        } else {
          await Filesystem.writeFile({
            path: fullPath,
            data: bloco,
            directory,
            encoding: 'utf8',
            recursive: true
          });
        }

        definirDiretorioPreferido(directory);
        return { success: true, directory, path: fullPath };
      } catch (err) {
        ultimoErro = err;
        if (directory === 'DOCUMENTS' && erroIndicaPermissaoOuScopedStorage(err)) {
          continue;
        }
        if (directory === tentativas[tentativas.length - 1]) {
          throw err;
        }
      }
    }

    throw ultimoErro || new Error('Não foi possível gravar o arquivo de backup no dispositivo.');
  }

  async function anexarLinhasNoArquivo(eventos) {
    const { Filesystem } = getPlugins();
    if (!Filesystem || !isNativeFilesystemAvailable()) {
      return {
        success: true,
        modo: 'WEB_INDEXEDDB',
        gravados: 0,
        pendentes: eventos.length,
        mensagem: 'Plugin nativo indisponível no navegador; eventos preservados no IndexedDB.'
      };
    }

    // Agrupa por (alias, dia local, dispositivo) para garantir roteamento por pasta física correta
    const grupos = new Map();
    for (const ev of eventos) {
      const ctx = getContextoSeguro();
      const aliasEv = ev.alias || ctx.alias || 'default';
      const diaEv = obterDataLocalIso(ev.dtLocal || ev.dtEvento);
      const devEv = ev.codMobile || ctx.codMobile || 'COLETOR';
      const meta = obterCaminhoArquivo(aliasEv, diaEv, devEv, 'jsonl');
      const chaveGrupo = `${meta.fullPath}`;
      if (!grupos.has(chaveGrupo)) {
        grupos.set(chaveGrupo, { meta, eventos: [] });
      }
      grupos.get(chaveGrupo).eventos.push(ev);
    }

    let totalGravados = 0;
    let ultimoPath = '';
    let ultimoDirectory = obterDiretorioPreferido();

    for (const grupo of grupos.values()) {
      const { meta, eventos: listaGrupo } = grupo;
      const linhasJsonl = listaGrupo.map(ev => JSON.stringify(ev));
      const bloco = linhasJsonl.join('\n') + '\n';

      const gravacao = await escreverBlocoComFallback(
        Filesystem,
        meta.dirPath,
        meta.fullPath,
        bloco,
        true
      );

      const uuids = listaGrupo.map(ev => ev.event_uuid).filter(Boolean);
      if (uuids.length > 0 && typeof DB !== 'undefined' && typeof DB.marcarEventosAuditoriaBackedUp === 'function') {
        await DB.marcarEventosAuditoriaBackedUp(uuids, {
          path: gravacao.path,
          directory: gravacao.directory
        });
      }

      totalGravados += listaGrupo.length;
      ultimoPath = gravacao.path;
      ultimoDirectory = gravacao.directory;

      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(
            `${STORAGE_KEY_LAST_BACKUP}${meta.aliasClean}`,
            JSON.stringify({
              path: gravacao.path,
              directory: gravacao.directory,
              backedUpEm: new Date().toISOString(),
              qtdLote: listaGrupo.length
            })
          );
        }
      } catch (eLs) {}
    }

    return {
      success: true,
      modo: 'NATIVE_FILESYSTEM',
      gravados: totalGravados,
      pendentes: 0,
      path: ultimoPath,
      directory: ultimoDirectory
    };
  }

  function gerarEventUuid() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `EVT_${crypto.randomUUID()}`;
    }
    return `EVT_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  }

  function notificarListeners(status) {
    statusListeners.forEach(fn => {
      try { fn(status); } catch (e) {}
    });
  }

  async function registrarEvento(dadosEvento = {}) {
    if (typeof DB === 'undefined' || typeof DB.gravarEventoAuditoria !== 'function') {
      return null;
    }

    const ctx = getContextoSeguro();
    const agora = new Date();
    const emp = DB.normalizarEmpresa
      ? DB.normalizarEmpresa(dadosEvento.codEmpresa || ctx.codEmpresa || '001')
      : String(dadosEvento.codEmpresa || ctx.codEmpresa || '001').trim();

    const evento = {
      schemaVersion: 1,
      event_uuid: dadosEvento.event_uuid || gerarEventUuid(),
      dtEvento: dadosEvento.dtEvento || agora.toISOString(),
      dtLocal: dadosEvento.dtLocal || obterDataHoraLocalStr(agora),
      alias: String(dadosEvento.alias || ctx.alias || 'default').trim().toLowerCase(),
      codEmpresa: emp,
      codEstabel: String(dadosEvento.codEstabel || ctx.codEstabel || '').trim(),
      codUsuario: String(dadosEvento.codUsuario || ctx.codUsuario || '').trim(),
      codMobile: String(dadosEvento.codMobile || ctx.codMobile || 'COLETOR').trim(),
      modulo: String(dadosEvento.modulo || 'GERAL').trim().toUpperCase(),
      acao: String(dadosEvento.acao || 'OPERACAO').trim().toUpperCase(),
      statusSync: String(dadosEvento.statusSync || 'LOCAL').trim().toUpperCase(),
      httpStatus: dadosEvento.httpStatus !== undefined ? dadosEvento.httpStatus : null,
      retornoTotvs: dadosEvento.retornoTotvs || '',
      chave: dadosEvento.chave || {},
      valores: dadosEvento.valores || {},
      payload: dadosEvento.payload !== undefined ? dadosEvento.payload : null,
      backedUp: 0
    };

    await DB.gravarEventoAuditoria(evento, emp);

    let pendentesCount = 0;
    try {
      const pendentes = await DB.getEventosAuditoriaPendentesBackup();
      pendentesCount = Array.isArray(pendentes) ? pendentes.length : 0;
    } catch (e) {}

    if (pendentesCount >= FLUSH_THRESHOLD) {
      // Disparo assíncrono em background ao atingir 20 eventos pendentes (não trava o coletor)
      Promise.resolve().then(() => flush({ motivo: 'LIMITE_20_LEITURAS' })).catch(() => {});
    }

    Promise.resolve().then(async () => {
      const st = await obterStatus();
      notificarListeners(st);
    }).catch(() => {});

    return evento;
  }

  async function executarCicloFlush(opcoes = {}) {
    if (typeof DB === 'undefined' || typeof DB.getEventosAuditoriaPendentesBackup !== 'function') {
      return { success: false, gravados: 0, pendentes: 0, mensagem: 'DB não inicializado.' };
    }

    const pendentes = await DB.getEventosAuditoriaPendentesBackup();
    const ctx = getContextoSeguro();
    const metaPadrao = obterCaminhoArquivo(ctx.alias, new Date(), ctx.codMobile, 'jsonl');

    if (!pendentes || pendentes.length === 0) {
      return {
        success: true,
        modo: isNativeFilesystemAvailable() ? 'NATIVE_FILESYSTEM' : 'WEB_INDEXEDDB',
        gravados: 0,
        pendentes: 0,
        path: metaPadrao.fullPath,
        directory: obterDiretorioPreferido(),
        mensagem: 'Nenhum evento pendente de gravação em arquivo.'
      };
    }

    if (!isNativeFilesystemAvailable()) {
      return {
        success: true,
        modo: 'WEB_INDEXEDDB',
        gravados: 0,
        pendentes: pendentes.length,
        path: metaPadrao.fullPath,
        directory: 'INDEXEDDB_WEB',
        mensagem: `${pendentes.length} evento(s) protegidos no IndexedDB (gravação automática em Documents ativa no APK Android).`
      };
    }

    try {
      const res = await anexarLinhasNoArquivo(pendentes);
      ultimoErroBackup = '';
      ultimoResultadoFlush = {
        ...res,
        motivo: opcoes.motivo || 'MANUAL',
        executadoEm: new Date().toISOString()
      };
      const st = await obterStatus();
      notificarListeners(st);
      return {
        ...res,
        mensagem: `${res.gravados} evento(s) gravados em ${res.directory}/${res.path}`
      };
    } catch (err) {
      ultimoErroBackup = err?.message || String(err);
      console.warn('[BackupManager] Falha ao gravar arquivo .jsonl:', ultimoErroBackup);
      const st = await obterStatus();
      notificarListeners(st);
      return {
        success: false,
        modo: 'NATIVE_FILESYSTEM',
        gravados: 0,
        pendentes: pendentes.length,
        path: metaPadrao.fullPath,
        directory: obterDiretorioPreferido(),
        erro: ultimoErroBackup,
        mensagem: `Falha ao gravar arquivo nativo: ${ultimoErroBackup}`
      };
    }
  }

  async function flush(opcoes = {}) {
    if (flushInProgress) {
      flushReagendado = true;
      return flushInProgress;
    }

    flushInProgress = (async () => {
      let resultado = await executarCicloFlush(opcoes);
      while (flushReagendado && isNativeFilesystemAvailable()) {
        flushReagendado = false;
        const pendentesRestantes = await DB.getEventosAuditoriaPendentesBackup();
        if (pendentesRestantes && pendentesRestantes.length > 0) {
          resultado = await executarCicloFlush({ motivo: 'REAGENDADO' });
        }
      }
      return resultado;
    })();

    try {
      return await flushInProgress;
    } finally {
      flushInProgress = null;
    }
  }

  async function salvarArquivoExportacao(nomeArquivo, conteudo, aliasParam = null) {
    const { Filesystem } = getPlugins();
    if (!isNativeFilesystemAvailable() || !Filesystem) {
      return { savedNative: false };
    }

    const ctx = getContextoSeguro();
    const meta = obterCaminhoArquivo(aliasParam || ctx.alias, new Date(), ctx.codMobile, 'jsonl');
    const cleanName = String(nomeArquivo || `export_${Date.now()}.txt`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const fullPath = `${meta.dirPath}/${cleanName}`;

    const gravacao = await escreverBlocoComFallback(
      Filesystem,
      meta.dirPath,
      fullPath,
      String(conteudo || ''),
      false
    );

    let uri = '';
    if (typeof Filesystem.getUri === 'function') {
      try {
        const uriRes = await Filesystem.getUri({ path: gravacao.path, directory: gravacao.directory });
        uri = uriRes?.uri || '';
      } catch (eUri) {}
    }

    return {
      savedNative: true,
      path: gravacao.path,
      directory: gravacao.directory,
      uri
    };
  }

  async function garantirArquivoJsonlDiaPopulado(codEmpresa) {
    const { Filesystem } = getPlugins();
    const ctx = getContextoSeguro();
    const meta = obterCaminhoArquivo(ctx.alias, new Date(), ctx.codMobile, 'jsonl');

    await flush({ motivo: 'PRE_COMPARTILHAR', forcar: true });

    if (!isNativeFilesystemAvailable() || !Filesystem) {
      const eventos = await DB.getEventosAuditoria(codEmpresa);
      return {
        nativeFile: false,
        fileName: meta.fileName,
        conteudo: eventos.slice().reverse().map(ev => JSON.stringify(ev)).join('\n') + (eventos.length ? '\n' : '')
      };
    }

    const directory = obterDiretorioPreferido();
    let existe = false;
    if (typeof Filesystem.stat === 'function') {
      try {
        await Filesystem.stat({ path: meta.fullPath, directory });
        existe = true;
      } catch (e) {
        existe = false;
      }
    }

    if (!existe) {
      const eventos = await DB.getEventosAuditoria(codEmpresa);
      const conteudo = eventos.length > 0
        ? eventos.slice().reverse().map(ev => JSON.stringify(ev)).join('\n') + '\n'
        : JSON.stringify({
            schemaVersion: 1,
            event_uuid: gerarEventUuid(),
            dtEvento: new Date().toISOString(),
            dtLocal: obterDataHoraLocalStr(),
            alias: ctx.alias,
            codEmpresa: codEmpresa || ctx.codEmpresa,
            codUsuario: ctx.codUsuario,
            codMobile: ctx.codMobile,
            modulo: 'BACKUP',
            acao: 'CHECKPOINT_VAZIO',
            statusSync: 'LOCAL'
          }) + '\n';

      const grav = await escreverBlocoComFallback(Filesystem, meta.dirPath, meta.fullPath, conteudo, false);
      const uriRes = await Filesystem.getUri({ path: grav.path, directory: grav.directory });
      return {
        nativeFile: true,
        path: grav.path,
        directory: grav.directory,
        fileName: meta.fileName,
        uri: uriRes?.uri || ''
      };
    }

    const uriRes = await Filesystem.getUri({ path: meta.fullPath, directory });
    return {
      nativeFile: true,
      path: meta.fullPath,
      directory,
      fileName: meta.fileName,
      uri: uriRes?.uri || ''
    };
  }

  async function compartilharBackup(opcoes = {}) {
    const formato = String(opcoes.formato || 'JSONL').toUpperCase();
    const ctx = getContextoSeguro();
    const codEmpresa = opcoes.codEmpresa || ctx.codEmpresa;
    const { Filesystem, Share } = getPlugins();

    // 1. Fluxo Nativo Android (@capacitor/filesystem + @capacitor/share)
    if (isNativeFilesystemAvailable() && isNativeShareAvailable() && Filesystem && Share) {
      let infoArquivo;
      if (formato === 'JSONL' || !opcoes.conteudoFallback) {
        infoArquivo = await garantirArquivoJsonlDiaPopulado(codEmpresa);
      } else {
        const nomeExport = opcoes.nomeFallback || `contingencia_${ctx.alias}_${obterDataLocalIso()}.${formato.toLowerCase()}`;
        const salvo = await salvarArquivoExportacao(nomeExport, opcoes.conteudoFallback, ctx.alias);
        infoArquivo = {
          nativeFile: true,
          path: salvo.path,
          directory: salvo.directory,
          fileName: nomeExport,
          uri: salvo.uri
        };
      }

      if (!infoArquivo.uri && typeof Filesystem.getUri === 'function') {
        const uriRes = await Filesystem.getUri({ path: infoArquivo.path, directory: infoArquivo.directory });
        infoArquivo.uri = uriRes?.uri || '';
      }

      const titulo = `Backup Coletor Quali (${ctx.alias})`;
      const texto = `Backup de contingência e auditoria (${formato}) • Alias: ${ctx.alias} • Empresa: ${codEmpresa} • Coletor: ${ctx.codMobile}`;

      try {
        await Share.share({
          title: titulo,
          text: texto,
          files: infoArquivo.uri ? [infoArquivo.uri] : undefined,
          dialogTitle: 'Compartilhar Backup Coletor Quali'
        });
      } catch (errFiles) {
        // Fallback caso versão específica do provedor Android aceite 'url' em vez de 'files'
        await Share.share({
          title: titulo,
          text: texto,
          url: infoArquivo.uri,
          dialogTitle: 'Compartilhar Backup Coletor Quali'
        });
      }

      return {
        success: true,
        modo: 'NATIVE_SHARE',
        path: infoArquivo.path,
        directory: infoArquivo.directory,
        uri: infoArquivo.uri
      };
    }

    // 2. Fallback Navegador / PWA (Web Share API nível 2 com arquivo, ou download direto)
    await flush({ motivo: 'COMPARTILHAR_WEB', forcar: true });

    let conteudo = opcoes.conteudoFallback;
    let nomeArquivo = opcoes.nomeFallback;
    const ext = formato === 'CSV' ? 'csv' : (formato === 'TXT' ? 'txt' : (formato === 'JSON' ? 'json' : 'jsonl'));

    if (formato === 'JSONL' || !conteudo) {
      const eventos = typeof DB !== 'undefined' && DB.getEventosAuditoria
        ? await DB.getEventosAuditoria(codEmpresa)
        : [];
      conteudo = eventos.slice().reverse().map(ev => JSON.stringify(ev)).join('\n') + (eventos.length ? '\n' : '');
      const meta = obterCaminhoArquivo(ctx.alias, new Date(), ctx.codMobile, 'jsonl');
      nomeArquivo = meta.fileName;
    } else if (!nomeArquivo) {
      nomeArquivo = `contingencia_${ctx.alias}_${obterDataLocalIso()}.${ext}`;
    }

    const mime = ext === 'csv' ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8';
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
        const file = new File([conteudo], nomeArquivo, { type: mime });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `Backup Coletor Quali (${ctx.alias})`,
            text: `Arquivo de backup (${formato}) - Empresa ${codEmpresa}`,
            files: [file]
          });
          return { success: true, modo: 'WEB_SHARE', fileName: nomeArquivo };
        }
      }
    } catch (errShare) {
      if (errShare && errShare.name === 'AbortError') {
        return { success: false, aborted: true, modo: 'WEB_SHARE' };
      }
    }

    // Download direto se Web Share de arquivos não estiver disponível no navegador
    if (typeof document !== 'undefined') {
      const blob = new Blob([conteudo], { type: mime });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = nomeArquivo;
      a.click();
    }

    return { success: true, modo: 'WEB_DOWNLOAD', fileName: nomeArquivo };
  }

  async function obterStatus(codEmpresaParam = null) {
    const ctx = getContextoSeguro();
    const codEmpresa = codEmpresaParam || ctx.codEmpresa;
    const meta = obterCaminhoArquivo(ctx.alias, new Date(), ctx.codMobile, 'jsonl');

    let resumo = { total: 0, pendentesBackup: 0, gravadosEmArquivo: 0 };
    if (typeof DB !== 'undefined' && typeof DB.getResumoAuditoria === 'function') {
      try {
        resumo = await DB.getResumoAuditoria(codEmpresa);
      } catch (e) {}
    }

    let ultimoMeta = null;
    try {
      const raw = typeof localStorage !== 'undefined' && localStorage.getItem(`${STORAGE_KEY_LAST_BACKUP}${meta.aliasClean}`);
      if (raw) ultimoMeta = JSON.parse(raw);
    } catch (e) {}

    return {
      isNative: isNativeFilesystemAvailable(),
      canShareNative: isNativeShareAvailable(),
      threshold: FLUSH_THRESHOLD,
      intervaloMs: FLUSH_INTERVAL_MS,
      intervaloMin: Math.round(FLUSH_INTERVAL_MS / 60000),
      caminhoAtual: meta.fullPath,
      caminhoExibicao: `${obterDiretorioPreferido() === 'DOCUMENTS' ? 'Documents' : 'External'}/${meta.fullPath}`,
      directoryAtual: obterDiretorioPreferido(),
      ultimoBackupEm: ultimoMeta?.backedUpEm || ultimoResultadoFlush?.executadoEm || null,
      ultimoPathSalvo: ultimoMeta?.path || ultimoResultadoFlush?.path || meta.fullPath,
      totalEventos: resumo.total,
      pendentesBackup: resumo.pendentesBackup,
      gravadosEmArquivo: resumo.gravadosEmArquivo,
      ultimoErro: ultimoErroBackup
    };
  }

  function onStatusChange(listener) {
    if (typeof listener === 'function') {
      statusListeners.push(listener);
    }
  }

  function init(getContextFn) {
    if (typeof getContextFn === 'function') {
      contextProvider = getContextFn;
    }

    if (initialized) return;
    initialized = true;

    // Timer automático a cada 2 minutos
    if (typeof setInterval !== 'undefined') {
      flushTimerId = setInterval(() => {
        flush({ motivo: 'TIMER_2_MINUTOS' }).catch(() => {});
      }, FLUSH_INTERVAL_MS);
    }

    // Flush defensivo quando o operador minimiza/sai do app
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          flush({ motivo: 'APP_BACKGROUND' }).catch(() => {});
        }
      });
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', () => {
        flush({ motivo: 'PAGEHIDE' }).catch(() => {});
      });
    }

    // Descarrega imediatamente pendências de sessões anteriores ao abrir o app
    setTimeout(() => {
      flush({ motivo: 'BOOT' }).catch(() => {});
    }, 1500);
  }

  const api = {
    FLUSH_THRESHOLD,
    FLUSH_INTERVAL_MS,
    init,
    registrarEvento,
    flush,
    salvarArquivoExportacao,
    compartilharBackup,
    obterStatus,
    obterCaminhoArquivo,
    obterDataLocalIso,
    isNativeFilesystemAvailable,
    isNativeShareAvailable,
    onStatusChange
  };

  if (typeof window !== 'undefined') {
    window.BackupManager = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
