// ============================================================
// painel-assistente.js — assistente do garagem (botão no topo + janela de conversa)
//
// ESTE ARQUIVO É SÓ O FRONT. A conversa funciona assim:
//   1) tenta falar com a API:  POST /assistente/perguntar  { mensagem, veiculo_id, historico }
//      e espera de volta       { "resposta": "texto" }
//   2) se a rota ainda não existir (404/405/501) ou o servidor não responder, usa a
//      "prévia": respostas montadas aqui no navegador com os dados reais do veículo
//      (km, óleo, correia, impostos, última manutenção e gastos). A janela avisa "Prévia".
//
// Quando o back-end da IA estiver pronto, basta criar a rota acima: nada aqui precisa mudar.
//
// Carregar depois do painel-comum.js:
//   <script src="../js/painel-comum.js"></script>
//   <script src="../js/painel-assistente.js"></script>
// ============================================================
(() => {
  "use strict";
  const P = window.GaragemPainel;
  if (!P) { console.error("painel-assistente.js: carregue o painel-comum.js antes."); return; }
  const { el } = P;

  // ---------- configuração ----------
  const ROTA_ASSISTENTE = "/assistente/perguntar";
  const STATUS_SEM_BACKEND = [0, 404, 405, 501]; // quando a API ainda não tem a rota da IA
  const LIMITE_HISTORICO = 30;                    // mensagens guardadas na aba
  const CHAVE_HISTORICO = "assistenteHistorico";
  const SUGESTOES = [
    "Qual foi minha última manutenção?",
    "Quando devo trocar o óleo?",
    "O que está vencendo?",
    "Quanto gastei com o carro?",
  ];

  // ---------- estado ----------
  let ctx = { veiculo: null, veiculos: [] };
  let janela = null;
  let botao = null;
  let historico = [];          // [{ de: "usuario" | "assistente", texto }]
  let enviando = false;
  let emPrevia = false;        // virou true quando usamos as respostas locais
  let manutencoesCache = null; // lista de manutenções do veículo ativo (para a prévia)
  let manutencoesDoVeiculo = null;

  // ---------- armazenamento da conversa (só nesta aba) ----------
  const chaveDoUsuario = () => `${CHAVE_HISTORICO}:${(P.obterUsuario() || {}).email || "anon"}`;
  function lerHistorico() {
    try { return JSON.parse(sessionStorage.getItem(chaveDoUsuario()) || "[]"); } catch { return []; }
  }
  function gravarHistorico() {
    try { sessionStorage.setItem(chaveDoUsuario(), JSON.stringify(historico.slice(-LIMITE_HISTORICO))); } catch { /* sem sessionStorage */ }
  }

  // ---------- botão redondo no topo ----------
  function montarBotao() {
    const acoes = P.garantirAcoesTopo();
    if (!acoes || acoes.querySelector(".ia-btn")) return;
    botao = el("button", {
      type: "button", class: "topo-item ia-btn",
      "aria-label": "Abrir assistente", "aria-haspopup": "dialog", "aria-expanded": "false",
    }, P.icone("brilho"));
    botao.title = "Assistente";
    botao.addEventListener("click", () => (janela && !janela.hidden ? fechar() : abrir()));
    acoes.append(botao);
  }

  // ---------- janela da conversa ----------
  function construirJanela() {
    const lista = el("div", { class: "ia-mensagens", role: "log", "aria-live": "polite", "aria-label": "Conversa com o assistente" });
    const sugestoes = el("div", { class: "ia-sugestoes" });
    const texto = el("textarea", {
      class: "ia-texto", rows: 1, maxlength: 400, placeholder: "Pergunte sobre o seu veículo…",
      "aria-label": "Sua pergunta",
    });
    const enviar = el("button", { type: "submit", class: "ia-enviar", "aria-label": "Enviar" }, P.icone("enviar"));
    const form = el("form", { class: "ia-form" }, texto, enviar);

    const limpar = el("button", { type: "button", class: "ia-icone-btn", "aria-label": "Limpar conversa", title: "Limpar conversa" }, P.icone("lixeira"));
    const fecharBtn = el("button", { type: "button", class: "ia-icone-btn", "aria-label": "Fechar assistente" }, P.icone("fechar"));

    const cabecalho = el("header", { class: "ia-topo" },
      el("span", { class: "ia-logo", "aria-hidden": "true" }, P.icone("brilho")),
      el("div", { class: "ia-titulo" },
        el("strong", { id: "ia-titulo", text: "Assistente garagem." }),
        el("span", { class: "ia-estado", "data-estado": "", text: "Pergunte sobre o seu veículo" })),
      limpar, fecharBtn);

    const rodape = el("p", { class: "ia-aviso", text: "As respostas são automáticas. Confira informações importantes antes de decidir." });
    const caixa = el("section", { class: "ia-janela", role: "dialog", "aria-labelledby": "ia-titulo", hidden: true },
      cabecalho, lista, sugestoes, form, rodape);

    // eventos
    fecharBtn.addEventListener("click", fechar);
    limpar.addEventListener("click", reiniciar);
    form.addEventListener("submit", (e) => { e.preventDefault(); perguntar(texto.value); });
    texto.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
    });
    texto.addEventListener("input", () => {
      texto.style.height = "auto";
      texto.style.height = `${Math.min(texto.scrollHeight, 120)}px`;
    });

    document.body.append(caixa);
    return caixa;
  }

  const q = (seletor) => janela.querySelector(seletor);

  function desenharSugestoes() {
    const area = q(".ia-sugestoes");
    area.replaceChildren();
    // as sugestões somem depois que a conversa começa
    if (historico.some((m) => m.de === "usuario")) { area.hidden = true; return; }
    area.hidden = false;
    for (const s of SUGESTOES) {
      const b = el("button", { type: "button", class: "ia-chip", text: s });
      b.addEventListener("click", () => perguntar(s));
      area.append(b);
    }
  }

  function bolha(de, texto) {
    return el("div", { class: `ia-msg ia-${de}` }, el("div", { class: "ia-bolha", text: texto }));
  }

  function rolarParaOFim() {
    const lista = q(".ia-mensagens");
    lista.scrollTop = lista.scrollHeight;
  }

  function desenharConversa() {
    const lista = q(".ia-mensagens");
    lista.replaceChildren(...historico.map((m) => bolha(m.de, m.texto)));
    desenharSugestoes();
    rolarParaOFim();
  }

  function adicionar(de, texto) {
    historico.push({ de, texto });
    gravarHistorico();
    q(".ia-mensagens").append(bolha(de, texto));
    desenharSugestoes();
    rolarParaOFim();
  }

  function mensagemDeBoasVindas() {
    const nome = String((P.obterUsuario() || {}).nome || "").trim().split(/\s+/)[0];
    const carro = ctx.veiculo ? (ctx.veiculo.marca_modelo || `${ctx.veiculo.marca} ${ctx.veiculo.modelo}`) : null;
    return `Olá${nome ? `, ${nome}` : ""}! Sou o assistente do garagem. ` +
      (carro
        ? `Posso te ajudar com manutenções, óleo e correia, impostos e gastos do seu ${carro}. O que você quer saber?`
        : "Cadastre seu veículo em “Meu carro” e eu te ajudo com manutenções, óleo e correia, impostos e gastos.");
  }

  function reiniciar() {
    historico = [];
    gravarHistorico();
    historico.push({ de: "assistente", texto: mensagemDeBoasVindas() });
    desenharConversa();
  }

  function indicarDigitando(ligado) {
    const lista = q(".ia-mensagens");
    const antigo = lista.querySelector(".ia-digitando");
    if (antigo) antigo.remove();
    if (!ligado) return;
    lista.append(el("div", { class: "ia-msg ia-assistente ia-digitando", "aria-label": "O assistente está digitando" },
      el("div", { class: "ia-bolha" }, el("i"), el("i"), el("i"))));
    rolarParaOFim();
  }

  function mostrarEstado() {
    q("[data-estado]").textContent = emPrevia ? "Prévia · respostas de demonstração" : "Pergunte sobre o seu veículo";
  }

  // ---------- abrir / fechar ----------
  function abrir() {
    if (!janela) {
      janela = construirJanela();
      historico = lerHistorico();
      if (!historico.length) historico.push({ de: "assistente", texto: mensagemDeBoasVindas() });
      desenharConversa();
    }
    janela.hidden = false;
    botao.setAttribute("aria-expanded", "true");
    botao.classList.add("ativo");
    q(".ia-texto").focus({ preventScroll: true });
    rolarParaOFim();
  }

  function fechar() {
    if (!janela || janela.hidden) return;
    janela.hidden = true;
    botao.setAttribute("aria-expanded", "false");
    botao.classList.remove("ativo");
    botao.focus({ preventScroll: true });
  }

  // ---------- perguntar ----------
  async function perguntar(textoBruto) {
    const texto = String(textoBruto || "").trim();
    if (!texto || enviando) return;
    enviando = true;

    const campo = q(".ia-texto");
    campo.value = "";
    campo.style.height = "auto";
    adicionar("usuario", texto);
    indicarDigitando(true);

    const resposta = await obterResposta(texto);

    indicarDigitando(false);
    adicionar("assistente", resposta);
    mostrarEstado();
    enviando = false;
    campo.focus({ preventScroll: true });
  }

  // Tenta a API; se ela ainda não tem a rota (ou está fora do ar), cai para a prévia local.
  async function obterResposta(texto) {
    const historicoParaApi = historico.slice(-10, -1).map((m) => ({ papel: m.de, texto: m.texto }));
    const resp = await P.chamarApi(ROTA_ASSISTENTE, {
      metodo: "POST",
      corpo: { mensagem: texto, veiculo_id: ctx.veiculo ? ctx.veiculo.id : null, historico: historicoParaApi },
    });

    if (resp.ok && resp.dados && resp.dados.resposta) { emPrevia = false; return String(resp.dados.resposta); }
    if (resp.sessaoExpirada) return "Sua sessão expirou. Entre novamente para continuar a conversa.";
    if (STATUS_SEM_BACKEND.includes(resp.status)) { emPrevia = true; return respostaDePrevia(texto); }
    // 402/403 (plano) ou 429 (limite) etc.: mostra o que a API disse
    return P.mensagemDeErro(resp);
  }

  // ============================================================
  // PRÉVIA: respostas montadas aqui com os dados reais do veículo.
  // Serve para demonstrar o assistente enquanto a IA não está no back-end.
  // ============================================================
  async function carregarManutencoes() {
    if (!ctx.veiculo) return [];
    if (manutencoesCache && manutencoesDoVeiculo === ctx.veiculo.id) return manutencoesCache;
    const resp = await P.chamarApi(`/manutencoes?veiculo_id=${ctx.veiculo.id}`);
    manutencoesCache = resp.ok
      ? (resp.dados.manutencoes || []).slice()
        .sort((a, b) => String(b.data_manutencao).localeCompare(String(a.data_manutencao)) || b.id - a.id)
      : [];
    manutencoesDoVeiculo = ctx.veiculo.id;
    return manutencoesCache;
  }

  const ajuda = () =>
    "Posso responder sobre: sua última manutenção, troca de óleo, correia dentada, IPVA e licenciamento, " +
    "quilometragem, pneus e alinhamento, gastos e o que está vencendo. É só perguntar!";

  function trechoKm(info, nome) {
    if (!info || info.km_faltam == null) return `Ainda não tenho a quilometragem da última troca de ${nome}. Registre a troca em Manutenções.`;
    const faltam = Math.round(info.km_faltam);
    const base = faltam > 0
      ? `Faltam ${P.formatarKm(faltam)} km para a troca de ${nome}`
      : `A troca de ${nome} está vencida há ${P.formatarKm(-faltam)} km`;
    const intervalo = info.intervalo ? ` (intervalo de ${P.formatarKm(info.intervalo)} km)` : "";
    return `${base}${intervalo}.`;
  }

  async function montarRespostaDePrevia(pergunta) {
    const t = P.semAcento(pergunta);
    const v = ctx.veiculo;

    if (/^(oi|ola|bom dia|boa tarde|boa noite|e ai|ajuda|help)\b/.test(t) || /(o que voce (faz|sabe)|como funciona|me ajuda)/.test(t)) return ajuda();
    if (!v) return "Você ainda não tem um veículo cadastrado. Cadastre o seu em “Meu carro” e eu consigo responder com os seus dados.";

    if (/(ultima|ultimo|recente).*(manuten|revis|servic)|(manuten|revis|servic).*(ultima|ultimo|recente)/.test(t)) {
      const lista = await carregarManutencoes();
      if (!lista.length) return "Você ainda não registrou nenhuma manutenção. Use a tela Manutenções para registrar a primeira.";
      const m = lista[0];
      const partes = [`Sua última manutenção foi ${m.tipo_manutencao}, em ${P.formatarData(m.data_manutencao)}`];
      if (m.oficina) partes[0] += `, na ${m.oficina}`;
      partes[0] += ".";
      const km = m.km_manutencao != null ? `com ${P.formatarKm(m.km_manutencao)} km` : "";
      const custo = m.valor ? `custou ${P.formatarMoeda(m.valor)}` : "";
      if (km || custo) partes.push(`Foi feita ${[km, custo].filter(Boolean).join(" e ")}.`);
      return partes.join(" ");
    }

    if (/oleo/.test(t)) {
      const tipo = v.oleo && v.oleo.tipo ? ` Tipo de óleo cadastrado: ${v.oleo.tipo}.` : "";
      return trechoKm(v.oleo, "óleo") + tipo;
    }
    if (/correia/.test(t)) return trechoKm(v.correia, "a correia dentada");

    if (/(ipva|licenciamento|imposto|documento)/.test(t)) {
      const ipva = v.ipva && v.ipva.status ? v.ipva.status : "sem informação";
      const lic = v.licenciamento && v.licenciamento.status ? v.licenciamento.status : "sem informação";
      return `IPVA: ${ipva}. Licenciamento: ${lic}. Você atualiza isso na tela Impostos.`;
    }

    if (/(pneu|alinhamento|balanceamento)/.test(t)) {
      const a = v.alinhamento || {};
      return a.status
        ? `Alinhamento: ${a.status}${a.data ? `, registrado em ${P.formatarData(a.data)}` : ""}. Os pneus ficam na tela Pneus.`
        : "Ainda não há informação de alinhamento. Você pode registrar tudo na tela Pneus.";
    }

    if (/(quilometr|\bkm\b|rodei|rodado)/.test(t)) return `Seu ${v.marca_modelo || "veículo"} está com ${P.formatarKm(v.km_atual)} km.`;

    if (/(vence|vencendo|vencid|pendenc|alerta|aviso|atenc|preciso fazer|proxim)/.test(t)) {
      const itens = P.calcularNotificacoes(v);
      if (!itens.length) return "Está tudo em dia por aqui. Nenhum aviso no momento.";
      return "Atenção a estes pontos:\n" + itens.map((i) => `• ${i.titulo}`).join("\n");
    }

    if (/(gast|custo|custou|quanto|despesa|dinheiro)/.test(t)) {
      const lista = await carregarManutencoes();
      if (!lista.length) return "Ainda não há manutenções registradas, então não tenho gastos para somar.";
      const total = lista.reduce((s, m) => s + (Number(m.valor) || 0), 0);
      const limite = P.hojeISO(-30);
      const mes = lista.filter((m) => String(m.data_manutencao) >= limite).reduce((s, m) => s + (Number(m.valor) || 0), 0);
      return `Nos últimos 30 dias você gastou ${P.formatarMoeda(mes)}. No total, são ${P.formatarMoeda(total)} em ${lista.length} manutenç${lista.length === 1 ? "ão" : "ões"}.`;
    }

    return "Ainda não sei responder isso. " + ajuda();
  }

  // Sempre devolve um texto, mesmo que algo dê errado ao buscar os dados.
  async function respostaDePrevia(pergunta) {
    try { return await montarRespostaDePrevia(pergunta); }
    catch { return "Não consegui responder agora. Tente de novo em instantes."; }
  }

  // ---------- inicialização ----------
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fechar(); });
  document.addEventListener("garagem:contexto", (e) => {
    ctx = e.detail || ctx;
    manutencoesCache = null;
    montarBotao();
  });

  // expõe só o necessário para testes e para outras telas abrirem o assistente
  window.GaragemAssistente = { abrir, fechar, perguntar };
})();
