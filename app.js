/* ============================================================================
   ADAPTACABOS — AUDITORIA VISUAL & COLETOR DE ESTOQUE (v2)
   Supabase (1.587 ativos) + GitHub Pages + Coletor 1D (EAN-13/UPC-A/ITF/Code128)
   ============================================================================ */

(() => {
  "use strict";

  const LS_KEY = "adaptacabos_auditoria_supabase_cfg_v1";
  const LS_MISSING_KEY = "adaptacabos_coletor_nao_encontrados_v1";
  const PAGE_SIZE_RENDER = 60;

  let sb = null;
  let tableName = "auditoria_catalogo";
  let allItems = [];
  let filteredItems = [];
  let renderedCount = 0;

  // Indices rapidos O(1) para o Coletor de Codigo de Barras
  let idxEan = new Map();
  let idxEanNoZero = new Map();
  let idxSku = new Map();
  let idxCodprod = new Map();
  let idxSec = new Map();
  let idxSecNoZero = new Map();

  let mode = "GRID"; // "GRID" | "FOCUS"
  let focusIndex = 0;

  let filters = {
    status: "TODOS",
    search: "",
    fornecedor: "",
    fabricante: "",
    foto: "",
    estoque: "",
    sortBy: "FORN_NOME"
  };

  // Estado do Coletor de Dados (Motor Quagga2 1D para iPhone)
  let cameraRunning = false;
  let cameraPaused = false;
  let torchOn = false;
  let soundEnabled = true;
  let audioCtx = null;
  let lastScanCode = "";
  let lastScanAt = 0;
  let backCameras = [];
  let currentLensIdx = 0;
  let quaggaHandlerBound = false;
  let candidateBuffer = []; // consenso de frames consecutivos anti-falso-positivo
  let collectorHistory = [];
  let collectorMissing = [];
  let collectorActiveTab = "HIST"; // "HIST" | "MISS"

  let toastTimer = null;

  const $ = (id) => document.getElementById(id);
  const el = {
    syncStatus: $("syncStatus"),
    progressText: $("progressText"),
    filteredCount: $("filteredCount"),
    barOk: $("barOk"),
    barInativar: $("barInativar"),
    barRevisar: $("barRevisar"),
    cntTodos: $("cntTodos"),
    cntPendente: $("cntPendente"),
    cntTemEstoque: $("cntTemEstoque"),
    cntInativar: $("cntInativar"),
    cntRevisar: $("cntRevisar"),
    searchInput: $("searchInput"),
    btnClearSearch: $("btnClearSearch"),
    btnScanner: $("btnScanner"),
    btnOpenCollector: $("btnOpenCollector"),
    btnToggleFilters: $("btnToggleFilters"),
    activeFilterCount: $("activeFilterCount"),
    filtersPanel: $("filtersPanel"),
    filterFornecedor: $("filterFornecedor"),
    filterFabricante: $("filterFabricante"),
    filterFoto: $("filterFoto"),
    filterEstoque: $("filterEstoque"),
    sortBy: $("sortBy"),
    btnResetFilters: $("btnResetFilters"),
    stateBox: $("stateBox"),
    stateMessage: $("stateMessage"),
    cardsGrid: $("cardsGrid"),
    loadMoreWrap: $("loadMoreWrap"),
    btnLoadMore: $("btnLoadMore"),
    focusWrap: $("focusWrap"),
    btnModeToggle: $("btnModeToggle"),
    modeIcon: $("modeIcon"),
    modeLabel: $("modeLabel"),
    btnRefresh: $("btnRefresh"),
    btnOpenConfig: $("btnOpenConfig"),
    btnOpenExport: $("btnOpenExport"),
    // Coletor
    modalCollector: $("modalCollector"),
    btnCloseCollector: $("btnCloseCollector"),
    collectorSessionStats: $("collectorSessionStats"),
    btnCollectorSound: $("btnCollectorSound"),
    btnCollectorTorch: $("btnCollectorTorch"),
    chkAutoConfirm: $("chkAutoConfirm"),
    autoConfirmDesc: $("autoConfirmDesc"),
    btnToggleCamera: $("btnToggleCamera"),
    btnSwitchLens: $("btnSwitchLens"),
    inputPhotoBarcode: $("inputPhotoBarcode"),
    cameraStatus: $("cameraStatus"),
    manualScanForm: $("manualScanForm"),
    manualScanInput: $("manualScanInput"),
    collectorResult: $("collectorResult"),
    tabHistOk: $("tabHistOk"),
    tabHistMiss: $("tabHistMiss"),
    cntHist: $("cntHist"),
    cntMiss: $("cntMiss"),
    btnExportMissing: $("btnExportMissing"),
    collectorLogList: $("collectorLogList"),
    // Outros modais
    modalZoom: $("modalZoom"),
    zoomImg: $("zoomImg"),
    zoomCaption: $("zoomCaption"),
    btnCloseZoom: $("btnCloseZoom"),
    modalConfig: $("modalConfig"),
    btnCloseConfig: $("btnCloseConfig"),
    configForm: $("configForm"),
    cfgUrl: $("cfgUrl"),
    cfgKey: $("cfgKey"),
    cfgTable: $("cfgTable"),
    btnClearLocalCfg: $("btnClearLocalCfg"),
    modalExport: $("modalExport"),
    btnCloseExport: $("btnCloseExport"),
    exportSummary: $("exportSummary"),
    btnExportSqlCplus: $("btnExportSqlCplus"),
    btnExportCsvBling: $("btnExportCsvBling"),
    btnExportAllCsv: $("btnExportAllCsv"),
    btnExportRevisarCsv: $("btnExportRevisarCsv"),
    toast: $("toast")
  };

  // ==========================================================================
  // UTILITARIOS + SOM DE BIPE DE COLETOR (WEB AUDIO API)
  // ==========================================================================
  function showToast(msg, ms = 2400) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.toast.hidden = true; }, ms);
  }

  function unlockAudio() {
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume();
      // Emite pulso silencioso de 1ms para destravar o audio no Safari iOS
      const buf = audioCtx.createBuffer(1, 1, 22050);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.connect(audioCtx.destination);
      src.start(0);
    } catch (_) {}
  }

  function playBeep(type = "ok") {
    try {
      if (navigator.vibrate) {
        if (type === "ok") navigator.vibrate(75);
        else if (type === "warn") navigator.vibrate([70, 50, 70]);
        else navigator.vibrate([140, 60, 140]);
      }
      if (!soundEnabled) return;
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!audioCtx) audioCtx = new AudioContext();
      if (audioCtx.state === "suspended") audioCtx.resume();

      const now = audioCtx.currentTime;
      const playTone = (freq, startOffset, duration) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = type === "ok" ? "sine" : "triangle";
        osc.frequency.setValueAtTime(freq, now + startOffset);
        gain.gain.setValueAtTime(0.18, now + startOffset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration);
      };

      if (type === "ok") {
        playTone(980, 0, 0.08);
        playTone(1480, 0.085, 0.11);
      } else if (type === "warn") {
        playTone(720, 0, 0.12);
      } else {
        playTone(300, 0, 0.13);
        playTone(230, 0.15, 0.16);
      }
    } catch (_) {}
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtBRL(v) {
    const n = Number(v || 0);
    return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  }

  function fmtQty(v) {
    const n = Number(v || 0);
    return Number.isInteger(n)
      ? n.toLocaleString("pt-BR")
      : n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  }

  function statusLabel(st) {
    return { PENDENTE: "Pendente", TEM_ESTOQUE: "Tem Estoque", INATIVAR: "Inativar", REVISAR: "Revisar" }[st] || st;
  }

  function normalizeText(s) {
    return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  }

  function todayStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function nowTimeStr() {
    return new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function downloadFile(filename, content, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function copyCode(txt) {
    if (!txt) return;
    navigator.clipboard?.writeText(txt).then(() => showToast(`Copiado: ${txt}`)).catch(() => {});
  }

  // ==========================================================================
  // CONFIGURACAO SUPABASE
  // ==========================================================================
  function getConfig() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch (_) {}
    const fileCfg = window.ADAPTACABOS_CONFIG || {};
    return {
      url: (saved.url || fileCfg.SUPABASE_URL || "").trim(),
      key: (saved.key || fileCfg.SUPABASE_ANON_KEY || "").trim(),
      table: (saved.table || fileCfg.TABELA || "auditoria_catalogo").trim()
    };
  }

  function initSupabase() {
    const cfg = getConfig();
    el.cfgUrl.value = cfg.url;
    el.cfgKey.value = cfg.key;
    el.cfgTable.value = cfg.table;

    if (!cfg.url || !cfg.key) {
      el.syncStatus.textContent = "Aguardando configuração";
      el.stateBox.hidden = false;
      el.stateBox.innerHTML = `
        <p style="font-size:15px;font-weight:700;color:#0f2942;margin-bottom:10px;">
          Configure a conexão com o seu projeto Supabase para iniciar
        </p>
        <p style="margin-bottom:16px;">Clique no botão abaixo ou edite o arquivo <code>config.js</code>.</p>
        <button class="btn-primary" id="btnPromptCfg">⚙️ Configurar Supabase</button>
      `;
      $("btnPromptCfg").addEventListener("click", () => { el.modalConfig.hidden = false; });
      el.modalConfig.hidden = false;
      return false;
    }

    tableName = cfg.table || "auditoria_catalogo";
    sb = window.supabase.createClient(cfg.url, cfg.key);
    return true;
  }

  // ==========================================================================
  // INDICE DE BUSCA INSTANTANEA PARA O COLETOR (EAN / UPC-A / SKU / CODPROD)
  // ==========================================================================
  function rebuildBarcodeIndex() {
    idxEan.clear();
    idxEanNoZero.clear();
    idxSku.clear();
    idxCodprod.clear();
    idxSec.clear();
    idxSecNoZero.clear();

    for (const it of allItems) {
      const ean = String(it.ean || "").trim();
      const sku = String(it.sku || "").trim().toUpperCase();
      const cp = String(it.codprod_cplus || "").trim();

      if (ean) {
        if (!idxEan.has(ean)) idxEan.set(ean, []);
        idxEan.get(ean).push(it);
        const ez = ean.replace(/^0+/, "");
        if (ez.length >= 6) {
          if (!idxEanNoZero.has(ez)) idxEanNoZero.set(ez, []);
          idxEanNoZero.get(ez).push(it);
        }
      }
      if (sku) {
        if (!idxSku.has(sku)) idxSku.set(sku, []);
        idxSku.get(sku).push(it);
      }
      if (cp) {
        idxCodprod.set(cp, it);
        const cpz = cp.replace(/^0+/, "");
        if (cpz) idxCodprod.set(cpz, it);
      }

      // Indexar codigos secundarios/diversos (codigosdiversos.csv)
      const secs = it._secundarios || [];
      for (const [secCode, secOrig] of secs) {
        const sc = String(secCode || "").trim();
        if (!sc) continue;
        const scUp = sc.toUpperCase();
        if (!idxSec.has(scUp)) idxSec.set(scUp, []);
        idxSec.get(scUp).push({ item: it, code: sc, label: secOrig });

        const scDigits = sc.replace(/\D/g, "");
        const scNoZero = scDigits.replace(/^0+/, "");
        if (scNoZero.length >= 6) {
          if (!idxSecNoZero.has(scNoZero)) idxSecNoZero.set(scNoZero, []);
          idxSecNoZero.get(scNoZero).push({ item: it, code: sc, label: secOrig });
        }
      }
    }
  }

  function lookupScannedMatch(rawCode) {
    const code = String(rawCode || "").trim();
    if (!code) return null;
    const upper = code.toUpperCase();
    const digitsOnly = code.replace(/\D/g, "");
    const noZero = digitsOnly.replace(/^0+/, "");

    // 1. EAN principal exato
    if (idxEan.has(code)) return { item: idxEan.get(code)[0], via: null };
    if (digitsOnly && idxEan.has(digitsOnly)) return { item: idxEan.get(digitsOnly)[0], via: null };

    // 2. EAN principal tolerando zero a esquerda (UPC-A 12 <-> EAN-13 13)
    if (noZero.length >= 6 && idxEanNoZero.has(noZero)) return { item: idxEanNoZero.get(noZero)[0], via: null };

    // 3. SKU principal exato
    if (idxSku.has(upper)) return { item: idxSku.get(upper)[0], via: null };

    // 4. CODPROD Cplus4 (exato ou sem zeros)
    if (idxCodprod.has(code)) return { item: idxCodprod.get(code), via: null };
    if (noZero && idxCodprod.has(noZero)) return { item: idxCodprod.get(noZero), via: null };

    // 5. Codigos secundarios / diversos (codigosdiversos.csv)
    if (idxSec.has(upper)) {
      const hits = idxSec.get(upper);
      const chosen = hits.find((h) => h.item.status_auditoria === "PENDENTE") || hits[0];
      return { item: chosen.item, via: { code: chosen.code, label: chosen.label } };
    }
    if (noZero.length >= 6 && idxSecNoZero.has(noZero)) {
      const hits = idxSecNoZero.get(noZero);
      const chosen = hits.find((h) => h.item.status_auditoria === "PENDENTE") || hits[0];
      return { item: chosen.item, via: { code: chosen.code, label: chosen.label } };
    }

    return null;
  }

  function findItemByScannedCode(rawCode) {
    const m = lookupScannedMatch(rawCode);
    return m ? m.item : null;
  }

  // ==========================================================================
  // CARREGAMENTO PAGINADO DE TODOS OS 1.587 REGISTROS
  // ==========================================================================
  async function loadAllProducts() {
    if (!sb) return;
    el.syncStatus.textContent = "Sincronizando...";
    el.cardsGrid.hidden = true;
    el.focusWrap.hidden = true;
    el.loadMoreWrap.hidden = true;
    el.stateBox.hidden = false;
    el.stateBox.innerHTML = `<div class="spinner"></div><p>Carregando catálogo completo do Supabase...</p>`;

    try {
      const pageSize = 1000;
      let from = 0;
      let loaded = [];

      while (true) {
        const { data, error } = await sb
          .from(tableName)
          .select("*")
          .order("id", { ascending: true })
          .range(from, from + pageSize - 1);

        if (error) throw error;
        if (!data || data.length === 0) break;

        loaded = loaded.concat(data);
        if (data.length < pageSize) break;
        from += pageSize;
      }

      const secDict = window.ADAPTACABOS_SECUNDARIOS || {};
      allItems = loaded.map((item) => {
        const cp = String(item.codprod_cplus || "").trim();
        const secs = secDict[cp] || [];
        const secFlat = secs.map((pair) => pair[0]).join(" ");
        return {
          ...item,
          _secundarios: secs,
          _searchIndex: normalizeText(
            `${item.sku || ""} ${item.ean || ""} ${item.nome || ""} ${item.codprod_cplus || ""} ${item.fornecedor || ""} ${item.fabricante || ""} ${secFlat}`
          )
        };
      });

      rebuildBarcodeIndex();
      populateSelectFilters();
      updateStats();
      applyFiltersAndRender();

      el.syncStatus.textContent = `Conectado • ${allItems.length} itens`;
      showToast(`Catálogo carregado: ${allItems.length} produtos.`);
    } catch (err) {
      console.error(err);
      el.syncStatus.textContent = "Erro de conexão";
      el.stateBox.hidden = false;
      el.stateBox.innerHTML = `
        <p style="color:#b91c1c;font-weight:700;margin-bottom:8px;">Erro ao carregar dados do Supabase</p>
        <p style="font-size:13px;margin-bottom:14px;">${escapeHtml(err.message || String(err))}</p>
        <button class="btn-primary" onclick="location.reload()">Tentar novamente</button>
      `;
    }
  }

  function populateSelectFilters() {
    const fornCounts = new Map();
    const fabrCounts = new Map();

    for (const it of allItems) {
      const fn = (it.fornecedor || "").trim() || "(Sem fornecedor)";
      const fb = (it.fabricante || "").trim() || "(Sem fabricante)";
      fornCounts.set(fn, (fornCounts.get(fn) || 0) + 1);
      fabrCounts.set(fb, (fabrCounts.get(fb) || 0) + 1);
    }

    const fillSelect = (selectEl, map, placeholder, currentVal) => {
      const sorted = Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], "pt-BR"));
      selectEl.innerHTML = `<option value="">${placeholder} (${sorted.length})</option>` +
        sorted.map(([k, cnt]) => `<option value="${escapeHtml(k)}">${escapeHtml(k)} (${cnt})</option>`).join("");
      selectEl.value = currentVal;
    };

    fillSelect(el.filterFornecedor, fornCounts, "Todos os fornecedores", filters.fornecedor);
    fillSelect(el.filterFabricante, fabrCounts, "Todos os fabricantes", filters.fabricante);
  }

  // ==========================================================================
  // CONTADORES E PROGRESSO
  // ==========================================================================
  function updateStats() {
    const total = allItems.length;
    let pend = 0, ok = 0, inat = 0, rev = 0;
    for (const it of allItems) {
      if (it.status_auditoria === "TEM_ESTOQUE") ok++;
      else if (it.status_auditoria === "INATIVAR") inat++;
      else if (it.status_auditoria === "REVISAR") rev++;
      else pend++;
    }

    el.cntTodos.textContent = total;
    el.cntPendente.textContent = pend;
    el.cntTemEstoque.textContent = ok;
    el.cntInativar.textContent = inat;
    el.cntRevisar.textContent = rev;

    const auditados = ok + inat + rev;
    const pct = total > 0 ? ((auditados / total) * 100).toFixed(1) : "0.0";
    el.progressText.textContent = `${auditados} de ${total} auditados (${pct}%)`;

    if (total > 0) {
      el.barOk.style.width = `${(ok / total) * 100}%`;
      el.barInativar.style.width = `${(inat / total) * 100}%`;
      el.barRevisar.style.width = `${(rev / total) * 100}%`;
    }
  }

  // ==========================================================================
  // FILTROS E ORDENACAO
  // ==========================================================================
  function updateFilterBadge() {
    let cnt = 0;
    if (filters.fornecedor) cnt++;
    if (filters.fabricante) cnt++;
    if (filters.foto) cnt++;
    if (filters.estoque) cnt++;
    if (filters.sortBy !== "FORN_NOME") cnt++;
    el.activeFilterCount.textContent = cnt;
    el.activeFilterCount.hidden = cnt === 0;
  }

  function applyFiltersAndRender(keepFocusIdx = false) {
    updateFilterBadge();
    const q = normalizeText(filters.search.trim());
    const terms = q ? q.split(/\s+/).filter(Boolean) : [];

    filteredItems = allItems.filter((it) => {
      if (filters.status !== "TODOS" && it.status_auditoria !== filters.status) return false;

      if (filters.fornecedor) {
        const fn = (it.fornecedor || "").trim() || "(Sem fornecedor)";
        if (fn !== filters.fornecedor) return false;
      }

      if (filters.fabricante) {
        const fb = (it.fabricante || "").trim() || "(Sem fabricante)";
        if (fb !== filters.fabricante) return false;
      }

      if (filters.foto === "COM_FOTO" && !(it.imagem_url || "").trim()) return false;
      if (filters.foto === "SEM_FOTO" && (it.imagem_url || "").trim()) return false;

      const est = Number(it.estoque_cplus || 0);
      if (filters.estoque === "COM_ESTOQUE" && est <= 0) return false;
      if (filters.estoque === "SEM_ESTOQUE" && est > 0) return false;

      if (terms.length > 0) {
        for (const t of terms) {
          if (!it._searchIndex.includes(t)) return false;
        }
      }
      return true;
    });

    const sortBy = filters.sortBy;
    filteredItems.sort((a, b) => {
      if (sortBy === "NOME_ASC") return (a.nome || "").localeCompare(b.nome || "", "pt-BR");
      if (sortBy === "EST_ASC") return Number(a.estoque_cplus || 0) - Number(b.estoque_cplus || 0);
      if (sortBy === "EST_DESC") return Number(b.estoque_cplus || 0) - Number(a.estoque_cplus || 0);
      if (sortBy === "PRECO_DESC") return Number(b.preco_venda || 0) - Number(a.preco_venda || 0);
      if (sortBy === "RECENTE") {
        const ta = a.auditado_em ? Date.parse(a.auditado_em) : 0;
        const tb = b.auditado_em ? Date.parse(b.auditado_em) : 0;
        return tb - ta;
      }
      const fc = (a.fornecedor || "").localeCompare(b.fornecedor || "", "pt-BR");
      if (fc !== 0) return fc;
      return (a.nome || "").localeCompare(b.nome || "", "pt-BR");
    });

    el.filteredCount.textContent = `Exibindo ${filteredItems.length} ${filteredItems.length === 1 ? "item" : "itens"}`;

    if (!keepFocusIdx) focusIndex = 0;
    if (focusIndex >= filteredItems.length) focusIndex = Math.max(0, filteredItems.length - 1);

    renderCurrentView();
  }

  // ==========================================================================
  // CRACHA VISUAL DE IDENTIFICACAO (QUANDO NAO HA IMAGEM)
  // ==========================================================================
  function buildIdBadgeHtml(item, reasonLabel = "SEM IMAGEM • IDENTIFICAÇÃO") {
    const sku = item.sku || "—";
    const ean = (item.ean || "").trim();
    const cp = item.codprod_cplus || "—";
    const marca = (item.fabricante || "").trim() || "Não informada";
    const forn = (item.fornecedor || "").trim() || "Não informado";

    return `
      <div class="id-card-visual">
        <div class="id-card-header">
          <span class="id-card-tag">${escapeHtml(reasonLabel)}</span>
          <div style="display:flex;align-items:center;gap:6px;">
            ${
              (item._secundarios && item._secundarios.length > 0)
                ? `<span class="code-tag sec-tag" style="padding:1px 6px;font-size:10.5px;" data-show-sec="1" title="${escapeHtml(item._secundarios.map((s) => `${s[1]}: ${s[0]}`).join(" | "))}">+${item._secundarios.length} sec.</span>`
                : ""
            }
            <span class="id-card-cplus" data-copy="${escapeHtml(cp)}" title="Copiar CODPROD Cplus4">C+ ${escapeHtml(cp)}</span>
          </div>
        </div>

        <div class="id-card-codes">
          <div class="id-sku-line" data-copy="${escapeHtml(sku)}" title="Toque para copiar SKU">
            <small>SKU</small>
            <span class="id-sku-val">${escapeHtml(sku)}</span>
          </div>

          <div class="id-ean-box ${ean ? "" : "empty"}" ${ean ? `data-copy="${escapeHtml(ean)}" title="Toque para copiar EAN"` : ""}>
            <span class="id-ean-bars">▌▎▐▌▎▐▌</span>
            <span class="id-ean-num">${ean ? escapeHtml(ean) : "SEM EAN CADASTRADO"}</span>
          </div>
        </div>

        <div class="id-card-meta">
          <div class="id-pill marca">
            <span>Marca / Fabricante</span>
            <strong>${escapeHtml(marca)}</strong>
          </div>
          <div class="id-pill">
            <span>Fornecedor</span>
            <strong>${escapeHtml(forn)}</strong>
          </div>
        </div>
      </div>
    `;
  }

  // ==========================================================================
  // RENDERIZACAO (GRADE E MODO FOCO)
  // ==========================================================================
  function renderCurrentView() {
    if (filteredItems.length === 0) {
      el.cardsGrid.hidden = true;
      el.focusWrap.hidden = true;
      el.loadMoreWrap.hidden = true;
      el.stateBox.hidden = false;
      el.stateBox.innerHTML = `
        <p style="font-size:16px;font-weight:700;color:#0f2942;margin-bottom:6px;">Nenhum produto encontrado</p>
        <p style="font-size:13.5px;">Tente limpar a busca ou mudar o filtro de status.</p>
      `;
      return;
    }

    el.stateBox.hidden = true;

    if (mode === "GRID") {
      el.focusWrap.hidden = true;
      el.cardsGrid.hidden = false;
      el.cardsGrid.innerHTML = "";
      renderedCount = 0;
      renderNextBatch();
    } else {
      el.cardsGrid.hidden = true;
      el.loadMoreWrap.hidden = true;
      el.focusWrap.hidden = false;
      renderFocusCard();
    }
  }

  function renderNextBatch() {
    const slice = filteredItems.slice(renderedCount, renderedCount + PAGE_SIZE_RENDER);
    const frag = document.createDocumentFragment();
    for (const item of slice) {
      frag.appendChild(createProductCard(item, false));
    }
    el.cardsGrid.appendChild(frag);
    renderedCount += slice.length;

    if (renderedCount < filteredItems.length) {
      el.loadMoreWrap.hidden = false;
      el.btnLoadMore.textContent = `Carregar mais (${renderedCount} de ${filteredItems.length})`;
    } else {
      el.loadMoreWrap.hidden = true;
    }
  }

  function createProductCard(item, isFocus) {
    const card = document.createElement("article");
    card.className = `product-card st-${item.status_auditoria}${isFocus ? " focus-card" : ""}`;
    card.dataset.id = item.id;

    const estNum = Number(item.estoque_cplus || 0);
    const hasPhoto = Boolean((item.imagem_url || "").trim());

    card.innerHTML = `
      <div class="card-top ${hasPhoto ? "" : "is-id-badge"}">
        <span class="status-chip chip-${item.status_auditoria}">${statusLabel(item.status_auditoria)}</span>
        <span class="stock-chip ${estNum <= 0 ? "zero" : ""}">
          Est: ${fmtQty(estNum)} ${escapeHtml(item.unidade || "UN")}
        </span>
        ${
          hasPhoto
            ? `<img src="${escapeHtml(item.imagem_url)}" alt="${escapeHtml(item.nome)}" loading="lazy" />`
            : buildIdBadgeHtml(item)
        }
      </div>

      <div class="card-body">
        <h3 class="prod-name">${escapeHtml(item.nome)}</h3>

        ${
          hasPhoto
            ? `
              <div class="meta-codes">
                <button type="button" class="code-tag" data-copy="${escapeHtml(item.sku)}" title="Copiar SKU">
                  <b>SKU</b> ${escapeHtml(item.sku)}
                </button>
                ${
                  item.ean
                    ? `<button type="button" class="code-tag" data-copy="${escapeHtml(item.ean)}" title="Copiar EAN">
                         <b>EAN</b> ${escapeHtml(item.ean)}
                       </button>`
                    : `<span class="code-tag" style="opacity:.6;cursor:default;"><b>EAN</b> —</span>`
                }
                <button type="button" class="code-tag" data-copy="${escapeHtml(item.codprod_cplus || "")}" title="Copiar CODPROD Cplus4">
                  <b>C+</b> ${escapeHtml(item.codprod_cplus || "—")}
                </button>
                ${
                  (item._secundarios && item._secundarios.length > 0)
                    ? `<button type="button" class="code-tag sec-tag" data-show-sec="1" title="${escapeHtml(item._secundarios.map((s) => `${s[1]}: ${s[0]}`).join(" | "))}">
                         <b>+${item._secundarios.length}</b> cód. sec.
                       </button>`
                    : ""
                }
              </div>

              <div class="meta-grid">
                <div class="meta-item">
                  <span>Fornecedor</span>
                  <strong>${escapeHtml(item.fornecedor || "Não informado")}</strong>
                </div>
                <div class="meta-item">
                  <span>Fabricante / Marca</span>
                  <strong>${escapeHtml(item.fabricante || "Não informado")}</strong>
                </div>
              </div>
            `
            : ""
        }

        <div class="price-row">
          <span>Preço de Venda</span>
          <span class="price-val">${fmtBRL(item.preco_venda)}</span>
        </div>

        <div class="obs-row">
          <input
            type="text"
            class="obs-input"
            placeholder="Observação rápida (ex: prateleira, qtd física)..."
            value="${escapeHtml(item.observacao || "")}"
          />
          <button type="button" class="btn-obs-save" title="Salvar observação">Salvar</button>
        </div>

        <div class="decision-bar">
          <button type="button" class="btn-dec btn-ok ${item.status_auditoria === "TEM_ESTOQUE" ? "selected" : ""}" data-action="TEM_ESTOQUE">
            ✅ TEM ESTOQUE
          </button>
          <button type="button" class="btn-dec btn-inativar ${item.status_auditoria === "INATIVAR" ? "selected" : ""}" data-action="INATIVAR">
            🚫 INATIVAR
          </button>
        </div>

        <div class="decision-sub">
          <button type="button" class="btn-dec btn-revisar ${item.status_auditoria === "REVISAR" ? "selected" : ""}" data-action="REVISAR">
            ⚠️ Revisar
          </button>
          <button type="button" class="btn-dec btn-pendente ${item.status_auditoria === "PENDENTE" ? "selected" : ""}" data-action="PENDENTE">
            ↩️ Pendente
          </button>
        </div>
      </div>
    `;

    // Fallback automatico para o Cracha Visual caso a imagem falhe
    const imgEl = card.querySelector("img");
    if (imgEl) {
      imgEl.addEventListener("error", () => {
        const topEl = card.querySelector(".card-top");
        topEl.classList.add("is-id-badge");
        imgEl.outerHTML = buildIdBadgeHtml(item, "FOTO INDISPONÍVEL • IDENTIFICAÇÃO");
        topEl.querySelectorAll("[data-copy]").forEach((btn) => {
          btn.addEventListener("click", () => copyCode(btn.getAttribute("data-copy")));
        });
      });
      imgEl.addEventListener("click", () => {
        el.zoomImg.src = item.imagem_url;
        el.zoomCaption.textContent = `${item.sku} — ${item.nome}`;
        el.modalZoom.hidden = false;
      });
    }

    // Copiar SKU / EAN / CODPROD ao clicar
    card.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => copyCode(btn.getAttribute("data-copy")));
    });
    card.querySelectorAll("[data-show-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const secs = item._secundarios || [];
        if (secs.length === 0) return;
        const resumo = secs.map((s) => `${s[1]}: ${s[0]}`).join(" • ");
        navigator.clipboard?.writeText(secs[0][0]).catch(() => {});
        showToast(`Secundários (${secs[0][0]} copiado): ${resumo}`, 4200);
      });
    });

    // Salvar observacao
    const obsInput = card.querySelector(".obs-input");
    const obsBtn = card.querySelector(".btn-obs-save");
    const doSaveObs = () => saveItemUpdate(item, { observacao: obsInput.value.trim() }, card, false);
    obsBtn.addEventListener("click", doSaveObs);
    obsInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); doSaveObs(); }
    });

    // Botoes de decisao
    card.querySelectorAll("[data-action]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const novoStatus = btn.getAttribute("data-action");
        const obsVal = obsInput.value.trim();
        saveItemUpdate(item, { status_auditoria: novoStatus, observacao: obsVal }, card, isFocus);
      });
    });

    return card;
  }

  function renderFocusCard() {
    const item = filteredItems[focusIndex];
    if (!item) return;

    el.focusWrap.innerHTML = `
      <div class="focus-nav">
        <button class="btn-secondary" id="btnPrevFocus" ${focusIndex === 0 ? "disabled" : ""}>← Anterior</button>
        <strong>Item ${focusIndex + 1} de ${filteredItems.length}</strong>
        <button class="btn-secondary" id="btnNextFocus" ${focusIndex >= filteredItems.length - 1 ? "disabled" : ""}>Próximo →</button>
      </div>
    `;

    el.focusWrap.appendChild(createProductCard(item, true));

    const shortcuts = document.createElement("p");
    shortcuts.className = "focus-shortcuts";
    shortcuts.innerHTML = `Atalhos PC: <kbd>1</kbd> Tem Estoque &nbsp; <kbd>2</kbd> Inativar &nbsp; <kbd>3</kbd> Revisar &nbsp; <kbd>0</kbd> Pendente &nbsp; <kbd>←</kbd>/<kbd>→</kbd> Navegar`;
    el.focusWrap.appendChild(shortcuts);

    $("btnPrevFocus").addEventListener("click", () => {
      if (focusIndex > 0) { focusIndex--; renderFocusCard(); }
    });
    $("btnNextFocus").addEventListener("click", () => {
      if (focusIndex < filteredItems.length - 1) { focusIndex++; renderFocusCard(); }
    });
  }

  // ==========================================================================
  // GRAVACAO EM TEMPO REAL NO SUPABASE
  // ==========================================================================
  async function persistItemPatch(item, patch) {
    if (!sb) throw new Error("Supabase não conectado.");
    const { data, error } = await sb
      .from(tableName)
      .update(patch)
      .eq("id", item.id)
      .select("status_auditoria, observacao, auditado_em, atualizado_em")
      .single();

    if (error) throw error;

    item.status_auditoria = data.status_auditoria;
    item.observacao = data.observacao;
    item.auditado_em = data.auditado_em;
    item.atualizado_em = data.atualizado_em;
    updateStats();
    return data;
  }

  async function saveItemUpdate(item, patch, cardEl, advanceFocus) {
    if (!sb) return;
    const prevStatus = item.status_auditoria;
    const prevObs = item.observacao;

    const buttons = cardEl ? cardEl.querySelectorAll("button") : [];
    buttons.forEach((b) => { b.disabled = true; });

    try {
      await persistItemPatch(item, patch);

      if (patch.status_auditoria) {
        showToast(`${item.sku} → ${statusLabel(item.status_auditoria)}`);
      } else {
        showToast(`Observação salva (${item.sku})`);
      }

      if (filters.status !== "TODOS" && item.status_auditoria !== filters.status) {
        applyFiltersAndRender(true);
        return;
      }

      if (mode === "FOCUS" && advanceFocus) {
        if (focusIndex < filteredItems.length - 1) focusIndex++;
        renderFocusCard();
      } else if (cardEl) {
        const newCard = createProductCard(item, mode === "FOCUS");
        cardEl.replaceWith(newCard);
      }
    } catch (err) {
      console.error(err);
      item.status_auditoria = prevStatus;
      item.observacao = prevObs;
      buttons.forEach((b) => { b.disabled = false; });
      showToast(`ERRO ao salvar: ${err.message || "verifique a internet"}`, 4000);
    }
  }

  // ==========================================================================
  // MODO COLETOR DE DADOS (SCANNER CONTINUO 1D + LANTERNA + AUTO-CONFIRMACAO)
  // ==========================================================================
  function loadMissingFromStorage() {
    try {
      const saved = JSON.parse(localStorage.getItem(LS_MISSING_KEY) || "[]");
      if (Array.isArray(saved)) collectorMissing = saved;
    } catch (_) {
      collectorMissing = [];
    }
  }

  function saveMissingToStorage() {
    try {
      localStorage.setItem(LS_MISSING_KEY, JSON.stringify(collectorMissing.slice(0, 500)));
    } catch (_) {}
  }

  function updateCollectorUIStats() {
    el.cntHist.textContent = collectorHistory.length;
    el.cntMiss.textContent = collectorMissing.length;
    el.collectorSessionStats.textContent = `Sessão: ${collectorHistory.length} bipados • ${collectorMissing.length} não encontrados`;
    el.btnExportMissing.hidden = collectorMissing.length === 0;
    renderCollectorLogs();
  }

  function renderCollectorLogs() {
    el.tabHistOk.classList.toggle("active", collectorActiveTab === "HIST");
    el.tabHistMiss.classList.toggle("active", collectorActiveTab === "MISS");

    const list = collectorActiveTab === "HIST" ? collectorHistory : collectorMissing;
    if (list.length === 0) {
      el.collectorLogList.innerHTML = `<li style="justify-content:center;color:#94a3b8;">Nenhum registro ainda.</li>`;
      return;
    }

    if (collectorActiveTab === "HIST") {
      el.collectorLogList.innerHTML = list.slice(0, 20).map((entry) => `
        <li>
          <span class="log-code">${escapeHtml(entry.sku)}</span>
          <span class="log-name">${escapeHtml(entry.nome)}</span>
          <span class="res-badge ${entry.status === "TEM_ESTOQUE" ? "ok" : entry.status === "INATIVAR" ? "miss" : "conf"}">
            ${escapeHtml(statusLabel(entry.status))}
          </span>
          <span class="log-time">${escapeHtml(entry.time)}</span>
        </li>
      `).join("");
    } else {
      el.collectorLogList.innerHTML = list.slice(0, 50).map((entry) => `
        <li>
          <span class="log-code" style="color:#b91c1c;">${escapeHtml(entry.code)}</span>
          <span class="log-name">Não localizado nos 1.587 ativos</span>
          <span class="log-time">${escapeHtml(entry.time)}</span>
        </li>
      `).join("");
    }
  }

  function isValidGtinChecksum(code) {
    const d = String(code || "").replace(/\D/g, "");
    if (![8, 12, 13, 14].includes(d.length)) return true; // Code128/outros
    const digits = d.split("").map(Number);
    const check = digits.pop();
    let sum = 0;
    const rev = digits.reverse();
    for (let i = 0; i < rev.length; i++) {
      sum += rev[i] * (i % 2 === 0 ? 3 : 1);
    }
    const calc = (10 - (sum % 10)) % 10;
    return calc === check;
  }

  function flashScanFrame(kind = "ok") {
    const frame = document.querySelector(".scan-frame");
    if (!frame) return;
    frame.classList.remove("flash-ok", "flash-err");
    frame.classList.add(kind === "ok" ? "flash-ok" : "flash-err");
    setTimeout(() => frame.classList.remove("flash-ok", "flash-err"), 420);
  }

  function getQuaggaMeanError(result) {
    const codes = result?.codeResult?.decodedCodes || [];
    const errs = codes.map((c) => c.error).filter((e) => typeof e === "number" && !Number.isNaN(e));
    if (errs.length === 0) return 0.5;
    return errs.reduce((a, b) => a + b, 0) / errs.length;
  }

  async function refreshBackCamerasList() {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      const vids = devices.filter((d) => d.kind === "videoinput");
      const rears = vids.filter((d) => /back|rear|traseira|environment|wide|tele|ultra/i.test(d.label || ""));
      backCameras = rears.length > 0 ? rears : vids;
      // Prioriza a lente traseira principal (evita ultra-wide como primeira escolha se houver label)
      if (backCameras.length > 1) {
        const activeTrack = window.Quagga?.CameraAccess?.getActiveTrack?.();
        const activeId = activeTrack?.getSettings?.()?.deviceId;
        const foundIdx = backCameras.findIndex((c) => c.deviceId === activeId);
        if (foundIdx >= 0) currentLensIdx = foundIdx;
        el.btnSwitchLens.hidden = false;
      } else {
        el.btnSwitchLens.hidden = true;
      }
    } catch (_) {
      el.btnSwitchLens.hidden = true;
    }
  }

  function onQuaggaDetected(result) {
    if (cameraPaused || !cameraRunning) return;
    const raw = result?.codeResult?.code;
    if (!raw) return;

    const code = String(raw).trim();
    if (code.length < 6) return;

    // 1. Validar digito verificador EAN-13 / UPC-A / EAN-8 / ITF-14
    if (!isValidGtinChecksum(code)) return;

    // 2. Descartar leituras muito ruidosas
    const meanErr = getQuaggaMeanError(result);
    if (meanErr > 0.24) return;

    // 3. Consenso inteligente:
    //    - Se o codigo JA EXISTE nos 1.587 ativos e o erro e baixo: dispara na 1a ou 2a leitura (super rapido!)
    //    - Se NAO existe nos ativos: exige 3 leituras identicas em 1.4s (evita falso "nao encontrado" por reflexo)
    const now = Date.now();
    candidateBuffer = candidateBuffer.filter((c) => (now - c.t) < 1400);
    candidateBuffer.push({ code, t: now, err: meanErr });

    const hits = candidateBuffer.filter((c) => c.code === code).length;
    const knownItem = findItemByScannedCode(code);

    if (knownItem) {
      if (hits >= 2 || meanErr <= 0.14) {
        candidateBuffer = [];
        handleScannedCode(code, "CAMERA");
      }
    } else {
      if (hits >= 3 && meanErr <= 0.16) {
        candidateBuffer = [];
        handleScannedCode(code, "CAMERA");
      }
    }
  }

  async function openCollector() {
    unlockAudio();
    el.modalCollector.hidden = false;
    updateCollectorUIStats();
    await startCollectorCamera();
  }

  async function startCollectorCamera(preferredDeviceId = null) {
    if (typeof window.Quagga === "undefined") {
      el.cameraStatus.textContent = "Motor 1D carregando... aguarde 2s ou use 📸 Foto / campo manual.";
      return;
    }
    if (cameraRunning) {
      await stopCollectorCamera();
    }

    el.cameraStatus.textContent = "Abrindo câmera traseira (1D EAN)...";
    el.btnToggleCamera.textContent = "⏸ Pausar";
    cameraPaused = false;
    candidateBuffer = [];

    const constraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 }
    };
    if (preferredDeviceId) {
      constraints.deviceId = { exact: preferredDeviceId };
    } else {
      constraints.facingMode = "environment";
    }

    const config = {
      inputStream: {
        name: "Live",
        type: "LiveStream",
        target: document.getElementById("collectorReader"),
        constraints,
        area: {
          top: "18%",
          right: "6%",
          left: "6%",
          bottom: "18%"
        }
      },
      locator: {
        patchSize: "medium",
        halfSample: true
      },
      numOfWorkers: 0, // 0 = mais estavel no iOS Safari (evita crash de WebWorker no WebKit)
      frequency: 12,
      decoder: {
        readers: [
          "ean_reader",
          "upc_reader",
          "ean_8_reader",
          "code_128_reader",
          "i2of5_reader"
        ],
        multiple: false
      },
      locate: true
    };

    try {
      await new Promise((resolve, reject) => {
        window.Quagga.init(config, (err) => {
          if (err) reject(err);
          else resolve();
        });
      });

      // Garantir atributos obrigatorios do Safari iOS no elemento <video>
      const vid = document.querySelector("#collectorReader video");
      if (vid) {
        vid.setAttribute("playsinline", "true");
        vid.setAttribute("webkit-playsinline", "true");
        vid.setAttribute("muted", "true");
        vid.muted = true;
      }

      if (quaggaHandlerBound) {
        window.Quagga.offDetected(onQuaggaDetected);
      }
      window.Quagga.onDetected(onQuaggaDetected);
      quaggaHandlerBound = true;

      window.Quagga.start();
      cameraRunning = true;
      el.cameraStatus.textContent = "Pronto! Alinhe o EAN-13 na linha vermelha.";

      // Verificar suporte a lanterna e multiplas lentes no iPhone
      await refreshBackCamerasList();
      try {
        const track = window.Quagga.CameraAccess?.getActiveTrack?.();
        const caps = track?.getCapabilities?.();
        if (caps && caps.torch) {
          el.btnCollectorTorch.hidden = false;
        } else {
          el.btnCollectorTorch.hidden = true;
        }
      } catch (_) {
        el.btnCollectorTorch.hidden = true;
      }
    } catch (err) {
      console.error(err);
      cameraRunning = false;
      el.cameraStatus.textContent = "Câmera indisponível. Use 📸 Foto ou digite o código abaixo.";
      el.btnToggleCamera.textContent = "▶ Iniciar";
    }
  }

  async function stopCollectorCamera() {
    torchOn = false;
    el.btnCollectorTorch.classList.remove("on");
    el.btnCollectorTorch.hidden = true;
    candidateBuffer = [];
    if (typeof window.Quagga !== "undefined") {
      try {
        if (quaggaHandlerBound) {
          window.Quagga.offDetected(onQuaggaDetected);
          quaggaHandlerBound = false;
        }
        if (cameraRunning) {
          await window.Quagga.stop();
        }
      } catch (_) {}
    }
    const readerEl = document.getElementById("collectorReader");
    if (readerEl) readerEl.innerHTML = "";
    cameraRunning = false;
    cameraPaused = false;
  }

  async function closeCollector() {
    await stopCollectorCamera();
    el.modalCollector.hidden = true;
    applyFiltersAndRender(true);
  }

  async function switchBackLens() {
    if (backCameras.length < 2) return;
    currentLensIdx = (currentLensIdx + 1) % backCameras.length;
    const nextCam = backCameras[currentLensIdx];
    showToast(`Trocando lente (${currentLensIdx + 1}/${backCameras.length})...`, 1600);
    await startCollectorCamera(nextCam.deviceId);
  }

  async function toggleTorch() {
    if (!cameraRunning || typeof window.Quagga === "undefined") return;
    try {
      const track = window.Quagga.CameraAccess?.getActiveTrack?.();
      if (track && track.applyConstraints) {
        torchOn = !torchOn;
        await track.applyConstraints({ advanced: [{ torch: torchOn }] });
        el.btnCollectorTorch.classList.toggle("on", torchOn);
        showToast(torchOn ? "Lanterna ligada" : "Lanterna desligada", 1400);
      }
    } catch (_) {
      torchOn = false;
      showToast("Lanterna não liberada pelo Safari neste aparelho.");
    }
  }

  async function toggleCameraPause() {
    if (!cameraRunning) {
      await startCollectorCamera();
      return;
    }
    const vid = document.querySelector("#collectorReader video");
    if (!cameraPaused) {
      cameraPaused = true;
      try { vid?.pause(); } catch (_) {}
      el.btnToggleCamera.textContent = "▶ Retomar";
      el.cameraStatus.textContent = "Câmera pausada.";
    } else {
      cameraPaused = false;
      candidateBuffer = [];
      try { await vid?.play(); } catch (_) {}
      el.btnToggleCamera.textContent = "⏸ Pausar";
      el.cameraStatus.textContent = "Pronto! Alinhe o EAN-13 na linha vermelha.";
    }
  }

  // Fallback infalivel para iPhone: ler codigo de barras via foto nativa em alta resolucao
  function handlePhotoBarcodeUpload(file) {
    if (!file || typeof window.Quagga === "undefined") return;
    unlockAudio();
    el.cameraStatus.textContent = "Analisando foto do código de barras...";
    const imgUrl = URL.createObjectURL(file);

    const tryDecode = (patchSize) => new Promise((resolve) => {
      window.Quagga.decodeSingle({
        src: imgUrl,
        numOfWorkers: 0,
        inputStream: { size: 1280 },
        locator: { patchSize, halfSample: false },
        decoder: {
          readers: ["ean_reader", "upc_reader", "ean_8_reader", "code_128_reader", "i2of5_reader"]
        },
        locate: true
      }, (res) => resolve(res?.codeResult?.code || null));
    });

    (async () => {
      try {
        let code = await tryDecode("medium");
        if (!code) code = await tryDecode("large");
        if (!code) code = await tryDecode("small");
        URL.revokeObjectURL(imgUrl);

        if (code && isValidGtinChecksum(code)) {
          el.cameraStatus.textContent = `Foto lida: ${code}`;
          handleScannedCode(code, "PHOTO");
        } else {
          playBeep("err");
          el.cameraStatus.textContent = "Não consegui ler a foto. Tente mais perto e bem iluminado.";
          showToast("Código não reconhecido na foto — tente aproximar com boa luz.", 3200);
        }
      } catch (e) {
        URL.revokeObjectURL(imgUrl);
        showToast("Erro ao processar foto.", 2800);
      }
    })();
  }

  async function handleScannedCode(rawCode, source = "CAMERA") {
    const code = String(rawCode || "").trim();
    if (!code) return;

    // Trava anti-duplicidade para o mesmo codigo (3.5s) quando vem da camera continua
    const now = Date.now();
    if (source === "CAMERA" && code === lastScanCode && (now - lastScanAt) < 3500) {
      return;
    }
    lastScanCode = code;
    lastScanAt = now;

    const matchObj = lookupScannedMatch(code);
    const item = matchObj ? matchObj.item : null;
    const matchedVia = matchObj ? matchObj.via : null;

    if (!item) {
      playBeep("err");
      flashScanFrame("err");
      collectorMissing.unshift({ code, time: nowTimeStr(), date: todayStamp() });
      saveMissingToStorage();
      updateCollectorUIStats();

      el.collectorResult.hidden = false;
      el.collectorResult.className = "collector-result res-miss";
      el.collectorResult.innerHTML = `
        <div class="res-head">
          <span class="res-badge miss">NÃO ENCONTRADO NOS 1.587 ATIVOS</span>
          <span class="log-code">${escapeHtml(code)}</span>
        </div>
        <p style="font-size:12.5px;color:#7f1d1d;margin-bottom:8px;">
          Este código não bateu com nenhum EAN/SKU ativo. Pode ser um item já inativo no ERP ou com código de barras diferente no cadastro.
          Ele foi salvo na aba <strong>Não encontrados</strong>.
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn-secondary btn-xs" id="btnCopyMissCode">Copiar código</button>
          <button type="button" class="btn-secondary btn-xs" id="btnSearchMissMain">Buscar na lista principal</button>
        </div>
      `;
      $("btnCopyMissCode").addEventListener("click", () => copyCode(code));
      $("btnSearchMissMain").addEventListener("click", async () => {
        await closeCollector();
        el.searchInput.value = code;
        filters.search = code;
        el.btnClearSearch.hidden = false;
        filters.status = "TODOS";
        syncStatusPillsUI();
        applyFiltersAndRender();
      });
      return;
    }

    const autoMode = el.chkAutoConfirm.checked;
    const prevStatus = item.status_auditoria;

    if (autoMode) {
      playBeep("ok");
      flashScanFrame("ok");
      try {
        await persistItemPatch(item, { status_auditoria: "TEM_ESTOQUE" });
        collectorHistory.unshift({
          sku: item.sku,
          nome: item.nome,
          status: "TEM_ESTOQUE",
          time: nowTimeStr()
        });
        updateCollectorUIStats();
        renderCollectorProductCard(item, "AUTO_OK", prevStatus, matchedVia);
      } catch (err) {
        playBeep("err");
        showToast(`Erro ao gravar ${item.sku}: ${err.message}`, 4000);
      }
    } else {
      playBeep("warn");
      flashScanFrame("ok");
      if (cameraRunning && !cameraPaused) {
        cameraPaused = true;
        try { document.querySelector("#collectorReader video")?.pause(); } catch (_) {}
        el.btnToggleCamera.textContent = "▶ Retomar";
        el.cameraStatus.textContent = "Pausado — confirme o produto abaixo.";
      }
      renderCollectorProductCard(item, "CONFERENCIA", prevStatus, matchedVia);
    }
  }

  function renderCollectorProductCard(item, modeType, prevStatus, matchedVia = null) {
    const hasPhoto = Boolean((item.imagem_url || "").trim());
    const isAuto = modeType === "AUTO_OK";

    el.collectorResult.hidden = false;
    el.collectorResult.className = `collector-result ${isAuto ? "res-ok" : "res-conf"}`;

    el.collectorResult.innerHTML = `
      <div class="res-head">
        <span class="res-badge ${isAuto ? "ok" : "conf"}">
          ${isAuto ? "✅ GRAVADO: TEM ESTOQUE" : "🔍 CONFERIR PRODUTO BIPADO"}
        </span>
        <span class="log-code">Est. ERP: ${fmtQty(item.estoque_cplus)} ${escapeHtml(item.unidade || "UN")}</span>
      </div>
      ${
        matchedVia
          ? `<div class="sec-match-banner">
               <span>🔗 Localizado via ${escapeHtml(matchedVia.label)}: <code>${escapeHtml(matchedVia.code)}</code></span>
             </div>`
          : ""
      }

      <div class="res-prod-flex">
        ${
          hasPhoto
            ? `<img class="res-thumb" src="${escapeHtml(item.imagem_url)}" alt="${escapeHtml(item.nome)}" />`
            : `<div class="res-thumb-badge">SEM FOTO<br/>${escapeHtml(item.sku)}</div>`
        }
        <div class="res-info">
          <h4>${escapeHtml(item.nome)}</h4>
          <p><strong>SKU:</strong> ${escapeHtml(item.sku)} &nbsp;•&nbsp; <strong>EAN:</strong> ${escapeHtml(item.ean || "—")}</p>
          <p><strong>Marca:</strong> ${escapeHtml(item.fabricante || "—")} &nbsp;•&nbsp; <strong>Forn:</strong> ${escapeHtml(item.fornecedor || "—")}</p>
          <p><strong>Preço:</strong> ${fmtBRL(item.preco_venda)} &nbsp;•&nbsp; <strong>Status atual:</strong> ${escapeHtml(statusLabel(item.status_auditoria))}</p>
        </div>
      </div>

      <div class="obs-row">
        <input type="text" class="obs-input" id="colObsInput" placeholder="Anotar qtd física / observação..." value="${escapeHtml(item.observacao || "")}" />
        <button type="button" class="btn-obs-save" id="btnColObsSave">Salvar</button>
      </div>

      <div class="res-actions">
        <button type="button" class="btn-dec btn-ok" data-col-act="TEM_ESTOQUE">✅ Estoque</button>
        <button type="button" class="btn-dec btn-revisar" data-col-act="REVISAR">⚠️ Revisar</button>
        <button type="button" class="btn-dec btn-inativar" data-col-act="INATIVAR">🚫 Inativar</button>
      </div>
      ${
        isAuto && prevStatus !== "TEM_ESTOQUE"
          ? `<div style="margin-top:8px;text-align:right;">
               <button type="button" class="btn-secondary btn-xs" id="btnUndoLastScan">↩️ Desfazer (voltar p/ ${escapeHtml(statusLabel(prevStatus))})</button>
             </div>`
          : ""
      }
    `;

    const obsInput = $("colObsInput");
    $("btnColObsSave").addEventListener("click", async () => {
      try {
        await persistItemPatch(item, { observacao: obsInput.value.trim() });
        showToast(`Observação salva (${item.sku})`);
      } catch (e) {
        showToast(`Erro: ${e.message}`, 3500);
      }
    });

    el.collectorResult.querySelectorAll("[data-col-act]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const st = btn.getAttribute("data-col-act");
        try {
          await persistItemPatch(item, { status_auditoria: st, observacao: obsInput.value.trim() });
          playBeep("ok");
          collectorHistory.unshift({ sku: item.sku, nome: item.nome, status: st, time: nowTimeStr() });
          updateCollectorUIStats();
          showToast(`${item.sku} → ${statusLabel(st)}`);
          if (cameraRunning && cameraPaused) {
            cameraPaused = false;
            candidateBuffer = [];
            try { await document.querySelector("#collectorReader video")?.play(); } catch (_) {}
            el.btnToggleCamera.textContent = "⏸ Pausar";
            el.cameraStatus.textContent = "Pronto! Alinhe o próximo EAN-13.";
          }
          renderCollectorProductCard(item, st === "TEM_ESTOQUE" ? "AUTO_OK" : "CONFERENCIA", st);
        } catch (e) {
          playBeep("err");
          showToast(`Erro ao salvar: ${e.message}`, 3500);
        }
      });
    });

    const undoBtn = $("btnUndoLastScan");
    if (undoBtn) {
      undoBtn.addEventListener("click", async () => {
        try {
          await persistItemPatch(item, { status_auditoria: prevStatus });
          showToast(`Desfeito: ${item.sku} voltou para ${statusLabel(prevStatus)}`);
          renderCollectorProductCard(item, "CONFERENCIA", prevStatus);
        } catch (e) {
          showToast(`Erro ao desfazer: ${e.message}`, 3500);
        }
      });
    }
  }

  function exportMissingCsv() {
    if (collectorMissing.length === 0) return;
    const lines = ['"Codigo_Bipado";"Data";"Hora";"Observacao"'];
    for (const m of collectorMissing) {
      lines.push([m.code, m.date || todayStamp(), m.time || "", "Bipado no estoque fisico mas nao consta nos 1.587 ativos"].map(csvEsc).join(";"));
    }
    downloadFile(`bipados_nao_encontrados_${todayStamp()}.csv`, "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
    showToast(`Exportado (${collectorMissing.length} códigos não encontrados).`);
  }

  // ==========================================================================
  // EXPORTACAO ETAPA 7 (SQL CPLUS4 + CSV BLING + RELATORIOS)
  // ==========================================================================
  function openExportModal() {
    const counts = { PENDENTE: 0, TEM_ESTOQUE: 0, INATIVAR: 0, REVISAR: 0 };
    for (const it of allItems) counts[it.status_auditoria] = (counts[it.status_auditoria] || 0) + 1;

    el.exportSummary.innerHTML = `
      <div class="exp-kpi"><span>Tem Estoque</span><strong style="color:#15803d">${counts.TEM_ESTOQUE}</strong></div>
      <div class="exp-kpi"><span>Inativar</span><strong style="color:#b91c1c">${counts.INATIVAR}</strong></div>
      <div class="exp-kpi"><span>Revisar</span><strong style="color:#b45309">${counts.REVISAR}</strong></div>
      <div class="exp-kpi"><span>Pendentes</span><strong style="color:#475569">${counts.PENDENTE}</strong></div>
    `;
    el.modalExport.hidden = false;
  }

  function exportSqlCplus4() {
    const list = allItems.filter((it) => it.status_auditoria === "INATIVAR" && it.codprod_cplus);
    if (list.length === 0) {
      showToast("Nenhum item marcado como INATIVAR ainda.");
      return;
    }
    const stamp = todayStamp();
    const codes = list.map((it) => `'${String(it.codprod_cplus).replace(/'/g, "''")}'`);
    const chunks = [];
    for (let i = 0; i < codes.length; i += 200) chunks.push(codes.slice(i, i + 200));

    let sql = `-- ============================================================================\n`;
    sql += `-- LOTE DE INATIVACAO SINCRONIZADA — CPLUS4 (FIREBIRD / DBEAVER)\n`;
    sql += `-- Gerado em: ${new Date().toLocaleString("pt-BR")}\n`;
    sql += `-- Total de produtos marcados como INATIVAR: ${list.length}\n`;
    sql += `-- REGRA DE SEGURANCA: FACA BACKUP (.fbk) ANTES DE EXECUTAR O UPDATE!\n`;
    sql += `-- ============================================================================\n\n`;

    sql += `-- PASSO 1 (SOMENTE LEITURA): Confira os itens que serao inativados\n`;
    sql += `SELECT CODPROD, CODIGOINTERNO, CODIGOBARRAS, DESCRICAO, FLAGINATIVO\nFROM PRODUTO\nWHERE CODPROD IN (\n  ${codes.join(", ")}\n);\n\n`;

    sql += `-- PASSO 2 (EXECUCAO): Descomente os blocos abaixo apos conferir o SELECT acima\n`;
    chunks.forEach((ch, idx) => {
      sql += `\n-- Lote ${idx + 1} (${ch.length} itens)\n`;
      sql += `/*\nUPDATE PRODUTO\nSET FLAGINATIVO = 'Y'\nWHERE CODPROD IN (\n  ${ch.join(", ")}\n);\n*/\n`;
    });
    sql += `\n-- COMMIT;\n`;

    downloadFile(`inativar_cplus4_${stamp}.sql`, sql, "application/sql;charset=utf-8");
    showToast(`SQL Cplus4 gerado (${list.length} itens).`);
  }

  function csvEsc(val) {
    return `"${String(val ?? "").replace(/"/g, '""')}"`;
  }

  function exportCsvBling() {
    const list = allItems.filter((it) => it.status_auditoria === "INATIVAR");
    if (list.length === 0) {
      showToast("Nenhum item marcado como INATIVAR ainda.");
      return;
    }
    const header = ["ID", "Código", "GTIN/EAN", "Descrição", "Situação", "Estoque", "CODPROD_Cplus4", "Fornecedor", "Observação"];
    const lines = [header.map(csvEsc).join(";")];
    for (const it of list) {
      lines.push([
        it.id_bling, it.sku, it.ean || "", it.nome, "Inativo", "0,000",
        it.codprod_cplus || "", it.fornecedor || "", it.observacao || ""
      ].map(csvEsc).join(";"));
    }
    downloadFile(`inativar_bling_${todayStamp()}.csv`, "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
    showToast(`CSV Bling gerado (${list.length} itens).`);
  }

  function exportItemsCsv(list, filenamePrefix) {
    if (list.length === 0) {
      showToast("Nenhum item nesta categoria para exportar.");
      return;
    }
    const header = [
      "CODPROD_Cplus4", "ID_Bling", "SKU", "EAN", "Nome", "Fornecedor", "Fabricante",
      "Unidade", "Estoque_Cplus4", "Preco_Venda", "Status_Auditoria", "Observacao", "Auditado_Em", "Imagem_URL"
    ];
    const lines = [header.map(csvEsc).join(";")];
    for (const it of list) {
      lines.push([
        it.codprod_cplus || "", it.id_bling, it.sku, it.ean || "", it.nome,
        it.fornecedor || "", it.fabricante || "", it.unidade || "",
        String(it.estoque_cplus ?? 0).replace(".", ","),
        String(it.preco_venda ?? 0).replace(".", ","),
        it.status_auditoria, it.observacao || "",
        it.auditado_em ? new Date(it.auditado_em).toLocaleString("pt-BR") : "",
        it.imagem_url || ""
      ].map(csvEsc).join(";"));
    }
    downloadFile(`${filenamePrefix}_${todayStamp()}.csv`, "\uFEFF" + lines.join("\r\n"), "text/csv;charset=utf-8");
    showToast(`Relatório exportado (${list.length} itens).`);
  }

  // ==========================================================================
  // EVENTOS E ATALHOS
  // ==========================================================================
  function syncStatusPillsUI() {
    document.querySelectorAll(".stat-pill").forEach((pill) => {
      pill.classList.toggle("active", pill.getAttribute("data-status") === filters.status);
    });
  }

  function bindEvents() {
    document.querySelectorAll(".stat-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        filters.status = pill.getAttribute("data-status");
        syncStatusPillsUI();
        applyFiltersAndRender();
      });
    });

    let searchTimer = null;
    el.searchInput.addEventListener("input", () => {
      const val = el.searchInput.value;
      el.btnClearSearch.hidden = !val;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        filters.search = val;
        applyFiltersAndRender();
      }, 140);
    });

    el.btnClearSearch.addEventListener("click", () => {
      el.searchInput.value = "";
      el.btnClearSearch.hidden = true;
      filters.search = "";
      applyFiltersAndRender();
      el.searchInput.focus();
    });

    el.btnToggleFilters.addEventListener("click", () => {
      const open = el.filtersPanel.classList.toggle("open");
      el.btnToggleFilters.setAttribute("aria-expanded", String(open));
    });

    const bindSelect = (selectEl, key) => {
      selectEl.addEventListener("change", () => {
        filters[key] = selectEl.value;
        applyFiltersAndRender();
      });
    };
    bindSelect(el.filterFornecedor, "fornecedor");
    bindSelect(el.filterFabricante, "fabricante");
    bindSelect(el.filterFoto, "foto");
    bindSelect(el.filterEstoque, "estoque");
    bindSelect(el.sortBy, "sortBy");

    el.btnResetFilters.addEventListener("click", () => {
      filters = { status: "TODOS", search: "", fornecedor: "", fabricante: "", foto: "", estoque: "", sortBy: "FORN_NOME" };
      el.searchInput.value = "";
      el.btnClearSearch.hidden = true;
      el.filterFornecedor.value = "";
      el.filterFabricante.value = "";
      el.filterFoto.value = "";
      el.filterEstoque.value = "";
      el.sortBy.value = "FORN_NOME";
      syncStatusPillsUI();
      applyFiltersAndRender();
    });

    el.btnLoadMore.addEventListener("click", renderNextBatch);

    el.btnModeToggle.addEventListener("click", () => {
      mode = mode === "GRID" ? "FOCUS" : "GRID";
      el.btnModeToggle.classList.toggle("active-mode", mode === "FOCUS");
      el.modeIcon.textContent = mode === "FOCUS" ? "🗂️" : "🎯";
      el.modeLabel.textContent = mode === "FOCUS" ? "Grade" : "Foco";
      renderCurrentView();
    });

    el.btnRefresh.addEventListener("click", loadAllProducts);

    // Coletor de Dados
    el.btnOpenCollector.addEventListener("click", openCollector);
    el.btnScanner.addEventListener("click", openCollector);
    el.btnCloseCollector.addEventListener("click", closeCollector);
    el.btnToggleCamera.addEventListener("click", toggleCameraPause);
    el.btnSwitchLens.addEventListener("click", switchBackLens);
    el.inputPhotoBarcode.addEventListener("change", (e) => {
      const f = e.target.files?.[0];
      if (f) handlePhotoBarcodeUpload(f);
      e.target.value = "";
    });
    el.btnCollectorTorch.addEventListener("click", toggleTorch);
    el.btnCollectorSound.addEventListener("click", () => {
      soundEnabled = !soundEnabled;
      el.btnCollectorSound.textContent = soundEnabled ? "🔊" : "🔇";
      showToast(soundEnabled ? "Som de bipe ativado" : "Som de bipe desativado", 1400);
    });
    el.chkAutoConfirm.addEventListener("change", () => {
      el.autoConfirmDesc.textContent = el.chkAutoConfirm.checked
        ? "Ao bipar na prateleira, marca ✅ TEM ESTOQUE na hora e já libera o próximo item."
        : "Ao bipar, pausa a câmera e mostra o produto para você conferir e escolher o status.";
    });
    el.manualScanForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = el.manualScanInput.value.trim();
      if (!val) return;
      el.manualScanInput.value = "";
      handleScannedCode(val, "MANUAL");
      el.manualScanInput.focus();
    });
    el.tabHistOk.addEventListener("click", () => { collectorActiveTab = "HIST"; renderCollectorLogs(); });
    el.tabHistMiss.addEventListener("click", () => { collectorActiveTab = "MISS"; renderCollectorLogs(); });
    el.btnExportMissing.addEventListener("click", exportMissingCsv);

    // Zoom
    el.btnCloseZoom.addEventListener("click", () => { el.modalZoom.hidden = true; });
    el.modalZoom.addEventListener("click", (e) => { if (e.target === el.modalZoom) el.modalZoom.hidden = true; });

    // Config
    el.btnOpenConfig.addEventListener("click", () => { el.modalConfig.hidden = false; });
    el.btnCloseConfig.addEventListener("click", () => { el.modalConfig.hidden = true; });
    el.configForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const cfg = {
        url: el.cfgUrl.value.trim(),
        key: el.cfgKey.value.trim(),
        table: el.cfgTable.value.trim() || "auditoria_catalogo"
      };
      if (cfg.key.toLowerCase().includes("service_role")) {
        showToast("BLOQUEADO: nunca use a chave service_role no frontend!", 5000);
        return;
      }
      localStorage.setItem(LS_KEY, JSON.stringify(cfg));
      el.modalConfig.hidden = true;
      if (initSupabase()) loadAllProducts();
    });
    el.btnClearLocalCfg.addEventListener("click", () => {
      localStorage.removeItem(LS_KEY);
      showToast("Configuração local apagada.");
      initSupabase();
    });

    // Export
    el.btnOpenExport.addEventListener("click", openExportModal);
    el.btnCloseExport.addEventListener("click", () => { el.modalExport.hidden = true; });
    el.modalExport.addEventListener("click", (e) => { if (e.target === el.modalExport) el.modalExport.hidden = true; });
    el.btnExportSqlCplus.addEventListener("click", exportSqlCplus4);
    el.btnExportCsvBling.addEventListener("click", exportCsvBling);
    el.btnExportAllCsv.addEventListener("click", () => exportItemsCsv(allItems, "auditoria_completa"));
    el.btnExportRevisarCsv.addEventListener("click", () => {
      exportItemsCsv(allItems.filter((i) => i.status_auditoria === "REVISAR"), "auditoria_revisar");
    });

    // Atalhos de teclado
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        el.modalZoom.hidden = true;
        el.modalExport.hidden = true;
        if (!el.modalCollector.hidden) closeCollector();
        return;
      }
      if (!el.modalCollector.hidden) return;
      if (mode !== "FOCUS" || filteredItems.length === 0) return;
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      const item = filteredItems[focusIndex];
      const cardEl = el.focusWrap.querySelector(".product-card");
      if (!item || !cardEl) return;

      if (e.key === "ArrowRight") {
        if (focusIndex < filteredItems.length - 1) { focusIndex++; renderFocusCard(); }
      } else if (e.key === "ArrowLeft") {
        if (focusIndex > 0) { focusIndex--; renderFocusCard(); }
      } else if (e.key === "1") {
        saveItemUpdate(item, { status_auditoria: "TEM_ESTOQUE" }, cardEl, true);
      } else if (e.key === "2") {
        saveItemUpdate(item, { status_auditoria: "INATIVAR" }, cardEl, true);
      } else if (e.key === "3") {
        saveItemUpdate(item, { status_auditoria: "REVISAR" }, cardEl, true);
      } else if (e.key === "0") {
        saveItemUpdate(item, { status_auditoria: "PENDENTE" }, cardEl, true);
      }
    });
  }

  // ==========================================================================
  // BOOT
  // ==========================================================================
  document.addEventListener("DOMContentLoaded", () => {
    loadMissingFromStorage();
    bindEvents();
    if (initSupabase()) {
      loadAllProducts();
    }
  });
})();
