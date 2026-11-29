/**
 * Fotos das palavras (no lugar dos emojis).
 *
 * - Uma foto por palavra em inglês (vale para todos os temas, jogos, missões, quizzes, fichas e telão).
 * - O professor busca fotos gratuitas (Wikipédia, Openverse e Wikimedia Commons) ou envia uma foto do computador.
 *   A criança nunca vê a busca: só a foto escolhida.
 * - A foto fica guardada na aba Imagens, como texto (data URI, cerca de 20 KB). Assim ela abre em qualquer
 *   Chromebook, sem depender de outros sites nem de compartilhar arquivos do Drive.
 * - Cada foto tem um id novo quando é trocada; o navegador guarda as fotos pelo id.
 * - Palavra sem foto: os jogos mostram a palavra em português.
 */

const IMG_MAX_CHARS = 45000;
const IMG_CACHE_S = 21600;

function abaImagens_() { return abaMissoes_('Imagens'); }

function chaveImagem_(en) { return String(en || '').toLowerCase().trim(); }

/** { palavra em inglês (minúscula): id da foto } */
function indiceImagens_() {
  const cache = CacheService.getScriptCache();
  const c = cache.get('img-indice');
  if (c) return JSON.parse(c);
  const aba = abaImagens_();
  const n = aba.getLastRow() - 1;
  const ind = {};
  if (n > 0) aba.getRange(2, 1, n, 2).getValues().forEach(function (r) { if (r[0] && r[1]) ind[chaveImagem_(r[1])] = String(r[0]); });
  try { cache.put('img-indice', JSON.stringify(ind), IMG_CACHE_S); } catch (e) { /* índice grande demais para o cache */ }
  return ind;
}

/** Extra das telas iniciais: se der erro, o app abre sem fotos (mostra o português). */
function indiceSeguro_() {
  try { return indiceImagens_(); } catch (e) { return {}; }
}

function idDaFoto_(indice, p) { return (p && indice[chaveImagem_(p.en)]) || ''; }

/** As fotos pedidas, por id (aluno ou professor). */
function imagensPorId(ids) {
  if (!usuarioAtual_()) throw new Error('Entre com a sua conta da escola.');
  ids = (ids || []).map(String).filter(function (id) { return /^I[0-9a-f]{6,32}$/.test(id); }).slice(0, 60);
  if (!ids.length) return {};
  const cache = CacheService.getScriptCache();
  const doCache = cache.getAll(ids.map(function (id) { return 'img:' + id; }));
  const res = {}, faltam = [];
  ids.forEach(function (id) { const v = doCache['img:' + id]; if (v) res[id] = v; else faltam.push(id); });
  if (!faltam.length) return res;

  const aba = abaImagens_();
  const n = aba.getLastRow() - 1;
  if (n < 1) return res;
  const colunaIds = aba.getRange(2, 1, n, 1).getValues().map(function (r) { return String(r[0]); });
  const novos = {};
  const guardar = function (id, dados) { if (dados) { res[id] = dados; novos['img:' + id] = dados; } };
  if (faltam.length <= 8) {
    faltam.forEach(function (id) {
      const i = colunaIds.indexOf(id);
      if (i !== -1) guardar(id, String(aba.getRange(i + 2, 3).getValue()));
    });
  } else {
    const dados = aba.getRange(2, 3, n, 1).getValues();
    faltam.forEach(function (id) {
      const i = colunaIds.indexOf(id);
      if (i !== -1) guardar(id, String(dados[i][0]));
    });
  }
  try { cache.putAll(novos, IMG_CACHE_S); } catch (e) { /* cache cheio: tudo bem, lê da planilha da próxima vez */ }
  return res;
}

// ============================================================
// Professor: buscar, salvar e remover
// ============================================================

function textoSemHtml_(s) {
  return String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}

/** Endereços da busca: Wikipédia (foto principal dos artigos), Openverse (com filtro de conteúdo adulto) e Wikimedia Commons. */
function urlsBuscaImagens_(termo, lingua, contexto) {
  const q = function (o) { return Object.keys(o).map(function (k) { return k + '=' + encodeURIComponent(o[k]); }).join('&'); };
  const comCtx = contexto && termo.toLowerCase().indexOf(contexto) === -1 ? termo + ' ' + contexto : termo;
  const wiki = function (t) {
    return 'https://' + (lingua === 'pt' ? 'pt' : 'en') + '.wikipedia.org/w/api.php?' + q({
      action: 'query', format: 'json', generator: 'search', gsrnamespace: 0, gsrlimit: 6, gsrsearch: t,
      prop: 'pageimages|info', piprop: 'thumbnail', pithumbsize: 250, pilicense: 'free', inprop: 'url',
    });
  };
  const urls = [{ tipo: 'wiki', url: wiki(termo) }];
  if (comCtx !== termo) urls.push({ tipo: 'wiki', url: wiki(comCtx) });
  if (lingua !== 'pt') urls.push({ tipo: 'openverse', url: 'https://api.openverse.org/v1/images/?' + q({ q: comCtx, mature: 'false', page_size: 16 }) });
  urls.push({ tipo: 'commons', url: 'https://commons.wikimedia.org/w/api.php?' + q({
    action: 'query', format: 'json', generator: 'search', gsrnamespace: 6, gsrlimit: 16,
    gsrsearch: comCtx + ' filetype:bitmap', prop: 'imageinfo', iiprop: 'url|mime|extmetadata',
    iiurlwidth: 250, iiextmetadatafilter: 'Artist|LicenseShortName',
  }) });
  return urls;
}

function paginasOrdenadas_(json) {
  const pages = ((json || {}).query || {}).pages || {};
  return Object.keys(pages).map(function (k) { return pages[k]; }).sort(function (a, b) { return (a.index || 0) - (b.index || 0); });
}

/**
 * Busca fotos gratuitas. Normalmente a busca roda no navegador do professor;
 * esta é a reserva, se o navegador não conseguir.
 */
function profBuscarImagens(termo, lingua, contexto) {
  exigirProfessor_();
  termo = String(termo || '').trim().slice(0, 60);
  contexto = String(contexto || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 20);
  if (!termo) throw new Error('Escreva o que buscar.');
  const urls = urlsBuscaImagens_(termo, lingua, contexto);
  const opc = { muteHttpExceptions: true, headers: { 'Api-User-Agent': 'EnglishKidsApp/1.0 (escola publica; Google Apps Script)' } };
  const resp = UrlFetchApp.fetchAll(urls.map(function (u) { return Object.assign({ url: u.url }, opc); }));
  const lista = [];
  let algum = false;
  resp.forEach(function (r, k) {
    let j = null;
    try { j = r.getResponseCode() === 200 ? JSON.parse(r.getContentText()) : null; } catch (e) { j = null; }
    if (!j) return;
    algum = true;
    if (urls[k].tipo === 'wiki') {
      paginasOrdenadas_(j).forEach(function (p) {
        if (p.thumbnail && p.thumbnail.source) lista.push({ thumb: String(p.thumbnail.source), pagina: String(p.fullurl || ''), autor: 'Wikipédia: ' + String(p.title || ''), licenca: 'livre', origem: 'Wikipédia' });
      });
    } else if (urls[k].tipo === 'openverse') {
      (j.results || []).forEach(function (x) {
        if (x.thumbnail) lista.push({ thumb: String(x.thumbnail), pagina: String(x.foreign_landing_url || ''), autor: textoSemHtml_(x.creator).slice(0, 80),
          licenca: ('CC ' + String(x.license || '').toUpperCase() + ' ' + String(x.license_version || '')).trim(), origem: 'Openverse' });
      });
    } else {
      paginasOrdenadas_(j).forEach(function (p) {
        const ii = (p.imageinfo || [])[0];
        if (!ii || !ii.thumburl || !/^image\/(jpeg|png|webp)$/.test(String(ii.mime))) return;
        const meta = ii.extmetadata || {};
        lista.push({
          thumb: String(ii.thumburl), pagina: String(ii.descriptionurl || ''),
          autor: textoSemHtml_(meta.Artist && meta.Artist.value).slice(0, 80),
          licenca: meta.LicenseShortName ? textoSemHtml_(meta.LicenseShortName.value).slice(0, 40) : '', origem: 'Commons',
        });
      });
    }
  });
  if (!algum) throw new Error('A busca de fotos não respondeu agora. Tente de novo em instantes.');
  const vistas = {};
  return lista.filter(function (x) { if (vistas[x.thumb]) return false; vistas[x.thumb] = true; return true; }).slice(0, 40);
}

/** Reserva: baixa uma miniatura do Wikimedia (quando o navegador não conseguiu reduzir a foto) e devolve como data URI (diminui se ficar grande). */
function baixarImagem_(url) {
  let tentativa = url;
  for (let i = 0; i < 2; i++) {
    const r = UrlFetchApp.fetch(tentativa, { muteHttpExceptions: true, headers: { 'Api-User-Agent': 'EnglishKidsApp/1.0 (escola publica; Google Apps Script)' } });
    if (r.getResponseCode() === 200) {
      const blob = r.getBlob();
      const tipo = String(blob.getContentType() || '');
      if (!/^image\/(jpeg|png|webp)$/.test(tipo)) throw new Error('Esse arquivo não é uma foto. Escolha outra.');
      const dados = 'data:' + tipo + ';base64,' + Utilities.base64Encode(blob.getBytes());
      if (dados.length <= IMG_MAX_CHARS) return dados;
    }
    const menor = tentativa.replace(/\/\d+px-/, '/120px-');
    if (menor === tentativa) break;
    tentativa = menor;
  }
  throw new Error('Não consegui usar essa foto (grande demais ou indisponível). Escolha outra.');
}

/**
 * Salva a foto de uma palavra. origem = { dados: data URI } (foto enviada, já reduzida no navegador)
 * ou { url, pagina, autor, licenca } (foto da busca).
 */
function profSalvarImagem(en, origem) {
  exigirProfessor_();
  const chave = chaveImagem_(en);
  if (!chave || chave.length > 40) throw new Error('Palavra inválida.');
  origem = origem || {};
  let dados, fonte, credito;
  if (origem.url && !origem.dados) {
    if (!/^https:\/\/(upload\.wikimedia\.org|api\.openverse\.org)\//.test(String(origem.url))) throw new Error('Endereço de foto inválido.');
    dados = baixarImagem_(String(origem.url));
    fonte = String(origem.pagina || origem.url).slice(0, 300);
    credito = [textoSemHtml_(origem.autor), textoSemHtml_(origem.licenca)].filter(String).join(' · ').slice(0, 150);
  } else {
    dados = String(origem.dados || '');
    if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/=]+$/.test(dados)) throw new Error('Arquivo de imagem inválido.');
    fonte = origem.pagina ? String(origem.pagina).slice(0, 300) : 'enviada pelo professor';
    credito = [textoSemHtml_(origem.autor), textoSemHtml_(origem.licenca)].filter(String).join(' · ').slice(0, 150);
  }
  if (dados.length > IMG_MAX_CHARS) throw new Error('Foto grande demais. Tente outra.');

  const id = 'I' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  comTrava_(function () {
    const aba = abaImagens_();
    const linha = [id, chave, dados, fonte, credito, new Date()];
    const n = aba.getLastRow() - 1;
    const palavras = n > 0 ? aba.getRange(2, 2, n, 1).getValues().map(function (r) { return chaveImagem_(r[0]); }) : [];
    const i = palavras.indexOf(chave);
    if (i !== -1) aba.getRange(i + 2, 1, 1, linha.length).setValues([linha]);
    else aba.appendRow(linha);
  });
  const cache = CacheService.getScriptCache();
  try { cache.put('img:' + id, dados, IMG_CACHE_S); } catch (e) { /* sem cache */ }
  cache.remove('img-indice');
  return { id: id, dados: dados, imagens: indiceImagens_(), creditos: creditosImagens_() };
}

function profRemoverImagem(en) {
  exigirProfessor_();
  const chave = chaveImagem_(en);
  comTrava_(function () {
    const aba = abaImagens_();
    const n = aba.getLastRow() - 1;
    if (n < 1) return;
    const palavras = aba.getRange(2, 2, n, 1).getValues().map(function (r) { return chaveImagem_(r[0]); });
    for (let i = palavras.length - 1; i >= 0; i--) if (palavras[i] === chave) aba.deleteRow(i + 2);
  });
  CacheService.getScriptCache().remove('img-indice');
  return { imagens: indiceImagens_(), creditos: creditosImagens_() };
}

/** { palavra: "autor · licença" } para mostrar o crédito no painel. */
function creditosImagens_() {
  const aba = abaImagens_();
  const n = aba.getLastRow() - 1;
  const res = {};
  if (n < 1) return res;
  const palavras = aba.getRange(2, 2, n, 1).getValues();
  const info = aba.getRange(2, 4, n, 2).getValues();
  palavras.forEach(function (r, i) {
    if (r[0]) res[chaveImagem_(r[0])] = { fonte: String(info[i][0] || ''), credito: String(info[i][1] || '') };
  });
  return res;
}

function profCreditosImagens() {
  exigirProfessor_();
  return { imagens: indiceImagens_(), creditos: creditosImagens_() };
}
