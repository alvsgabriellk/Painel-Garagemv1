// relatorios.js — gastos com manutenção do veículo ativo por período (total, gráfico por mês, por tipo, custo por km)
// Precisa do sessao.js e do painel-comum.js carregados antes.
//
// HTML esperado (veja relatorios.html): [data-periodos] com botões [data-periodo="mes|3m|6m|ano|custom"],
//   <form data-form="periodo"> (inputs de e ate), [data-campo="total" | "quantidade" | "custo-km" | "grafico" | "periodo-texto"],
//   [data-lista="por-tipo"], [data-acao="exportar-csv" | "imprimir"].
//
// Rotas usadas:
//   GET /veiculos/<id>/relatorio?de=AAAA-MM-DD&ate=AAAA-MM-DD   -> total, quantidade, grafico por mês, custo por km
//   GET /manutencoes?veiculo_id=<id>                            -> usada para "por tipo" e para o CSV (filtrada aqui no front)

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("relatorios.js: carregue o painel-comum.js antes."); return; }

  const ctx = await P.carregarContexto();
  if (!ctx || !P.exigirVeiculo(ctx)) return;
  const veiculo = ctx.veiculo;

  const campo = (n) => document.querySelector(`[data-campo="${n}"]`);
  const texto = (n, t) => { const e = campo(n); if (e) e.textContent = t; };
  const geral = document.querySelector("[data-aviso-geral]");
  const form = document.querySelector('[data-form="periodo"]');
  const botoes = [...document.querySelectorAll("[data-periodo]")];

  const MESES = { Jan: "Jan", Feb: "Fev", Mar: "Mar", Apr: "Abr", May: "Mai", Jun: "Jun", Jul: "Jul", Aug: "Ago", Sep: "Set", Oct: "Out", Nov: "Nov", Dec: "Dez" };
  const traduzirMes = (rotulo) => String(rotulo).replace(/^[A-Za-z]{3}/, (m) => MESES[m] || m);
  const moedaInteira = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });

  let manutencoesTodas = null;   // cache do histórico
  let periodoAtual = null;       // { de, ate }
  let seq = 0;                   // descarta respostas antigas se o usuário trocar de período rápido

  function erroGeral(t) {
    if (!geral) return P.toast(t, "erro");
    geral.hidden = !t; geral.className = "notice notice-error"; geral.textContent = t || "";
  }

  // ---------- períodos ----------
  function intervalo(chave) {
    const hoje = new Date();
    const ano = hoje.getFullYear(), mes = hoje.getMonth();
    const primeiro = (a, m) => P.paraISO(new Date(a, m, 1));
    const ate = P.hojeISO();
    if (chave === "mes") return { de: primeiro(ano, mes), ate };
    if (chave === "3m") return { de: primeiro(ano, mes - 2), ate };
    if (chave === "6m") return { de: primeiro(ano, mes - 5), ate };
    if (chave === "ano") return { de: primeiro(ano, 0), ate };
    return null;
  }

  function marcarBotao(chave) {
    botoes.forEach((b) => {
      const ativo = b.dataset.periodo === chave;
      b.classList.toggle("ativo", ativo);
      b.setAttribute("aria-pressed", String(ativo));
    });
    if (form) form.hidden = chave !== "custom";
  }

  // ---------- desenho ----------
  function desenharGrafico(pontos) {
    const area = campo("grafico");
    const vazio = document.querySelector("[data-vazio-grafico]");
    const max = Math.max(0, ...pontos.map((p) => p.valor));
    area.hidden = !pontos.length || max === 0;
    if (vazio) vazio.hidden = !area.hidden;
    area.replaceChildren(...pontos.map((p) => {
      const altura = max > 0 ? Math.max(3, Math.round((p.valor / max) * 68)) : 3;
      return P.el("div", { class: "chart-col", title: `${traduzirMes(p.mes)}: ${P.formatarMoeda(p.valor)}` },
        P.el("span", { class: "chart-value", text: moedaInteira.format(p.valor) }),
        P.el("div", { class: "chart-bar", style: `height:${altura}%` }),
        traduzirMes(p.mes));
    }));
    area.setAttribute("aria-label", pontos.length
      ? `Gastos por mês: ${pontos.map((p) => `${traduzirMes(p.mes)} ${P.formatarMoeda(p.valor)}`).join(", ")}`
      : "Sem gastos no período");
  }

  function doPeriodo(lista, p) {
    return lista.filter((m) => m.data_manutencao && m.data_manutencao >= p.de && m.data_manutencao <= p.ate);
  }

  function desenharPorTipo(itens) {
    const alvo = document.querySelector('[data-lista="por-tipo"]');
    const vazio = document.querySelector("[data-vazio-tipo]");
    const grupos = new Map();
    itens.forEach((m) => {
      const nome = (m.tipo_manutencao || "Outros").trim() || "Outros";
      const chave = P.semAcento(nome);
      const g = grupos.get(chave) || { nome, total: 0, qtd: 0 };
      g.total += Number(m.valor) || 0; g.qtd += 1;
      grupos.set(chave, g);
    });
    const linhas = [...grupos.values()].sort((a, b) => b.total - a.total);
    const max = Math.max(0, ...linhas.map((l) => l.total));
    alvo.hidden = linhas.length === 0;
    if (vazio) vazio.hidden = linhas.length > 0;
    alvo.replaceChildren(...linhas.map((l) => P.el("div", { class: "tipo-linha" },
      P.el("div", { class: "tipo-topo" },
        P.el("strong", { text: l.nome }),
        P.el("span", { class: "muted", text: `${l.qtd} ${l.qtd === 1 ? "serviço" : "serviços"} · ${P.formatarMoeda(l.total)}` })),
      P.el("div", { class: "progress-track" },
        P.el("div", { class: "progress-fill teal", style: `width:${max > 0 ? Math.max(2, Math.round((l.total / max) * 100)) : 0}%` })))));
  }

  // ---------- carregar ----------
  async function carregarHistorico() {
    if (manutencoesTodas) return true;
    const r = await P.chamarApi(`/manutencoes?veiculo_id=${veiculo.id}`);
    if (r.sessaoExpirada) return false;
    if (!r.ok) { erroGeral(P.mensagemDeErro(r)); return false; }
    manutencoesTodas = r.dados.manutencoes || [];
    return true;
  }

  async function carregar(p) {
    const minha = ++seq;
    periodoAtual = p;
    erroGeral("");
    texto("periodo-texto", `Período: ${P.formatarData(p.de)} a ${P.formatarData(p.ate)}`);

    const amanha = P.hojeISO(1);
    const [rel, rel6, okHist] = await Promise.all([
      P.chamarApi(`/veiculos/${veiculo.id}/relatorio?de=${p.de}&ate=${p.ate}`),
      // custo por km usa sempre os últimos 6 meses (a API calcula só com as manutenções do período pedido)
      P.chamarApi(`/veiculos/${veiculo.id}/relatorio?de=${P.hojeISO(-183)}&ate=${amanha}`),
      carregarHistorico(),
    ]);
    if (minha !== seq) return;
    if (rel.sessaoExpirada || rel6.sessaoExpirada) return;
    if (!rel.ok) return erroGeral(P.mensagemDeErro(rel));

    texto("total", P.formatarMoeda(rel.dados.total_periodo));
    texto("quantidade", String(rel.dados.quantidade_manutencoes ?? 0));
    const cpk = rel6.ok ? rel6.dados.custo_por_km : null;
    texto("custo-km", cpk == null ? "—" : `${P.formatarMoeda(cpk)}/km`);
    desenharGrafico(rel.dados.grafico_por_mes || []);
    if (okHist) desenharPorTipo(doPeriodo(manutencoesTodas, p));
  }

  botoes.forEach((b) => b.addEventListener("click", () => {
    const chave = b.dataset.periodo;
    marcarBotao(chave);
    if (chave === "custom") {
      if (form && !form.elements.de.value) { form.elements.de.value = periodoAtual.de; form.elements.ate.value = periodoAtual.ate; }
      return;
    }
    carregar(intervalo(chave));
  }));

  if (form) {
    form.elements.ate.max = P.hojeISO();
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      P.limparAviso(form);
      const de = form.elements.de.value, ate = form.elements.ate.value;
      if (!P.dataValida(de) || !P.dataValida(ate)) return P.avisar(form, "Informe as duas datas.", "erro");
      if (de > ate) return P.avisar(form, "A data inicial não pode ser depois da final.", "erro");
      carregar({ de, ate });
    });
  }

  // ---------- CSV e impressão ----------
  const celula = (v) => {
    let t = String(v ?? "");
    if (/^[=+\-@]/.test(t)) t = `'${t}`;            // evita que o Excel execute fórmulas
    return /[;"\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };

  document.querySelector('[data-acao="exportar-csv"]').addEventListener("click", async () => {
    if (!periodoAtual || !(await carregarHistorico())) return;
    const itens = doPeriodo(manutencoesTodas, periodoAtual).sort((a, b) => a.data_manutencao.localeCompare(b.data_manutencao));
    if (!itens.length) return P.toast("Não há manutenções neste período para exportar.", "info");
    const linhas = [["Data", "Tipo", "Oficina", "Km", "Valor (R$)", "Garantia (dias)"]];
    itens.forEach((m) => linhas.push([
      P.formatarData(m.data_manutencao), m.tipo_manutencao, m.oficina, m.km_manutencao,
      (Number(m.valor) || 0).toFixed(2).replace(".", ","), m.garantia_dias || 0,
    ]));
    const csv = "﻿" + linhas.map((l) => l.map(celula).join(";")).join("\r\n");
    P.baixarBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `relatorio-${veiculo.placa || "veiculo"}-${periodoAtual.de}_a_${periodoAtual.ate}.csv`);
  });

  document.querySelector('[data-acao="imprimir"]').addEventListener("click", () => window.print());

  marcarBotao("6m");
  carregar(intervalo("6m"));
})();
