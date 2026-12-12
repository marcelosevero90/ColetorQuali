// routes/pushService.js - Central Multi-Tenant de Notificações Push (FCM HTTP v1)
// Garante isolamento estrito por (alias, codUsuario): um aparelho só recebe alertas do ALIAS em que está logado.

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const os = require('os');

const ALIASES_FILE = path.join(__dirname, '..', 'data', 'aliases.json');
const TMP_ALIASES_FILE = path.join(os.tmpdir(), 'aliases.json');
const TOKENS_FILE = path.join(__dirname, '..', 'data', 'push_tokens.json');
const TMP_TOKENS_FILE = path.join(os.tmpdir(), 'coletor_push_tokens.json');
const SERVICE_ACCOUNT_FILE = path.join(__dirname, '..', 'data', 'firebase-service-account.json');
const FIRESTORE_COLLECTION = 'coletor_push_tokens';
const IS_SERVERLESS = Boolean(process.env.VERCEL || process.env.AWS_REGION);
// Stand-by por padrão: só ativa se COLETOR_PUSH_ENABLED=true no ambiente
const PUSH_ENABLED = String(process.env.COLETOR_PUSH_ENABLED || '').trim().toLowerCase() === 'true';

let firebaseApp = null;
let firestoreDb = null;
let firebaseInitAttempted = false;
let firebaseInitError = null;
let memoriaTokens = new Map(); // fallback em memória caso arquivo/firestore indisponível

function parseServiceAccountFromEnv() {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    if (raw.startsWith('{')) {
      return JSON.parse(raw);
    }
    const decoded = Buffer.from(raw, 'base64').toString('utf8');
    return JSON.parse(decoded);
  } catch (e) {
    firebaseInitError = `FIREBASE_SERVICE_ACCOUNT_JSON inválido: ${e.message}`;
    return null;
  }
}

function initFirebaseLazy() {
  if (firebaseInitAttempted) {
    return { app: firebaseApp, db: firestoreDb, error: firebaseInitError };
  }
  firebaseInitAttempted = true;
  try {
    const admin = require('firebase-admin');
    if (admin.apps && admin.apps.length > 0) {
      firebaseApp = admin.apps[0];
      firestoreDb = admin.firestore();
      return { app: firebaseApp, db: firestoreDb, error: null };
    }

    const envCred = parseServiceAccountFromEnv();
    if (envCred) {
      firebaseApp = admin.initializeApp({
        credential: admin.credential.cert(envCred)
      });
    } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS && fs.existsSync(process.env.GOOGLE_APPLICATION_CREDENTIALS)) {
      const certData = JSON.parse(fs.readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
      firebaseApp = admin.initializeApp({
        credential: admin.credential.cert(certData)
      });
    } else if (fs.existsSync(SERVICE_ACCOUNT_FILE)) {
      const certData = JSON.parse(fs.readFileSync(SERVICE_ACCOUNT_FILE, 'utf8'));
      firebaseApp = admin.initializeApp({
        credential: admin.credential.cert(certData)
      });
    } else {
      firebaseInitError = 'Credencial Firebase Admin não configurada (defina FIREBASE_SERVICE_ACCOUNT_JSON ou data/firebase-service-account.json).';
      return { app: null, db: null, error: firebaseInitError };
    }

    try {
      firestoreDb = admin.firestore();
    } catch (eFs) {
      firestoreDb = null;
    }
    return { app: firebaseApp, db: firestoreDb, error: null };
  } catch (err) {
    firebaseInitError = err.message;
    return { app: null, db: null, error: firebaseInitError };
  }
}

function normalizarAlias(v) {
  return String(v || '').trim().toLowerCase();
}

function normalizarUsuario(v) {
  return String(v || '').trim().toLowerCase();
}

function mascararToken(token) {
  const s = String(token || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '***' + s;
  return '...' + s.slice(-8);
}

function carregarAliasesMap() {
  let aliases = {};
  try {
    if (fs.existsSync(ALIASES_FILE)) {
      aliases = { ...aliases, ...JSON.parse(fs.readFileSync(ALIASES_FILE, 'utf8') || '{}') };
    }
  } catch (e) {}
  try {
    if (fs.existsSync(TMP_ALIASES_FILE)) {
      aliases = { ...aliases, ...JSON.parse(fs.readFileSync(TMP_ALIASES_FILE, 'utf8') || '{}') };
    }
  } catch (e) {}
  return aliases;
}

function validarPushSecret(alias, secretRecebido) {
  const secret = String(secretRecebido || '').trim();
  if (!secret) return false;

  const masterSecret = String(process.env.PUSH_MASTER_SECRET || '').trim();
  if (masterSecret && secret === masterSecret) return true;

  const aliases = carregarAliasesMap();
  const reg = aliases[normalizarAlias(alias)];
  const secretAlias = String(reg?.pushSecret || '').trim();
  if (secretAlias && secret === secretAlias) return true;

  // Fallback seguro padrão apenas para ambiente 'teste' enquanto não configurado via env
  if (normalizarAlias(alias) === 'teste' && !secretAlias && secret === 'quali-push-teste-2026') {
    return true;
  }
  return false;
}

function lerTokensArquivo() {
  const mapa = new Map(memoriaTokens);
  const arquivo = IS_SERVERLESS ? TMP_TOKENS_FILE : TOKENS_FILE;
  try {
    if (fs.existsSync(arquivo)) {
      const dados = JSON.parse(fs.readFileSync(arquivo, 'utf8') || '{}');
      Object.entries(dados).forEach(([k, v]) => {
        if (v && typeof v === 'object') mapa.set(k, v);
      });
    }
  } catch (e) {}
  return mapa;
}

function salvarTokensArquivo(mapa) {
  memoriaTokens = new Map(mapa);
  const obj = Object.fromEntries(mapa.entries());
  const arquivo = IS_SERVERLESS ? TMP_TOKENS_FILE : TOKENS_FILE;
  try {
    const dir = path.dirname(arquivo);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(arquivo, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) {
    try {
      fs.writeFileSync(TMP_TOKENS_FILE, JSON.stringify(obj, null, 2), 'utf8');
    } catch (e2) {}
  }
}

async function obterTodosRegistros() {
  const { db } = initFirebaseLazy();
  if (db) {
    try {
      const snap = await db.collection(FIRESTORE_COLLECTION).get();
      const lista = [];
      snap.forEach(doc => {
        lista.push({ id: doc.id, ...doc.data() });
      });
      return { storageMode: 'firestore', registros: lista };
    } catch (err) {
      console.warn('[PUSH] Fallback para arquivo local ao ler Firestore:', err.message);
    }
  }
  const mapa = lerTokensArquivo();
  return {
    storageMode: IS_SERVERLESS ? 'tmp-json' : 'local-json',
    registros: Array.from(mapa.values())
  };
}

function makeDocId(alias, codUsuario, deviceId, fcmToken) {
  const raw = deviceId || fcmToken || `${alias}_${codUsuario}`;
  return String(raw).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

async function registrarDispositivo({ alias, codUsuario, codEmpresa, codEstabel, fcmToken, deviceId, plataforma }) {
  const aliasNorm = normalizarAlias(alias);
  const usuarNorm = normalizarUsuario(codUsuario);
  const tokenClean = String(fcmToken || '').trim();
  const deviceClean = String(deviceId || '').trim();
  const agora = new Date().toISOString();
  const docId = makeDocId(aliasNorm, usuarNorm, deviceClean, tokenClean);

  const registro = {
    id: docId,
    alias: aliasNorm,
    codUsuario: usuarNorm,
    codEmpresa: String(codEmpresa || '001').trim(),
    codEstabel: String(codEstabel || '').trim(),
    fcmToken: tokenClean,
    deviceId: deviceClean || docId,
    plataforma: String(plataforma || 'android').trim().toLowerCase(),
    ativo: true,
    updatedAt: agora
  };

  const { db } = initFirebaseLazy();
  if (db) {
    try {
      const col = db.collection(FIRESTORE_COLLECTION);
      // Isolamento estrito: remove/desativa vínculos anteriores do mesmo aparelho ou mesmo fcmToken em qualquer outro alias/usuário
      const batch = db.batch();
      if (deviceClean) {
        const snapDev = await col.where('deviceId', '==', deviceClean).get();
        snapDev.forEach(d => {
          if (d.id !== docId) batch.delete(d.ref);
        });
      }
      if (tokenClean) {
        const snapTok = await col.where('fcmToken', '==', tokenClean).get();
        snapTok.forEach(d => {
          if (d.id !== docId) batch.delete(d.ref);
        });
      }
      batch.set(col.doc(docId), registro);
      await batch.commit();
      return { storageMode: 'firestore', registro };
    } catch (err) {
      console.warn('[PUSH] Erro Firestore em registrarDispositivo (usando fallback local):', err.message);
    }
  }

  const mapa = lerTokensArquivo();
  for (const [k, v] of mapa.entries()) {
    if (k !== docId && ((deviceClean && v.deviceId === deviceClean) || (tokenClean && v.fcmToken === tokenClean))) {
      mapa.delete(k);
    }
  }
  mapa.set(docId, registro);
  salvarTokensArquivo(mapa);
  return { storageMode: IS_SERVERLESS ? 'tmp-json' : 'local-json', registro };
}

async function desregistrarDispositivo({ alias, codUsuario, fcmToken, deviceId }) {
  const aliasNorm = normalizarAlias(alias);
  const usuarNorm = normalizarUsuario(codUsuario);
  const tokenClean = String(fcmToken || '').trim();
  const deviceClean = String(deviceId || '').trim();
  let removidos = 0;

  const { db } = initFirebaseLazy();
  if (db) {
    try {
      const col = db.collection(FIRESTORE_COLLECTION);
      const batch = db.batch();
      const refs = new Map();

      if (deviceClean) {
        const s1 = await col.where('deviceId', '==', deviceClean).get();
        s1.forEach(d => refs.set(d.id, d.ref));
      }
      if (tokenClean) {
        const s2 = await col.where('fcmToken', '==', tokenClean).get();
        s2.forEach(d => refs.set(d.id, d.ref));
      }
      if (refs.size === 0 && aliasNorm && usuarNorm) {
        const s3 = await col.where('alias', '==', aliasNorm).where('codUsuario', '==', usuarNorm).get();
        s3.forEach(d => refs.set(d.id, d.ref));
      }

      refs.forEach(ref => {
        batch.delete(ref);
        removidos++;
      });
      if (removidos > 0) await batch.commit();
      return { storageMode: 'firestore', removidos };
    } catch (err) {
      console.warn('[PUSH] Erro Firestore em desregistrarDispositivo:', err.message);
    }
  }

  const mapa = lerTokensArquivo();
  for (const [k, v] of mapa.entries()) {
    const bateDevice = deviceClean && v.deviceId === deviceClean;
    const bateToken = tokenClean && v.fcmToken === tokenClean;
    const bateSessao = !deviceClean && !tokenClean && aliasNorm && usuarNorm && v.alias === aliasNorm && v.codUsuario === usuarNorm;
    if (bateDevice || bateToken || bateSessao) {
      mapa.delete(k);
      removidos++;
    }
  }
  salvarTokensArquivo(mapa);
  return { storageMode: IS_SERVERLESS ? 'tmp-json' : 'local-json', removidos };
}

async function removerTokensInvalidos(tokensInvalidos) {
  if (!Array.isArray(tokensInvalidos) || tokensInvalidos.length === 0) return;
  const setInv = new Set(tokensInvalidos);
  const { db } = initFirebaseLazy();
  if (db) {
    try {
      const snap = await db.collection(FIRESTORE_COLLECTION).get();
      const batch = db.batch();
      let count = 0;
      snap.forEach(doc => {
        const d = doc.data();
        if (d && setInv.has(d.fcmToken)) {
          batch.delete(doc.ref);
          count++;
        }
      });
      if (count > 0) await batch.commit();
    } catch (e) {}
  }

  const mapa = lerTokensArquivo();
  let alt = false;
  for (const [k, v] of mapa.entries()) {
    if (v && setInv.has(v.fcmToken)) {
      mapa.delete(k);
      alt = true;
    }
  }
  if (alt) salvarTokensArquivo(mapa);
}

async function enviarLoteNotificacoes(alias, notificacoes) {
  const aliasNorm = normalizarAlias(alias);
  const { app, error: fbError } = initFirebaseLazy();
  const { registros } = await obterTodosRegistros();
  const tokensAtivos = registros.filter(r => r && r.ativo === true && r.alias === aliasNorm && r.fcmToken);

  const resultados = [];
  const invalidosGlobal = [];

  for (const notif of notificacoes) {
    const modulo = String(notif.modulo || 'MLA').trim().toUpperCase();
    const chaveDoc = String(notif.chaveDoc || '').trim();
    const codUsuario = normalizarUsuario(notif.codUsuario);
    const titulo = String(notif.titulo || (modulo === 'CREDITO' ? 'Avaliação de Crédito Pendente' : 'Nova Aprovação MLA')).trim();
    const mensagem = String(notif.mensagem || 'Existe um novo documento aguardando sua aprovação no Coletor Quali.').trim();

    if (!codUsuario) {
      resultados.push({ modulo, chaveDoc, codUsuario: '', status: 'ERRO', detalhe: 'codUsuario obrigatório' });
      continue;
    }

    const alvos = tokensAtivos.filter(r => r.codUsuario === codUsuario);
    if (alvos.length === 0) {
      resultados.push({
        modulo,
        chaveDoc,
        codUsuario,
        status: 'SEM_DISPOSITIVO',
        detalhe: `Nenhum aparelho ativo para ${aliasNorm}/${codUsuario}`
      });
      continue;
    }

    if (!app) {
      resultados.push({
        modulo,
        chaveDoc,
        codUsuario,
        status: 'ERRO',
        detalhe: fbError || 'Firebase Admin não configurado no Gateway'
      });
      continue;
    }

    const admin = require('firebase-admin');
    const tokensList = Array.from(new Set(alvos.map(a => a.fcmToken)));
    const payloadFcm = {
      tokens: tokensList,
      notification: {
        title: titulo,
        body: mensagem
      },
      android: {
        priority: 'high',
        notification: {
          channelId: 'coletor_aprovacoes',
          sound: 'default'
        }
      },
      data: {
        alias: aliasNorm,
        modulo,
        chaveDoc: chaveDoc || '',
        codUsuario,
        codEmpresa: String(notif.codEmpresa || ''),
        codEstabel: String(notif.codEstabel || ''),
        nrTrans: String(notif.nrTrans || ''),
        nrPedCli: String(notif.nrPedCli || ''),
        nomeAbrev: String(notif.nomeAbrev || '')
      }
    };

    try {
      const resp = await admin.messaging().sendEachForMulticast(payloadFcm);
      const erros = [];
      resp.responses.forEach((r, idx) => {
        if (!r.success && r.error) {
          erros.push(r.error.code || r.error.message);
          if (
            r.error.code === 'messaging/registration-token-not-registered' ||
            r.error.code === 'messaging/invalid-registration-token'
          ) {
            invalidosGlobal.push(tokensList[idx]);
          }
        }
      });

      resultados.push({
        modulo,
        chaveDoc,
        codUsuario,
        status: resp.successCount > 0 ? 'ENVIADO' : 'ERRO',
        entregues: resp.successCount,
        falhas: resp.failureCount,
        detalhe: resp.successCount > 0
          ? `Entregue em ${resp.successCount} dispositivo(s)`
          : (erros.join('; ') || 'Falha no envio FCM')
      });
    } catch (errFcm) {
      resultados.push({
        modulo,
        chaveDoc,
        codUsuario,
        status: 'ERRO',
        entregues: 0,
        falhas: tokensList.length,
        detalhe: errFcm.message
      });
    }
  }

  if (invalidosGlobal.length > 0) {
    await removerTokensInvalidos(invalidosGlobal);
  }

  return resultados;
}

// Stand-by guard: enquanto COLETOR_PUSH_ENABLED !== 'true', nenhuma rota inicializa Firebase/Firestore nem grava disco
router.use((req, res, next) => {
  if (PUSH_ENABLED) return next();
  if (req.method === 'GET' && req.path === '/status') {
    return res.json({
      success: true,
      standBy: true,
      fcmConfigurado: false,
      fcmAviso: 'Módulo Push em stand-by (defina COLETOR_PUSH_ENABLED=true para ativar).',
      storageMode: 'stand-by',
      totalAtivos: 0,
      porAlias: {},
      dispositivos: []
    });
  }
  return res.json({
    success: false,
    standBy: true,
    mensagem: 'Módulo de Notificações Push está em stand-by (desativado).'
  });
});

// 1. Registrar vínculo (alias + usuário + fcmToken)
router.post('/register', async (req, res) => {
  try {
    const { alias, codUsuario, codEmpresa, codEstabel, fcmToken, deviceId, plataforma } = req.body || {};
    if (!alias || !codUsuario || !fcmToken) {
      return res.status(400).json({
        success: false,
        mensagem: 'Campos obrigatórios: alias, codUsuario e fcmToken.'
      });
    }

    const { storageMode, registro } = await registrarDispositivo({
      alias,
      codUsuario,
      codEmpresa,
      codEstabel,
      fcmToken,
      deviceId,
      plataforma
    });

    return res.json({
      success: true,
      storageMode,
      mensagem: `Dispositivo vinculado ao alias '${registro.alias}' (${registro.codUsuario}).`,
      registro: {
        ...registro,
        fcmToken: mascararToken(registro.fcmToken)
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, mensagem: err.message });
  }
});

// 2. Desregistrar dispositivo (logout ou troca de alias)
router.post('/unregister', async (req, res) => {
  try {
    const { alias, codUsuario, fcmToken, deviceId } = req.body || {};
    if (!fcmToken && !deviceId && !(alias && codUsuario)) {
      return res.status(400).json({
        success: false,
        mensagem: 'Informe fcmToken, deviceId ou alias+codUsuario.'
      });
    }

    const resUnreg = await desregistrarDispositivo({ alias, codUsuario, fcmToken, deviceId });
    return res.json({
      success: true,
      ...resUnreg,
      mensagem: `${resUnreg.removidos} vínculo(s) removido(s).`
    });
  } catch (err) {
    return res.status(500).json({ success: false, mensagem: err.message });
  }
});

// 3. Endpoint chamado pelo RPW do TOTVS Datasul (exige alias + x-push-secret)
router.post('/send', async (req, res) => {
  try {
    const { alias, notificacoes } = req.body || {};
    const secret = req.headers['x-push-secret'] || req.body?.pushSecret || '';

    if (!alias) {
      return res.status(400).json({ success: false, mensagem: 'Campo alias é obrigatório.' });
    }
    if (!validarPushSecret(alias, secret)) {
      return res.status(401).json({
        success: false,
        mensagem: `x-push-secret inválido ou não autorizado para o alias '${normalizarAlias(alias)}'.`
      });
    }
    if (!Array.isArray(notificacoes) || notificacoes.length === 0) {
      return res.status(400).json({ success: false, mensagem: 'Campo notificacoes deve ser um array não vazio.' });
    }

    const resultados = await enviarLoteNotificacoes(alias, notificacoes);
    const enviados = resultados.filter(r => r.status === 'ENVIADO').length;
    const semDispositivo = resultados.filter(r => r.status === 'SEM_DISPOSITIVO').length;
    const erros = resultados.filter(r => r.status === 'ERRO').length;

    return res.json({
      success: true,
      alias: normalizarAlias(alias),
      total: resultados.length,
      enviados,
      semDispositivo,
      erros,
      resultados
    });
  } catch (err) {
    return res.status(500).json({ success: false, mensagem: err.message });
  }
});

// 4. Status geral (dispositivos conectados por alias/usuário com token mascarado)
router.get('/status', async (req, res) => {
  try {
    const { app, error } = initFirebaseLazy();
    const { storageMode, registros } = await obterTodosRegistros();
    const ativos = registros.filter(r => r && r.ativo === true);

    const porAlias = {};
    ativos.forEach(r => {
      porAlias[r.alias] = (porAlias[r.alias] || 0) + 1;
    });

    const dispositivos = ativos
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .map(r => ({
        alias: r.alias,
        codUsuario: r.codUsuario,
        codEmpresa: r.codEmpresa,
        codEstabel: r.codEstabel,
        plataforma: r.plataforma,
        deviceId: r.deviceId,
        fcmTokenMask: mascararToken(r.fcmToken),
        updatedAt: r.updatedAt
      }));

    return res.json({
      success: true,
      fcmConfigurado: Boolean(app),
      fcmAviso: app ? null : error,
      storageMode,
      totalAtivos: ativos.length,
      porAlias,
      dispositivos
    });
  } catch (err) {
    return res.status(500).json({ success: false, mensagem: err.message });
  }
});

// 5. Envio de teste a partir do painel /admin
router.post('/test', async (req, res) => {
  try {
    const { alias, codUsuario, modulo, titulo, mensagem } = req.body || {};
    if (!alias || !codUsuario) {
      return res.status(400).json({ success: false, mensagem: 'Informe alias e codUsuario para o teste.' });
    }

    const modNorm = String(modulo || 'MLA').trim().toUpperCase();
    const resultados = await enviarLoteNotificacoes(alias, [{
      modulo: modNorm,
      chaveDoc: 'TESTE-' + Date.now(),
      codUsuario,
      titulo: titulo || (modNorm === 'CREDITO' ? 'Teste Crédito • Coletor Quali' : 'Teste MLA • Coletor Quali'),
      mensagem: mensagem || `Notificação de teste para ${normalizarAlias(alias)} / ${normalizarUsuario(codUsuario)}.`
    }]);

    const item = resultados[0] || {};
    return res.json({
      success: item.status === 'ENVIADO',
      resultado: item,
      mensagem: item.detalhe || item.status
    });
  } catch (err) {
    return res.status(500).json({ success: false, mensagem: err.message });
  }
});

module.exports = router;
