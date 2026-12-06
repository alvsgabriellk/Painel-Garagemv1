// auth-lateral.js — monta o painel decorativo que aparece ao lado do formulário em telas grandes
// (o CSS está em templates/auth-lateral.css e esconde tudo no celular e no tablet).
//
// Como usar numa página: <body data-lateral="login"> + este script no fim do <body>.
// Valores de data-lateral: login | cadastro | senha | confirmar

(() => {
  const TEXTOS = {
    login:     ["Nada vence sem você saber.", "Óleo, correia, IPVA e pneus num só painel, com aviso antes de vencer."],
    cadastro:  ["Seu carro merece um painel só dele.", "Cadastre o veículo, registre as manutenções e acompanhe cada gasto."],
    senha:     ["Sua conta continua só sua.", "Um código por e-mail, uma senha nova e você volta ao painel em minutos."],
    confirmar: ["Falta só um passo.", "Confirme o e-mail e comece a acompanhar o seu veículo."],
  };

  const pagina = document.querySelector(".auth-page");
  if (!pagina) return;
  const [titulo, texto] = TEXTOS[document.body.dataset.lateral] || TEXTOS.login;

  function el(tag, classe, html) {
    const n = document.createElement(tag);
    if (classe) n.className = classe;
    if (html !== undefined) n.innerHTML = html; // só textos fixos escritos aqui, nunca dados do usuário
    return n;
  }

  const lateral = el("aside", "auth-side");
  lateral.setAttribute("aria-hidden", "true"); // é só decoração

  const visual = el("div", "side-visual");
  visual.append(
    el("div", "vcard vcard-main",
      `<div class="ring"><svg viewBox="0 0 84 84"><circle class="trilho" cx="42" cy="42" r="34"/><circle class="valor" cx="42" cy="42" r="34"/></svg><span>78%</span></div>
       <div><small>Troca de óleo</small><strong>Faltam 860 km</strong></div>`),
    el("div", "vcard vcard-ipva",
      `<span class="icone icone-ok">✓</span><div><small>IPVA</small><strong>Quitado</strong></div>`),
    el("div", "vcard vcard-alerta",
      `<span class="icone icone-aviso">!</span><div><small>Correia dentada</small><strong>em 1.200 km</strong></div>`),
    el("div", "vcard vcard-gasto",
      `<small>Gasto do mês</small><strong>R$ 412,90</strong>
       <div class="barras"><i style="height:38%"></i><i style="height:62%"></i><i style="height:45%"></i><i style="height:80%"></i><i style="height:55%"></i><i style="height:100%"></i></div>`)
  );

  const rodape = el("div", "side-foot", "garagem. · seus dados protegidos, conforme a LGPD");
  const blocoTexto = el("div", "side-text");
  blocoTexto.append(el("h2"), el("p"));
  blocoTexto.firstChild.textContent = titulo;   // textContent: seguro
  blocoTexto.lastChild.textContent = texto;
  blocoTexto.append(rodape);

  lateral.append(el("div", "side-grid"), el("div", "side-top", "painel do motorista"), visual, blocoTexto);
  pagina.append(lateral);
})();
