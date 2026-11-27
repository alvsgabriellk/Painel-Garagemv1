// oleo-correia.js — situação da troca de óleo e da correia dentada do veículo ativo
// Dados: vêm do veículo (oleo / correia) e do histórico de manutenções.
// Rotas usadas:
//   GET /manutencoes?veiculo_id=<id>   (filtramos os tipos que contêm "oleo" ou "correia")
//   PUT /veiculos/<id>                  { oleo_tipo, oleo_intervalo, correia_intervalo }
// A troca em si é registrada em Manutenções (isso reinicia a contagem de km).

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("oleo-correia.js: carregue o painel-comum.js antes."); return; }

  const ctx = await P.carregarContexto();
  if (!ctx || !P.exigirVeiculo(ctx)) return;
  let veiculo = ctx.veiculo;

  const campoDe = (chave, nome) => document.querySelector(`[data-card="${chave}"] [data-campo="${nome}"]`);
  const texto = (chave, nome, t) => { const e = campoDe(chave, nome); if (e) e.textContent = t; };

  function estado(info) {
    if (!info || info.km_faltam == null) return { nivel: "neutro", largura: 0, badge: "Sem dados" };
    const faltam = Math.round(info.km_faltam);
    const pct = Math.max(0, Math.min(100, Number(info.percentual) || 0));
    if (faltam <= 0) return { nivel: "alerta", largura: 100, badge: faltam === 0 ? "Vence agora" : `Vencida há ${P.formatarKm(-faltam)} km` };
    if (pct >= 80) return { nivel: "atencao", largura: pct, badge: "Se aproximando" };
    return { nivel: "ok", largura: pct, badge: "Em dia" };
  }

  const CLASSE_BADGE = { ok: "badge-teal", atencao: "badge-amber", alerta: "badge-red", neutro: "badge-neutral" };

  function desenharCard(chave) {
    const info = veiculo[chave] || {};
    const e = estado(info);
    texto(chave, "badge", e.badge);
    const badge = campoDe(chave, "badge");
    if (badge) badge.className = `badge ${CLASSE_BADGE[e.nivel]}`;

    const barra = campoDe(chave, "barra");
    if (barra) {
      barra.style.width = `${e.largura}%`;
      barra.classList.toggle("alerta", e.nivel === "alerta");
      barra.classList.toggle("atencao", e.nivel === "atencao");
      barra.classList.toggle("teal", e.nivel === "ok");
      const trilho = barra.parentElement;
      if (trilho) trilho.setAttribute("aria-valuenow", String(Math.round(e.largura)));
    }

    texto(chave, "ultima", info.km_ultima_troca != null ? `${P.formatarKm(info.km_ultima_troca)} km` : "—");
    texto(chave, "intervalo", info.intervalo != null ? `${P.formatarKm(info.intervalo)} km` : "—");
    texto(chave, "proxima", info.km_proxima_troca != null ? `${P.formatarKm(info.km_proxima_troca)} km` : "—");
    texto(chave, "faltam", info.km_faltam == null ? "—"
      : info.km_faltam <= 0 ? `Passou ${P.formatarKm(-Math.round(info.km_faltam))} km` : `${P.formatarKm(Math.round(info.km_faltam))} km`);
    if (chave === "oleo") texto("oleo", "tipo", info.tipo || "Não informado");
  }

  // ---------- ajustar intervalos ----------
  const form = document.querySelector('[data-form="intervalos"]');
  function preencherForm() {
    if (!form) return;
    const o = veiculo.oleo || {}, c = veiculo.correia || {};
    const tipo = form.elements.oleo_tipo;
    if (o.tipo && ![...tipo.options].some((op) => op.value === o.tipo)) tipo.append(P.el("option", { value: o.tipo, text: o.tipo }));
    if (o.tipo) tipo.value = o.tipo;
    form.elements.oleo_intervalo.value = o.intervalo != null ? Math.round(o.intervalo) : "";
    form.elements.correia_intervalo.value = c.intervalo != null ? Math.round(c.intervalo) : "";
  }

  if (form) {
    const botao = form.querySelector('button[type="submit"]');
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      P.limparAviso(form);
      const oleoInt = P.lerNumero(form.elements.oleo_intervalo.value);
      const corInt = P.lerNumero(form.elements.correia_intervalo.value);
      if (oleoInt == null || oleoInt < 1000 || oleoInt > 50000) return P.avisar(form, "Intervalo do óleo: informe entre 1.000 e 50.000 km.", "erro");
      if (corInt == null || corInt < 10000 || corInt > 200000) return P.avisar(form, "Intervalo da correia: informe entre 10.000 e 200.000 km.", "erro");

      P.definirCarregando(botao, true, "Salvando...");
      const resp = await P.chamarApi(`/veiculos/${veiculo.id}`, {
        metodo: "PUT",
        corpo: { oleo_tipo: form.elements.oleo_tipo.value, oleo_intervalo: oleoInt, correia_intervalo: corInt },
      });
      P.definirCarregando(botao, false);
      if (resp.sessaoExpirada) return;
      if (!resp.ok) return P.avisar(form, P.mensagemDeErro(resp), "erro");

      if (resp.dados.veiculo) veiculo = resp.dados.veiculo;
      desenharCard("oleo");
      desenharCard("correia");
      preencherForm();
      P.avisar(form, "Intervalos atualizados!", "sucesso");
    });
  }

  // ---------- histórico ----------
  async function carregarHistorico() {
    const corpo = document.querySelector('[data-lista="historico"]');
    const vazio = document.querySelector("[data-vazio]");
    const tabela = corpo && corpo.closest("table");
    if (!corpo) return;

    const resp = await P.chamarApi(`/manutencoes?veiculo_id=${veiculo.id}`);
    if (resp.sessaoExpirada) return;
    if (!resp.ok) {
      corpo.replaceChildren();
      if (vazio) { vazio.hidden = false; vazio.textContent = P.mensagemDeErro(resp); }
      return;
    }
    const itens = (resp.dados.manutencoes || [])
      .map((m) => {
        const t = P.semAcento(m.tipo_manutencao);
        const item = /correia/.test(t) ? "Correia dentada" : /oleo/.test(t) ? "Óleo" : null;
        return item ? { ...m, item } : null;
      })
      .filter(Boolean)
      .sort((a, b) => String(b.data_manutencao).localeCompare(String(a.data_manutencao)) || b.id - a.id);

    corpo.replaceChildren(...itens.map((m) => P.el("tr", {},
      P.el("td", { text: P.formatarData(m.data_manutencao) }),
      P.el("td", { text: m.item }),
      P.el("td", { text: m.tipo_manutencao || "—" }),
      P.el("td", { text: m.km_manutencao != null ? `${P.formatarKm(m.km_manutencao)} km` : "—" }),
      P.el("td", { text: m.oficina || "—" }),
      P.el("td", { text: P.formatarMoeda(m.valor) }))));
    P.rotularTabela(tabela);
    if (tabela) tabela.hidden = itens.length === 0;
    if (vazio) vazio.hidden = itens.length > 0;
  }

  desenharCard("oleo");
  desenharCard("correia");
  preencherForm();
  carregarHistorico();
})();
