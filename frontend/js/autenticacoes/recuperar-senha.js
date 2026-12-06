// recuperar-senha.js — precisa do auth-comum.js carregado antes.
//
// Fluxo em 3 telas:
//   1) esta página, passo "e-mail"   -> POST /auth/esqueci-senha   (a API envia o código de 6 dígitos)
//   2) esta página, passo "código"   -> POST /auth/validar-codigo  (se estiver certo, a API devolve um token)
//   3) ../nova-senha/                -> POST /auth/resetar-senha   (usa o token para gravar a nova senha)

const passoEmail = document.querySelector('[data-passo="email"]');
const passoCodigo = document.querySelector('[data-passo="codigo"]');
const formEmail = document.querySelector('[data-form="email"]');
const formCodigo = document.querySelector('[data-form="codigo"]');
const campoCodigo = formCodigo.elements.codigo;
const botaoReenviar = document.querySelector("[data-reenviar]");
const botaoTrocarEmail = document.querySelector("[data-trocar-email]");

const avisoEmail = obterAviso(formEmail);
const avisoCodigo = obterAviso(formCodigo);
const SEGUNDOS_ENTRE_ENVIOS = 60; // a API também só envia 1 código por minuto

let emailInformado = "";
let cronometro = null;
const VALIDADE_PASSO_MS = 15 * 60 * 1000; // o código vale 15 min

// Lembra do passo "código" para sobreviver a um recarregamento da página
function guardarPasso(email, enviadoEm) {
  try { sessionStorage.removeItem(CHAVE_SENHA_REDEFINIDA); } catch { /* sem sessionStorage */ }
  try { sessionStorage.setItem(CHAVE_PASSO_RECUPERACAO, JSON.stringify({ email, enviadoEm })); } catch { /* sem sessionStorage */ }
}
function limparPasso() {
  try { sessionStorage.removeItem(CHAVE_PASSO_RECUPERACAO); } catch { /* sem sessionStorage */ }
}

// ---------- navegação entre os dois passos desta página ----------
function mostrarPasso(nome) {
  passoEmail.hidden = nome !== "email";
  passoCodigo.hidden = nome !== "codigo";
  if (nome === "codigo") campoCodigo.focus();
  else formEmail.elements.email.focus();
}

// Botão "Reenviar código": espera 60 s entre um envio e outro
function iniciarEspera(segundos = SEGUNDOS_ENTRE_ENVIOS) {
  let restante = segundos;
  clearInterval(cronometro);
  botaoReenviar.disabled = true;
  const atualizar = () => {
    botaoReenviar.textContent = restante > 0 ? `Reenviar código (${restante}s)` : "Reenviar código";
    botaoReenviar.disabled = restante > 0;
    if (restante <= 0) clearInterval(cronometro);
    restante -= 1;
  };
  atualizar();
  cronometro = setInterval(atualizar, 1000);
}

// ---------- 1) pedir o código ----------
async function pedirCodigo(email, botao, aviso) {
  const resp = await chamarApi("/esqueci-senha", { corpo: { email } });
  if (!resp.ok) {
    mostrarAviso(aviso, mensagemDeErro(resp));
    return false;
  }
  return true; // a API responde igual exista o e-mail ou não (de propósito, por segurança)
}

formEmail.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderAviso(avisoEmail);

  const email = formEmail.elements.email.value.trim();
  const erroLocal = validarEmail(email);
  if (erroLocal) return mostrarAviso(avisoEmail, erroLocal);

  const botao = formEmail.querySelector('button[type="submit"]');
  definirCarregando(botao, true, "Enviando...");
  const enviou = await pedirCodigo(email, botao, avisoEmail);
  definirCarregando(botao, false);
  if (!enviou) return;

  emailInformado = email;
  document.querySelector("[data-email-enviado]").textContent = email;
  campoCodigo.value = "";
  esconderAviso(avisoCodigo);
  guardarPasso(email, Date.now());
  mostrarPasso("codigo");
  iniciarEspera();
});

botaoReenviar.addEventListener("click", async () => {
  esconderAviso(avisoCodigo);
  botaoReenviar.disabled = true;
  const enviou = await pedirCodigo(emailInformado, botaoReenviar, avisoCodigo);
  if (enviou) guardarPasso(emailInformado, Date.now());
  if (enviou) mostrarAviso(avisoCodigo, "Pronto! Se o e-mail estiver cadastrado, um novo código foi enviado.", "sucesso");
  iniciarEspera();
});

botaoTrocarEmail.addEventListener("click", () => {
  clearInterval(cronometro);
  limparPasso();
  esconderAviso(avisoEmail);
  mostrarPasso("email");
});

// ---------- 2) confirmar o código ----------
// aceita colar "482 913" ou "482-913": fica só com os números (máx. 6)
campoCodigo.addEventListener("input", () => {
  campoCodigo.value = campoCodigo.value.replace(/\D/g, "").slice(0, 6);
});

formCodigo.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderAviso(avisoCodigo);

  const codigo = campoCodigo.value.replace(/\D/g, "");
  if (codigo.length !== 6) return mostrarAviso(avisoCodigo, "O código tem 6 números.");

  const botao = formCodigo.querySelector('button[type="submit"]');
  definirCarregando(botao, true, "Conferindo...");
  const resp = await chamarApi("/validar-codigo", { corpo: { email: emailInformado, codigo } });
  definirCarregando(botao, false);

  if (!resp.ok) {
    // 400 "Código inválido ou expirado" / "Muitas tentativas erradas. Peça um novo código."
    return mostrarAviso(avisoCodigo, mensagemDeErro(resp));
  }

  try {
    sessionStorage.setItem(CHAVE_TOKEN_REDEFINIR, resp.dados.token);
  } catch {
    return mostrarAviso(avisoCodigo, "Seu navegador bloqueou o armazenamento temporário. Libere-o e tente de novo.");
  }
  limparPasso();
  mostrarAviso(avisoCodigo, "Código confirmado! Abrindo a próxima etapa...", "sucesso");
  window.location.href = PAGINA_NOVA_SENHA;
});

// ---------- se a página recarregou com o código já enviado, volta direto para o passo do código ----------
(() => {
  try {
    const salvo = JSON.parse(sessionStorage.getItem(CHAVE_PASSO_RECUPERACAO) || "null");
    if (!salvo || !salvo.email || Date.now() - salvo.enviadoEm > VALIDADE_PASSO_MS) return limparPasso();
    emailInformado = salvo.email;
    document.querySelector("[data-email-enviado]").textContent = salvo.email;
    mostrarPasso("codigo");
    const restante = Math.ceil(SEGUNDOS_ENTRE_ENVIOS - (Date.now() - salvo.enviadoEm) / 1000);
    iniciarEspera(Math.max(restante, 0));
  } catch { /* sem sessionStorage: começa do passo 1 */ }
})();
