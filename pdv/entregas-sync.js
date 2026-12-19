/* PDV Mercadinho <-> Entregas: ligação de ESTOQUE nos dois sentidos.
   - Cada app continua funcionando sozinho. Nada aqui segura uma venda: tudo roda em segundo plano e erros só aparecem na tela de Config.
   - Pedido do Entregas -> baixa no estoque do PDV (uma vez só por pedido; cancelado devolve se tinha baixado).
     A "trava" de cada pedido fica no servidor (registro pdv_baixas/<pedido>:v ou :c), então nem 2 aparelhos baixam duas vezes.
   - Venda/alteração de estoque no PDV -> mesma diferença (delta) no estoque do Entregas (função pdv_ajusta_estoque, idempotente).
     Cada produto ligado guarda: eid (id no Entregas), el (loja), eb (estoque já combinado), ev (versão do envio).
   - Opcional (desligado): copiar produtos novos e nome/preço/foto entre os dois (vale a última edição).
   Sessão da loja fica só neste aparelho (localStorage). */
(function () {
  var SRV = { url: 'https://nmmibcihpfuqxpiluzrg.supabase.co', key: 'sb_publishable_SpLIreXdMh_bfvCx-OmCMg_tAorqbIH' };
  var INTERVALO = 60000, SOBREPOE = 10 * 60000;
  var ES = window.ES = { rodando: false, timer: null, deb: null, ultimo: null, erro: '', log: [], SRV: SRV };

  /* ---------- utilidades ---------- */
  function chave() { return 'pdv_entregas:' + (typeof LOJA !== 'undefined' ? LOJA : ''); }
  function lerS() { try { return JSON.parse(localStorage.getItem(chave()) || 'null'); } catch (e) { return null; } }
  function vivo(s) { var c = lerS(); return !!(c && s && c.lojaId === s.lojaId && c.desde === s.desde); }
  /* novo=true só no ligar/desligar; no ciclo não recria a ligação se o dono desligou no meio e mantém a opção "copiar" que ele marcou */
  function gravarS(s, novo) {
    if (!s) { localStorage.removeItem(chave()); return; }
    if (!novo) { var c = lerS(); if (!vivo(s)) return; s.copiar = c.copiar; }
    localStorage.setItem(chave(), JSON.stringify(s));
  }
  function devId() { var d = localStorage.getItem('pdv_dev_id'); if (!d) { d = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); localStorage.setItem('pdv_dev_id', d); } return d; }
  function r3(n) { return Math.round((+n || 0) * 1000) / 1000; }
  function controla(p) { return p && p.estoque !== '' && p.estoque != null && !isNaN(+p.estoque); }
  function nomeN(s) { return String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim(); }
  function codN(s) { s = String(s == null ? '' : s).trim(); return /^\d+$/.test(s) ? s.replace(/^0+/, '') : s.toUpperCase(); }
  function hashSenha(s) { /* igual ao app Entregas */
    s = 'entregas#' + s; var h1 = 0x811c9dc5, h2 = 5381;
    for (var i = 0; i < s.length; i++) { h1 ^= s.charCodeAt(i); h1 = Math.imul(h1, 16777619) >>> 0; h2 = ((h2 << 5) + h2 + s.charCodeAt(i)) >>> 0; }
    return h1.toString(16) + h2.toString(16);
  }
  function sig(s) { s = String(s || ''); var h = 5381; for (var i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return s.length + ':' + h.toString(36); }
  function sigPDV(p) { return sig(nomeN(p.nome) + '|' + r3(p.preco) + '|' + sig(p.foto || '')); }
  function sigEnt(e) { return sig(nomeN(e.nome) + '|' + r3(e.preco)); }
  function anota(t) { ES.log.unshift(new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ' ' + t); ES.log = ES.log.slice(0, 15); desenha(); }
  function H(extra) { var h = { apikey: SRV.key, Authorization: 'Bearer ' + SRV.key, 'Content-Type': 'application/json' }; for (var k in (extra || {})) h[k] = extra[k]; return h; }
  async function api(q, op) {
    op = op || {}; var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = ctl && setTimeout(function () { ctl.abort(); }, 25000);
    try {
      var r = await fetch(SRV.url + '/rest/v1/' + q, { method: op.method || 'GET', headers: H(op.headers), body: op.body ? JSON.stringify(op.body) : undefined, signal: ctl ? ctl.signal : undefined });
      var tx = await r.text(), j = null; try { j = tx ? JSON.parse(tx) : null; } catch (e) {}
      return { ok: r.ok, status: r.status, j: j, tx: tx };
    } finally { if (t) clearTimeout(t); }
  }
  async function getAll(q) {
    var out = [], off = 0;
    while (true) {
      var r = await api(q + '&limit=1000&offset=' + off);
      if (!r.ok) throw new Error('Entregas respondeu ' + r.status);
      out = out.concat(r.j || []); if (!r.j || r.j.length < 1000) break; off += r.j.length;
    }
    return out;
  }
  async function rpc(nome, args) { var r = await api('rpc/' + nome, { method: 'POST', body: args }); if (!r.ok) throw new Error('Entregas respondeu ' + r.status); return r.j || {}; }
  function prodAtual(id) { return PROD.find(function (x) { return x.id === id; }); }
  function modalAberto() { var m = document.getElementById('modal'); return m && !m.classList.contains('esc'); }
  function salvarProds() { ES.interno = true; try { return salvar('produtos'); } finally { ES.interno = false; } }

  /* ---------- login da loja (mesmo celular/e-mail e senha do Entregas) ---------- */
  async function acharLoja(ident) {
    ident = String(ident || '').trim(); var q = 'registros?select=id,data&col=eq.lojas';
    if (ident.indexOf('@') > 0) q += '&data->>email=eq.' + encodeURIComponent(ident.toLowerCase());
    else { var f = ident.replace(/\D/g, ''); if (f.length === 13 && f.indexOf('55') === 0) f = f.slice(2); if (!f) return null; q += '&data->>telefone=eq.' + encodeURIComponent(f); }
    var r = await api(q + '&limit=5'); if (!r.ok) throw new Error('Sem conexão com o Entregas (' + r.status + ').');
    return (r.j && r.j[0]) ? r.j[0].data : null;
  }
  ES.ligar = async function (ident, senha) {
    if (!ident || !senha) throw new Error('Coloque o celular (ou e-mail) e a senha da loja no Entregas.');
    var l = await acharLoja(ident), h = hashSenha(senha);
    if (!l || l.senha !== h) throw new Error('Celular/e-mail ou senha incorretos.');
    var agora = new Date().toISOString();
    gravarS({ lojaId: l.id, lojaNome: l.nome || '', h: h.slice(0, 12), desde: agora, cursor: new Date(Date.now() - SOBREPOE).toISOString(), copiar: false, feitos: {} }, true);
    /* vendas feitas enquanto estava desligado não vão pro Entregas: recomeça a conta a partir do estoque de agora */
    var zerou = false; if (typeof PROD !== 'undefined' && Array.isArray(PROD)) PROD.forEach(function (p) { if (p.el) { p.eb = controla(p) ? r3(p.estoque) : null; zerou = true; } });
    if (zerou) await salvarProds();
    ES.erro = ''; anota('Ligado à loja ' + (l.nome || ''));
    ES.agora();
    return l;
  };
  ES.desligar = function () { gravarS(null); ES.erro = ''; anota('Desligado do Entregas'); };
  ES.setCopiar = function (v) { var s = lerS(); if (!s) return; s.copiar = !!v; gravarS(s, true); if (v) ES.agora(); desenha(); };
  ES.ligado = function () { return !!lerS(); };

  /* ---------- ciclo ---------- */
  ES.agendar = function (ms) { if (!lerS()) return; clearTimeout(ES.deb); ES.deb = setTimeout(ES.agora, ms == null ? 4000 : ms); };
  ES.agora = async function () {
    if (ES.rodando) { ES.denovo = true; return; }
    var s = lerS(); if (!s || typeof PROD === 'undefined' || !Array.isArray(PROD)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { ES.erro = 'Sem internet — junta tudo e manda quando voltar.'; desenha(); return; }
    ES.rodando = true;
    try {
      var lr = await api('registros?select=id,data&col=eq.lojas&id=eq.' + encodeURIComponent(s.lojaId));
      if (!lr.ok) throw new Error('Entregas respondeu ' + lr.status);
      var loja = lr.j && lr.j[0] && lr.j[0].data;
      if (!loja || String(loja.senha || '').slice(0, 12) !== s.h) { ES.erro = 'A loja não existe mais no Entregas ou a senha mudou. Desligue e ligue de novo.'; return; }
      var ents = await getAll('registros?select=id,codigo:data->>codigo,nome:data->>nome,preco:data->preco,estoque:data->estoque,unidade:data->>unidade,ativo:data->ativo,em:data->>atualizadoEm&col=eq.produtos&data->>lojaId=eq.' + encodeURIComponent(s.lojaId) + '&order=id');
      var mapa = ligarProdutos(s, ents);
      if (!vivo(s)) return;
      if (s.copiar) await copiarProdutos(s, ents, mapa);
      await enviarEstoque(s, mapa);
      await processarPedidos(s, mapa);
      ES.ultimo = new Date(); ES.erro = '';
    } catch (e) {
      ES.erro = (e && e.name === 'AbortError') ? 'Entregas demorou a responder; tento de novo daqui a pouco.' : ('Não sincronizou agora: ' + (e && e.message || e) + ' (tento de novo sozinho)');
    } finally {
      ES.rodando = false; desenha();
      if (ES.denovo) { ES.denovo = false; ES.agendar(1500); }
    }
  };

  /* liga cada produto do PDV ao do Entregas: id salvo -> código de barras -> nome (só se único) */
  function ligarProdutos(s, ents) {
    var porId = {}, porCod = {}, porNome = {}, usados = {};
    ents.forEach(function (e) {
      porId[e.id] = e;
      var c = codN(e.codigo); if (c) (porCod[c] = porCod[c] || []).push(e);
      var n = nomeN(e.nome); if (n) (porNome[n] = porNome[n] || []).push(e);
    });
    var mapa = { pdv: {}, ent: {}, ents: porId }, mudou = false;
    PROD.forEach(function (p) {
      var e = null;
      if (p.eid && p.el === s.lojaId && porId[p.eid] && !usados[p.eid]) e = porId[p.eid];
      if (!e && codN(p.cod)) { var lc = (porCod[codN(p.cod)] || []).filter(function (x) { return !usados[x.id]; }); if (lc.length) e = lc[0]; }
      if (!e && !codN(p.cod)) { var ln = (porNome[nomeN(p.nome)] || []).filter(function (x) { return !usados[x.id] && !codN(x.codigo); }); if (ln.length === 1) e = ln[0]; }
      if (!e) return;
      usados[e.id] = true; mapa.pdv[p.id] = e; mapa.ent[e.id] = p;
      if (p.eid !== e.id || p.el !== s.lojaId) { p.eid = e.id; p.el = s.lojaId; p.eb = controla(p) ? r3(p.estoque) : null; p.ev = p.ev || 0; p.es = sigPDV(p); p.ees = sigEnt(e); p.et = 0; mudou = true; }
      else if (p.eb == null && controla(p)) { p.eb = r3(p.estoque); mudou = true; }
    });
    if (mudou) salvarProds();
    return mapa;
  }

  /* PDV -> Entregas: manda a diferença do estoque (vendas no balcão, cancelamentos, entrada de mercadoria) */
  async function enviarEstoque(s, mapa) {
    var mudou = false;
    for (var id in mapa.pdv) {
      if (!vivo(s)) break;
      var p = prodAtual(id); if (!p || !controla(p) || p.eb == null || p.el !== s.lojaId) continue;
      var delta = r3(+p.estoque - p.eb); if (Math.abs(delta) < 0.0005) continue;
      var ev = p.ev || 0, e = mapa.pdv[id];
      var res = await rpc('pdv_ajusta_estoque', { p_op: 'pdv:' + s.lojaId + ':' + e.id + ':' + p.id + ':' + ev, p_loja: s.lojaId, p_prod: e.id, p_delta: delta });
      p = prodAtual(id); if (!p) continue;
      if (res.ok === false && res.motivo === 'sem_produto') { delete p.eid; delete p.el; p.eb = null; mudou = true; continue; }
      if (res.ok === false) continue;
      var aplicado = delta;
      if (res.repetido) { var r2 = await api('registros?select=data&col=eq.pdv_ops&id=eq.' + encodeURIComponent('pdv:' + s.lojaId + ':' + e.id + ':' + p.id + ':' + ev)); var d = r2.ok && r2.j && r2.j[0] && r2.j[0].data; aplicado = d ? r3(d.delta) : delta; p = prodAtual(id); if (!p) continue; }
      p.eb = r3(p.eb + aplicado); p.ev = ev + 1; mudou = true;
      if (res.estoque != null) e.estoque = res.estoque;
    }
    if (mudou) await salvarProds();
  }

  function acharPorItem(it, mapa) {
    if (it.prodId && mapa.ent[it.prodId]) return prodAtual(mapa.ent[it.prodId].id);
    var c = codN(it.codigo);
    if (c) { var a = PROD.filter(function (p) { return codN(p.cod) === c; }); if (a.length) return a[0]; }
    var n = nomeN(it.nome); if (!n) return null;
    var b = PROD.filter(function (p) { return nomeN(p.nome) === n; }); return b.length === 1 ? b[0] : null;
  }
  /* aplica itens no estoque do PDV (sinal -1 = pedido, +1 = cancelamento devolve). Não volta pro Entregas (eb anda junto). */
  function aplicarItens(ped, sinal, mapa) {
    var falt = [];
    (ped.itens || []).forEach(function (it) {
      var q = r3(it.qtd); if (!(q > 0)) return;
      var p = acharPorItem(it, mapa);
      if (!p) { falt.push(it.nome || it.codigo || '?'); return; }
      if (!controla(p)) return;
      p.estoque = r3(+p.estoque + sinal * q);
      if (p.eb != null && p.el) p.eb = r3(p.eb + sinal * q);
    });
    return falt;
  }
  async function trava(s, idTrava, ped) {
    var r = await api('registros', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: [{ col: 'pdv_baixas', id: idTrava, data: { lojaId: s.lojaId, pedidoId: ped.id, numero: ped.numero || '', dev: devId(), em: new Date().toISOString() } }] });
    if (r.ok) return 'minha';
    if (r.status === 409) {
      var g = await api('registros?select=data&col=eq.pdv_baixas&id=eq.' + encodeURIComponent(idTrava));
      var d = g.ok && g.j && g.j[0] && g.j[0].data;
      return d && d.dev === devId() ? 'minha_antes' : 'outro';
    }
    throw new Error('Entregas respondeu ' + r.status);
  }
  async function existeTrava(idTrava) { var g = await api('registros?select=id&col=eq.pdv_baixas&id=eq.' + encodeURIComponent(idTrava)); if (!g.ok) throw new Error('Entregas respondeu ' + g.status); return !!(g.j && g.j.length); }

  /* Entregas -> PDV: pedidos novos baixam o estoque do PDV uma vez; cancelados devolvem */
  async function processarPedidos(s, mapa) {
    if (modalAberto()) { setTimeout(function () { ES.agendar(0); }, 15000); return; } /* não mexe no estoque com uma tela de produto/pagamento aberta; tenta no próximo ciclo */
    var peds = await getAll('registros?select=id,data,updated_at&col=eq.pedidos&data->>lojaId=eq.' + encodeURIComponent(s.lojaId) + '&updated_at=gte.' + encodeURIComponent(s.cursor) + '&order=updated_at.asc,id.asc');
    var maior = s.cursor, mexeu = false;
    for (var i = 0; i < peds.length; i++) {
      if (!vivo(s)) return;
      var row = peds[i], ped = row.data || {}; ped.id = ped.id || row.id;
      if (Date.parse(row.updated_at) > Date.parse(maior)) maior = row.updated_at;
      if (!ped.criadoEm || ped.criadoEm < s.desde) continue; /* pedidos de antes de ligar não mexem */
      var f = s.feitos[ped.id] || {}, kv = ped.id + ':v', kc = ped.id + ':c';
      if (ped.status !== 'cancelado' && f.v !== 'a' && f.v !== 'o') {
        f.v = 'p'; s.feitos[ped.id] = f; gravarS(s);
        var t = await trava(s, kv, ped);
        if (t === 'minha') { var fa = aplicarItens(ped, -1, mapa); f.v = 'a'; mexeu = true; anota('Pedido Nº ' + (ped.numero || '') + ' do Entregas baixou no estoque' + (fa.length ? ' (não achei no PDV: ' + fa.join(', ') + ')' : '')); }
        else if (t === 'minha_antes') { if (f.v === 'p' && !f.ap) { aplicarItens(ped, -1, mapa); mexeu = true; } f.v = 'a'; }
        else f.v = 'o';
        f.ap = true; f.t = Date.now(); s.feitos[ped.id] = f; gravarS(s); await salvaSePrecisa(mexeu); mexeu = false;
      }
      if (ped.status === 'cancelado' && f.c !== 'a' && f.c !== 'o' && f.c !== 'x') {
        var vendaFeita = f.v === 'a' || f.v === 'o' || await existeTrava(kv);
        if (!vendaFeita) { f.c = 'x'; f.v = f.v || 'x'; }
        else {
          f.c = 'p'; s.feitos[ped.id] = f; gravarS(s);
          var t2 = await trava(s, kc, ped);
          if (t2 === 'minha' || (t2 === 'minha_antes' && !f.cp)) { aplicarItens(ped, +1, mapa); mexeu = true; f.c = 'a'; anota('Pedido Nº ' + (ped.numero || '') + ' cancelado: estoque devolvido no PDV'); }
          else f.c = t2 === 'outro' ? 'o' : 'a';
          f.cp = true;
        }
        f.t = Date.now(); s.feitos[ped.id] = f; gravarS(s); await salvaSePrecisa(mexeu); mexeu = false;
      }
    }
    /* cursor com folga (relógios diferentes); limpa o histórico de pedidos com mais de 40 dias */
    var c = new Date(Date.parse(maior) - SOBREPOE).toISOString(); if (Date.parse(c) > Date.parse(s.cursor)) s.cursor = c;
    var lim = Date.now() - 40 * 864e5; for (var k in s.feitos) if ((s.feitos[k].t || 0) < lim) delete s.feitos[k];
    gravarS(s);
  }
  async function salvaSePrecisa(m) { if (m) { await salvarProds(); try { if (ABA === 'produtos') listaProdutos(); } catch (e) {} } }

  /* ---------- opcional: copiar produtos (desligado por padrão) ---------- */
  function unEnt(p) { return p.un === 'KG' ? 'kg' : 'un'; }
  async function copiarProdutos(s, ents, mapa) {
    var mudou = false, i;
    /* 1) produto do PDV sem par no Entregas -> cria lá */
    var novos = PROD.filter(function (p) { return !mapa.pdv[p.id] && p.nome && +p.preco > 0; });
    for (i = 0; i < novos.length; i += 50) {
      var lote = novos.slice(i, i + 50).map(function (p) {
        var o = { id: s.lojaId + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), lojaId: s.lojaId, codigo: String(p.cod || ''), nome: p.nome, preco: r3(p.preco), estoque: controla(p) ? r3(p.estoque) : 0, unidade: unEnt(p), ativo: true, pdv: true, atualizadoEm: new Date().toISOString() };
        if (p.foto) o.foto = p.foto;
        return { p: p, o: o };
      });
      var r = await api('registros', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: lote.map(function (x) { return { col: 'produtos', id: x.o.id, data: x.o, updated_at: x.o.atualizadoEm }; }) });
      if (!r.ok) throw new Error('Entregas respondeu ' + r.status + ' ao criar produtos');
      lote.forEach(function (x) { var p = prodAtual(x.p.id); if (!p) return; p.eid = x.o.id; p.el = s.lojaId; p.eb = controla(p) ? r3(p.estoque) : null; p.ev = 0; p.es = sigPDV(p); p.ees = sigEnt(x.o); p.et = 0; mapa.pdv[p.id] = x.o; mapa.ent[x.o.id] = p; mudou = true; });
      anota(lote.length + ' produto(s) do PDV criado(s) no Entregas');
    }
    /* 2) produto do Entregas sem par no PDV -> cria no PDV */
    var faltam = ents.filter(function (e) { return !mapa.ent[e.id] && e.ativo !== false && e.nome; });
    for (i = 0; i < faltam.length; i += 40) {
      var ids = faltam.slice(i, i + 40).map(function (e) { return '"' + String(e.id).replace(/"/g, '') + '"'; }).join(',');
      var full = await getAll('registros?select=id,data&col=eq.produtos&id=in.(' + encodeURIComponent(ids) + ')');
      full.forEach(function (row) {
        var e = row.data || {}; e.id = row.id;
        var cod = String(e.codigo || '').trim();
        if (cod && PROD.some(function (x) { return codN(x.cod) === codN(cod); })) return;
        var est = e.estoque === '' || e.estoque == null ? '' : r3(e.estoque);
        var p = { id: uid(), cod: cod, nome: String(e.nome).toUpperCase(), preco: r3(e.preco), custo: '', estoque: est, minimo: '', un: /kg/i.test(e.unidade || '') ? 'KG' : 'UN', cat: '', fav: false, foto: e.foto || e.fotoPDV || '', eid: e.id, el: s.lojaId, ev: 0 };
        p.eb = controla(p) ? r3(p.estoque) : null; p.es = sigPDV(p); p.ees = sigEnt(e); p.et = 0;
        PROD.push(p); mapa.pdv[p.id] = e; mapa.ent[e.id] = p; mudou = true;
      });
      anota(full.length + ' produto(s) do Entregas trazido(s) pro PDV');
    }
    /* 3) nome/preço/foto: vale a última edição */
    for (var id in mapa.pdv) {
      var p = prodAtual(id), e = mapa.pdv[id]; if (!p || !e) continue;
      var mudouPDV = p.es && p.es !== sigPDV(p), mudouEnt = p.ees && p.ees !== sigEnt(e);
      if (mudouPDV && !p.et) { p.et = Date.now(); mudou = true; }
      var pdvMaisNovo = mudouPDV && (!mudouEnt || (p.et || 0) >= (e.em ? Date.parse(e.em) || 0 : 0));
      if (pdvMaisNovo) {
        var campos = { nome: p.nome, preco: r3(p.preco), codigo: String(p.cod || '') }; if (p.foto) campos.foto = p.foto;
        var rr = await rpc('pdv_atualiza_produto', { p_loja: s.lojaId, p_prod: e.id, p_campos: campos });
        p = prodAtual(id); if (!p) continue;
        if (rr.ok) { e.nome = campos.nome; e.preco = campos.preco; p.es = sigPDV(p); p.ees = sigEnt(e); p.et = 0; mudou = true; }
      } else if (mudouEnt) {
        p.nome = String(e.nome || p.nome).toUpperCase(); p.preco = r3(e.preco); p.es = sigPDV(p); p.ees = sigEnt(e); p.et = 0; mudou = true;
      } else if (!p.es || !p.ees) { p.es = sigPDV(p); p.ees = sigEnt(e); mudou = true; }
    }
    if (mudou) await salvarProds();
  }

  /* ---------- igualar estoque (uma vez, pelo botão) ---------- */
  ES.igualar = async function (sentido) {
    var s = lerS(); if (!s) return;
    if (ES.rodando) throw new Error('Sincronizando, espere uns segundos.');
    ES.rodando = true;
    try {
      var ents = await getAll('registros?select=id,codigo:data->>codigo,nome:data->>nome,preco:data->preco,estoque:data->estoque,ativo:data->ativo,em:data->>atualizadoEm&col=eq.produtos&data->>lojaId=eq.' + encodeURIComponent(s.lojaId) + '&order=id');
      var mapa = ligarProdutos(s, ents), n = 0;
      for (var id in mapa.pdv) {
        var p = prodAtual(id), e = mapa.pdv[id]; if (!p || !controla(p)) continue;
        var ee = r3(e.estoque);
        if (sentido === 'pdv') {
          var d = r3(r3(p.estoque) - ee); if (Math.abs(d) < 0.0005) continue;
          var res = await rpc('pdv_ajusta_estoque', { p_op: 'igualar:' + e.id + ':' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), p_loja: s.lojaId, p_prod: e.id, p_delta: d });
          if (res.ok) n++;
        } else {
          if (Math.abs(r3(p.estoque) - ee) < 0.0005) continue;
          var dif = r3(ee - r3(p.estoque)); p.estoque = ee; if (p.eb != null) p.eb = r3(p.eb + dif); n++;
        }
      }
      if (sentido !== 'pdv' && n) await salvarProds();
      anota('Estoque igualado (' + (sentido === 'pdv' ? 'PDV → Entregas' : 'Entregas → PDV') + '): ' + n + ' produto(s)');
      return n;
    } finally { ES.rodando = false; desenha(); }
  };

  /* ---------- tela (aba Config) ---------- */
  function E(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function desenha() {
    var sec = document.getElementById('t_config'); if (!sec) return;
    var box = document.getElementById('esCard');
    if (!box) { box = document.createElement('div'); box.id = 'esCard'; box.className = 'card'; sec.insertBefore(box, sec.firstChild); }
    var s = lerS(), h = '<h3 style="margin-top:0">🛵 Ligar com Entregas</h3>';
    if (!s) {
      h += '<p style="font-size:14px;margin-top:0">Liga o estoque do PDV com o app Entregas: pedido dos clientes no Entregas baixa o estoque aqui, e venda no balcão baixa lá. Cada um continua funcionando sozinho.</p>' +
        '<div class="grid2"><div><label>Celular ou e-mail da loja no Entregas</label><input id="esId" autocomplete="off"></div><div><label>Senha do Entregas</label><input id="esSenha" type="password" autocomplete="off" onkeydown="if(event.key===\'Enter\')ES.telaLigar()"></div></div>' +
        '<button class="pri" style="margin-top:10px" onclick="ES.telaLigar()">LIGAR</button>';
    } else {
      h += '<p style="font-size:14px;margin-top:0">✅ Ligado à loja <b>' + E(s.lojaNome) + '</b>. O estoque é conferido a cada 1 minuto com o PDV aberto.</p>' +
        '<div style="font-size:13px;color:' + (ES.erro ? '#dc2626' : '#555') + '">' + (ES.erro ? '⚠️ ' + E(ES.erro) : (ES.ultimo ? 'Última sincronização: ' + ES.ultimo.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : (ES.rodando ? 'Sincronizando...' : 'Aguardando a primeira sincronização...'))) + '</div>' +
        '<label style="font-weight:400;font-size:14px"><input type="checkbox" style="width:auto" ' + (s.copiar ? 'checked' : '') + ' onchange="ES.setCopiar(this.checked)"> Copiar produtos entre o PDV e o Entregas (produtos novos, nome, preço e foto)</label>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button class="pri" onclick="ES.agora()">Sincronizar agora</button>' +
        '<button class="sec" onclick="ES.telaIgualar(\'pdv\')">Igualar estoque: PDV → Entregas</button>' +
        '<button class="sec" onclick="ES.telaIgualar(\'ent\')">Igualar estoque: Entregas → PDV</button>' +
        '<button class="ver" onclick="ES.telaDesligar()">Desligar</button></div>' +
        (ES.log.length ? '<div style="font-size:12px;color:#555;margin-top:8px">' + ES.log.map(E).join('<br>') + '</div>' : '');
    }
    h += '<div id="esMsg" style="color:#dc2626;font-size:13px;margin-top:6px"></div>';
    var foco = document.activeElement && document.activeElement.id, vId = document.getElementById('esId'), vS = document.getElementById('esSenha');
    var guarda = { id: vId ? vId.value : '', s: vS ? vS.value : '' };
    box.innerHTML = h;
    if (guarda.id && document.getElementById('esId')) document.getElementById('esId').value = guarda.id;
    if (guarda.s && document.getElementById('esSenha')) document.getElementById('esSenha').value = guarda.s;
    if (foco && document.getElementById(foco)) document.getElementById(foco).focus();
  }
  ES.desenha = desenha;
  function msg(t) { var m = document.getElementById('esMsg'); if (m) m.innerText = t || ''; }
  ES.telaLigar = async function () {
    var i = document.getElementById('esId'), sn = document.getElementById('esSenha');
    msg('Conferindo...');
    try { await ES.ligar(i.value, sn.value); msg(''); } catch (e) { msg(e.message); }
  };
  ES.telaDesligar = function () { if (!confirm('Desligar do Entregas? Os dois continuam funcionando, só param de mexer no estoque um do outro.')) return; ES.desligar(); };
  ES.telaIgualar = async function (sentido) {
    if (!confirm(sentido === 'pdv' ? 'Colocar no Entregas o mesmo estoque do PDV, em todos os produtos ligados?' : 'Colocar no PDV o mesmo estoque do Entregas, em todos os produtos ligados?')) return;
    try { var n = await ES.igualar(sentido); alert(n + ' produto(s) igualado(s).'); } catch (e) { msg(e.message); }
  };

  /* ---------- ganchos no PDV (sem mudar o jeito que ele salva) ---------- */
  var salvarOrig = window.salvar;
  if (typeof salvarOrig === 'function') {
    window.salvar = function (c) { var r = salvarOrig.apply(this, arguments); if (c === 'produtos' && !ES.interno) ES.agendar(); return r; };
  }
  var remotoOrig = window.aplicaRemoto;
  if (typeof remotoOrig === 'function') {
    window.aplicaRemoto = function (c) { var r = remotoOrig.apply(this, arguments); if (c === 'produtos') ES.agendar(); return r; };
  }
  var abaOrig = window.aba;
  if (typeof abaOrig === 'function') {
    window.aba = function (t) { var r = abaOrig.apply(this, arguments); if (t === 'config') desenha(); return r; };
  }
  var carregarOrig = window.carregar;
  if (typeof carregarOrig === 'function') {
    window.carregar = async function () { var r = await carregarOrig.apply(this, arguments); ES.agendar(3000); return r; };
  }
  function tique() { if (!document.hidden && typeof app !== 'undefined' && app && !app.classList.contains('esc')) ES.agendar(0); }
  setInterval(tique, INTERVALO); setTimeout(tique, 5000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) ES.agendar(1500); });
  window.addEventListener('online', function () { ES.agendar(1500); });
})();
