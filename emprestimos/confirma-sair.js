/* confirma-sair.js — pergunta "Quer mesmo sair?" antes de sair (pedido do Alex, 2026-11-25).
   Uso: confirmaSair(function(){ ...sai de verdade... }, {titulo:'Quer mesmo sair?', texto:'...', sim:'Sim, sair', nao:'Não, ficar', icone:'🚪'});
   Celular: toque. TV/controle: setas trocam o botão, OK confirma, Voltar/Esc = Não, ficar (já vem com foco).
   Cópia igual em cada app (assim funciona offline e dentro do APK). Fonte: shared/.
   Versão 3 (2026-12-22): caixa bonita com entrada em câmera lenta (~1 s, suave), fundo escurecido com desfoque,
   botões grandes "Sim, sair" / "Não, ficar". Quem pede menos movimento no aparelho vê a mesma animação, só mais curta. */
(function(){
  if (window.confirmaSair) return;
  var box = null, aoSim = null, focoAntes = null;
  function css(){
    if (document.getElementById('cfsCss')) return;
    var s = document.createElement('style'); s.id = 'cfsCss';
    var lento = 'cubic-bezier(.16,1,.3,1)'; /* começa rápido e chega devagarinho (câmera lenta) */
    s.textContent =
      '#cfsFundo{position:fixed;inset:0;z-index:2147483600;display:flex;align-items:center;justify-content:center;padding:18px;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;-webkit-tap-highlight-color:transparent;' +
        'background:rgba(8,6,18,.62);-webkit-backdrop-filter:blur(9px) saturate(.9);backdrop-filter:blur(9px) saturate(.9);animation:cfsFundoIn 1s ease-out both;perspective:900px}' +
      '#cfsFundo.cfsSai{animation:cfsFundoOut .32s ease-in both}#cfsFundo.cfsSai #cfsCaixa{animation:cfsCaixaOut .32s ease-in both}' +
      '#cfsCaixa{position:relative;overflow:hidden;background:linear-gradient(180deg,#ffffff 0%,#fff8f2 100%);color:#1b1b1b;border-radius:30px;max-width:440px;width:100%;padding:30px 22px 22px;text-align:center;' +
        'box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.6) inset;transform-origin:50% 60%;animation:cfsCaixaIn 1.1s ' + lento + ' both}' +
      '#cfsCaixa:before{content:"";position:absolute;left:0;right:0;top:0;height:7px;background:linear-gradient(90deg,#ff5a5f,#ffb400,#ff5a5f);background-size:200% 100%;animation:cfsFaixa 3s linear infinite}' +
      '#cfsCaixa .cfsIco{width:86px;height:86px;margin:0 auto 12px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:46px;line-height:1;' +
        'background:radial-gradient(circle at 35% 30%,#fff3d6,#ffd36b 70%);box-shadow:0 10px 26px rgba(255,170,0,.35),0 0 0 7px rgba(255,200,80,.18);animation:cfsIcoIn 1.2s ' + lento + ' .12s both}' +
      '#cfsCaixa .cfsIco span{display:inline-block;animation:cfsBalanca 2.6s ease-in-out 1.3s infinite}' +
      '#cfsCaixa h2{margin:0 0 8px;font-size:30px;font-weight:900;line-height:1.15;color:#1b1b1b;letter-spacing:-.3px;animation:cfsSobe .9s ' + lento + ' .22s both}' +
      '#cfsCaixa p{margin:0 0 20px;font-size:18px;line-height:1.4;color:#4a4a4a;animation:cfsSobe .9s ' + lento + ' .32s both}' +
      '#cfsCaixa .cfsBts{display:flex;gap:12px;flex-wrap:wrap}' +
      '#cfsCaixa button{flex:1 1 160px;min-height:68px;border:0;border-radius:20px;font-size:22px;font-weight:900;cursor:pointer;outline:none;font-family:inherit;transition:transform .15s,box-shadow .15s,filter .15s}' +
      '#cfsCaixa .cfsNao{background:linear-gradient(180deg,#22c55e,#15803d);color:#fff;box-shadow:0 6px 0 #0f5f2c,0 10px 22px rgba(21,128,61,.35);animation:cfsSobe .9s ' + lento + ' .42s both}' +
      '#cfsCaixa .cfsSim{background:linear-gradient(180deg,#f04444,#c62828);color:#fff;box-shadow:0 6px 0 #8e1b1b,0 10px 22px rgba(198,40,40,.3);animation:cfsSobe .9s ' + lento + ' .52s both}' +
      '#cfsCaixa button:focus,#cfsCaixa button:focus-visible{box-shadow:0 0 0 5px #ffd400,0 0 0 8px #1b1b1b;transform:scale(1.04)}' +
      '#cfsCaixa button:active{transform:translateY(4px) scale(.98);filter:brightness(.95)}' +
      '@keyframes cfsFundoIn{from{background-color:rgba(8,6,18,0);-webkit-backdrop-filter:blur(0);backdrop-filter:blur(0)}to{background-color:rgba(8,6,18,.62);-webkit-backdrop-filter:blur(9px) saturate(.9);backdrop-filter:blur(9px) saturate(.9)}}' +
      '@keyframes cfsFundoOut{to{opacity:0}}' +
      '@keyframes cfsCaixaIn{0%{opacity:0;transform:translateY(70px) scale(.8) rotateX(14deg)}55%{opacity:1}100%{opacity:1;transform:none}}' +
      '@keyframes cfsCaixaOut{to{opacity:0;transform:translateY(24px) scale(.94)}}' +
      '@keyframes cfsIcoIn{0%{opacity:0;transform:scale(.3) rotate(-25deg)}100%{opacity:1;transform:none}}' +
      '@keyframes cfsSobe{0%{opacity:0;transform:translateY(18px)}100%{opacity:1;transform:none}}' +
      '@keyframes cfsBalanca{0%,100%{transform:rotate(0)}50%{transform:rotate(-8deg)}}' +
      '@keyframes cfsFaixa{to{background-position:-200% 0}}' +
      /* menos movimento: mesma entrada, só mais curta e sem giro */
      '@media (prefers-reduced-motion: reduce){#cfsFundo{animation-duration:.45s}#cfsCaixa{animation:cfsSobe .5s ease-out both}#cfsCaixa .cfsIco,#cfsCaixa h2,#cfsCaixa p,#cfsCaixa .cfsNao,#cfsCaixa .cfsSim{animation-duration:.45s;animation-delay:0s}#cfsCaixa .cfsIco span,#cfsCaixa:before{animation:none}}';
    (document.head || document.documentElement).appendChild(s);
  }
  function esc(t){ return String(t).replace(/[&<>"]/g, function(c){ return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }
  function fecha(suave){
    if (!box) return;
    document.removeEventListener('keydown', tecla, true);
    var b = box; box = null; aoSim = null;
    if (!suave){ b.parentNode && b.parentNode.removeChild(b); return; }
    b.classList.add('cfsSai'); b.style.pointerEvents = 'none';
    setTimeout(function(){ b.parentNode && b.parentNode.removeChild(b); }, 340);
  }
  function cancelar(){
    if (!box) return false;
    var f = focoAntes; fecha(true);
    try { if (f && f.focus) f.focus(); } catch (e) {}
    return true;
  }
  function sim(){
    var fn = aoSim; fecha(false);
    if (fn) try { fn(); } catch (e) { setTimeout(function(){ throw e; }); }
  }
  function tecla(ev){
    if (!box) return;
    var k = ev.keyCode, bts = box.querySelectorAll('button'), at = document.activeElement;
    var parar = function(){ ev.preventDefault(); ev.stopPropagation(); if (ev.stopImmediatePropagation) ev.stopImmediatePropagation(); };
    if (k === 27 || k === 8 || k === 461 || k === 10009 || k === 4 || ev.key === 'GoBack' || ev.key === 'BrowserBack') { parar(); cancelar(); return; }
    if (k >= 37 && k <= 40) { parar(); (at === bts[0] ? bts[1] : bts[0]).focus(); return; }
    if (k === 13 || k === 23 || k === 32) { parar(); (at === bts[1] ? bts[1] : bts[0]).click(); return; }
    if (k === 9) { parar(); (at === bts[0] ? bts[1] : bts[0]).focus(); return; }
    parar(); /* nada mais chega ao app enquanto a pergunta está aberta */
  }
  window.confirmaSair = function(onSim, o){
    o = o || {}; css(); if (box) fecha(false);
    var velho = document.getElementById('cfsFundo'); if (velho && velho.parentNode) velho.parentNode.removeChild(velho);
    focoAntes = document.activeElement; aoSim = onSim;
    box = document.createElement('div'); box.id = 'cfsFundo';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-labelledby', 'cfsTit');
    box.innerHTML = '<div id="cfsCaixa"><div class="cfsIco"><span>' + (o.icone || '🚪') + '</span></div>' +
      '<h2 id="cfsTit">' + esc(o.titulo || 'Quer mesmo sair?') + '</h2>' +
      (o.texto === '' ? '' : '<p>' + esc(o.texto || 'Toque em "Sim, sair" para sair ou em "Não, ficar" para continuar aqui.') + '</p>') +
      '<div class="cfsBts"><button type="button" class="cfsNao ' + (o.classe || '') + '">' + esc(o.nao || 'Não, ficar') + '</button>' +
      '<button type="button" class="cfsSim ' + (o.classe || '') + '">' + esc(o.sim || 'Sim, sair') + '</button></div></div>';
    box.addEventListener('click', function(ev){ if (ev.target === box) cancelar(); });
    box.querySelector('.cfsNao').onclick = function(ev){ ev.stopPropagation(); cancelar(); };
    box.querySelector('.cfsSim').onclick = function(ev){ ev.stopPropagation(); sim(); };
    document.body.appendChild(box);
    document.addEventListener('keydown', tecla, true);
    var n = box.querySelector('.cfsNao'); try { n.focus({preventScroll: true}); } catch (e) { n.focus(); } setTimeout(function(){ if (box) n.focus(); }, 40);
    return false;
  };
  window.confirmaSair.versao = 3;
  window.confirmaSair.aberto = function(){ return !!box; };
  window.confirmaSair.cancelar = cancelar;
})();
