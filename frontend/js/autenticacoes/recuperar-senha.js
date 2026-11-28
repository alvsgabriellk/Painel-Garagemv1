// recuperar-senha.js — precisa do auth-comum.js carregado antes

// ---------- 1) Pedir o código por e-mail ----------
const formEsqueci = document.querySelector(".form-stack:not(.reset-form)");
const avisoEsqueci = obterAviso(formEsqueci);
const botaoEsqueci = formEsqueci.querySelector('button[type="submit"]');

formEsqueci.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderAviso(avisoEsqueci);

  const email = formEsqueci.elements.email.value.trim();
  const erroLocal = validarEmail(email);
  if (erroLocal) {
    mostrarAviso(avisoEsqueci, erroLocal);
    return;
  }

  definirCarregando(botaoEsqueci, true, "Enviando...");
  const resp = await chamarApi("/esqueci-senha", { corpo: { email } });
  definirCarregando(botaoEsqueci, false);

  if (!resp.ok) {
    mostrarAviso(avisoEsqueci, mensagemDeErro(resp));
    return;
  }

  // A API responde igual exista o e-mail ou não (de propósito, por segurança)
  mostrarAviso(
    avisoEsqueci,
    resp.dados.msg || "Se esse e-mail estiver cadastrado, enviamos as instruções.",
    "sucesso"
  );

  // facilita o passo 2: já preenche o e-mail e leva o foco para o código
  const campoEmailReset = document.querySelector(".reset-form [name='email']");
  if (campoEmailReset) campoEmailReset.value = email;
  const campoCodigo = document.querySelector(".reset-form [name='codigo']");
  if (campoCodigo) campoCodigo.focus();
});

// ---------- 2) Trocar a senha com o código de 6 dígitos ----------
const formReset = document.querySelector(".reset-form");
const avisoReset = obterAviso(formReset);
const botaoReset = formReset.querySelector('button[type="submit"]');
const campoCodigoReset = formReset.elements.codigo;

// aceita colar "482 913" ou "482-913": fica só com os números (máx. 6)
campoCodigoReset.addEventListener("input", () => {
  campoCodigoReset.value = campoCodigoReset.value.replace(/\D/g, "").slice(0, 6);
});

formReset.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderAviso(avisoReset);

  const email = formReset.elements.email.value.trim();
  const codigo = formReset.elements.codigo.value.replace(/\D/g, "");
  const novaSenha = formReset.elements.nova_senha.value;

  const erroLocal =
    validarEmail(email) ||
    (codigo.length !== 6 ? "O código tem 6 números." : null) ||
    validarSenha(novaSenha);
  if (erroLocal) {
    mostrarAviso(avisoReset, erroLocal);
    return;
  }

  definirCarregando(botaoReset, true, "Alterando...");
  const resp = await chamarApi("/resetar-senha", {
    corpo: { email, codigo, nova_senha: novaSenha },
  });
  definirCarregando(botaoReset, false);

  if (!resp.ok) {
    // 400 "Código inválido ou expirado" / "Muitas tentativas erradas"
    mostrarAviso(avisoReset, mensagemDeErro(resp));
    return;
  }

  formReset.reset();
  mostrarAviso(
    avisoReset,
    (resp.dados.msg || "Senha redefinida com sucesso!") + " Redirecionando para o login...",
    "sucesso"
  );
  setTimeout(() => {
    window.location.href = PAGINA_LOGIN;
  }, 2500);
});
