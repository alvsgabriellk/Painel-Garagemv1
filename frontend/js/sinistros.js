// sinistros.js — ocorrências do veículo ativo (colisão, furto, incêndio...), com fotos e boletim de ocorrência
// Precisa do sessao.js e do painel-comum.js carregados antes.
//
// HTML esperado (veja sinistros.html): [data-lista="sinistros"], [data-vazio], [data-aviso-geral],
//   #formulario-sinistro com <form data-form="sinistro"> (tipo, data_ocorrido, local, descricao, seguro_acionado),
//   [data-acao="novo-sinistro" | "cancelar-sinistro"].
//
// Rotas usadas:
//   GET    /veiculos/<id>/sinistros
//   POST   /veiculos/<id>/sinistros                     { tipo, data_ocorrido, local, descricao, seguro_acionado }
//   DELETE /veiculos/<id>/sinistros/<sid>
//   POST   /veiculos/<id>/sinistros/<sid>/fotos | /bo   (multipart, campo "arquivo")
//   GET    /veiculos/<id>/sinistros/<sid>/fotos/<fid> | /bo   (protegidos: baixados com fetch + token)

(async () => {
  const P = window.GaragemPainel;
  if (!P) { console.error("sinistros.js: carregue o painel-comum.js antes."); return; }

  const ctx = await P.carregarContexto();
  if (!ctx || !P.exigirVeiculo(ctx)) return;
  const veiculo = ctx.veiculo;
  const base = `/veiculos/${veiculo.id}/sinistros`;

  const TAMANHO_MAX_MB = 5;
  const FOTO_OK = /\.(jpe?g|png)$/i;
  const BO_OK = /\.(pdf|jpe?g|png)$/i;

  const lista = document.querySelector('[data-lista="sinistros"]');
  const vazio = document.querySelector("[data-vazio]");
  const geral = document.querySelector("[data-aviso-geral]");
  const areaForm = document.getElementById("formulario-sinistro");
  const form = document.querySelector('[data-form="sinistro"]');
  let sinistros = [];

  const ICONES = { "Colisão": "💥", "Furto/roubo": "🚨", "Incêndio": "🔥", "Alagamento": "🌊", "Outro": "📋" };

  function erroGeral(texto) {
    if (!geral) return P.toast(texto, "erro");
    geral.hidden = false; geral.className = "notice notice-error"; geral.textContent = texto;
  }

  function validarArquivo(arquivo, regex, nomeFormatos) {
    if (!arquivo) return "Escolha um arquivo.";
    if (!regex.test(arquivo.name)) return `Formato não aceito. Envie ${nomeFormatos}.`;
    if (arquivo.size > TAMANHO_MAX_MB * 1024 * 1024) return `O arquivo passa de ${TAMANHO_MAX_MB} MB.`;
    return null;
  }

  // Botão que abre o seletor de arquivo, valida e envia
  function botaoUpload(rotulo, regex, formatos, caminho, aoConcluir) {
    const entrada = P.el("input", { type: "file", accept: formatos.accept, hidden: true });
    const botao = P.el("button", { type: "button", class: "button secondary", text: rotulo });
    botao.addEventListener("click", () => entrada.click());
    entrada.addEventListener("change", async () => {
      const arquivo = entrada.files && entrada.files[0];
      if (!arquivo) return;
      const erro = validarArquivo(arquivo, regex, formatos.texto);
      if (erro) { entrada.value = ""; return P.toast(erro, "erro"); }
      const formData = new FormData();
      formData.append("arquivo", arquivo);
      P.definirCarregando(botao, true, "Enviando...");
      const resp = await P.chamarApi(caminho, { metodo: "POST", formData });
      P.definirCarregando(botao, false);
      entrada.value = "";
      if (resp.sessaoExpirada) return;
      if (!resp.ok) return P.toast(P.mensagemDeErro(resp), "erro");
      aoConcluir(resp.dados);
    });
    return P.el("span", {}, botao, entrada);
  }

  function substituir(novo) {
    if (!novo) return;
    sinistros = sinistros.map((s) => (s.id === novo.id ? novo : s));
    desenhar();
  }

  function miniatura(s, foto) {
    const img = P.el("img", { alt: "Foto do sinistro", loading: "lazy" });
    const botao = P.el("button", { type: "button", class: "foto-mini", "aria-label": "Ampliar foto" }, img);
    const caminho = `${base}/${s.id}/fotos/${foto.id}`;
    // A foto é protegida por token: buscamos com fetch e usamos um endereço local (blob:)
    P.buscarBlob(caminho).then((r) => {
      if (r.ok) img.src = URL.createObjectURL(r.blob);
      else botao.classList.add("erro");
    });
    botao.addEventListener("click", async () => {
      const r = await P.buscarBlob(caminho);
      if (r.ok) P.mostrarImagem(r.blob, "Foto do sinistro");
      else if (!r.sessaoExpirada) P.toast(r.erro || "Não foi possível abrir a foto.", "erro");
    });
    return botao;
  }

  function botaoExcluir(s) {
    const botao = P.el("button", { type: "button", class: "button secondary perigo", text: "Excluir" });
    let armado = null;
    botao.addEventListener("click", async () => {
      if (!armado) {
        botao.textContent = "Confirmar exclusão?";
        botao.classList.add("armado");
        armado = setTimeout(() => { armado = null; botao.textContent = "Excluir"; botao.classList.remove("armado"); }, 4000);
        return;
      }
      clearTimeout(armado);
      P.definirCarregando(botao, true, "Excluindo...");
      const resp = await P.chamarApi(`${base}/${s.id}`, { metodo: "DELETE" });
      if (resp.sessaoExpirada) return;
      if (!resp.ok) { P.definirCarregando(botao, false); armado = null; botao.classList.remove("armado"); return P.toast(P.mensagemDeErro(resp), "erro"); }
      sinistros = sinistros.filter((x) => x.id !== s.id);
      desenhar();
      P.toast("Sinistro removido.", "sucesso", 3000);
    });
    return botao;
  }

  function cartao(s) {
    const fotos = s.fotos || [];
    const verBo = P.el("button", { type: "button", class: "button secondary", text: "Ver B.O." });
    verBo.addEventListener("click", async () => {
      P.definirCarregando(verBo, true, "Abrindo...");
      await P.abrirArquivo(`${base}/${s.id}/bo`, "boletim-de-ocorrencia");
      P.definirCarregando(verBo, false);
    });

    return P.el("article", { class: "card sinistro", "data-sinistro": s.id },
      P.el("div", { class: "card-head" },
        P.el("h2", {}, P.el("span", { class: "sinistro-icone", "aria-hidden": "true", text: ICONES[s.tipo] || "📋" }), ` ${s.tipo}`),
        P.el("div", { class: "badges" },
          P.el("span", { class: `badge ${s.seguro_acionado ? "badge-teal" : "badge-neutral"}`, text: s.seguro_acionado ? "Seguro acionado" : "Sem seguro" }),
          P.el("span", { class: `badge ${s.bo_anexado ? "badge-teal" : "badge-amber"}`, text: s.bo_anexado ? "B.O. anexado" : "Sem B.O." }))),
      P.el("div", { class: "kv-list" },
        P.el("div", {}, P.el("span", { text: "Data" }), P.el("strong", { text: P.formatarData(s.data_ocorrido) })),
        P.el("div", {}, P.el("span", { text: "Local" }), P.el("strong", { text: s.local || "Não informado" }))),
      s.descricao ? P.el("p", { class: "sinistro-descricao", text: s.descricao }) : null,
      fotos.length ? P.el("div", { class: "fotos" }, fotos.map((f) => miniatura(s, f))) : P.el("p", { class: "small", text: "Nenhuma foto anexada." }),
      P.el("div", { class: "row-actions wrap" },
        botaoUpload("Adicionar foto", FOTO_OK, { accept: ".jpg,.jpeg,.png,image/jpeg,image/png", texto: "JPG ou PNG" },
          `${base}/${s.id}/fotos`, (d) => { substituir(d.sinistro); P.toast("Foto adicionada!", "sucesso", 3000); }),
        botaoUpload(s.bo_anexado ? "Trocar B.O." : "Anexar B.O.", BO_OK, { accept: ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png", texto: "PDF, JPG ou PNG" },
          `${base}/${s.id}/bo`, (d) => { substituir(d.sinistro); P.toast("B.O. anexado!", "sucesso", 3000); }),
        s.bo_anexado ? verBo : null,
        botaoExcluir(s)));
  }

  function desenhar() {
    const ordenados = [...sinistros].sort((a, b) => String(b.data_ocorrido).localeCompare(String(a.data_ocorrido)) || b.id - a.id);
    lista.replaceChildren(...ordenados.map(cartao));
    if (vazio) vazio.hidden = sinistros.length > 0;
  }

  // ---------- formulário ----------
  function abrirForm(sim) {
    areaForm.hidden = !sim;
    if (sim) {
      form.reset();
      P.limparAviso(form);
      form.elements.data_ocorrido.max = P.hojeISO();
      form.elements.data_ocorrido.value = P.hojeISO();
      areaForm.scrollIntoView({ behavior: "smooth", block: "start" });
      form.elements.tipo.focus();
    }
  }
  document.querySelector('[data-acao="novo-sinistro"]').addEventListener("click", () => abrirForm(areaForm.hidden));
  document.querySelector('[data-acao="cancelar-sinistro"]').addEventListener("click", () => abrirForm(false));

  const botaoSalvar = form.querySelector('button[type="submit"]');
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    P.limparAviso(form);
    const tipo = form.elements.tipo.value;
    const data = form.elements.data_ocorrido.value.trim();
    const local = form.elements.local.value.trim();
    const descricao = form.elements.descricao.value.trim();

    if (!P.dataValida(data)) return P.avisar(form, "Informe a data do ocorrido.", "erro");
    if (data > P.hojeISO()) return P.avisar(form, "A data do ocorrido não pode ser no futuro.", "erro");
    if (local && local.length < 2) return P.avisar(form, "O local deve ter ao menos 2 caracteres.", "erro");

    const corpo = { tipo, data_ocorrido: data, seguro_acionado: form.elements.seguro_acionado.checked };
    if (local) corpo.local = local;
    if (descricao) corpo.descricao = descricao;

    P.definirCarregando(botaoSalvar, true, "Salvando...");
    const resp = await P.chamarApi(base, { metodo: "POST", corpo });
    P.definirCarregando(botaoSalvar, false);
    if (resp.sessaoExpirada) return;
    if (!resp.ok) return P.avisar(form, P.mensagemDeErro(resp), "erro");

    if (resp.dados.sinistro) sinistros.push(resp.dados.sinistro);
    desenhar();
    abrirForm(false);
    P.toast("Sinistro registrado. Anexe fotos e o B.O. quando tiver.", "sucesso", 5000);
  });

  // ---------- carga inicial ----------
  const resp = await P.chamarApi(base);
  if (resp.sessaoExpirada) return;
  if (!resp.ok) return erroGeral(P.mensagemDeErro(resp));
  sinistros = resp.dados.sinistros || [];
  desenhar();
})();
