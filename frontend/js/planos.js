// planos.js — plano atual, uso do limite de veículos e lista de planos
// Precisa do sessao.js e do painel-comum.js carregados antes.
//
// Rotas usadas:
//   GET  /planos          (público)  -> { planos: [{ id, nome, preco, limite_veiculos, recursos }] }
//   GET  /planos/status              -> { plano, limite_veiculos, trial_expirado, dias_restantes_trial }
//   POST /planos/upgrade  { plano }  -> usado só quando UPGRADE_DISPONIVEL = true
//
// Enquanto o pagamento não existir na API, deixe UPGRADE_DISPONIVEL = false:
// os planos pagos mostram "Pagamento em breve" em vez de tentar contratar.

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("planos.js: carregue o painel-comum.js antes."); return; }

  const UPGRADE_DISPONIVEL = false;

  const ctx = await P.carregarContexto();
  if (!ctx) return;

  const campo = (n) => document.querySelector(`[data-campo="${n}"]`);
  const texto = (n, t) => { const e = campo(n); if (e) e.textContent = t; };
  const area = document.querySelector("main [data-message]");
  const lista = document.querySelector('[data-lista="planos"]');
  const geral = document.querySelector("[data-aviso-geral]");

  const limiteTexto = (n) => (n == null || n < 0 || n >= 999 ? "ilimitados" : String(n));
  const precoTexto = (preco) => {
    if (typeof preco === "number") return preco === 0 ? "Grátis" : `${P.formatarMoeda(preco)}/mês`;
    const t = String(preco ?? "").trim();
    if (!t) return "A definir";
    if (/^\d+([.,]\d+)?$/.test(t)) { const n = P.lerNumero(t); return n === 0 ? "Grátis" : `${P.formatarMoeda(n)}/mês`; }
    return /^r\$/i.test(t) && /^r\$\s*0([.,]0+)?$/i.test(t) ? "Grátis" : t;
  };

  const [respPlanos, respStatus] = await Promise.all([P.chamarApi("/planos"), P.chamarApi("/planos/status")]);
  if (respPlanos.sessaoExpirada || respStatus.sessaoExpirada) return;

  if (!respStatus.ok && geral) {
    geral.hidden = false; geral.className = "notice notice-error"; geral.textContent = P.mensagemDeErro(respStatus);
  }
  if (!respPlanos.ok) {
    lista.replaceChildren(P.el("div", { class: "card empty-state", text: P.mensagemDeErro(respPlanos) }));
  }

  const planos = (respPlanos.ok && respPlanos.dados.planos) || [];
  const status = respStatus.ok ? respStatus.dados : null;
  const usados = (ctx.veiculos || []).length;

  // ---------- plano atual ----------
  function desenharAtual() {
    if (!status) return;
    const atual = planos.find((p) => p.id === status.plano);
    texto("plano-nome", atual ? atual.nome : String(status.plano || "—"));
    const limite = status.limite_veiculos;
    texto("uso-veiculos", `${usados} de ${limiteTexto(limite)}`);

    const emTeste = status.plano === "free" || status.plano === "gratis";
    let trial = "—", situacao = "Ativo";
    if (emTeste) {
      if (status.trial_expirado) { trial = "Encerrado"; situacao = "Teste encerrado"; }
      else {
        const d = Number(status.dias_restantes_trial);
        trial = Number.isFinite(d) ? `${d} ${d === 1 ? "dia" : "dias"}` : "—";
        situacao = Number.isFinite(d) && d <= 5 ? "Termina em breve" : "Em teste";
      }
    } else { trial = "Não se aplica"; }
    texto("trial", trial);
    texto("situacao", situacao);

    const pct = limite && limite > 0 && limite < 999 ? Math.min(100, Math.round((usados / limite) * 100)) : 0;
    const barra = campo("barra-uso");
    if (barra) {
      barra.style.width = `${pct}%`;
      barra.parentElement.setAttribute("aria-valuenow", String(pct));
    }
    const cartao = document.querySelector('[data-card="plano-atual"]');
    if (cartao) cartao.classList.toggle("alerta", Boolean(status.trial_expirado && emTeste));
  }

  // ---------- cartões ----------
  function cartao(p) {
    const ativo = status && p.id === status.plano;
    const gratuito = p.id === "free" || p.id === "gratis";

    let botao;
    if (ativo) {
      botao = P.el("button", { type: "button", class: "button secondary", disabled: true, text: "Plano atual" });
    } else if (gratuito) {
      botao = P.el("button", { type: "button", class: "button secondary", disabled: true, text: "Período de teste" });
    } else if (!UPGRADE_DISPONIVEL) {
      botao = P.el("button", { type: "button", class: "button secondary", disabled: true, text: "Pagamento em breve" });
    } else {
      botao = P.el("button", { type: "button", class: "button", text: `Assinar ${p.nome}` });
      botao.addEventListener("click", async () => {
        P.definirCarregando(botao, true, "Processando...");
        const r = await P.chamarApi("/planos/upgrade", { metodo: "POST", corpo: { plano: p.id } });
        P.definirCarregando(botao, false);
        if (r.sessaoExpirada) return;
        if (!r.ok) return P.avisar(area.parentElement, P.mensagemDeErro(r), "erro");
        P.toast(r.dados.msg || "Plano atualizado!", "sucesso");
        setTimeout(() => location.reload(), 1200);
      });
    }

    return P.el("article", { class: `plan-card${ativo ? " plan-active" : ""}`, "data-plano": p.id },
      P.el("h2", { text: p.nome }),
      P.el("div", { class: "plan-price", text: precoTexto(p.preco) }),
      P.el("p", { class: "small", text: `${limiteTexto(p.limite_veiculos)} ${p.limite_veiculos === 1 ? "veículo" : "veículos"}` }),
      P.el("ul", {}, (p.recursos || []).map((r) => P.el("li", { text: r }))),
      botao);
  }

  if (planos.length) lista.replaceChildren(...planos.map(cartao));
  desenharAtual();
})();
