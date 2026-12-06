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
from urllib.parse import urlparse
from flask import current_app


def _origem(url):
    p = urlparse(str(url or ""))
    return f"{p.scheme}://{p.netloc}" if p.scheme in ("http", "https") and p.netloc else ""


def link_confirmacao_confiavel(link):
    """Aceita o link enviado pelo front só se for da nossa própria aplicação (evita link para site de terceiros)."""
    p = urlparse(str(link or ""))
    if not _origem(link) or not (p.path.endswith("/confirmar-email/index.html") or p.path.endswith("/confirmar-email/")):
        return None
    origens = {_origem(o) for o in (current_app.config.get("CORS_ORIGINS") or []) if o}
    origens.add(_origem(current_app.config.get("APP_URL")))
    local = p.hostname in ("localhost", "127.0.0.1") and current_app.config.get("DEBUG")
    if _origem(link) in origens or local:
        return f"{_origem(link)}{p.path}"
    return None

def cadastro_dados(dados):
    try:
        validar_dados_cadastro(dados)
    except ValidationError as e:
        return {"error": e.message}, e.status_code

    return cadastrar_usuario(dados["nome"], dados["email"], dados["senha"],
                             link_confirmacao_confiavel(dados.get("link_confirmacao")))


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
