from services import (
    cadastrar_usuario,
    autenticar_usuario,
    confirmar_email_usuario,
    solicitar_recuperacao_senha,
    validar_codigo_recuperacao,
    redefinir_senha
)

from validators import (
    validar_dados_cadastro,
    validar_dados_login,
    validar_nova_senha
)

from validators.exceptions import ValidationError

def cadastro_dados(dados):
    try:
        validar_dados_cadastro(dados)
    except ValidationError as e:
        return {"error": e.message}, e.status_code

    return cadastrar_usuario(dados["nome"], dados["email"], dados["senha"])


def login_dados(dados):
    try:
        validar_dados_login(dados)
    except ValidationError as e:
        return {"error": e.message}, e.status_code

    return autenticar_usuario(dados["email"], dados["senha"])

def confirmar_email_dados(token):

    return confirmar_email_usuario(token)


def esqueci_senha_dados(dados):

    if not dados.get("email"):
        return {"error": "Informe o e-mail"}, 400

    return solicitar_recuperacao_senha(dados["email"])


def _so_digitos(valor):
    return "".join(ch for ch in str(valor or "") if ch.isdigit())


def validar_codigo_dados(dados):
    """Passo 2 da recuperação: confere o código de 6 dígitos."""
    email = str(dados.get("email") or "").strip()
    codigo = _so_digitos(dados.get("codigo"))

    if not email:
        return {"error": "Informe o e-mail"}, 400
    if len(codigo) != 6:
        return {"error": "O código tem 6 números."}, 400

    return validar_codigo_recuperacao(email, codigo)


def resetar_senha_dados(dados):
    """Passo 3 da recuperação: cria a nova senha usando o token recebido no passo 2."""
    token = str(dados.get("token") or "").strip()
    if not token:
        return {"error": "Sessão expirada. Peça um novo código e tente novamente."}, 400

    try:
        validar_nova_senha(dados)
    except ValidationError as e:
        return {"error": e.message}, e.status_code

    if "confirmar_senha" in dados and dados["confirmar_senha"] != dados["nova_senha"]:
        return {"error": "As senhas não coincidem."}, 400

    return redefinir_senha(token, dados["nova_senha"])
