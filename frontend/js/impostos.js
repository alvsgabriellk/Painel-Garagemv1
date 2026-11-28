// impostos.js — IPVA e licenciamento do veículo ativo: situação, valor e comprovante
// Precisa do sessao.js e do painel-comum.js carregados antes.
//
// HTML esperado (veja impostos.html): um [data-imposto="ipva"] e um [data-imposto="licenciamento"], cada um com
//   [data-campo="badge" | "valor" | "comprovante-status"], <form data-form="imposto"> (select "status" e input "valor"),
//   <input type="file" name="arquivo">, [data-acao="enviar-comprovante" | "ver-comprovante"], [data-message-arquivo].
//
// Rotas usadas:
//   PUT  /veiculos/<id>/impostos                         { ipva_status, ipva_valor, licenciamento_status, licenciamento_valor }
//   POST /veiculos/<id>/impostos/<ipva|licenciamento>/comprovante   (multipart, campo "arquivo")
//   GET  /veiculos/<id>/impostos/<ipva|licenciamento>/comprovante   (arquivo protegido: baixado com fetch + token)

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("impostos.js: carregue o painel-comum.js antes."); return; }

  const ctx = await P.carregarContexto();
  if (!ctx || !P.exigirVeiculo(ctx)) return;

  let veiculo = ctx.veiculo;

  const STATUS = ["Pendente", "Pago", "Atrasado", "Parcelado", "Isento"];
  const TAMANHO_MAX_MB = 5;
  const EXTENSOES = /\.(pdf|jpe?g|png)$/i;

  const NIVEL_BADGE = { ok: "badge-teal", atencao: "badge-amber", alerta: "badge-red" };
  const nivelDoImposto = (status) => {
    const s = P.semAcento(status);
    if (/(nao pago|pend|atras|venc|aberto|debito)/.test(s)) return "alerta";
    if (/(pago|quitad|em dia|regular|isent|ok)/.test(s)) return "ok";
    return "atencao";
  };

  function aviso(area, texto, tipo) {
    if (!area) return;
    area.textContent = texto;
    area.hidden = false;
    area.classList.remove("notice-error", "notice-success", "notice-info");
    area.classList.add(tipo === "sucesso" ? "notice-success" : tipo === "info" ? "notice-info" : "notice-error");
  }

  function desenhar(chave) {
    const card = document.querySelector(`[data-imposto="${chave}"]`);
    const dados = veiculo[chave] || {};
    if (!card) return;

    const badge = card.querySelector('[data-campo="badge"]');
    badge.textContent = dados.status || "—";
    badge.className = `badge ${NIVEL_BADGE[nivelDoImposto(dados.status)]}`;

    card.querySelector('[data-campo="valor"]').textContent =
      dados.valor != null ? P.formatarMoeda(dados.valor) : "Valor não informado";

    const form = card.querySelector('[data-form="imposto"]');
    const select = form.elements.status;
    const opcoes = STATUS.includes(dados.status) || !dados.status ? STATUS : [dados.status, ...STATUS];
    select.replaceChildren(...opcoes.map((s) => P.el("option", { value: s, text: s })));
    select.value = dados.status || "Pendente";
    form.elements.valor.value = dados.valor != null ? String(dados.valor).replace(".", ",") : "";

    card.querySelector('[data-campo="comprovante-status"]').textContent =
      dados.tem_comprovante ? "Comprovante enviado" : "Nenhum enviado";
    card.querySelector('[data-acao="ver-comprovante"]').hidden = !dados.tem_comprovante;
    card.querySelector('[data-acao="enviar-comprovante"]').textContent =
      dados.tem_comprovante ? "Substituir comprovante" : "Enviar comprovante";
  }

  function desenharTudo() {
    desenhar("ipva");
    desenhar("licenciamento");
    const geral = document.querySelector("[data-aviso-geral]");
    const pend = ["ipva", "licenciamento"].filter((c) => nivelDoImposto((veiculo[c] || {}).status) === "alerta");
    if (geral) {
      geral.hidden = pend.length === 0;
      geral.textContent = pend.length
        ? `Atenção: ${pend.map((c) => (c === "ipva" ? "IPVA" : "Licenciamento")).join(" e ")} ${pend.length > 1 ? "estão" : "está"} pendente${pend.length > 1 ? "s" : ""}. Atualize a situação quando pagar.`
        : "";
    }
  }

  // ---------- salvar situação e valor ----------
  document.querySelectorAll('[data-form="imposto"]').forEach((form) => {
    const chave = form.closest("[data-imposto]").dataset.imposto;
    const botao = form.querySelector('button[type="submit"]');

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      P.limparAviso(form);

      const status = form.elements.status.value;
      const textoValor = form.elements.valor.value.trim();
      const valor = textoValor === "" ? null : P.lerNumero(textoValor);
      if (textoValor !== "" && (valor === null || valor < 0)) {
        return P.avisar(form, "Informe um valor válido, como 1.250,00.", "erro");
      }

      P.definirCarregando(botao, true, "Salvando...");
      const resp = await P.chamarApi(`/veiculos/${veiculo.id}/impostos`, {
        metodo: "PUT",
        corpo: { [`${chave}_status`]: status, [`${chave}_valor`]: valor },
      });
      P.definirCarregando(botao, false);
      if (resp.sessaoExpirada) return;
      if (!resp.ok) return P.avisar(form, P.mensagemDeErro(resp), "erro");

      if (resp.dados.veiculo) veiculo = resp.dados.veiculo;
      desenharTudo();
      P.avisar(form, resp.dados.msg || "Salvo!", "sucesso");
    });
  });

  // ---------- comprovante ----------
  document.querySelectorAll("[data-imposto]").forEach((card) => {
    const chave = card.dataset.imposto;
    const nome = chave === "ipva" ? "IPVA" : "Licenciamento";
    const entrada = card.querySelector('input[type="file"]');
    const area = card.querySelector("[data-message-arquivo]");
    const botaoEnviar = card.querySelector('[data-acao="enviar-comprovante"]');
    const botaoVer = card.querySelector('[data-acao="ver-comprovante"]');

    botaoEnviar.addEventListener("click", async () => {
      area.hidden = true;
      const arquivo = entrada.files && entrada.files[0];
      if (!arquivo) return aviso(area, "Escolha um arquivo (PDF, JPG ou PNG).", "erro");
      if (!EXTENSOES.test(arquivo.name)) return aviso(area, "Formato não aceito. Envie PDF, JPG ou PNG.", "erro");
      if (arquivo.size > TAMANHO_MAX_MB * 1024 * 1024) return aviso(area, `O arquivo passa de ${TAMANHO_MAX_MB} MB. Envie um menor.`, "erro");

      const formData = new FormData();
      formData.append("arquivo", arquivo);
      P.definirCarregando(botaoEnviar, true, "Enviando...");
      const resp = await P.chamarApi(`/veiculos/${veiculo.id}/impostos/${chave}/comprovante`, { metodo: "POST", formData });
      P.definirCarregando(botaoEnviar, false);
      if (resp.sessaoExpirada) return;
      if (!resp.ok) return aviso(area, P.mensagemDeErro(resp), "erro");

      if (resp.dados.veiculo) veiculo = resp.dados.veiculo;
      entrada.value = "";
      desenharTudo();
      aviso(area, resp.dados.msg || "Comprovante enviado!", "sucesso");
    });

    botaoVer.addEventListener("click", async () => {
      area.hidden = true;
      P.definirCarregando(botaoVer, true, "Abrindo...");
      await P.abrirArquivo(`/veiculos/${veiculo.id}/impostos/${chave}/comprovante`, `comprovante-${nome.toLowerCase()}`);
      P.definirCarregando(botaoVer, false);
    });
  });

  desenharTudo();
})();
