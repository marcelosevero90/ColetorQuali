// public/novosModulos.js - Novos Módulos Offline-First do Coletor Quali
// 1. Estoque -> Recebimento Físico (RE1001)
// 2. Produção -> Estorno de Ordem de Produção (CP0311 / CPAPI011)
// 3. Compras -> Aprovação/Reprovação MLA
// 4. Pedidos de Venda -> Avaliação de Crédito

const NovosModulos = (() => {
  let ctx = null;

  const stateMod = {
    recebimento: {
      subTela: 'docs', // 'docs' | 'itens' | 'conferencia'
      termoDocs: '',
      termoItens: '',
      docs: [],
      docAtual: null,
      itens: [],
      itemAtual: null,
      abaConf: 'direta', // 'direta' | 'rateio'
      rateios: [],
      isOffline: false
    },
    estorno: {
      subTela: 'lista', // 'lista' | 'movtos'
      termoBusca: '',
      dtCorte: (() => {
        const d = new Date();
        d.setDate(d.getDate() - 120);
        return d.toISOString().split('T')[0];
      })(),
      ordens: [],
      ordAtual: null,
      movtos: [],
      dtEstorno: new Date().toISOString().split('T')[0],
      isOffline: false
    },
    mla: {
      tiposDoc: [],
      motivosRej: [],
      pendencias: [],
      filtroTipo: '',
      termoBusca: '',
      isOffline: false
    },
    pedVenda: {
      dtImplant: (() => {
        const d = new Date();
        d.setDate(d.getDate() - 90);
        return d.toISOString().split('T')[0];
      })(),
      dtEntrega: (() => {
        const d = new Date();
        d.setDate(d.getDate() - 90);
        return d.toISOString().split('T')[0];
      })(),
      termoBusca: '',
      pedidos: [],
      isOffline: false
    }
  };

  function init(appCtx) {
    ctx = appCtx;
  }

  function sess() {
    return ctx.getState().session || {};
  }

  function elContainer() {
    return ctx.getContainer();
  }

  function esc(v) {
    return ctx.escapeHtml(v);
  }

  function fmtMoeda(valor, moeda = 'R$') {
    const n = Number(valor || 0);
    return `${moeda ? esc(moeda) + ' ' : ''}${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function fmtQtd(valor) {
    const n = Number(valor || 0);
    return Number.isInteger(n) ? String(n) : n.toLocaleString('pt-BR', { maximumFractionDigits: 4 });
  }

  function getChaveCache(nome) {
    const alias = (typeof DB !== 'undefined' && DB.getAlias) ? DB.getAlias() : 'default';
    const emp = (typeof DB !== 'undefined' && DB.normalizarEmpresa) ? DB.normalizarEmpresa(sess().codEmpresa || '001') : '001';
    const est = String(sess().codEstabel || '101').trim();
    return `coletor_mod_${nome}_${alias}_${emp}_${est}`;
  }

  function lerCache(nome) {
    try {
      const raw = localStorage.getItem(getChaveCache(nome));
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function salvarCache(nome, dados) {
    const chave = getChaveCache(nome);
    try {
      localStorage.setItem(chave, JSON.stringify(dados));
    } catch (e) {
      if (Array.isArray(dados) && dados.length > 300) {
        try {
          localStorage.setItem(chave, JSON.stringify(dados.slice(0, 300)));
        } catch (e2) {}
      }
    }
  }

  function isApiOk(resJson) {
    if (!resJson) return false;
    const t = String(resJson.type || '').toUpperCase();
    const c = String(resJson.code ?? '');
    if (t === 'ERROR') return false;
    return t === 'OK' || c === '0' || resJson.success === true;
  }

  function isErroRede(err) {
    if (!err) return false;
    if (err.name === 'TypeError') return true;
    const m = String(err.message || '').toLowerCase();
    return m.includes('failed to fetch') || m.includes('network') || m.includes('timeout') || m.includes('aborted');
  }

  async function registrarAudit(dados) {
    if (ctx && typeof ctx.registrarAuditoria === 'function') {
      await ctx.registrarAuditoria(dados);
    }
  }

  function fecharModalDinamico(id = 'modal-novos-modulos') {
    const el = document.getElementById(id);
    if (el) el.remove();
  }

  // =========================================================================
  // 1. ESTOQUE -> RECEBIMENTO FÍSICO (RE1001)
  // =========================================================================
  function getChaveDoc(doc) {
    return `${String(doc.nroDocto || '').trim()}_${String(doc.serieDocto || '').trim()}_${Number(doc.codEmitente || 0)}_${Number(doc.tipoNota || 0)}`;
  }

  async function renderTelaRecebimentoFisico(params = {}) {
    if (params && params.reset) {
      stateMod.recebimento.subTela = 'docs';
      stateMod.recebimento.docAtual = null;
      stateMod.recebimento.itemAtual = null;
    }
    const rec = stateMod.recebimento;
    if (rec.subTela === 'conferencia' && rec.docAtual && rec.itemAtual) {
      return renderRecConferencia();
    }
    if (rec.subTela === 'itens' && rec.docAtual) {
      return renderRecItens();
    }
    rec.subTela = 'docs';
    return renderRecDocs();
  }

  async function renderRecDocs() {
    const rec = stateMod.recebimento;
    const codEstabel = sess().codEstabel || '101';
    const cache = lerCache('rec_docs');
    if (Array.isArray(cache) && rec.docs.length === 0) {
      rec.docs = cache;
    }

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="App.navegar('estoque_menu')">‹ Estoque</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14.5px; font-weight: 800; margin: 0; color: #0284c7;">Recebimento Físico</h3>
          <span style="font-size: 11px; color: #64748b;">Filial ${esc(codEstabel)} • Notas Pendentes</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.buscarDocsFisicos(true)" title="Atualizar do TOTVS">🔄</button>
      </div>

      <div style="display: flex; gap: 6px; margin-bottom: 10px;">
        <input id="rec-busca-doc" type="text" class="form-input" style="flex: 1; font-size: 12.5px;"
               placeholder="Filtrar por NF, série, emitente ou CNPJ..."
               value="${esc(rec.termoDocs)}"
               oninput="NovosModulos.filtrarDocsFisicos(this.value)">
        <button class="btn btn-primary" style="width: auto; padding: 0 12px; font-size: 12px;" onclick="NovosModulos.buscarDocsFisicos(true)">🔄</button>
      </div>

      <div id="rec-status-bar" style="font-size: 11px; color: #64748b; margin-bottom: 8px;"></div>
      <div id="rec-lista-docs" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;

    pintarDocsFisicos();

    if (ctx.isOnline() && (!Array.isArray(cache) || rec.docs.length === 0)) {
      await buscarDocsFisicos(false);
    }
  }

  async function buscarDocsFisicos(mostrarMsg = true) {
    const rec = stateMod.recebimento;
    const codEstabel = sess().codEstabel || '101';
    const codEmpresa = sess().codEmpresa || '001';

    if (!ctx.isOnline()) {
      rec.isOffline = true;
      pintarDocsFisicos();
      if (mostrarMsg) alert('Dispositivo offline / Modo Offline ativo. Exibindo documentos salvos localmente.');
      return;
    }

    ctx.mostrarLoading('Recebimento Físico', `Consultando notas pendentes na Filial ${codEstabel}...`);
    try {
      const payload = { codEmpresa, codEstabel };
      const res = await ctx.pasoeFetch('/fcGetDocFisico', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const lista = ctx.extrairLista(json);
      rec.docs = lista;
      rec.isOffline = false;
      salvarCache('rec_docs', lista);
      pintarDocsFisicos();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} documento(s) fiscal(is) carregado(s).`, 'success');
    } catch (err) {
      rec.isOffline = true;
      pintarDocsFisicos();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Erro ao consultar notas (${err.message}). Exibindo cache local.`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function filtrarDocsFisicos(termo) {
    stateMod.recebimento.termoDocs = termo || '';
    pintarDocsFisicos();
  }

  function pintarDocsFisicos() {
    const rec = stateMod.recebimento;
    const listEl = document.getElementById('rec-lista-docs');
    const stEl = document.getElementById('rec-status-bar');
    if (!listEl) return;

    const q = String(rec.termoDocs || '').trim().toLowerCase();
    const filtrados = (rec.docs || []).filter(d => {
      if (!q) return true;
      return (
        String(d.nroDocto || '').toLowerCase().includes(q) ||
        String(d.serieDocto || '').toLowerCase().includes(q) ||
        String(d.nomeEmit || '').toLowerCase().includes(q) ||
        String(d.codEmitente || '').toLowerCase().includes(q) ||
        String(d.cgc || '').toLowerCase().includes(q)
      );
    });

    if (stEl) {
      stEl.innerHTML = `${filtrados.length} nota(s) encontrada(s) • <strong style="color:${rec.isOffline || !ctx.isOnline() ? '#d97706' : '#059669'};">${rec.isOffline || !ctx.isOnline() ? 'Offline / Cache' : 'Online'}</strong>`;
    }

    if (filtrados.length === 0) {
      listEl.innerHTML = `
        <div class="card-modern" style="text-align: center; padding: 24px; color: #64748b;">
          <div style="font-size: 28px; margin-bottom: 6px;">📄</div>
          <strong>Nenhuma nota pendente encontrada.</strong>
          <div style="font-size: 11px; margin-top: 4px;">Toque em 🔄 para buscar documentos não atualizados no TOTVS.</div>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtrados.map(d => `
      <div class="card-modern" style="padding: 12px; border-left: 4px solid #0284c7;">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; margin-bottom: 4px;">
          <div>
            <div style="font-size: 14px; font-weight: 800; color: #0f172a;">NF ${esc(d.nroDocto)} <span style="font-size:11.5px; color:#64748b;">/ Série ${esc(d.serieDocto)}</span></div>
            <div style="font-size: 11.5px; font-weight: 700; color: #334155;">${esc(d.nomeEmit)} <span style="color:#64748b;">(${esc(d.codEmitente)})</span></div>
          </div>
          <span class="badge" style="background:#e0f2fe; color:#0369a1; font-size:10.5px; font-weight:800;">${esc(d.dscTipoNota || `Tipo ${d.tipoNota}`)}</span>
        </div>
        <div style="font-size: 11px; color: #64748b; display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px;">
          <span>Emissão: <strong>${esc(ctx.formatarDataBr(d.dtEmissao))}</strong></span>
          <span>Trans: <strong>${esc(ctx.formatarDataBr(d.dtTrans))}</strong></span>
          <span>Valor: <strong>${fmtMoeda(d.valorMercad)}</strong></span>
        </div>
        <button class="btn btn-primary" style="padding: 8px 12px; font-size: 12.5px;"
                onclick="NovosModulos.abrirDocFisico('${esc(d.nroDocto)}','${esc(d.serieDocto)}',${Number(d.codEmitente)},${Number(d.tipoNota)})">
          Conferir Itens da Nota ➔
        </button>
      </div>
    `).join('');
  }

  async function abrirDocFisico(nroDocto, serieDocto, codEmitente, tipoNota) {
    const rec = stateMod.recebimento;
    const doc = (rec.docs || []).find(d =>
      String(d.nroDocto) === String(nroDocto) &&
      String(d.serieDocto) === String(serieDocto) &&
      Number(d.codEmitente) === Number(codEmitente) &&
      Number(d.tipoNota) === Number(tipoNota)
    );
    if (!doc) return;
    rec.docAtual = doc;
    rec.subTela = 'itens';
    rec.termoItens = '';
    const cacheItens = lerCache(`rec_itens_${getChaveDoc(doc)}`);
    rec.itens = Array.isArray(cacheItens) ? cacheItens : [];
    renderRecItens();

    if (ctx.isOnline()) {
      await carregarItensDocAtual(false);
    }
  }

  async function carregarItensDocAtual(mostrarMsg = true) {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    if (!doc) return;
    const codEmpresa = sess().codEmpresa || '001';

    if (!ctx.isOnline()) {
      pintarItensDoc();
      if (mostrarMsg) alert('Modo offline ativo. Exibindo itens salvos localmente.');
      return;
    }

    ctx.mostrarLoading('Carregando Itens', `Buscando itens da NF ${doc.nroDocto}/${doc.serieDocto}...`);
    try {
      const payload = {
        codEmpresa,
        nroDocto: doc.nroDocto,
        serieDocto: doc.serieDocto,
        codEmitente: Number(doc.codEmitente),
        tipoNota: Number(doc.tipoNota)
      };
      const res = await ctx.pasoeFetch('/fcGetItemDocFisico', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!isApiOk(json) && json.type === 'ERROR') {
        throw new Error(json.detailedMessage || json.message || 'Erro ao buscar itens');
      }
      const lista = ctx.extrairLista(json);
      rec.itens = lista;
      salvarCache(`rec_itens_${getChaveDoc(doc)}`, lista);
      pintarItensDoc();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} item(ns) carregado(s).`, 'success');
    } catch (err) {
      pintarItensDoc();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Falha ao carregar itens: ${err.message}`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function renderRecItens() {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    if (!doc) return renderRecDocs();

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="NovosModulos.voltarParaDocsRec()">‹ Notas</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14px; font-weight: 800; margin: 0; color: #0284c7;">NF ${esc(doc.nroDocto)} / ${esc(doc.serieDocto)}</h3>
          <span style="font-size: 10.5px; color: #64748b;">Fornec. <strong>${esc(doc.codEmitente)}</strong> • ${esc(doc.nomeEmit)}</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.carregarItensDocAtual(true)" title="Atualizar Itens">🔄</button>
      </div>

      <div style="display: flex; gap: 6px; margin-bottom: 10px;">
        <input id="rec-busca-item" type="text" class="form-input" style="flex: 1; font-size: 12.5px;"
               placeholder="Buscar item, código ou item no fornec..."
               value="${esc(rec.termoItens)}"
               oninput="NovosModulos.filtrarItensDoc(this.value)">
        <button class="btn btn-secondary" style="width: auto; padding: 0 10px; font-size: 14px;" onclick="NovosModulos.abrirScannerRecebimento()" title="Ler Código de Barras">📷</button>
      </div>

      <div id="rec-lista-itens" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;
    pintarItensDoc();
  }

  function voltarParaDocsRec() {
    stateMod.recebimento.subTela = 'docs';
    renderRecDocs();
  }

  function filtrarItensDoc(termo) {
    stateMod.recebimento.termoItens = termo || '';
    pintarItensDoc();
  }

  function abrirScannerRecebimento() {
    if (typeof Scanner === 'undefined' || !Scanner.abrirCamera) {
      alert('Leitor de câmera indisponível.');
      return;
    }
    const modal = document.getElementById('modal-scanner');
    const video = document.getElementById('scanner-video');
    if (!modal || !video) return;
    modal.style.display = 'flex';
    Scanner.abrirCamera(video, (cod) => {
      if (window.App?.fecharScannerCamera) window.App.fecharScannerCamera();
      const inp = document.getElementById('rec-busca-item');
      if (inp) inp.value = String(cod || '').trim();
      filtrarItensDoc(String(cod || '').trim());
    });
  }

  function pintarItensDoc() {
    const rec = stateMod.recebimento;
    const listEl = document.getElementById('rec-lista-itens');
    if (!listEl) return;

    const q = String(rec.termoItens || '').trim().toLowerCase();
    const filtrados = (rec.itens || []).filter(it => {
      if (!q) return true;
      return (
        String(it.itCodigo || '').toLowerCase().includes(q) ||
        String(it.descItem || '').toLowerCase().includes(q) ||
        String(it.itemDoForn || '').toLowerCase().includes(q)
      );
    });

    if (filtrados.length === 0) {
      listEl.innerHTML = `<div class="card-modern" style="text-align:center; padding:20px; color:#64748b;">Nenhum item encontrado neste documento.</div>`;
      return;
    }

    listEl.innerHTML = filtrados.map(it => {
      const qNf = Number(it.quantidade || 0);
      const qConf = Number(it.quantConf || 0);
      const itemForn = String(it.itemDoForn || '').trim();
      const itemCod = String(it.itCodigo || '').trim();
      const conferidoOk = qConf > 0 && Math.abs(qConf - qNf) < 0.0001;
      const divergente = qConf > 0 && !conferidoOk;
      const corBorda = conferidoOk ? '#16a34a' : (divergente ? '#d97706' : '#cbd5e1');
      const badgeSt = conferidoOk
        ? '<span class="badge" style="background:#dcfce7; color:#166534; font-size:10px; font-weight:800;">✓ Conferido</span>'
        : (divergente
          ? '<span class="badge" style="background:#fef3c7; color:#92400e; font-size:10px; font-weight:800;">⚠ Divergente</span>'
          : '<span class="badge" style="background:#f1f5f9; color:#475569; font-size:10px; font-weight:800;">⏳ Pendente</span>');

      return `
        <div class="card-modern" style="padding: 11px; border-left: 4px solid ${corBorda};">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px;">
            <div>
              <div style="font-size:13px; font-weight:800; color:#0f172a;">Seq ${it.sequencia} • ${esc(it.itCodigo)}</div>
              <div style="font-size:11.5px; color:#334155;">${esc(it.descItem)}</div>
              ${(itemForn && itemForn !== itemCod) ? `<div style="font-size:10.5px; color:#64748b;">Item no Fornec: <strong>${esc(itemForn)}</strong></div>` : ''}
            </div>
            ${badgeSt}
          </div>
          <div style="display:grid; grid-template-columns:repeat(3,1fr); gap:6px; background:#f8fafc; border-radius:8px; padding:7px; margin:8px 0; text-align:center;">
            <div><div style="font-size:9.5px; color:#64748b;">Qtd NF</div><div style="font-size:13px; font-weight:800; color:#0f172a;">${fmtQtd(qNf)} ${esc(it.unItem || it.unDoc || '')}</div></div>
            <div><div style="font-size:9.5px; color:#64748b;">Qtd Fornec</div><div style="font-size:13px; font-weight:800; color:#475569;">${fmtQtd(it.qtDoForn)} ${esc(it.unDoc || '')}</div></div>
            <div><div style="font-size:9.5px; color:#64748b;">Conferida</div><div style="font-size:13px; font-weight:800; color:${conferidoOk ? '#16a34a' : '#0284c7'};">${fmtQtd(qConf)}</div></div>
          </div>
          <button class="btn btn-primary" style="padding:8px 12px; font-size:12px;" onclick="NovosModulos.abrirConferenciaItemRec(${Number(it.sequencia)})">
            Conferir Quantidade / Lotes ➔
          </button>
        </div>
      `;
    }).join('');
  }

  async function abrirConferenciaItemRec(sequencia) {
    const rec = stateMod.recebimento;
    const item = (rec.itens || []).find(it => Number(it.sequencia) === Number(sequencia));
    if (!item || !rec.docAtual) return;
    rec.itemAtual = item;
    rec.subTela = 'conferencia';
    rec.abaConf = 'direta';
    const chaveRat = `rec_rat_${getChaveDoc(rec.docAtual)}_${sequencia}`;
    const cacheRat = lerCache(chaveRat);
    rec.rateios = Array.isArray(cacheRat) ? cacheRat : [];

    await renderRecConferencia();
    if (ctx.isOnline()) {
      await carregarRateioItemAtual(false);
    }
  }

  async function carregarRateioItemAtual(mostrarMsg = true) {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    const item = rec.itemAtual;
    if (!doc || !item || !ctx.isOnline()) return;

    const codEmpresa = sess().codEmpresa || '001';
    try {
      const payload = {
        codEmpresa,
        nroDocto: doc.nroDocto,
        serieDocto: doc.serieDocto,
        codEmitente: Number(doc.codEmitente),
        tipoNota: Number(doc.tipoNota),
        sequencia: Number(item.sequencia)
      };
      const res = await ctx.pasoeFetch('/fcGetRatLoteDocFisico', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (res.ok) {
        const json = await res.json();
        const lista = ctx.extrairLista(json);
        rec.rateios = lista;
        salvarCache(`rec_rat_${getChaveDoc(doc)}_${item.sequencia}`, lista);
        if (rec.abaConf === 'rateio') {
          await renderRecConferencia();
        } else {
          const btnRat = document.getElementById('rec-btn-aba-rateio');
          if (btnRat) btnRat.textContent = `🏷️ Rateio Dep/Lote (${lista.length})`;
        }
        if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} linha(s) de rateio carregada(s).`, 'success');
      }
    } catch (e) {
      console.warn('Erro ao carregar rat-lote:', e);
    }
  }

  async function renderRecConferencia() {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    const item = rec.itemAtual;
    if (!doc || !item) return renderRecItens();

    const codEmpresa = sess().codEmpresa || '001';
    const deposMestres = await DB.getAllByEmpresa('deposito', codEmpresa);
    const deps = [...deposMestres].filter(d => String(d.codDepos || '').trim()).sort((a, b) => String(a.codDepos).localeCompare(String(b.codDepos)));
    const qNf = Number(item.quantidade || 0);
    const qConfAtual = Number(item.quantConf || 0);
    const somaRat = (rec.rateios || []).reduce((acc, r) => acc + Number(r.quantidade || 0), 0);

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="NovosModulos.voltarParaItensRec()">‹ Itens</button>
        <div style="text-align: center;">
          <h3 style="font-size: 13.5px; font-weight: 800; margin: 0; color: #0284c7;">Conferência • Seq ${item.sequencia}</h3>
          <span style="font-size: 10.5px; color: #64748b;">NF ${esc(doc.nroDocto)}/${esc(doc.serieDocto)} • Fornec. ${esc(doc.codEmitente)} • ${esc(item.itCodigo)}</span>
        </div>
        <span style="width: 48px;"></span>
      </div>

      <div class="card-modern" style="padding: 10px 12px; margin-bottom: 10px; background: #f8fafc;">
        <div style="font-size: 13px; font-weight: 800; color: #0f172a;">${esc(item.itCodigo)} — ${esc(item.descItem)}</div>
        <div style="display:flex; justify-content:space-between; margin-top:6px; font-size:11.5px; color:#475569;">
          <span>Qtd NF: <strong style="color:#0f172a;">${fmtQtd(qNf)} ${esc(item.unItem || '')}</strong></span>
          <span>Conferida Atual: <strong style="color:#0284c7;">${fmtQtd(qConfAtual)}</strong></span>
        </div>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 10px;">
        <button type="button" class="btn ${rec.abaConf === 'direta' ? 'btn-primary' : 'btn-secondary'}" style="padding: 8px; font-size: 12px;" onclick="NovosModulos.trocarAbaRec('direta')">
          📦 Conferência Direta
        </button>
        <button type="button" id="rec-btn-aba-rateio" class="btn ${rec.abaConf === 'rateio' ? 'btn-primary' : 'btn-secondary'}" style="padding: 8px; font-size: 12px;" onclick="NovosModulos.trocarAbaRec('rateio')">
          🏷️ Rateio Dep/Lote (${(rec.rateios || []).length})
        </button>
      </div>

      ${rec.abaConf === 'direta' ? `
        <div class="card-modern" style="padding: 14px;">
          <label style="font-size: 12px; font-weight: 700; color: #0f172a; display: block; margin-bottom: 6px;">
            Quantidade Conferida (${esc(item.unItem || 'UN')})
          </label>
          <div style="display: flex; gap: 8px; margin-bottom: 10px;">
            <input id="rec-input-qtd-direta" type="number" step="any" min="0" class="form-input" style="flex:1; font-size:18px; font-weight:800; text-align:center;"
                   value="${qConfAtual > 0 ? qConfAtual : ''}" placeholder="0">
            <button type="button" class="btn btn-secondary" style="width: auto; padding: 0 12px; font-size: 11.5px;" onclick="NovosModulos.preencherTudoRec(${qNf})">
              ✓ Conferir Tudo (${fmtQtd(qNf)})
            </button>
          </div>
          <div style="font-size: 11px; color: #64748b; margin-bottom: 12px;">
            Use Conferência Direta quando o item possui apenas 1 depósito ou já está rateado no TOTVS. Para alterar depósitos, localizações ou lotes, use a aba <strong>Rateio Dep/Lote</strong>.
          </div>
          <button type="button" class="btn btn-primary" onclick="NovosModulos.salvarConferenciaDireta()">
            💾 Salvar Conferência
          </button>
        </div>
      ` : `
        <div class="card-modern" style="padding: 12px; margin-bottom: 10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:12.5px; color:#0f172a;">Linhas de Rateio (Total: ${fmtQtd(somaRat)} / NF: ${fmtQtd(qNf)})</strong>
            <button type="button" class="btn btn-secondary" style="width:auto; padding:4px 8px; font-size:11px;" onclick="NovosModulos.carregarRateioItemAtual(true)">🔄</button>
          </div>
          ${(rec.rateios || []).length === 0 ? '<div style="font-size:11.5px; color:#64748b; padding:8px 0;">Nenhuma linha de rateio adicionada ainda.</div>' : rec.rateios.map((r, idx) => `
            <div style="border:1px solid #e2e8f0; border-radius:8px; padding:8px; margin-bottom:6px; background:#f8fafc;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong style="font-size:12px; color:#0284c7;">Dep: ${esc(r.codDepos)} ${r.codLocaliz ? `• Loc: ${esc(r.codLocaliz)}` : ''}</strong>
                <button type="button" style="background:#fee2e2; color:#b91c1c; border:none; border-radius:6px; padding:3px 8px; font-size:11px; cursor:pointer;" onclick="NovosModulos.removerLinhaRateioRec(${idx})">Remover</button>
              </div>
              <div style="font-size:11px; color:#475569; margin-top:3px;">
                ${r.lote ? `Lote: <strong>${esc(r.lote)}</strong> • Val: <strong>${esc(ctx.formatarDataBr(r.dtValiLote))}</strong> • ` : ''}Qtd: <strong>${fmtQtd(r.quantidade)}</strong>
              </div>
            </div>
          `).join('')}
        </div>

        <div class="card-modern" style="padding: 12px; margin-bottom: 10px;">
          <div style="font-size: 12px; font-weight: 800; color: #0f172a; margin-bottom: 8px;">+ Adicionar Linha de Rateio</div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px;">
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Depósito *</label>
              <select id="rec-rat-depos" class="form-input" style="font-size: 12px;">
                <option value="">Selecione...</option>
                ${deps.map(d => `<option value="${esc(d.codDepos)}">${esc(d.codDepos)} - ${esc(d.nome || '')}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Localização</label>
              <input id="rec-rat-localiz" type="text" class="form-input" style="font-size: 12px;" placeholder="Ex.: A-01-01">
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 8px;">
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Lote</label>
              <input id="rec-rat-lote" type="text" class="form-input" style="font-size: 12px;" placeholder="Se controlado">
            </div>
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Quantidade *</label>
              <input id="rec-rat-qtd" type="number" step="any" min="0" class="form-input" style="font-size: 12px;" value="${Math.max(0, Number((qNf - somaRat).toFixed(4))) || ''}">
            </div>
          </div>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 10px;">
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Data Fabricação</label>
              <input id="rec-rat-fabric" type="date" class="form-input" style="font-size: 11.5px;">
            </div>
            <div>
              <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Data Validade</label>
              <input id="rec-rat-valid" type="date" class="form-input" style="font-size: 11.5px;">
            </div>
          </div>
          <button type="button" class="btn btn-secondary" style="margin-bottom: 8px;" onclick="NovosModulos.adicionarLinhaRateioRec()">
            ➕ Validar e Adicionar Linha
          </button>
          <button type="button" class="btn btn-primary" onclick="NovosModulos.salvarRateioRec()">
            💾 Salvar Rateio e Conferência (${fmtQtd(somaRat)})
          </button>
        </div>
      `}
    `;
  }

  function voltarParaItensRec() {
    stateMod.recebimento.subTela = 'itens';
    renderRecItens();
  }

  function trocarAbaRec(aba) {
    stateMod.recebimento.abaConf = aba;
    renderRecConferencia();
  }

  function preencherTudoRec(qtd) {
    const inp = document.getElementById('rec-input-qtd-direta');
    if (inp) inp.value = qtd;
  }

  async function adicionarLinhaRateioRec() {
    const rec = stateMod.recebimento;
    const item = rec.itemAtual;
    if (!item) return;

    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';
    const codDepos = String(document.getElementById('rec-rat-depos')?.value || '').trim().toUpperCase();
    const codLocaliz = String(document.getElementById('rec-rat-localiz')?.value || '').trim();
    const lote = String(document.getElementById('rec-rat-lote')?.value || '').trim();
    const dtFabric = String(document.getElementById('rec-rat-fabric')?.value || '').trim();
    const dtValiLote = String(document.getElementById('rec-rat-valid')?.value || '').trim();
    const quantidade = Number(document.getElementById('rec-rat-qtd')?.value || 0);

    if (!codDepos || quantidade <= 0) {
      alert('Informe o Depósito e uma Quantidade maior que zero.');
      return;
    }

    if (ctx.isOnline()) {
      ctx.mostrarLoading('Validando Rateio', 'Consultando regras de depósito/lote no TOTVS...');
      try {
        const payload = {
          itCodigo: item.itCodigo,
          codEstabel,
          codDepos,
          codLocaliz,
          lote,
          dtValiLote: dtValiLote || null,
          dtFabric: dtFabric || null,
          quantidade
        };
        const res = await ctx.pasoeFetch('/fcGetRatLoteItemValidar', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payload, payload: [payload] })
        });
        if (res.ok) {
          const json = await res.json();
          if (!isApiOk(json)) {
            alert(`⚠️ Validação TOTVS:\n\n${String(json.detailedMessage || json.message || '').replace(/\|/g, '\n')}`);
            return;
          }
        }
      } catch (eVal) {
        if (!isErroRede(eVal)) {
          alert(`Erro na validação: ${eVal.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    rec.rateios.push({
      codDepos,
      codLocaliz,
      lote,
      dtValiLote,
      datFabriccLote: dtFabric,
      quantidade,
      codRefer: item.codRefer || ''
    });
    salvarCache(`rec_rat_${getChaveDoc(rec.docAtual)}_${item.sequencia}`, rec.rateios);
    await renderRecConferencia();
  }

  async function removerLinhaRateioRec(idx) {
    const rec = stateMod.recebimento;
    rec.rateios.splice(idx, 1);
    salvarCache(`rec_rat_${getChaveDoc(rec.docAtual)}_${rec.itemAtual.sequencia}`, rec.rateios);
    await renderRecConferencia();
  }

  async function salvarConferenciaDireta() {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    const item = rec.itemAtual;
    if (!doc || !item) return;

    const rawVal = String(document.getElementById('rec-input-qtd-direta')?.value || '').trim().replace(',', '.');
    if (rawVal === '') {
      alert('Informe a quantidade conferida (ou toque em "Conferir Tudo").');
      return;
    }
    const quantConf = Number(rawVal);
    if (isNaN(quantConf) || quantConf < 0) {
      alert('Informe uma quantidade válida.');
      return;
    }
    if (quantConf === 0 && !confirm('Confirma gravar a quantidade conferida como 0?')) {
      return;
    }

    const codEmpresa = sess().codEmpresa || '001';
    const payload = {
      codEmpresa,
      nroDocto: doc.nroDocto,
      serieDocto: doc.serieDocto,
      codEmitente: Number(doc.codEmitente),
      tipoNota: Number(doc.tipoNota),
      sequencia: Number(item.sequencia),
      itCodigo: item.itCodigo,
      quantConf
    };

    let sincronizadoOnline = false;
    if (ctx.isOnline()) {
      ctx.mostrarLoading('Recebimento Físico', 'Enviando conferência ao TOTVS...');
      try {
        const res = await ctx.pasoeFetch('/fcSetItemDocFisicoQtdConferida', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payload, payload: [payload] })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!isApiOk(json)) {
          alert(`⚠️ Recusado pelo TOTVS:\n\n${json.detailedMessage || json.message || 'Erro desconhecido'}`);
          return;
        }
        sincronizadoOnline = true;
      } catch (err) {
        if (!isErroRede(err)) {
          alert(`Erro ao enviar conferência: ${err.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    if (!sincronizadoOnline) {
      await DB.adicionarFilaSync('RECEBIMENTO_FISICO_QTD', payload, codEmpresa);
      ctx.atualizarBarraStatus();
    }

    item.quantConf = quantConf;
    salvarCache(`rec_itens_${getChaveDoc(doc)}`, rec.itens);

    await registrarAudit({
      modulo: 'RECEBIMENTO_FISICO',
      acao: 'CONFERENCIA_DIRETA',
      chave: { nroDocto: doc.nroDocto, serieDocto: doc.serieDocto, sequencia: item.sequencia, itCodigo: item.itCodigo },
      valores: { quantConf },
      statusSync: sincronizadoOnline ? 'SINCRONIZADO_ONLINE' : 'PENDENTE_OFFLINE',
      payload
    });

    ctx.mostrarAviso(
      sincronizadoOnline
        ? `✓ Conferência salva no TOTVS! (${fmtQtd(quantConf)} ${item.unItem || ''})`
        : `📥 Conferência salva Offline (${fmtQtd(quantConf)}) e enfileirada para sincronização!`,
      sincronizadoOnline ? 'success' : 'warning'
    );
    voltarParaItensRec();
    if (sincronizadoOnline) {
      await carregarItensDocAtual(false);
    }
  }

  async function salvarRateioRec() {
    const rec = stateMod.recebimento;
    const doc = rec.docAtual;
    const item = rec.itemAtual;
    if (!doc || !item) return;

    if (!rec.rateios || rec.rateios.length === 0) {
      alert('Adicione ao menos uma linha de rateio antes de salvar.');
      return;
    }

    const codEmpresa = sess().codEmpresa || '001';
    const arrPayload = rec.rateios.map(r => ({
      codEmpresa,
      nroDocto: doc.nroDocto,
      serieDocto: doc.serieDocto,
      codEmitente: Number(doc.codEmitente),
      tipoNota: Number(doc.tipoNota),
      sequencia: Number(item.sequencia),
      codDepos: r.codDepos,
      lote: r.lote || '',
      dtValiLote: r.dtValiLote ? ctx.normalizarDataIso(r.dtValiLote) : null,
      datFabriccLote: r.datFabriccLote ? ctx.normalizarDataIso(r.datFabriccLote) : null,
      codLocaliz: r.codLocaliz || '',
      codRefer: r.codRefer || item.codRefer || '',
      quantidade: Number(r.quantidade || 0),
      quantConf: Number(r.quantidade || 0)
    }));
    const somaTotal = arrPayload.reduce((acc, r) => acc + Number(r.quantidade || 0), 0);

    let sincronizadoOnline = false;
    if (ctx.isOnline()) {
      ctx.mostrarLoading('Recebimento Físico', 'Gravando rateio de lotes no TOTVS...');
      try {
        const res = await ctx.pasoeFetch('/fcSetItemRatLoteDocFisicoQtdConferida', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ codEmpresa, payload: arrPayload })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!isApiOk(json)) {
          alert(`⚠️ Recusado pelo TOTVS:\n\n${String(json.detailedMessage || json.message || '').replace(/\|/g, '\n')}`);
          return;
        }
        sincronizadoOnline = true;
      } catch (err) {
        if (!isErroRede(err)) {
          alert(`Erro ao enviar rateio: ${err.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    if (!sincronizadoOnline) {
      await DB.adicionarFilaSync('RECEBIMENTO_FISICO_RATLOTE', { payload: arrPayload }, codEmpresa);
      ctx.atualizarBarraStatus();
    }

    item.quantConf = Number(somaTotal.toFixed(4));
    salvarCache(`rec_itens_${getChaveDoc(doc)}`, rec.itens);

    await registrarAudit({
      modulo: 'RECEBIMENTO_FISICO',
      acao: 'RATEIO_LOTE',
      chave: { nroDocto: doc.nroDocto, serieDocto: doc.serieDocto, sequencia: item.sequencia, itCodigo: item.itCodigo },
      valores: { quantConf: item.quantConf, linhas: arrPayload.length },
      statusSync: sincronizadoOnline ? 'SINCRONIZADO_ONLINE' : 'PENDENTE_OFFLINE',
      payload: arrPayload
    });

    ctx.mostrarAviso(
      sincronizadoOnline
        ? `✓ Rateio gravado no TOTVS! Total: ${fmtQtd(somaTotal)}`
        : `📥 Rateio salvo Offline (${fmtQtd(somaTotal)}) na Fila Sync!`,
      sincronizadoOnline ? 'success' : 'warning'
    );
    voltarParaItensRec();
    if (sincronizadoOnline) {
      await carregarItensDocAtual(false);
    }
  }

  // =========================================================================
  // 2. PRODUÇÃO -> ESTORNO DA ORDEM DE PRODUÇÃO
  // =========================================================================
  async function renderTelaEstornoOrdem(params = {}) {
    if (params && params.reset) {
      stateMod.estorno.subTela = 'lista';
      stateMod.estorno.ordAtual = null;
    }
    const est = stateMod.estorno;
    if (est.subTela === 'movtos' && est.ordAtual) {
      return renderEstornoMovtos();
    }
    est.subTela = 'lista';
    return renderEstornoLista();
  }

  async function renderEstornoLista() {
    const est = stateMod.estorno;
    const codEstabel = sess().codEstabel || '101';
    const cache = lerCache('estorno_ordens');
    if (Array.isArray(cache) && est.ordens.length === 0) {
      est.ordens = cache;
    }

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="App.navegar('producao_menu')">‹ Produção</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14.5px; font-weight: 800; margin: 0; color: #b45309;">Estorno de Ordem (OP)</h3>
          <span style="font-size: 11px; color: #64748b;">Filial ${esc(codEstabel)} • Movimentos CP0313</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.buscarOrdensEstorno(true)">🔄</button>
      </div>

      <!-- Busca direta por número da OP (padrão CP0313) -->
      <div class="card-modern" style="padding: 10px 12px; margin-bottom: 10px; background: #fffbeb; border: 1.5px solid #fde68a;">
        <div style="font-size: 11.5px; font-weight: 800; color: #92400e; margin-bottom: 6px;">🔎 Consultar Movimentos Direto por Nº da OP</div>
        <div style="display: flex; gap: 6px;">
          <input id="est-op-direta" type="number" class="form-input" style="flex: 1; font-size: 13px;" placeholder="Digite o nº da OP (ex.: 2571832)"
                 onkeydown="if(event.key==='Enter') NovosModulos.abrirMovtosPorNumeroDireto()">
          <button type="button" class="btn btn-primary" style="width: auto; padding: 0 14px; background: #d97706; border-color: #b45309; font-size: 12px;" onclick="NovosModulos.abrirMovtosPorNumeroDireto()">
            Consultar OP
          </button>
        </div>
        <div style="font-size: 10px; color: #92400e; margin-top: 4px;">Padrão CP0313: consulta reportes ACA e por operação de OPs abertas (estado &lt; 7, não finalizadas/terminadas).</div>
      </div>

      <div style="display: flex; gap: 6px; margin-bottom: 6px; align-items: flex-end; flex-wrap: wrap;">
        <div style="flex: 0 0 135px;">
          <label style="font-size: 10.5px; font-weight: 700; color: #b45309;">Data Corte (≥):</label>
          <input id="est-dt-corte" type="date" class="form-input" style="font-size: 11.5px;" value="${esc(est.dtCorte)}" onchange="NovosModulos.onMudarDtCorteEstorno(this.value)">
        </div>
        <div style="flex: 1; min-width: 140px;">
          <label style="font-size: 10.5px; font-weight: 700; color: #475569;">Filtrar OP / Item:</label>
          <input id="est-busca-op" type="text" class="form-input" style="font-size: 12px;" placeholder="Nº OP ou código item..."
                 value="${esc(est.termoBusca)}" oninput="NovosModulos.filtrarOrdensEstorno(this.value)">
        </div>
      </div>

      <div style="display: flex; gap: 6px; margin-bottom: 8px; flex-wrap: wrap; align-items: center;">
        <span style="font-size: 10.5px; font-weight: 700; color: #64748b;">Período:</span>
        <button type="button" class="btn btn-secondary" style="width:auto; padding:3px 9px; font-size:11px;" onclick="NovosModulos.definirPeriodoEstorno(30)">30d</button>
        <button type="button" class="btn btn-secondary" style="width:auto; padding:3px 9px; font-size:11px;" onclick="NovosModulos.definirPeriodoEstorno(90)">90d</button>
        <button type="button" class="btn btn-secondary" style="width:auto; padding:3px 9px; font-size:11px;" onclick="NovosModulos.definirPeriodoEstorno(180)">180d</button>
        <button type="button" class="btn btn-secondary" style="width:auto; padding:3px 9px; font-size:11px;" onclick="NovosModulos.definirPeriodoEstorno(0)">Todas</button>
      </div>

      <div id="est-lista-ordens" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;

    pintarOrdensEstorno();
    if (ctx.isOnline() && (!Array.isArray(cache) || est.ordens.length === 0)) {
      await buscarOrdensEstorno(false);
    }
  }

  function onMudarDtCorteEstorno(val) {
    stateMod.estorno.dtCorte = val || '';
    buscarOrdensEstorno(true);
  }

  function definirPeriodoEstorno(dias) {
    let novaData = '';
    if (Number(dias) > 0) {
      const d = new Date();
      d.setDate(d.getDate() - Number(dias));
      novaData = d.toISOString().split('T')[0];
    }
    stateMod.estorno.dtCorte = novaData;
    const inp = document.getElementById('est-dt-corte');
    if (inp) inp.value = novaData;
    buscarOrdensEstorno(true);
  }

  function filtrarOrdensEstorno(val) {
    stateMod.estorno.termoBusca = val || '';
    pintarOrdensEstorno();
  }

  async function buscarOrdensEstorno(mostrarMsg = true) {
    const est = stateMod.estorno;
    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';
    if (!ctx.isOnline()) {
      est.isOffline = true;
      pintarOrdensEstorno();
      if (mostrarMsg) alert('Modo Offline ativo. Exibindo ordens salvas localmente.');
      return;
    }
    ctx.mostrarLoading('Estorno de OP', 'Buscando ordens de produção...');
    try {
      const payload = { codEstabel, dtCorte: est.dtCorte || undefined };
      const res = await ctx.pasoeFetch('/fcGetOrdemProdEst', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const lista = ctx.extrairLista(json);
      est.ordens = lista;
      est.isOffline = false;
      salvarCache('estorno_ordens', lista);
      pintarOrdensEstorno();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} ordem(ns) carregada(s).`, 'success');
    } catch (err) {
      est.isOffline = true;
      pintarOrdensEstorno();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Falha ao consultar OPs (${err.message}).`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function pintarOrdensEstorno() {
    const est = stateMod.estorno;
    const listEl = document.getElementById('est-lista-ordens');
    if (!listEl) return;

    const q = String(est.termoBusca || '').trim().toLowerCase();
    const filtradas = (est.ordens || []).filter(op => {
      if (!q) return true;
      return (
        String(op.nrOrdProdu || '').toLowerCase().includes(q) ||
        String(op.itCodigo || '').toLowerCase().includes(q) ||
        String(op.descItem || '').toLowerCase().includes(q)
      );
    });

    if (filtradas.length === 0) {
      listEl.innerHTML = `<div class="card-modern" style="text-align:center; padding:22px; color:#64748b;">Nenhuma OP com movimento pendente de estorno encontrada neste período. Tente ampliar o período (180d / Todas) ou consulte direto pelo nº da OP acima.</div>`;
      return;
    }

    listEl.innerHTML = filtradas.map(op => `
      <div class="card-modern" style="padding: 11px; border-left: 4px solid #d97706;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start;">
          <div>
            <strong style="font-size:13.5px; color:#b45309;">OP #${esc(op.nrOrdProdu)}</strong>
            <div style="font-size:12px; font-weight:700; color:#0f172a;">${esc(op.itCodigo)}</div>
            <div style="font-size:11px; color:#475569;">${esc(op.descItem)}</div>
          </div>
          <span class="badge" style="background:#fef3c7; color:#92400e; font-size:10px; font-weight:800;">${esc(op.dscSituacao || '')}</span>
        </div>
        <div style="display:flex; gap:10px; margin:8px 0; font-size:11px; color:#475569;">
          <span>Ordem: <strong>${fmtQtd(op.qtOrdem)} ${esc(op.un || '')}</strong></span>
          <span>Produzida: <strong style="color:#d97706;">${fmtQtd(op.qtProduzida)}</strong></span>
          <span>Saldo: <strong>${fmtQtd(op.qtSaldo ?? (Number(op.qtOrdem || 0) - Number(op.qtProduzida || 0)))}</strong></span>
        </div>
        <button class="btn btn-primary" style="padding:8px 12px; font-size:12px; background:#d97706; border-color:#b45309;" onclick="NovosModulos.abrirMovtosOP('${esc(op.nrOrdProdu)}')">
          Ver Reportes para Estorno ➔
        </button>
      </div>
    `).join('');
  }

  async function abrirMovtosPorNumeroDireto() {
    const inp = document.getElementById('est-op-direta');
    const nrOp = String(inp?.value || '').trim();
    if (!nrOp) {
      alert('Informe o número da Ordem de Produção.');
      return;
    }
    await abrirMovtosOP(nrOp);
  }

  async function abrirMovtosOP(nrOrdProdu) {
    const est = stateMod.estorno;
    const encontrada = (est.ordens || []).find(o => String(o.nrOrdProdu) === String(nrOrdProdu));
    est.ordAtual = encontrada || { nrOrdProdu: String(nrOrdProdu), itCodigo: '', descItem: 'Consulta direta por OP' };
    est.subTela = 'movtos';
    const cacheMov = lerCache(`estorno_mov_${nrOrdProdu}`);
    est.movtos = Array.isArray(cacheMov) ? cacheMov : [];

    renderEstornoMovtos();
    if (ctx.isOnline()) {
      await carregarMovtosOP(false);
    }
  }

  async function carregarMovtosOP(mostrarMsg = true) {
    const est = stateMod.estorno;
    const ord = est.ordAtual;
    if (!ord) return;
    const codEmpresa = sess().codEmpresa || '001';
    if (!ctx.isOnline()) {
      pintarMovtosOP();
      if (mostrarMsg) alert('Modo Offline ativo. Exibindo movimentos salvos localmente.');
      return;
    }

    ctx.mostrarLoading('Movimentos da OP', `Consultando reportes da OP #${ord.nrOrdProdu}...`);
    try {
      const payload = { nrOrdProdu: Number(ord.nrOrdProdu) };
      const res = await ctx.pasoeFetch('/fcGetOrdemProdMovto', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const lista = ctx.extrairLista(json);
      est.movtos = lista;
      if (lista.length > 0) {
        if (!ord.itCodigo) {
          ord.itCodigo = lista[0].itCodigo || '';
          ord.descItem = lista[0].descItem || ord.descItem;
          ord.qtProduzida = lista[0].qtProduzida ?? ord.qtProduzida;
          ord.qtOrdem = lista[0].qtOrdem ?? ord.qtOrdem;
        }
        const dtRepIso = lista[0].dtReporte ? ctx.normalizarDataIso(lista[0].dtReporte) : '';
        if (dtRepIso && String(est.dtEstorno || '').slice(0, 7) !== dtRepIso.slice(0, 7)) {
          est.dtEstorno = dtRepIso;
        }
      }
      salvarCache(`estorno_mov_${ord.nrOrdProdu}`, lista);
      renderEstornoMovtos();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} movimento(s) disponível(is) para estorno.`, 'success');
    } catch (err) {
      pintarMovtosOP();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Falha ao carregar movimentos (${err.message}).`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function renderEstornoMovtos() {
    const est = stateMod.estorno;
    const ord = est.ordAtual;
    if (!ord) return renderEstornoLista();

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="NovosModulos.voltarParaListaEstorno()">‹ Ordens</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14px; font-weight: 800; margin: 0; color: #b45309;">OP #${esc(ord.nrOrdProdu)}</h3>
          <span style="font-size: 10.5px; color: #64748b;">${esc(ord.itCodigo || '')}</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.carregarMovtosOP(true)">🔄</button>
      </div>

      <div class="card-modern" style="padding: 10px 12px; margin-bottom: 10px; background: #fffbeb;">
        <div style="font-size: 12.5px; font-weight: 800; color: #0f172a;">${esc(ord.descItem || `Ordem ${ord.nrOrdProdu}`)}</div>
        <div style="margin-top: 8px; display: flex; align-items: center; gap: 8px;">
          <label style="font-size: 11px; font-weight: 700; color: #92400e;">Data do Estorno:</label>
          <input id="est-dt-estorno" type="date" class="form-input" style="flex:1; font-size:12px;" value="${esc(est.dtEstorno)}" onchange="NovosModulos.onAlterarDtEstorno(this.value)">
        </div>
      </div>

      <div id="est-lista-movtos" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;
    pintarMovtosOP();
  }

  function voltarParaListaEstorno() {
    stateMod.estorno.subTela = 'lista';
    renderEstornoLista();
  }

  function onAlterarDtEstorno(val) {
    stateMod.estorno.dtEstorno = val || new Date().toISOString().split('T')[0];
  }

  function pintarMovtosOP() {
    const est = stateMod.estorno;
    const listEl = document.getElementById('est-lista-movtos');
    if (!listEl) return;

    if (!est.movtos || est.movtos.length === 0) {
      listEl.innerHTML = `<div class="card-modern" style="text-align:center; padding:22px; color:#64748b;">Nenhum reporte pendente de estorno encontrado para esta OP.</div>`;
      return;
    }

    listEl.innerHTML = est.movtos.map(m => `
      <div class="card-modern" style="padding: 11px; border-left: 4px solid #dc2626;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
          <strong style="font-size:13px; color:#0f172a;">Reporte #${esc(m.nrReporte)}</strong>
          <span class="badge" style="background:#fee2e2; color:#b91c1c; font-weight:800; font-size:11px;">Qtd: ${fmtQtd(m.qtReporte)}</span>
        </div>
        <div style="font-size:11px; color:#475569; line-height:1.45; margin-bottom:8px;">
          • Data Reporte: <strong>${esc(ctx.formatarDataBr(m.dtReporte))}</strong> • Dep: <strong>${esc(m.codDepos)}</strong>${m.codLocaliz ? ` • Loc: <strong>${esc(m.codLocaliz)}</strong>` : ''}<br>
          ${Number(m.opCodigo || 0) > 0 ? `• Op: <strong>${esc(m.opCodigo)}</strong>${m.codRoteiro ? ` • Rot: <strong>${esc(m.codRoteiro)}</strong>` : ''}${m.ptoControle ? ` • Pto: <strong>${esc(m.ptoControle)}</strong>` : ''}<br>` : ''}
          ${Number(m.qtRefugo || 0) > 0 ? `• Refugo: <strong>${fmtQtd(m.qtRefugo)}</strong><br>` : ''}
          ${m.loteSerie ? `• Lote/Série: <strong>${esc(m.loteSerie)}</strong><br>` : ''}
          • Doc: <strong>${esc(m.nroDocto || '-')}</strong> / Série <strong>${esc(m.serie || '-')}</strong> • Trans: <strong>${esc(m.nrTrans || '-')}</strong>
        </div>
        <button class="btn btn-danger" style="padding:8px 12px; font-size:12px;" onclick="NovosModulos.executarEstornoReporte(${Number(m.nrReporte)})">
          ↩️ Estornar Reporte #${esc(m.nrReporte)}
        </button>
      </div>
    `).join('');
  }

  async function executarEstornoReporte(nrReporte) {
    const est = stateMod.estorno;
    const ord = est.ordAtual;
    const mov = (est.movtos || []).find(m => Number(m.nrReporte) === Number(nrReporte));
    if (!ord || !mov) return;

    const dtEst = document.getElementById('est-dt-estorno')?.value || est.dtEstorno || new Date().toISOString().split('T')[0];
    if (!confirm(`Confirma o ESTORNO do Reporte #${nrReporte} (Qtd: ${fmtQtd(mov.qtReporte)}) da OP #${ord.nrOrdProdu} na data ${ctx.formatarDataBr(dtEst)}?`)) {
      return;
    }

    const codEmpresa = sess().codEmpresa || '001';
    const payload = {
      codEmpresa,
      nrOrdProdu: Number(ord.nrOrdProdu),
      nrReporte: Number(nrReporte),
      dtReporte: dtEst
    };

    let sincronizadoOnline = false;
    if (ctx.isOnline()) {
      ctx.mostrarLoading('Estornando Reporte', `Executando CPAPI011 para Reporte #${nrReporte}...`);
      try {
        const res = await ctx.pasoeFetch('/fcSetEstornoOrdProd', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payload, payload: [payload] })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!isApiOk(json)) {
          alert(`⚠️ Erro ao estornar no TOTVS:\n\n${json.detailedMessage || json.message || 'Falha no CPAPI011'}`);
          return;
        }
        sincronizadoOnline = true;
      } catch (err) {
        if (!isErroRede(err)) {
          alert(`Erro ao estornar reporte: ${err.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    if (!sincronizadoOnline) {
      await DB.adicionarFilaSync('ESTORNO_ORDEM_PROD', payload, codEmpresa);
      ctx.atualizarBarraStatus();
    }

    est.movtos = est.movtos.filter(m => Number(m.nrReporte) !== Number(nrReporte));
    salvarCache(`estorno_mov_${ord.nrOrdProdu}`, est.movtos);

    await registrarAudit({
      modulo: 'ESTORNO_OP',
      acao: 'ESTORNAR_REPORTE',
      chave: { nrOrdProdu: ord.nrOrdProdu, nrReporte },
      valores: { qtReporte: mov.qtReporte, dtEstorno: dtEst },
      statusSync: sincronizadoOnline ? 'SINCRONIZADO_ONLINE' : 'PENDENTE_OFFLINE',
      payload
    });

    ctx.mostrarAviso(
      sincronizadoOnline
        ? `✓ Reporte #${nrReporte} estornado com sucesso no TOTVS!`
        : `📥 Estorno do Reporte #${nrReporte} salvo Offline na Fila Sync!`,
      sincronizadoOnline ? 'success' : 'warning'
    );
    pintarMovtosOP();
  }

  // =========================================================================
  // 3. COMPRAS -> MLA (APROVAÇÃO / REPROVAÇÃO DE DOCUMENTOS)
  // =========================================================================
  function renderTelaComprasMenu() {
    const podeMLA = ctx.temPermissaoComprasMLA();
    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
        <button class="btn-topbar-action" onclick="App.navegar('menu')">‹ Início</button>
        <div style="text-align: center;">
          <h3 style="font-size: 15px; font-weight: 800; margin: 0; color: #059669;">Módulo Compras</h3>
          <span style="font-size: 11px; color: #64748b;">Emp ${esc(codEmpresa)} • Filial ${esc(codEstabel)}</span>
        </div>
        <span style="width: 45px;"></span>
      </div>

      <div style="background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 12px; margin-bottom: 14px;">
        <div style="font-size: 12.5px; color: #047857; font-weight: 700; margin-bottom: 4px;">Aprovações de Suprimentos (MLA)</div>
        <div style="font-size: 11.5px; color: #065f46;">
          Consulte pendências de aprovação (inclusive como aprovador alternativo), aprove ou reprove documentos com suporte offline.
        </div>
      </div>

      <div class="home-service-grid" style="grid-template-columns: 1fr;">
        ${podeMLA ? `
          <button type="button" class="home-service-card is-active" style="padding: 16px; border: 2px solid #059669; background: #fff;" onclick="App.navegar('compras_mla')">
            <div style="display:flex; align-items:center; gap:14px;">
              <div class="home-card-icon-wrap" style="background:#ecfdf5; color:#059669; font-size:24px; width:44px; height:44px;">🛒</div>
              <div style="text-align:left; flex:1;">
                <div class="home-card-title" style="font-size:14px; color:#047857; font-weight:800;">1. Aprovação MLA</div>
                <div class="home-card-desc" style="font-size:11.5px; color:#64748b;">Listar documentos pendentes de alçada e aprovar/reprovar</div>
              </div>
              <div style="color:#059669; font-weight:800; font-size:18px;">➔</div>
            </div>
          </button>
        ` : `
          <button type="button" class="home-service-card" style="padding: 16px; opacity: 0.55; cursor: not-allowed; background: #f8fafc;" onclick="App.bloquearAcesso('Aprovação MLA', 'permComprMLA')">
            <div style="display:flex; align-items:center; gap:14px;">
              <div class="home-card-icon-wrap" style="background:#f1f5f9; color:#94a3b8; font-size:24px; width:44px; height:44px;">🔒</div>
              <div style="text-align:left; flex:1;">
                <div class="home-card-title" style="font-size:14px; color:#64748b; font-weight:800;">1. Aprovação MLA</div>
                <div class="home-card-desc" style="color:#ef4444; font-weight:700;">Bloqueado</div>
              </div>
            </div>
          </button>
        `}
      </div>
    `;
  }

  async function renderTelaComprasMLA() {
    const mla = stateMod.mla;
    const codEstabel = sess().codEstabel || '101';

    const cacheTipos = lerCache('mla_tipos');
    const cacheMot = lerCache('mla_motivos');
    const cachePend = lerCache('mla_pendencias');
    if (Array.isArray(cacheTipos) && mla.tiposDoc.length === 0) mla.tiposDoc = cacheTipos;
    if (Array.isArray(cacheMot) && mla.motivosRej.length === 0) mla.motivosRej = cacheMot;
    if (Array.isArray(cachePend) && mla.pendencias.length === 0) mla.pendencias = cachePend;

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="App.navegar('compras_menu')">‹ Compras</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14.5px; font-weight: 800; margin: 0; color: #047857;">Pendências MLA</h3>
          <span style="font-size: 11px; color: #64748b;">Filial ${esc(codEstabel)} • ${esc(sess().codUsuario || '')}</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.buscarPendenciasMLA(true)">🔄</button>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px;">
        <select id="mla-filtro-tipo" class="form-input" style="font-size: 12px;" onchange="NovosModulos.filtrarMLA()">
          <option value="">Todos os tipos</option>
          ${(mla.tiposDoc || []).map(t => `<option value="${esc(t.codTipDoc)}" ${String(mla.filtroTipo) === String(t.codTipDoc) ? 'selected' : ''}>${esc(t.desTipDoc)}</option>`).join('')}
        </select>
        <input id="mla-busca-texto" type="text" class="form-input" style="font-size: 12px;" placeholder="Chave, solicitante..."
               value="${esc(mla.termoBusca)}" oninput="NovosModulos.filtrarMLA()">
      </div>

      <div id="mla-status-bar" style="font-size: 11px; color: #64748b; margin-bottom: 8px;"></div>
      <div id="mla-lista-pendencias" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;

    pintarPendenciasMLA();
    if (ctx.isOnline() && (!Array.isArray(cachePend) || mla.pendencias.length === 0)) {
      await buscarPendenciasMLA(false);
    }
  }

  async function buscarPendenciasMLA(mostrarMsg = true) {
    const mla = stateMod.mla;
    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';
    const codUsuario = sess().codUsuario || '';

    if (!ctx.isOnline()) {
      mla.isOffline = true;
      pintarPendenciasMLA();
      if (mostrarMsg) alert('Modo Offline ativo. Exibindo pendências MLA salvas localmente.');
      return;
    }

    ctx.mostrarLoading('Compras (MLA)', 'Consultando documentos pendentes e motivos de rejeição...');
    try {
      const payTipo = { codEstabel, codEmpresa };
      const payMla = { codEstabel, codUsuario };

      const [resTipos, resMot, resPend] = await Promise.all([
        ctx.pasoeFetch('/fcGetTipoDocAprovMLA', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payTipo, payload: [payTipo] })
        }),
        ctx.pasoeFetch('/fcGetMotivRejMLA', {
          method: 'GET',
          companyId: codEmpresa
        }),
        ctx.pasoeFetch('/fcGetMLA', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payMla, payload: [payMla] })
        })
      ]);

      if (resTipos.ok) {
        mla.tiposDoc = ctx.extrairLista(await resTipos.json());
        salvarCache('mla_tipos', mla.tiposDoc);
      }
      if (resMot.ok) {
        mla.motivosRej = ctx.extrairLista(await resMot.json());
        salvarCache('mla_motivos', mla.motivosRej);
      }
      if (!resPend.ok) throw new Error(`HTTP ${resPend.status}`);
      mla.pendencias = ctx.extrairLista(await resPend.json());
      mla.isOffline = false;
      salvarCache('mla_pendencias', mla.pendencias);

      // Re-renderiza para atualizar opções do select de tipos
      const sel = document.getElementById('mla-filtro-tipo');
      if (sel) {
        sel.innerHTML = `<option value="">Todos os tipos</option>` + mla.tiposDoc.map(t =>
          `<option value="${esc(t.codTipDoc)}" ${String(mla.filtroTipo) === String(t.codTipDoc) ? 'selected' : ''}>${esc(t.desTipDoc)}</option>`
        ).join('');
      }
      pintarPendenciasMLA();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${mla.pendencias.length} pendência(s) MLA carregada(s).`, 'success');
    } catch (err) {
      mla.isOffline = true;
      pintarPendenciasMLA();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Erro ao consultar MLA (${err.message}).`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function filtrarMLA() {
    stateMod.mla.filtroTipo = document.getElementById('mla-filtro-tipo')?.value || '';
    stateMod.mla.termoBusca = document.getElementById('mla-busca-texto')?.value || '';
    pintarPendenciasMLA();
  }

  function formatarDetalheMLA(raw) {
    if (!raw) return '';
    return String(raw)
      .split('!!||!!')
      .map(bloco => bloco.split('|').map(s => s.trim()).filter(Boolean).join(' • '))
      .filter(Boolean)
      .map(linha => `<div>• ${esc(linha)}</div>`)
      .join('');
  }

  function pintarPendenciasMLA() {
    const mla = stateMod.mla;
    const listEl = document.getElementById('mla-lista-pendencias');
    const stEl = document.getElementById('mla-status-bar');
    if (!listEl) return;

    const tp = String(mla.filtroTipo || '').trim();
    const q = String(mla.termoBusca || '').trim().toLowerCase();
    const filtradas = (mla.pendencias || []).filter(p => {
      if (tp && String(p.codTipDoc) !== tp) return false;
      if (!q) return true;
      return (
        String(p.chaveDoc || '').toLowerCase().includes(q) ||
        String(p.desTipDoc || '').toLowerCase().includes(q) ||
        String(p.nomeUsuarioDoc || '').toLowerCase().includes(q) ||
        String(p.detalhechaveDoc || '').toLowerCase().includes(q) ||
        String(p.nrTrans || '').toLowerCase().includes(q)
      );
    });

    if (stEl) {
      stEl.innerHTML = `${filtradas.length} pendência(s) • <strong style="color:${mla.isOffline || !ctx.isOnline() ? '#d97706' : '#059669'};">${mla.isOffline || !ctx.isOnline() ? 'Offline / Cache' : 'Online'}</strong>`;
    }

    if (filtradas.length === 0) {
      listEl.innerHTML = `<div class="card-modern" style="text-align:center; padding:24px; color:#64748b;">Nenhuma pendência MLA encontrada para aprovação.</div>`;
      return;
    }

    listEl.innerHTML = filtradas.map(d => {
      const dtDoc = d.dtDeracao || d.dtGeracao;
      return `
        <div class="card-modern" style="padding: 12px; border-left: 4px solid #059669;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:6px;">
            <div>
              <div style="font-size:13.5px; font-weight:800; color:#047857;">${esc(d.desTipDoc)}</div>
              <div style="font-size:12px; font-weight:700; color:#0f172a;">Chave: ${esc(d.chaveDoc)} <span style="font-size:10.5px; color:#64748b;">(Trans #${esc(d.nrTrans)})</span></div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:13.5px; font-weight:800; color:#0f172a;">${fmtMoeda(d.valorDoc, d.nomeMoeda || 'R$')}</div>
              ${d.alternativo ? '<span class="badge" style="background:#fef3c7; color:#92400e; font-size:9.5px; font-weight:800;">👥 Alternativo</span>' : ''}
            </div>
          </div>

          <div style="font-size:11px; color:#475569; line-height:1.45; margin-bottom:6px;">
            • Solicitante: <strong>${esc(d.nomeUsuarioDoc || d.codUsuarDoc || '-')}</strong> (${esc(d.nomeLotacaoDoc || d.codLotacaoDoc || '-')})<br>
            • Gerado em: <strong>${esc(ctx.formatarDataBr(dtDoc))}</strong> ${esc(d.horaGeracao || '')}<br>
            ${d.motivoDoc ? `• Motivo: <strong>${esc(d.motivoDoc)}</strong><br>` : ''}
          </div>

          ${d.detalhechaveDoc ? `
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px; font-size:10.5px; color:#334155; line-height:1.4; margin-bottom:10px;">
              ${formatarDetalheMLA(d.detalhechaveDoc)}
            </div>
          ` : ''}

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
            <button type="button" class="btn btn-primary" style="padding:8px; font-size:12px; background:#059669; border-color:#047857;" onclick="NovosModulos.abrirModalDecisaoMLA(${Number(d.nrTrans)}, 1)">
              ✓ Aprovar
            </button>
            <button type="button" class="btn btn-danger" style="padding:8px; font-size:12px;" onclick="NovosModulos.abrirModalDecisaoMLA(${Number(d.nrTrans)}, 2)">
              ✕ Reprovar
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  function abrirModalDecisaoMLA(nrTrans, tipoTrans) {
    const mla = stateMod.mla;
    const doc = (mla.pendencias || []).find(d => Number(d.nrTrans) === Number(nrTrans));
    if (!doc) return;
    fecharModalDinamico();

    const isAprov = Number(tipoTrans) === 1;
    const motivos = mla.motivosRej || [];

    const overlay = document.createElement('div');
    overlay.id = 'modal-novos-modulos';
    overlay.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.65); z-index:9998; display:flex; align-items:center; justify-content:center; padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff; border-radius:14px; max-width:420px; width:100%; padding:18px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <div style="font-size:15px; font-weight:800; color:${isAprov ? '#047857' : '#b91c1c'};">
            ${isAprov ? '✓ Aprovar Documento MLA' : '✕ Reprovar Documento MLA'}
          </div>
          <button type="button" onclick="NovosModulos.fecharModalDinamico()" style="background:none; border:none; font-size:18px; cursor:pointer;">✕</button>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px; font-size:12px; margin-bottom:12px;">
          <strong>${esc(doc.desTipDoc)}</strong> • Chave: <strong>${esc(doc.chaveDoc)}</strong><br>
          Valor: <strong>${fmtMoeda(doc.valorDoc, doc.nomeMoeda || 'R$')}</strong>
        </div>
        ${!isAprov ? `
          <div style="margin-bottom:10px;">
            <label style="font-size:12px; font-weight:700; display:block; margin-bottom:4px;">Motivo de Rejeição *</label>
            <select id="mla-modal-motivo" class="form-input" style="font-size:12.5px;" onchange="NovosModulos.onTrocarMotivoMLA()">
              <option value="">Selecione um motivo...</option>
              ${motivos.map(m => `<option value="${Number(m.codRejeicao)}" data-obriga="${m.obrigaNarrativa ? '1' : '0'}">${esc(m.codRejeicao)} - ${esc(m.desRejeicao)}</option>`).join('')}
            </select>
          </div>
        ` : ''}
        <div style="margin-bottom:14px;">
          <label id="mla-modal-lbl-narr" style="font-size:12px; font-weight:700; display:block; margin-bottom:4px;">Narrativa ${isAprov ? '(opcional)' : ''}</label>
          <textarea id="mla-modal-narrativa" class="form-input" rows="3" style="font-size:12.5px; resize:vertical;" placeholder="Informe observação/justificativa..."></textarea>
        </div>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-secondary" style="flex:1;" onclick="NovosModulos.fecharModalDinamico()">Cancelar</button>
          <button type="button" class="btn ${isAprov ? 'btn-primary' : 'btn-danger'}" style="flex:1.4; ${isAprov ? 'background:#059669; border-color:#047857;' : ''}"
                  onclick="NovosModulos.confirmarDecisaoMLA(${Number(nrTrans)}, ${Number(tipoTrans)})">
            Confirmar
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    onTrocarMotivoMLA();
  }

  function onTrocarMotivoMLA() {
    const sel = document.getElementById('mla-modal-motivo');
    const lbl = document.getElementById('mla-modal-lbl-narr');
    if (!sel || !lbl) return;
    const opt = sel.options[sel.selectedIndex];
    const obriga = opt && opt.getAttribute('data-obriga') === '1';
    lbl.textContent = obriga ? 'Narrativa * (Obrigatória para este motivo)' : 'Narrativa (opcional)';
  }

  async function confirmarDecisaoMLA(nrTrans, tipoTrans) {
    const mla = stateMod.mla;
    const doc = (mla.pendencias || []).find(d => Number(d.nrTrans) === Number(nrTrans));
    if (!doc) return;

    const isAprov = Number(tipoTrans) === 1;
    let codRejeicao = 0;
    const narrativa = String(document.getElementById('mla-modal-narrativa')?.value || '').trim();

    if (!isAprov) {
      const sel = document.getElementById('mla-modal-motivo');
      codRejeicao = Number(sel?.value || 0);
      if (!codRejeicao) {
        alert('Selecione um motivo de rejeição.');
        return;
      }
      const opt = sel.options[sel.selectedIndex];
      const obriga = opt && opt.getAttribute('data-obriga') === '1';
      if (obriga && !narrativa) {
        alert('Este motivo exige o preenchimento da Narrativa.');
        return;
      }
    }

    const codEmpresa = doc.epCodigo || sess().codEmpresa || '001';
    const codEstabel = doc.codEstabel || sess().codEstabel || '101';
    const dtGeracao = ctx.normalizarDataIso(doc.dtDeracao || doc.dtGeracao || new Date());

    const payload = {
      tipoTrans: Number(tipoTrans),
      epCodigo: codEmpresa,
      codEmpresa,
      codEstabel,
      codTipDoc: Number(doc.codTipDoc),
      chaveDoc: doc.chaveDoc,
      nrTrans: Number(doc.nrTrans),
      codUsuar: doc.codUsuar,
      dtGeracao,
      codUsuarioAprov: sess().codUsuario || '',
      codRejeicao,
      narrativa
    };

    let sincronizadoOnline = false;
    let msgRetornoTotvs = '';
    if (ctx.isOnline()) {
      ctx.mostrarLoading('Compras (MLA)', `${isAprov ? 'Aprovando' : 'Reprovando'} documento no TOTVS...`);
      try {
        const res = await ctx.pasoeFetch('/fcSetAprovReprovMLA', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payload, payload: [payload] })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!isApiOk(json)) {
          alert(`⚠️ Recusado pelo TOTVS:\n\n${json.detailedMessage || json.message || 'Erro no MLA'}`);
          return;
        }
        msgRetornoTotvs = String(json.message || json.detailedMessage || '').trim();
        sincronizadoOnline = true;
      } catch (err) {
        if (!isErroRede(err)) {
          alert(`Erro ao enviar decisão MLA: ${err.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    if (!sincronizadoOnline) {
      await DB.adicionarFilaSync('MLA_APROV_REPROV', payload, codEmpresa);
      ctx.atualizarBarraStatus();
    }

    fecharModalDinamico();
    mla.pendencias = mla.pendencias.filter(d => Number(d.nrTrans) !== Number(nrTrans));
    salvarCache('mla_pendencias', mla.pendencias);

    await registrarAudit({
      modulo: 'COMPRAS_MLA',
      acao: isAprov ? 'APROVAR_MLA' : 'REPROVAR_MLA',
      chave: { nrTrans: doc.nrTrans, chaveDoc: doc.chaveDoc, codTipDoc: doc.codTipDoc },
      valores: { codRejeicao, narrativa, valorDoc: doc.valorDoc },
      statusSync: sincronizadoOnline ? 'SINCRONIZADO_ONLINE' : 'PENDENTE_OFFLINE',
      payload
    });

    ctx.mostrarAviso(
      sincronizadoOnline
        ? `✓ ${msgRetornoTotvs || `Documento ${isAprov ? 'aprovado' : 'reprovado'} com sucesso no TOTVS!`}`
        : `📥 Decisão MLA salva Offline e enfileirada na Fila Sync!`,
      sincronizadoOnline ? 'success' : 'warning'
    );
    pintarPendenciasMLA();
    if (sincronizadoOnline) {
      await buscarPendenciasMLA(false);
    }
  }

  // =========================================================================
  // 4. PEDIDOS DE VENDA -> AVALIAÇÃO DE CRÉDITO
  // =========================================================================
  function renderTelaPedidosVendaMenu() {
    const podeCred = ctx.temPermissaoPedidosVendaAvalCred();
    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
        <button class="btn-topbar-action" onclick="App.navegar('menu')">‹ Início</button>
        <div style="text-align: center;">
          <h3 style="font-size: 15px; font-weight: 800; margin: 0; color: #6d28d9;">Pedidos de Venda</h3>
          <span style="font-size: 11px; color: #64748b;">Emp ${esc(codEmpresa)} • Filial ${esc(codEstabel)}</span>
        </div>
        <span style="width: 45px;"></span>
      </div>

      <div style="background: #f5f3ff; border: 1px solid #ddd6fe; border-radius: 10px; padding: 12px; margin-bottom: 14px;">
        <div style="font-size: 12.5px; color: #6d28d9; font-weight: 700; margin-bottom: 4px;">Liberação Comercial & Crédito</div>
        <div style="font-size: 11.5px; color: #5b21b6;">
          Consulte pedidos de venda bloqueados/pendentes de avaliação de crédito e aprove ou reprove com suporte offline.
        </div>
      </div>

      <div class="home-service-grid" style="grid-template-columns: 1fr;">
        ${podeCred ? `
          <button type="button" class="home-service-card is-active" style="padding: 16px; border: 2px solid #7c3aed; background: #fff;" onclick="App.navegar('pedidos_aval_cred')">
            <div style="display:flex; align-items:center; gap:14px;">
              <div class="home-card-icon-wrap" style="background:#f3e8ff; color:#7c3aed; font-size:24px; width:44px; height:44px;">📋</div>
              <div style="text-align:left; flex:1;">
                <div class="home-card-title" style="font-size:14px; color:#6d28d9; font-weight:800;">1. Avaliação de Crédito</div>
                <div class="home-card-desc" style="font-size:11.5px; color:#64748b;">Consultar pedidos pendentes e aprovar ou reprovar crédito</div>
              </div>
              <div style="color:#7c3aed; font-weight:800; font-size:18px;">➔</div>
            </div>
          </button>
        ` : `
          <button type="button" class="home-service-card" style="padding: 16px; opacity: 0.55; cursor: not-allowed; background: #f8fafc;" onclick="App.bloquearAcesso('Avaliação de Crédito', 'permCredAvCli')">
            <div style="display:flex; align-items:center; gap:14px;">
              <div class="home-card-icon-wrap" style="background:#f1f5f9; color:#94a3b8; font-size:24px; width:44px; height:44px;">🔒</div>
              <div style="text-align:left; flex:1;">
                <div class="home-card-title" style="font-size:14px; color:#64748b; font-weight:800;">1. Avaliação de Crédito</div>
                <div class="home-card-desc" style="color:#ef4444; font-weight:700;">Bloqueado</div>
              </div>
            </div>
          </button>
        `}
      </div>
    `;
  }

  async function renderTelaPedidosAvalCred() {
    const pv = stateMod.pedVenda;
    const codEstabel = sess().codEstabel || '101';
    const cache = lerCache('ped_aval_cred');
    if (Array.isArray(cache) && pv.pedidos.length === 0) pv.pedidos = cache;

    elContainer().innerHTML = `
      <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px;">
        <button class="btn-topbar-action" onclick="App.navegar('pedidos_venda_menu')">‹ Pedidos</button>
        <div style="text-align: center;">
          <h3 style="font-size: 14px; font-weight: 800; margin: 0; color: #6d28d9;">Avaliação de Crédito</h3>
          <span style="font-size: 11px; color: #64748b;">Filial ${esc(codEstabel)}</span>
        </div>
        <button class="btn-topbar-action" onclick="NovosModulos.buscarPedidosAvalCred(true)">🔄</button>
      </div>

      <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 6px;">
        <div>
          <label style="font-size: 10.5px; font-weight: 700; color: #6d28d9;">Implantação ≥:</label>
          <input id="pv-dt-implant" type="date" class="form-input" style="font-size: 11.5px;" value="${esc(pv.dtImplant)}" onchange="NovosModulos.onAlterarFiltrosPedCred()">
        </div>
        <div>
          <label style="font-size: 10.5px; font-weight: 700; color: #6d28d9;">Entrega ≥:</label>
          <input id="pv-dt-entrega" type="date" class="form-input" style="font-size: 11.5px;" value="${esc(pv.dtEntrega)}" onchange="NovosModulos.onAlterarFiltrosPedCred()">
        </div>
      </div>

      <div style="display: flex; gap: 6px; margin-bottom: 8px;">
        <input id="pv-busca-texto" type="text" class="form-input" style="flex: 1; font-size: 12px;" placeholder="Nº pedido, cliente ou representante..."
               value="${esc(pv.termoBusca)}" oninput="NovosModulos.filtrarPedidosAvalCred(this.value)">
        <button type="button" class="btn btn-primary" style="width: auto; padding: 0 12px; background: #7c3aed; border-color: #6d28d9;" onclick="NovosModulos.buscarPedidosAvalCred(true)">🔍</button>
      </div>

      <div id="pv-status-bar" style="font-size: 11px; color: #64748b; margin-bottom: 8px;"></div>
      <div id="pv-lista-pedidos" style="display: flex; flex-direction: column; gap: 8px;"></div>
    `;

    pintarPedidosAvalCred();
    if (ctx.isOnline() && (!Array.isArray(cache) || pv.pedidos.length === 0)) {
      await buscarPedidosAvalCred(false);
    }
  }

  function onAlterarFiltrosPedCred() {
    stateMod.pedVenda.dtImplant = document.getElementById('pv-dt-implant')?.value || stateMod.pedVenda.dtImplant;
    stateMod.pedVenda.dtEntrega = document.getElementById('pv-dt-entrega')?.value || stateMod.pedVenda.dtEntrega;
    buscarPedidosAvalCred(true);
  }

  function filtrarPedidosAvalCred(val) {
    stateMod.pedVenda.termoBusca = val || '';
    pintarPedidosAvalCred();
  }

  async function buscarPedidosAvalCred(mostrarMsg = true) {
    const pv = stateMod.pedVenda;
    const codEmpresa = sess().codEmpresa || '001';
    const codEstabel = sess().codEstabel || '101';

    if (!ctx.isOnline()) {
      pv.isOffline = true;
      pintarPedidosAvalCred();
      if (mostrarMsg) alert('Modo Offline ativo. Exibindo pedidos salvos localmente.');
      return;
    }

    ctx.mostrarLoading('Pedidos de Venda', 'Consultando pedidos pendentes de crédito no TOTVS...');
    try {
      const payload = {
        codEstabel,
        dtImplant: pv.dtImplant,
        dtEntrega: pv.dtEntrega
      };
      const res = await ctx.pasoeFetch('/fcGetPedVendaAvalCred', {
        method: 'PUT',
        companyId: codEmpresa,
        body: JSON.stringify({ ...payload, payload: [payload] })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const lista = ctx.extrairLista(json);
      pv.pedidos = lista;
      pv.isOffline = false;
      salvarCache('ped_aval_cred', lista);
      pintarPedidosAvalCred();
      if (mostrarMsg) ctx.mostrarAviso(`✓ ${lista.length} pedido(s) pendente(s) carregado(s).`, 'success');
    } catch (err) {
      pv.isOffline = true;
      pintarPedidosAvalCred();
      if (mostrarMsg) ctx.mostrarAviso(`⚠️ Falha ao consultar pedidos (${err.message}).`, 'warning');
    } finally {
      ctx.ocultarLoading();
    }
  }

  function pintarPedidosAvalCred() {
    const pv = stateMod.pedVenda;
    const listEl = document.getElementById('pv-lista-pedidos');
    const stEl = document.getElementById('pv-status-bar');
    if (!listEl) return;

    const q = String(pv.termoBusca || '').trim().toLowerCase();
    const filtrados = (pv.pedidos || []).filter(p => {
      if (!q) return true;
      return (
        String(p.nrPedCli || '').toLowerCase().includes(q) ||
        String(p.nrPedido || '').toLowerCase().includes(q) ||
        String(p.nomeEmit || '').toLowerCase().includes(q) ||
        String(p.nomeAbrev || '').toLowerCase().includes(q) ||
        String(p.noAbRepPri || '').toLowerCase().includes(q)
      );
    });

    if (stEl) {
      stEl.innerHTML = `${filtrados.length} pedido(s) • <strong style="color:${pv.isOffline || !ctx.isOnline() ? '#d97706' : '#059669'};">${pv.isOffline || !ctx.isOnline() ? 'Offline / Cache' : 'Online'}</strong>`;
    }

    if (filtrados.length === 0) {
      listEl.innerHTML = `<div class="card-modern" style="text-align:center; padding:24px; color:#64748b;">Nenhum pedido pendente de avaliação de crédito encontrado.</div>`;
      return;
    }

    listEl.innerHTML = filtrados.map(p => `
      <div class="card-modern" style="padding: 12px; border-left: 4px solid #7c3aed;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:6px; margin-bottom:6px;">
          <div>
            <div style="font-size:13.5px; font-weight:800; color:#6d28d9;">Pedido ${esc(p.nrPedCli)} <span style="font-size:11px; color:#64748b;">(#${esc(p.nrPedido)})</span></div>
            <div style="font-size:12px; font-weight:700; color:#0f172a;">${esc(p.nomeEmit)} <span style="color:#64748b;">(${esc(p.nomeAbrev)})</span></div>
          </div>
          <div style="text-align:right;">
            <div style="font-size:13.5px; font-weight:800; color:#0f172a;">${fmtMoeda(p.vlLiqAbe)}</div>
            <span class="badge" style="background:#f3e8ff; color:#6d28d9; font-size:10px; font-weight:800;">${esc(p.dscSitAval)}</span>
          </div>
        </div>
        <div style="font-size:11px; color:#475569; line-height:1.45; margin-bottom:10px;">
          • Situação Pedido: <strong>${esc(p.dscSitPed)}</strong> • Repr.: <strong>${esc(p.noAbRepPri || '-')}</strong><br>
          • Implantação: <strong>${esc(ctx.formatarDataBr(p.dtImplant))}</strong> • Entrega: <strong>${esc(ctx.formatarDataBr(p.dtEntrega))}</strong>
        </div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
          <button type="button" class="btn btn-primary" style="padding:8px; font-size:12px; background:#7c3aed; border-color:#6d28d9;" onclick="NovosModulos.abrirModalDecisaoPedCred('${esc(p.nomeAbrev)}','${esc(p.nrPedCli)}',1)">
            ✓ Aprovar Crédito
          </button>
          <button type="button" class="btn btn-danger" style="padding:8px; font-size:12px;" onclick="NovosModulos.abrirModalDecisaoPedCred('${esc(p.nomeAbrev)}','${esc(p.nrPedCli)}',2)">
            ✕ Reprovar Crédito
          </button>
        </div>
      </div>
    `).join('');
  }

  function abrirModalDecisaoPedCred(nomeAbrev, nrPedCli, tpOper) {
    const pv = stateMod.pedVenda;
    const ped = (pv.pedidos || []).find(p => String(p.nomeAbrev) === String(nomeAbrev) && String(p.nrPedCli) === String(nrPedCli));
    if (!ped) return;
    fecharModalDinamico();

    const isAprov = Number(tpOper) === 1;
    const hoje = new Date().toISOString().split('T')[0];

    const overlay = document.createElement('div');
    overlay.id = 'modal-novos-modulos';
    overlay.style.cssText = 'position:fixed; inset:0; background:rgba(15,23,42,0.65); z-index:9998; display:flex; align-items:center; justify-content:center; padding:16px;';
    overlay.innerHTML = `
      <div style="background:#fff; border-radius:14px; max-width:420px; width:100%; padding:18px; box-shadow:0 20px 50px rgba(0,0,0,0.3);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <div style="font-size:15px; font-weight:800; color:${isAprov ? '#6d28d9' : '#b91c1c'};">
            ${isAprov ? '✓ Aprovar Crédito do Pedido' : '✕ Reprovar Crédito do Pedido'}
          </div>
          <button type="button" onclick="NovosModulos.fecharModalDinamico()" style="background:none; border:none; font-size:18px; cursor:pointer;">✕</button>
        </div>
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px; font-size:12px; margin-bottom:12px;">
          Pedido <strong>${esc(ped.nrPedCli)}</strong> • <strong>${esc(ped.nomeEmit)}</strong><br>
          Valor Líq. Aberto: <strong>${fmtMoeda(ped.vlLiqAbe)}</strong>
        </div>
        <div style="margin-bottom:10px;">
          <label style="font-size:12px; font-weight:700; display:block; margin-bottom:4px;">Data da Avaliação</label>
          <input id="pv-modal-dt" type="date" class="form-input" style="font-size:12.5px;" value="${hoje}">
        </div>
        <div style="margin-bottom:14px;">
          <label style="font-size:12px; font-weight:700; display:block; margin-bottom:4px;">Narrativa ${isAprov ? '(opcional)' : '* (obrigatória na reprovação)'}</label>
          <textarea id="pv-modal-narrativa" class="form-input" rows="3" style="font-size:12.5px; resize:vertical;" placeholder="Justificativa / observação..."></textarea>
        </div>
        <div style="display:flex; gap:8px;">
          <button type="button" class="btn btn-secondary" style="flex:1;" onclick="NovosModulos.fecharModalDinamico()">Cancelar</button>
          <button type="button" class="btn ${isAprov ? 'btn-primary' : 'btn-danger'}" style="flex:1.4; ${isAprov ? 'background:#7c3aed; border-color:#6d28d9;' : ''}"
                  onclick="NovosModulos.confirmarDecisaoPedCred('${esc(nomeAbrev)}','${esc(nrPedCli)}',${Number(tpOper)})">
            Confirmar
          </button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
  }

  async function confirmarDecisaoPedCred(nomeAbrev, nrPedCli, tpOper) {
    const pv = stateMod.pedVenda;
    const ped = (pv.pedidos || []).find(p => String(p.nomeAbrev) === String(nomeAbrev) && String(p.nrPedCli) === String(nrPedCli));
    if (!ped) return;

    const isAprov = Number(tpOper) === 1;
    const dtAprova = document.getElementById('pv-modal-dt')?.value || new Date().toISOString().split('T')[0];
    const narrativa = String(document.getElementById('pv-modal-narrativa')?.value || '').trim();
    if (!isAprov && !narrativa) {
      alert('Informe uma narrativa/justificativa ao reprovar o crédito do pedido.');
      return;
    }

    const codEmpresa = sess().codEmpresa || '001';
    const payload = {
      codEmpresa,
      tpOper: Number(tpOper),
      nomeAbrev: ped.nomeAbrev,
      nrPedCli: ped.nrPedCli,
      narrativa,
      codUsuario: sess().codUsuario || '',
      dtAprova
    };

    let sincronizadoOnline = false;
    if (ctx.isOnline()) {
      ctx.mostrarLoading('Avaliação de Crédito', `${isAprov ? 'Aprovando' : 'Reprovando'} crédito no TOTVS...`);
      try {
        const res = await ctx.pasoeFetch('/fcSetAprovReprovPedVenda', {
          method: 'PUT',
          companyId: codEmpresa,
          body: JSON.stringify({ ...payload, payload: [payload] })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        if (!isApiOk(json)) {
          alert(`⚠️ Recusado pelo TOTVS:\n\n${json.detailedMessage || json.message || 'Erro ao atualizar pedido'}`);
          return;
        }
        sincronizadoOnline = true;
      } catch (err) {
        if (!isErroRede(err)) {
          alert(`Erro ao enviar avaliação de crédito: ${err.message}`);
          return;
        }
      } finally {
        ctx.ocultarLoading();
      }
    }

    if (!sincronizadoOnline) {
      await DB.adicionarFilaSync('PEDVENDA_AVAL_CRED', payload, codEmpresa);
      ctx.atualizarBarraStatus();
    }

    fecharModalDinamico();
    pv.pedidos = pv.pedidos.filter(p => !(String(p.nomeAbrev) === String(nomeAbrev) && String(p.nrPedCli) === String(nrPedCli)));
    salvarCache('ped_aval_cred', pv.pedidos);

    await registrarAudit({
      modulo: 'PEDIDOS_VENDA_CREDITO',
      acao: isAprov ? 'APROVAR_CREDITO' : 'REPROVAR_CREDITO',
      chave: { nomeAbrev: ped.nomeAbrev, nrPedCli: ped.nrPedCli, nrPedido: ped.nrPedido },
      valores: { vlLiqAbe: ped.vlLiqAbe, narrativa, dtAprova },
      statusSync: sincronizadoOnline ? 'SINCRONIZADO_ONLINE' : 'PENDENTE_OFFLINE',
      payload
    });

    ctx.mostrarAviso(
      sincronizadoOnline
        ? `✓ Pedido ${ped.nrPedCli} ${isAprov ? 'aprovado' : 'reprovado'} no TOTVS!`
        : `📥 Avaliação do Pedido ${ped.nrPedCli} salva Offline na Fila Sync!`,
      sincronizadoOnline ? 'success' : 'warning'
    );
    pintarPedidosAvalCred();
  }

  return {
    init,
    fecharModalDinamico,
    // Recebimento Físico
    renderTelaRecebimentoFisico,
    buscarDocsFisicos,
    filtrarDocsFisicos,
    abrirDocFisico,
    voltarParaDocsRec,
    carregarItensDocAtual,
    filtrarItensDoc,
    abrirScannerRecebimento,
    abrirConferenciaItemRec,
    voltarParaItensRec,
    trocarAbaRec,
    carregarRateioItemAtual,
    preencherTudoRec,
    adicionarLinhaRateioRec,
    removerLinhaRateioRec,
    salvarConferenciaDireta,
    salvarRateioRec,
    // Estorno OP
    renderTelaEstornoOrdem,
    onMudarDtCorteEstorno,
    definirPeriodoEstorno,
    filtrarOrdensEstorno,
    buscarOrdensEstorno,
    abrirMovtosPorNumeroDireto,
    abrirMovtosOP,
    carregarMovtosOP,
    voltarParaListaEstorno,
    onAlterarDtEstorno,
    executarEstornoReporte,
    // Compras MLA
    renderTelaComprasMenu,
    renderTelaComprasMLA,
    buscarPendenciasMLA,
    filtrarMLA,
    abrirModalDecisaoMLA,
    onTrocarMotivoMLA,
    confirmarDecisaoMLA,
    // Pedidos de Venda / Avaliação de Crédito
    renderTelaPedidosVendaMenu,
    renderTelaPedidosAvalCred,
    onAlterarFiltrosPedCred,
    filtrarPedidosAvalCred,
    buscarPedidosAvalCred,
    abrirModalDecisaoPedCred,
    confirmarDecisaoPedCred
  };
})();

window.NovosModulos = NovosModulos;
