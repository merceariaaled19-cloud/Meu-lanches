/* mp4fix.js — conserta o vídeo gravado pelo celular para tocar INTEIRO em qualquer lugar (v1, 2026-12-22).
   Causa do "só salva ~8 segundos": o gravador do Chrome (MediaRecorder) grava MP4 "em pedaços" (fragmentado:
   moov vazio com duração 0 + vários moof/mdat). A galeria do Android, o WhatsApp e alguns players (TV Box)
   leem só o 1º pedaço (no celular ~8 s) e acham que o vídeo acabou. O WEBM do gravador também sai sem duração.
   Aqui o MP4 em pedaços vira um MP4 normal (um moov com a tabela de todos os quadros + um mdat), e o WEBM
   ganha a duração no cabeçalho. Nada é recodificado (rápido, mesma qualidade). Se algo der errado, devolve o original.
   Uso: okConserta(blob [, duracaoSegundos]) -> Promise<Blob> */
(function(g){
  function u32(d, p){ return ((d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]) >>> 0; }
  function i32(d, p){ return (d[p] << 24) | (d[p + 1] << 16) | (d[p + 2] << 8) | d[p + 3]; }
  function u64(d, p){ return u32(d, p) * 4294967296 + u32(d, p + 4); }
  function tipo(d, p){ return String.fromCharCode(d[p], d[p + 1], d[p + 2], d[p + 3]); }
  function caixas(d, ini, fim){
    var r = [], p = ini;
    while (p + 8 <= fim){
      var sz = u32(d, p), t = tipo(d, p + 4), h = 8;
      if (sz == 1){ sz = u64(d, p + 8); h = 16; } else if (sz == 0) sz = fim - p;
      if (sz < h || p + sz > fim) break;
      r.push({t: t, p: p, h: h, sz: sz, c: p + h, f: p + sz}); p += sz;
    }
    return r;
  }
  function acha(d, cx, t){ var l = caixas(d, cx.c, cx.f); for (var i = 0; i < l.length; i++) if (l[i].t == t) return l[i]; return null; }
  function todas(d, cx, t){ return caixas(d, cx.c, cx.f).filter(function(b){ return b.t == t; }); }
  /* escritor simples */
  function Esc(){ this.a = []; this.n = 0; }
  Esc.prototype.b = function(u8){ this.a.push(u8); this.n += u8.length; return this; };
  Esc.prototype.u32 = function(v){ var x = new Uint8Array(4); x[0] = v >>> 24 & 255; x[1] = v >>> 16 & 255; x[2] = v >>> 8 & 255; x[3] = v & 255; return this.b(x); };
  Esc.prototype.junta = function(){ var o = new Uint8Array(this.n), p = 0; this.a.forEach(function(x){ o.set(x, p); p += x.length; }); return o; };
  function caixa(t, partes){ var n = 8; partes.forEach(function(x){ n += x.length; }); var e = new Esc(); e.u32(n); e.b(new Uint8Array([t.charCodeAt(0), t.charCodeAt(1), t.charCodeAt(2), t.charCodeAt(3)])); partes.forEach(function(x){ e.b(x); }); return e.junta(); }
  function cheia(t, ver, flags, corpo){ var e = new Esc(); e.u32(((ver & 255) << 24 | (flags & 0xffffff)) >>> 0); e.b(corpo); return caixa(t, [e.junta()]); }
  function lista32(vals){ var e = new Esc(); vals.forEach(function(v){ e.u32(v >>> 0); }); return e.junta(); }
  function copia(d, cx){ return d.slice(cx.p, cx.f); }
  /* muda o campo "duração" dentro de mvhd/tkhd/mdhd (copiados do original) */
  function poeDuracao(box, t, dur){
    var b = box.slice(), v = b[8], p;
    if (t == 'tkhd') p = v == 1 ? 8 + 4 + 8 + 8 + 4 + 4 : 8 + 4 + 4 + 4 + 4 + 4;
    else p = v == 1 ? 8 + 4 + 8 + 8 + 4 : 8 + 4 + 4 + 4 + 4;
    if (v == 1){ var hi = Math.floor(dur / 4294967296), lo = dur >>> 0; b[p] = hi >>> 24 & 255; b[p + 1] = hi >>> 16 & 255; b[p + 2] = hi >>> 8 & 255; b[p + 3] = hi & 255; p += 4; b[p] = lo >>> 24 & 255; b[p + 1] = lo >>> 16 & 255; b[p + 2] = lo >>> 8 & 255; b[p + 3] = lo & 255; }
    else { dur = Math.min(dur, 4294967295) >>> 0; b[p] = dur >>> 24 & 255; b[p + 1] = dur >>> 16 & 255; b[p + 2] = dur >>> 8 & 255; b[p + 3] = dur & 255; }
    return b;
  }
  function escala(d, mdhd){ var v = d[mdhd.c]; return v == 1 ? u32(d, mdhd.c + 4 + 16) : u32(d, mdhd.c + 4 + 8); }

  function desfragmenta(d){
    var top = caixas(d, 0, d.length), moov = null, ftyp = null, moofs = [];
    top.forEach(function(b){ if (b.t == 'moov') moov = b; else if (b.t == 'ftyp') ftyp = b; else if (b.t == 'moof') moofs.push(b); });
    if (!moov || !moofs.length) return null; /* já é um MP4 normal */
    var mvhd = acha(d, moov, 'mvhd'), mvex = acha(d, moov, 'mvex'), tescala = mvhd ? (d[mvhd.c] == 1 ? u32(d, mvhd.c + 4 + 16) : u32(d, mvhd.c + 4 + 8)) : 1000;
    var trex = {}; if (mvex) todas(d, mvex, 'trex').forEach(function(x){ var c = x.c + 4; trex[u32(d, c)] = {sdi: u32(d, c + 4), dur: u32(d, c + 8), tam: u32(d, c + 12), fl: u32(d, c + 16)}; });
    var trilhas = {}, ordem = [];
    todas(d, moov, 'trak').forEach(function(tk){
      var tkhd = acha(d, tk, 'tkhd'), mdia = acha(d, tk, 'mdia'); if (!tkhd || !mdia) return;
      var id = u32(d, tkhd.c + 4 + (d[tkhd.c] == 1 ? 16 : 8)), mdhd = acha(d, mdia, 'mdhd'), minf = acha(d, mdia, 'minf'), stbl = minf && acha(d, minf, 'stbl');
      if (!mdhd || !stbl) return;
      var T = {id: id, tk: tk, tkhd: tkhd, mdia: mdia, mdhd: mdhd, minf: minf, stbl: stbl, esc: escala(d, mdhd), am: [], prox: null, tem: false, ctts: false, neg: false};
      trilhas[id] = T; ordem.push(T);
    });
    var pedacos = []; /* {id, amostras:[...]} na ordem do arquivo */
    moofs.forEach(function(mf){
      var fimDadosAnt = mf.p;
      todas(d, mf, 'traf').forEach(function(tf){
        var tfhd = acha(d, tf, 'tfhd'); if (!tfhd) return;
        var fl = u32(d, tfhd.c) & 0xffffff, c = tfhd.c + 4, id = u32(d, c), T = trilhas[id], dx = trex[id] || {dur: 0, tam: 0, fl: 0}; c += 4;
        if (!T) return;
        var base = (fl & 0x20000) ? mf.p : fimDadosAnt, ddur = dx.dur, dtam = dx.tam, dfl = dx.fl;
        if (fl & 1){ base = u64(d, c); c += 8; } if (fl & 2) c += 4; if (fl & 8){ ddur = u32(d, c); c += 4; } if (fl & 0x10){ dtam = u32(d, c); c += 4; } if (fl & 0x20){ dfl = u32(d, c); c += 4; }
        var tfdt = acha(d, tf, 'tfdt'), dec = null; if (tfdt) dec = d[tfdt.c] == 1 ? u64(d, tfdt.c + 4) : u32(d, tfdt.c + 4);
        /* buraco/sobra entre pedaços: ajusta a duração da última amostra para o relógio não escorregar (voz junto com a imagem) */
        if (dec != null && T.prox != null && T.am.length){ var dif = dec - T.prox, ult = T.am[T.am.length - 1]; if (dif != 0) ult.dur = Math.max(1, ult.dur + dif); }
        if (dec != null && T.prox == null) T.ini = dec;
        var tempo = dec != null ? dec : (T.prox || 0);
        todas(d, tf, 'trun').forEach(function(tr){
          var v = d[tr.c], f2 = u32(d, tr.c) & 0xffffff, q = tr.c + 4, n = u32(d, q), off = base, primFl = null; q += 4;
          if (f2 & 1){ off = base + i32(d, q); q += 4; } if (f2 & 4){ primFl = u32(d, q); q += 4; }
          var bloco = {id: id, am: []};
          for (var k = 0; k < n; k++){
            var du = ddur, ta = dtam, sf = (k == 0 && primFl != null) ? primFl : dfl, ct = 0;
            if (f2 & 0x100){ du = u32(d, q); q += 4; } if (f2 & 0x200){ ta = u32(d, q); q += 4; } if (f2 & 0x400){ sf = u32(d, q); q += 4; } if (f2 & 0x800){ ct = v == 1 ? i32(d, q) : u32(d, q); q += 4; }
            if (off + ta > d.length) throw new Error('mp4-cortado');
            var a = {off: off, tam: ta, dur: du, ct: ct, sync: !(sf & 0x10000)};
            if (ct) T.ctts = true; if (ct < 0) T.neg = true;
            T.am.push(a); bloco.am.push(a); off += ta; tempo += du;
          }
          fimDadosAnt = off; if (bloco.am.length) pedacos.push(bloco);
        });
        T.prox = tempo;
      });
    });
    /* mdat novo: amostras na mesma ordem (blocos intercalados de vídeo e áudio) */
    var totalDados = 0; pedacos.forEach(function(b){ b.am.forEach(function(a){ totalDados += a.tam; }); });
    /* monta as tabelas de cada trilha (offsets relativos ao começo dos dados; somados depois) */
    var rel = 0; pedacos.forEach(function(b){ b.rel = rel; b.am.forEach(function(a){ rel += a.tam; }); });
    function stblNovo(T, inicioDados){
      var am = T.am, stsd = acha(d, T.stbl, 'stsd'), partes = [copia(d, stsd)];
      /* stts */
      var ent = [], ult = null; am.forEach(function(a){ if (ult && ult[1] == a.dur) ult[0]++; else { ult = [1, a.dur]; ent.push(ult); } });
      var e = new Esc(); e.u32(ent.length); ent.forEach(function(x){ e.u32(x[0]); e.u32(x[1]); }); partes.push(cheia('stts', 0, 0, e.junta()));
      if (T.ctts){ ent = []; ult = null; am.forEach(function(a){ if (ult && ult[1] == a.ct) ult[0]++; else { ult = [1, a.ct]; ent.push(ult); } });
        e = new Esc(); e.u32(ent.length); ent.forEach(function(x){ e.u32(x[0]); e.u32(x[1] >>> 0); }); partes.push(cheia('ctts', T.neg ? 1 : 0, 0, e.junta())); }
      var naoSync = am.some(function(a){ return !a.sync; });
      if (naoSync){ var ss = []; am.forEach(function(a, i){ if (a.sync) ss.push(i + 1); }); e = new Esc(); e.u32(ss.length); ss.forEach(function(x){ e.u32(x); }); partes.push(cheia('stss', 0, 0, e.junta())); }
      /* chunks = blocos desta trilha */
      var blocos = pedacos.filter(function(b){ return b.id == T.id; }), sc = [], ul = null;
      blocos.forEach(function(b, i){ var n = b.am.length; if (!ul || ul[1] != n){ ul = [i + 1, n, 1]; sc.push(ul); } });
      e = new Esc(); e.u32(sc.length); sc.forEach(function(x){ e.u32(x[0]); e.u32(x[1]); e.u32(x[2]); }); partes.push(cheia('stsc', 0, 0, e.junta()));
      e = new Esc(); e.u32(0); e.u32(am.length); am.forEach(function(a){ e.u32(a.tam); }); partes.push(cheia('stsz', 0, 0, e.junta()));
      var grande = inicioDados + totalDados > 4294967295;
      e = new Esc(); e.u32(blocos.length); blocos.forEach(function(b){ var o = inicioDados + b.rel; if (grande){ e.u32(Math.floor(o / 4294967296)); e.u32(o >>> 0); } else e.u32(o); });
      partes.push(cheia(grande ? 'co64' : 'stco', 0, 0, e.junta()));
      return caixa('stbl', partes);
    }
    function moovNovo(inicioDados){
      var durMov = 0, traks = [];
      ordem.forEach(function(T){
        if (!T.am.length) return;
        var dm = 0; T.am.forEach(function(a){ dm += a.dur; });
        var dmv = Math.round(dm / T.esc * tescala); durMov = Math.max(durMov, dmv);
        /* minf: tudo igual, só a stbl é nova */
        var mi = caixas(d, T.minf.c, T.minf.f).map(function(b){ return b.t == 'stbl' ? stblNovo(T, inicioDados) : copia(d, b); });
        var md = caixas(d, T.mdia.c, T.mdia.f).map(function(b){ return b.t == 'minf' ? caixa('minf', mi) : b.t == 'mdhd' ? poeDuracao(copia(d, b), 'mdhd', dm) : copia(d, b); });
        var tk = caixas(d, T.tk.c, T.tk.f).filter(function(b){ return b.t != 'edts'; }).map(function(b){ return b.t == 'mdia' ? caixa('mdia', md) : b.t == 'tkhd' ? poeDuracao(copia(d, b), 'tkhd', dmv) : copia(d, b); });
        traks.push(caixa('trak', tk));
      });
      var resto = [];
      caixas(d, moov.c, moov.f).forEach(function(b){ if (b.t == 'mvhd') resto.push(poeDuracao(copia(d, b), 'mvhd', durMov)); else if (b.t == 'trak'){ if (traks.length){ resto = resto.concat(traks); traks = []; } } else if (b.t != 'mvex') resto.push(copia(d, b)); });
      return caixa('moov', resto);
    }
    var ft = ftyp ? copia(d, ftyp) : caixa('ftyp', [new Uint8Array([105, 115, 111, 109, 0, 0, 2, 0, 105, 115, 111, 109, 105, 115, 111, 50, 97, 118, 99, 49, 109, 112, 52, 49])]);
    var grande = totalDados + 16 > 4294967295;
    var m1 = moovNovo(0), cabMdat = grande ? 16 : 8, inicio = ft.length + m1.length + cabMdat, m2 = moovNovo(inicio);
    if (m2.length != m1.length){ inicio = ft.length + m2.length + cabMdat; m2 = moovNovo(inicio); }
    var out = new Uint8Array(ft.length + m2.length + cabMdat + totalDados), p = 0;
    out.set(ft, p); p += ft.length; out.set(m2, p); p += m2.length;
    if (grande){ var tam = totalDados + 16; out.set([0, 0, 0, 1, 109, 100, 97, 116], p); var hi = Math.floor(tam / 4294967296), lo = tam >>> 0; out.set([hi >>> 24 & 255, hi >>> 16 & 255, hi >>> 8 & 255, hi & 255, lo >>> 24 & 255, lo >>> 16 & 255, lo >>> 8 & 255, lo & 255], p + 8); p += 16; }
    else { var t8 = totalDados + 8; out.set([t8 >>> 24 & 255, t8 >>> 16 & 255, t8 >>> 8 & 255, t8 & 255, 109, 100, 97, 116], p); p += 8; }
    pedacos.forEach(function(b){ b.am.forEach(function(a){ out.set(d.subarray(a.off, a.off + a.tam), p); p += a.tam; }); });
    var info = {}; ordem.forEach(function(T){ var s = 0; T.am.forEach(function(a){ s += a.dur; }); info['t' + T.id] = +(s / T.esc).toFixed(2); });
    g.OK_MP4FIX = {antes: moofs.length + ' pedaços', duracoes: info};
    return out;
  }

  /* WEBM: põe a duração (em ms) no Segment > Info, que o gravador deixa sem */
  function vintTam(d, p){ var b = d[p], n = 1, m = 0x80; while (n <= 8 && !(b & m)){ n++; m >>= 1; } return n; }
  function vintVal(d, p, n){ var v = d[p] & ((1 << (8 - n)) - 1); for (var i = 1; i < n; i++) v = v * 256 + d[p + i]; return v; }
  function idTam(d, p){ return vintTam(d, p); }
  function webmDuracao(d, seg){
    var p = 0; if (u32(d, 0) != 0x1A45DFA3) return null;
    var n = idTam(d, p); p += n; var ln = vintTam(d, p), hv = vintVal(d, p, ln); p += ln + hv; /* pula EBML header */
    if (u32(d, p) != 0x18538067) return null; p += 4; var sl = vintTam(d, p); p += sl; /* Segment (tamanho desconhecido) */
    while (p < d.length - 8){
      var id = 0, ni = idTam(d, p); for (var i = 0; i < ni; i++) id = id * 256 + d[p + i];
      var lp = p + ni, nl = vintTam(d, lp), tam = vintVal(d, lp, nl), cp = lp + nl;
      if (id == 0x1549A966){ /* Info */
        var q = cp, fim = cp + tam; while (q < fim){ var ni2 = idTam(d, q), id2 = 0; for (var j = 0; j < ni2; j++) id2 = id2 * 256 + d[q + j]; var nl2 = vintTam(d, q + ni2), t2 = vintVal(d, q + ni2, nl2); if (id2 == 0x4489) return null; q += ni2 + nl2 + t2; }
        var dur = new Uint8Array(11); dur.set([0x44, 0x89, 0x88]); new DataView(dur.buffer).setFloat64(3, seg * 1000); /* TimecodeScale padrão = 1 ms */
        var novoTam = tam + 11, cab = new Uint8Array(4 + 8); cab.set([0x15, 0x49, 0xA9, 0x66, 0x01]); var x = novoTam; for (var k = 11; k >= 5; k--){ cab[k] = x & 255; x = Math.floor(x / 256); }
        var out = new Uint8Array(d.length + 11 + (12 - (cp - p)));
        out.set(d.subarray(0, p), 0); var o = p; out.set(cab, o); o += cab.length; out.set(d.subarray(cp, cp + tam), o); o += tam; out.set(dur, o); o += 11; out.set(d.subarray(cp + tam), o);
        return out;
      }
      if (id == 0x1F43B675) return null; /* chegou no Cluster sem achar Info */
      p = cp + tam;
    }
    return null;
  }

  g.okConserta = function(blob, seg){
    if (!blob || !blob.size) return Promise.resolve(blob);
    return blob.arrayBuffer().then(function(ab){
      var d = new Uint8Array(ab), out = null, mime = blob.type || '';
      try {
        if (tipo(d, 4) == 'ftyp' || /mp4/.test(mime)) out = desfragmenta(d);
        else if (u32(d, 0) == 0x1A45DFA3 && seg > 0) out = webmDuracao(d, seg);
      } catch (e) { console.warn('okConserta', e && e.message); out = null; }
      return out ? new Blob([out], {type: mime.split(';')[0] || 'video/mp4'}) : blob;
    }).catch(function(){ return blob; });
  };
  g.okMp4Fragmentado = function(blob){ return blob.slice(0, 65536).arrayBuffer().then(function(ab){ var d = new Uint8Array(ab), l = caixas(d, 0, d.length); for (var i = 0; i < l.length; i++){ if (l[i].t == 'moov'){ return !!acha(d, l[i], 'mvex'); } } return false; }).catch(function(){ return false; }); };
})(typeof self != 'undefined' ? self : this);
