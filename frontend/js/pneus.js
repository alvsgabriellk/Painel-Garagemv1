// pneus.js — os 5 pneus do veículo ativo (marca e data de troca) + alinhamento
// Precisa do sessao.js e do painel-comum.js carregados antes.
//
// HTML esperado: [data-lista="pneus"] (os cartões são desenhados aqui dentro),
//   [data-campo="mais-antigo" | "mais-antigo-obs" | "atencao" | "alinhamento-status" | "alinhamento-data"], [data-aviso-geral].
//
// Rotas usadas:
//   GET /veiculos/<id>/pneus                       -> { pneus: [{ id, posicao, marca, data_troca }] }
//   PUT /veiculos/<id>/pneus/<pneu_id>             { marca, data_troca: "AAAA-MM-DD" ou "" }
// O alinhamento vem do próprio veículo; ele é registrado em Manutenções (tipo com "alinhamento").

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("pneus.js: carregue o painel-comum.js antes."); return; }

  const ctx = await P.carregarContexto();
  if (!ctx || !P.exigirVeiculo(ctx)) return;
  const veiculo = ctx.veiculo;

  // Sugestão de referência (confirme com o que você quer mostrar): pneus duram ~5 anos.
  const MESES_ATENCAO = 48;  // a partir de 4 anos: "avalie"
  const MESES_LIMITE = 60;   // a partir de 5 anos: "troca recomendada"
  const ORDEM = ["Dianteiro esquerdo", "Dianteiro direito", "Traseiro esquerdo", "Traseiro direito", "Estepe"];

  const lista = document.querySelector('[data-lista="pneus"]');
  const campo = (n) => document.querySelector(`[data-campo="${n}"]`);
  const texto = (n, t) => { const e = campo(n); if (e) e.textContent = t; };
  let pneus = [];

  function mesesDesde(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    if (!m) return null;
    const hoje = new Date();
    let meses = (hoje.getFullYear() - Number(m[1])) * 12 + (hoje.getMonth() + 1 - Number(m[2]));
    if (hoje.getDate() < Number(m[3])) meses -= 1;
    return Math.max(0, meses);
  }

  function textoIdade(meses) {
    if (meses == null) return "";
    if (meses < 1) return "menos de 1 mês";
    const a = Math.floor(meses / 12), mm = meses % 12;
    const partes = [];
    if (a) partes.push(`${a} ${a === 1 ? "ano" : "anos"}`);
    if (mm) partes.push(`${mm} ${mm === 1 ? "mês" : "meses"}`);
    return partes.join(" e ");
  }

  function estado(meses) {
    if (meses == null) return { classe: "badge-neutral", rotulo: "Sem data de troca" };
    if (meses >= MESES_LIMITE) return { classe: "badge-red", rotulo: "Troca recomendada" };
    if (meses >= MESES_ATENCAO) return { classe: "badge-amber", rotulo: "Avalie a troca" };
    return { classe: "badge-teal", rotulo: "Em bom estado" };
  }

  function cartao(p) {
    const meses = mesesDesde(p.data_troca);
    const est = estado(meses);
    const id = `pneu-${p.id}`;

    const marcaInput = P.el("input", { name: "marca", id: `${id}-marca`, maxlength: "40", placeholder: "Ex.: Pirelli" });
    const dataInput = P.el("input", { name: "data_troca", id: `${id}-data`, type: "date", max: P.hojeISO() });
    marcaInput.value = p.marca || "";
    dataInput.value = p.data_troca || "";

    const aviso = P.el("div", { "data-message": true, class: "notice", role: "alert", hidden: true });
    const salvar = P.el("button", { type: "submit", class: "button", text: "Salvar" });
    const cancelar = P.el("button", { type: "button", class: "button secondary", text: "Cancelar" });
    const form = P.el("form", { class: "pneu-form", novalidate: true, hidden: true },
      P.el("label", { class: "field", for: `${id}-marca` }, P.el("span", { class: "field-label", text: "Marca" }), marcaInput),
      P.el("label", { class: "field", for: `${id}-data` }, P.el("span", { class: "field-label", text: "Data da troca" }), dataInput),
      aviso,
      P.el("div", { class: "row-actions wrap" }, salvar, cancelar));

    const editar = P.el("button", { type: "button", class: "button secondary", text: "Editar" });
    const dados = P.el("div", { class: "pneu-dados" },
      P.el("div", { class: "kv-list" },
        P.el("div", {}, P.el("span", { text: "Marca" }), P.el("strong", { text: p.marca || "Não informada" })),
        P.el("div", {}, P.el("span", { text: "Trocado em" }), P.el("strong", { text: p.data_troca ? P.formatarData(p.data_troca) : "—" })),
        P.el("div", {}, P.el("span", { text: "Idade" }), P.el("strong", { text: meses == null ? "—" : textoIdade(meses) }))),
      editar);

    const abrir = (sim) => { form.hidden = !sim; dados.hidden = sim; if (sim) marcaInput.focus(); };
    editar.addEventListener("click", () => abrir(true));
    cancelar.addEventListener("click", () => { marcaInput.value = p.marca || ""; dataInput.value = p.data_troca || ""; P.limparAviso(form); abrir(false); });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      P.limparAviso(form);
      const marca = marcaInput.value.trim();
      const data = dataInput.value.trim();
      if (data && !P.dataValida(data)) return P.avisar(form, "Data inválida.", "erro");
      if (data && data > P.hojeISO()) return P.avisar(form, "A data da troca não pode ser no futuro.", "erro");

      P.definirCarregando(salvar, true, "Salvando...");
      const resp = await P.chamarApi(`/veiculos/${veiculo.id}/pneus/${p.id}`, { metodo: "PUT", corpo: { marca, data_troca: data } });
      P.definirCarregando(salvar, false);
      if (resp.sessaoExpirada) return;
      if (!resp.ok) return P.avisar(form, P.mensagemDeErro(resp), "erro");

      const novo = resp.dados.pneu || { ...p, marca, data_troca: data || null };
      pneus = pneus.map((x) => (x.id === p.id ? novo : x));
      desenhar();
      P.toast("Pneu atualizado!", "sucesso", 3000);
    });

    const badge = P.el("span", { class: `badge ${est.classe}`, text: est.rotulo });
    return P.el("article", { class: "pneu-card", "data-pneu": p.posicao },
      P.el("div", { class: "card-head" }, P.el("h3", { text: p.posicao }), badge),
      dados, form);
  }

  function desenhar() {
    const ordenados = [...pneus].sort((a, b) => ORDEM.indexOf(a.posicao) - ORDEM.indexOf(b.posicao));
    lista.replaceChildren(...ordenados.map(cartao));

    // resumo
    const comData = ordenados.filter((p) => p.data_troca).sort((a, b) => a.data_troca.localeCompare(b.data_troca));
    if (comData.length) {
      const velho = comData[0];
      texto("mais-antigo", textoIdade(mesesDesde(velho.data_troca)));
      texto("mais-antigo-obs", `${velho.posicao} · ${P.formatarData(velho.data_troca)}`);
    } else {
      texto("mais-antigo", "—");
      texto("mais-antigo-obs", "Informe a data de troca dos pneus");
    }
    const atencao = ordenados.filter((p) => { const m = mesesDesde(p.data_troca); return m != null && m >= MESES_ATENCAO; }).length;
    texto("atencao", String(atencao));

    const al = veiculo.alinhamento || {};
    const alOk = P.semAcento(al.status) === "alinhado";
    texto("alinhamento-status", al.status || "—");
    const b = campo("alinhamento-status");
    if (b) b.className = `badge ${alOk ? "badge-teal" : "badge-amber"}`;
    texto("alinhamento-data", al.data ? P.formatarData(al.data) : "Sem registro");
  }

  const resp = await P.chamarApi(`/veiculos/${veiculo.id}/pneus`);
  if (resp.sessaoExpirada) return;
  if (!resp.ok) {
    const geral = document.querySelector("[data-aviso-geral]");
    if (geral) { geral.hidden = false; geral.className = "notice notice-error"; geral.textContent = P.mensagemDeErro(resp); }
    return;
  }
  pneus = resp.dados.pneus || [];
  if (!pneus.length) {
    lista.replaceChildren(P.el("div", { class: "empty-state", text: "Nenhum pneu cadastrado para este veículo." }));
    return;
  }
  desenhar();
})();
