// nova-senha.js — precisa do auth-comum.js carregado antes.
// Passo 3 da recuperação: cria a nova senha usando o token que a tela anterior guardou.
// Chama POST /auth/resetar-senha  { token, nova_senha, confirmar_senha }

const formNovaSenha = document.querySelector('[data-form="nova-senha"]');
const avisoNovaSenha = obterAviso(formNovaSenha);
const campoNova = formNovaSenha.elements.nova_senha;
const campoConfirmar = formNovaSenha.elements.confirmar_senha;
const indicadorMatch = document.querySelector("[data-match]");

function lerToken() {
  try { return sessionStorage.getItem(CHAVE_TOKEN_REDEFINIR); } catch { return null; }
}
function apagarToken() {
  try { sessionStorage.removeItem(CHAVE_TOKEN_REDEFINIR); } catch { /* sem sessionStorage */ }
}

// Quem chegar aqui sem confirmar o código volta para o começo.
// Exceção: se a senha acabou de ser trocada e a página recarregou, vai para o login.
function senhaJaRedefinida() {
  try { return sessionStorage.getItem(CHAVE_SENHA_REDEFINIDA) === "1"; } catch { return false; }
}
if (!lerToken()) {
  window.location.replace(senhaJaRedefinida() ? PAGINA_LOGIN : PAGINA_RECUPERAR);
}

// ---------- "Mostrar senhas" ----------
document.querySelector("[data-mostrar-senha]").addEventListener("change", (e) => {
  const tipo = e.target.checked ? "text" : "password";
  campoNova.type = tipo;
  campoConfirmar.type = tipo;
});

// ---------- aviso ao vivo: as duas senhas são iguais? ----------
function atualizarIndicador() {
  if (!campoConfirmar.value) {
    indicadorMatch.textContent = "";
    indicadorMatch.className = "match";
    return;
  }
  const iguais = campoNova.value === campoConfirmar.value;
  indicadorMatch.textContent = iguais ? "As senhas são iguais." : "As senhas ainda não são iguais.";
  indicadorMatch.className = "match " + (iguais ? "ok" : "erro");
}
campoNova.addEventListener("input", atualizarIndicador);
campoConfirmar.addEventListener("input", atualizarIndicador);

// ---------- salvar ----------
formNovaSenha.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  esconderAviso(avisoNovaSenha);

  const novaSenha = campoNova.value;
  const confirmar = campoConfirmar.value;
  const erroLocal = validarSenha(novaSenha) || (novaSenha !== confirmar ? "As senhas não são iguais." : null);
  if (erroLocal) return mostrarAviso(avisoNovaSenha, erroLocal);

  const token = lerToken();
  if (!token) return window.location.replace(senhaJaRedefinida() ? PAGINA_LOGIN : PAGINA_RECUPERAR);

  const botao = formNovaSenha.querySelector('button[type="submit"]');
  definirCarregando(botao, true, "Salvando...");
  const resp = await chamarApi("/resetar-senha", {
    corpo: { token, nova_senha: novaSenha, confirmar_senha: confirmar },
  });
  definirCarregando(botao, false);

  if (!resp.ok) {
    if (resp.status === 400 && /expirou|expirada/i.test(mensagemDeErro(resp))) apagarToken();
    return mostrarAviso(avisoNovaSenha, mensagemDeErro(resp));
  }

  apagarToken();
  try { sessionStorage.setItem(CHAVE_SENHA_REDEFINIDA, "1"); } catch { /* sem sessionStorage */ }
  formNovaSenha.reset();
  formNovaSenha.querySelector('button[type="submit"]').disabled = true;
  mostrarAviso(avisoNovaSenha, (resp.dados.msg || "Senha redefinida com sucesso!") + " Redirecionando para o login...", "sucesso");
  setTimeout(() => { window.location.href = PAGINA_LOGIN; }, 2500);
});
