// ============================================================
// painel-topo.js — círculo do perfil no canto superior direito
//
// Mostra a inicial do usuário ao lado do sino e do assistente. Ao clicar, abre uma
// "telinha" por cima do painel com o plano e os dados do motorista (nome, CPF, CNH,
// telefone e endereço), que podem ser editados e salvos sem sair da página.
//
// Carregar depois do painel-comum.js:
//   <script src="../js/painel-comum.js"></script>
//   <script src="../js/painel-topo.js"></script>
//
// API usada (mesmas rotas da tela antiga de perfil):
//   GET  /perfil          -> { perfil: { nome, email, cpf, cnh, telefone, endereco } }
//   PUT  /perfil          -> envia só os campos que mudaram
//   GET  /planos/status   -> { plano, limite_veiculos, trial_expirado, dias_restantes_trial }
// ============================================================
(() => {
  "use strict";
  const P = window.GaragemPainel;
  if (!P) { console.error("painel-topo.js: carregue o painel-comum.js antes."); return; }
  const { el } = P;

  const CAMPOS_EDITAVEIS = ["nome", "cpf", "cnh", "telefone", "endereco"];
  const ROTULO_PLANO = { free: "Grátis (30 dias)", basico: "Básico", pro: "Pro", plus: "Pro", premium: "Premium" };

  // ---------- utilidades ----------
  const soDigitos = (t) => String(t || "").replace(/\D/g, "");

  function mascaraCpf(t) {
    const d = soDigitos(t).slice(0, 11);
    return d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1-$2");
  }

  function mascaraTelefone(t) {
    const d = soDigitos(t).slice(0, 11);
    if (d.length <= 2) return d ? `(${d}` : "";
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }

  // "Cauã Gabriel Souza" -> "CS"; "Ana" -> "A"
  function iniciais(nome) {
    const partes = String(nome || "").trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return "?";
    const primeira = partes[0][0];
    const ultima = partes.length > 1 ? partes[partes.length - 1][0] : "";
    return (primeira + ultima).toUpperCase();
  }

  // Mesmas regras do servidor (validators/perfil_validators.py)
  function validar(v) {
    if ("nome" in v && (v.nome.length < 2 || v.nome.length > 35)) return "O nome deve ter entre 2 e 35 caracteres.";
    if (v.cpf && soDigitos(v.cpf).length !== 11) return "O CPF deve ter 11 números.";
    if (v.cnh && (v.cnh.length < 5 || v.cnh.length > 20)) return "A CNH deve ter entre 5 e 20 caracteres.";
    if (v.telefone && (v.telefone.length < 8 || v.telefone.length > 20)) return "Informe um telefone válido, com DDD.";
    if (v.endereco && (v.endereco.length < 5 || v.endereco.length > 200)) return "O endereço deve ter entre 5 e 200 caracteres.";
    return null;
  }

  // ---------- estado ----------
  let botaoAvatar = null;
  let janela = null;      // o elemento da telinha (criado na primeira abertura)
  let perfil = null;      // dados do servidor
  let carregou = false;

  // ---------- botão redondo no topo ----------
  function montarAvatar() {
    const acoes = P.garantirAcoesTopo();
    if (!acoes || acoes.querySelector(".avatar-btn")) return;

    const usuario = P.obterUsuario() || {};
    botaoAvatar = el("button", {
      type: "button", class: "topo-item avatar-btn",
      "aria-label": "Perfil do motorista", "aria-haspopup": "dialog",
    }, el("span", { class: "avatar-letras", "aria-hidden": "true", text: iniciais(usuario.nome) }));
    botaoAvatar.title = "Perfil do motorista";
    botaoAvatar.addEventListener("click", abrir);
    acoes.append(botaoAvatar);
  }

  function atualizarAvatar() {
    const nome = perfil ? perfil.nome : (P.obterUsuario() || {}).nome;
    if (botaoAvatar) botaoAvatar.querySelector(".avatar-letras").textContent = iniciais(nome);
  }

  // ---------- telinha do perfil ----------
  function campo(rotulo, nome, extras = {}) {
    const input = el("input", { name: nome, ...extras });
    return el("label", { class: "field" }, el("span", { class: "field-label", text: rotulo }), input);
  }

  function construirJanela() {
    const aviso = el("div", { class: "notice", role: "alert", hidden: true, "data-message": "" });
    const form = el("form", { class: "form-grid perfil-form", novalidate: true },
      campo("Nome completo", "nome", { maxlength: 35, autocomplete: "name" }),
      campo("E-mail", "email", { type: "email", readonly: true }),
      campo("CPF", "cpf", { inputmode: "numeric", placeholder: "000.000.000-00" }),
      campo("CNH (opcional)", "cnh", { placeholder: "Número da CNH" }),
      campo("Telefone", "telefone", { type: "tel", placeholder: "(83) 99999-0000" }),
      campo("Endereço", "endereco"),
      aviso,
      el("div", { class: "form-actions" },
        el("button", { type: "button", class: "button secondary", "data-fechar": "", text: "Fechar" }),
        el("button", { type: "submit", class: "button", text: "Salvar alterações" })));

    form.elements.cpf.addEventListener("input", (e) => { e.target.value = mascaraCpf(e.target.value); });
    form.elements.telefone.addEventListener("input", (e) => { e.target.value = mascaraTelefone(e.target.value); });
    form.addEventListener("submit", salvar);
    form.querySelector("[data-fechar]").addEventListener("click", fechar);

    const cabecalho = el("header", { class: "janela-topo" },
      el("span", { class: "avatar-grande", "data-avatar": "", "aria-hidden": "true", text: "?" }),
      el("div", { class: "janela-quem" },
        el("h2", { id: "perfil-titulo", "data-nome": "", text: "Perfil do motorista" }),
        el("p", { class: "muted", "data-email": "", text: "" })),
      el("button", { type: "button", class: "janela-fechar", "aria-label": "Fechar", "data-fechar": "" }, P.icone("fechar")));

    const plano = el("div", { class: "perfil-plano" },
      el("div", {}, el("span", { class: "muted", text: "Plano" }), el("strong", { "data-plano": "", text: "—" })),
      el("div", {}, el("span", { class: "muted", text: "Veículos" }), el("strong", { "data-limite": "", text: "—" })),
      el("div", {}, el("span", { class: "muted", text: "Período gratuito" }), el("strong", { "data-trial": "", text: "—" })),
      el("a", { class: "perfil-ver-planos", href: "planos.html", text: "Ver planos" }));

    const caixa = el("div", { class: "janela", role: "dialog", "aria-modal": "true", "aria-labelledby": "perfil-titulo" },
      cabecalho, plano, form);
    const fundo = el("div", { class: "janela-fundo", hidden: true }, caixa);
    fundo.addEventListener("mousedown", (e) => { if (e.target === fundo) fechar(); });
    cabecalho.querySelector("[data-fechar]").addEventListener("click", fechar);
    document.body.append(fundo);
    return fundo;
  }

  function preencher() {
    if (!janela || !perfil) return;
    const form = janela.querySelector("form");
    for (const nome of ["nome", "email", ...CAMPOS_EDITAVEIS.slice(1)]) form.elements[nome].value = perfil[nome] ?? "";
    janela.querySelector("[data-nome]").textContent = perfil.nome || "Perfil do motorista";
    janela.querySelector("[data-email]").textContent = perfil.email || "";
    janela.querySelector("[data-avatar]").textContent = iniciais(perfil.nome);
  }

  function preencherPlano(status) {
    const rotulo = ROTULO_PLANO[status.plano] || status.plano;
    janela.querySelector("[data-plano]").textContent = rotulo;
    janela.querySelector("[data-limite]").textContent = status.limite_veiculos == null ? "Ilimitado" : String(status.limite_veiculos);
    janela.querySelector("[data-trial]").textContent = status.plano !== "free" ? "—"
      : status.trial_expirado ? "Encerrado"
        : `${status.dias_restantes_trial} dia(s) restante(s)`;
  }

  async function carregarDados() {
    const [rPerfil, rPlano] = await Promise.all([P.chamarApi("/perfil"), P.chamarApi("/planos/status")]);
    if (rPerfil.sessaoExpirada || rPlano.sessaoExpirada) return;

    const form = janela.querySelector("form");
    if (rPerfil.ok) {
      perfil = rPerfil.dados.perfil;
    } else {
      // Sem a rota de perfil: usa o que o login guardou (nome e e-mail)
      const guardado = P.obterUsuario() || {};
      perfil = { nome: guardado.nome || "", email: guardado.email || "", cpf: "", cnh: "", telefone: "", endereco: "" };
      P.avisar(form, "Não foi possível carregar todos os seus dados agora.", "erro");
    }
    perfil.cpf = mascaraCpf(perfil.cpf);
    perfil.telefone = mascaraTelefone(perfil.telefone);
    preencher();
    if (rPlano.ok) preencherPlano(rPlano.dados);
    carregou = true;
  }

  async function salvar(evento) {
    evento.preventDefault();
    const form = evento.currentTarget;
    P.limparAviso(form);

    const mudou = {};
    for (const nome of CAMPOS_EDITAVEIS) {
      const novo = String(form.elements[nome].value).trim();
      if (novo !== String((perfil || {})[nome] ?? "")) mudou[nome] = novo;
    }
    if (!Object.keys(mudou).length) return P.avisar(form, "Nenhuma alteração para salvar.", "info");

    const erro = validar(mudou);
    if (erro) return P.avisar(form, erro, "erro");

    const botao = form.querySelector('button[type="submit"]');
    P.definirCarregando(botao, true, "Salvando...");
    const resp = await P.chamarApi("/perfil", { metodo: "PUT", corpo: mudou });
    P.definirCarregando(botao, false);
    if (!resp.ok) return resp.sessaoExpirada ? null : P.avisar(form, P.mensagemDeErro(resp), "erro");

    perfil = resp.dados.perfil || { ...perfil, ...mudou };
    perfil.cpf = mascaraCpf(perfil.cpf);
    perfil.telefone = mascaraTelefone(perfil.telefone);
    try {
      const guardado = P.obterUsuario() || {};
      localStorage.setItem("usuario", JSON.stringify({ ...guardado, nome: perfil.nome }));
    } catch { /* localStorage indisponível */ }
    P.preencherSaudacao();
    atualizarAvatar();
    preencher();
    P.avisar(form, resp.dados.msg || "Perfil atualizado!", "sucesso");
  }

  // ---------- abrir / fechar ----------
  async function abrir() {
    if (!janela) janela = construirJanela();
    janela.hidden = false;
    document.body.classList.add("sem-rolagem");
    botaoAvatar.setAttribute("aria-expanded", "true");
    const primeiro = janela.querySelector("input[name='nome']");
    if (primeiro) primeiro.focus({ preventScroll: true });
    if (!carregou) await carregarDados();
  }

  function fechar() {
    if (!janela || janela.hidden) return;
    janela.hidden = true;
    document.body.classList.remove("sem-rolagem");
    botaoAvatar.setAttribute("aria-expanded", "false");
    botaoAvatar.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });
  document.addEventListener("garagem:contexto", montarAvatar);
})();
