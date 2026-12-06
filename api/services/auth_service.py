from database import db, Usuario, CodigoRecuperacao
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from flask_jwt_extended import create_access_token
import hmac
import hashlib
import secrets
from datetime import datetime, timedelta
from flask import current_app
from utils import (
    gerar_senha_hash, 
    verificar_senha_hash, 
    gerar_token, 
    validar_token
)

from services.email_service import enviar_email_confirmacao, enviar_email_recuperacao

def cadastrar_usuario(nome, email, senha, link_confirmacao=None):
    usuario = Usuario(nome=nome, email=email, senha=gerar_senha_hash(senha), lgpd_aceite_em=datetime.utcnow())

    try:
        db.session.add(usuario)
        db.session.commit()
    except IntegrityError:
        db.session.rollback()
        return {"error": "Esse e-mail já está cadastrado"}, 409

    enviar_email_confirmacao(usuario, link_confirmacao)

    return {"msg": "Usuário cadastrado! Verifique seu e-mail para confirmar a conta."}, 201


def autenticar_usuario(email, senha):

    usuario = db.session.execute(
        select(Usuario).where(
            Usuario.email == email
        )
    ).scalar_one_or_none()

    if not usuario or not verificar_senha_hash(usuario.senha, senha):
        return {"error": "E-mail ou senha inválidos"}, 401

    if not usuario.ativo:
        return {"error": "Essa conta está desativada"}, 403

    if not usuario.verificado:
        return {"error": "Conta não verificada"}, 401

    token = create_access_token(identity=str(usuario.id))

    return {
        "msg": "Login realizado com sucesso!",
        "token": token,
        "usuario": {
            "id": usuario.id,
            "nome": usuario.nome,
            "email": usuario.email,
            "verificado": usuario.verificado,
        },
    }, 200

def confirmar_email_usuario(token):
    email = validar_token(token, salt="confirmar-email")

    if not email:
        return {"error": "Token inválido ou expirado"}, 400

    usuario = db.session.execute(select(Usuario).where(Usuario.email == email)).scalar_one_or_none()

    if not usuario:
        return {"error": "Usuário não encontrado"}, 404

    if usuario.verificado:
        return {"msg": "E-mail já estava confirmado"}, 200

    usuario.verificado = True
    db.session.commit()

    return {"msg": "E-mail confirmado com sucesso!"}, 200

# ---------- recuperação de senha com código de 6 dígitos ----------
CODIGO_VALIDADE_MIN = 15      # o código vale por 15 minutos
CODIGO_MAX_TENTATIVAS = 5     # errou 5 vezes: o código é descartado e precisa pedir outro
CODIGO_INTERVALO_S = 60       # não envia outro código antes de 60 s (evita spam de e-mail)
SALT_REDEFINIR = "redefinir-senha"
TOKEN_REDEFINIR_S = 600      # depois de confirmar o código, há 10 minutos para criar a nova senha
MSG_CODIGO_INVALIDO = "Código inválido ou expirado. Confira o código ou peça um novo."


def _hash_codigo(usuario_id, codigo):
    chave = (current_app.config.get("KEY_API") or "").encode()
    return hmac.new(chave, f"{usuario_id}:{codigo}".encode(), hashlib.sha256).hexdigest()


def solicitar_recuperacao_senha(email):
    email = (email or "").strip()
    usuario = db.session.execute(
        select(Usuario).where(Usuario.email == email)
    ).scalar_one_or_none()

    # a resposta é sempre a mesma, exista o e-mail ou não (LGPD / não revela quem tem conta)
    resposta = {"msg": "Se esse e-mail estiver cadastrado, enviamos um código de 6 dígitos."}, 200
    if not usuario or not usuario.ativo:
        return resposta

    agora = datetime.utcnow()
    existente = db.session.execute(
        select(CodigoRecuperacao).where(CodigoRecuperacao.usuario_id == usuario.id)
    ).scalars().all()
    if any((agora - c.criado_em).total_seconds() < CODIGO_INTERVALO_S for c in existente):
        return resposta  # acabou de enviar; o usuário só precisa esperar o e-mail chegar

    for c in existente:
        db.session.delete(c)

    codigo = f"{secrets.randbelow(10 ** 6):06d}"
    db.session.add(CodigoRecuperacao(
        usuario_id=usuario.id,
        codigo_hash=_hash_codigo(usuario.id, codigo),
        expira_em=agora + timedelta(minutes=CODIGO_VALIDADE_MIN),
    ))
    db.session.commit()

    enviar_email_recuperacao(usuario, codigo, CODIGO_VALIDADE_MIN)
    return resposta


def _conferir_codigo(email, codigo):
    """Confere e-mail + código de 6 dígitos. Devolve (usuario, registro, None) se estiver certo,
    ou (None, None, (resposta, status)) se não estiver. Conta as tentativas erradas."""
    email = (email or "").strip()
    usuario = db.session.execute(
        select(Usuario).where(Usuario.email == email)
    ).scalar_one_or_none()
    if not usuario:
        return None, None, ({"error": MSG_CODIGO_INVALIDO}, 400)

    registro = db.session.execute(
        select(CodigoRecuperacao).where(CodigoRecuperacao.usuario_id == usuario.id)
    ).scalars().first()
    if not registro:
        return None, None, ({"error": MSG_CODIGO_INVALIDO}, 400)

    if registro.expira_em < datetime.utcnow():
        db.session.delete(registro)
        db.session.commit()
        return None, None, ({"error": MSG_CODIGO_INVALIDO}, 400)

    if not hmac.compare_digest(registro.codigo_hash, _hash_codigo(usuario.id, codigo)):
        registro.tentativas += 1
        if registro.tentativas >= CODIGO_MAX_TENTATIVAS:
            db.session.delete(registro)
            db.session.commit()
            return None, None, ({"error": "Muitas tentativas erradas. Peça um novo código."}, 400)
        db.session.commit()
        return None, None, ({"error": MSG_CODIGO_INVALIDO}, 400)

    return usuario, registro, None


def validar_codigo_recuperacao(email, codigo):
    """Passo 2: o usuário digitou o código. Se estiver certo, devolve um 'token' de curta duração
    que autoriza o passo 3 (criar a nova senha). O código ainda NÃO é consumido aqui."""
    usuario, registro, erro = _conferir_codigo(email, codigo)
    if erro:
        return erro
    token = gerar_token(f"{usuario.id}:{registro.id}", SALT_REDEFINIR)
    return {"msg": "Código confirmado.", "token": token}, 200


def redefinir_senha(token, nova_senha):
    """Passo 3: com o token do passo 2, grava a nova senha. O código só vale uma vez."""
    dados = validar_token(token, SALT_REDEFINIR, max_age=TOKEN_REDEFINIR_S)
    erro_token = {"error": "Sessão expirada. Peça um novo código e tente novamente."}, 400
    if not dados or ":" not in str(dados):
        return erro_token
    try:
        usuario_id, registro_id = (int(x) for x in str(dados).split(":", 1))
    except ValueError:
        return erro_token

    registro = db.session.get(CodigoRecuperacao, registro_id)
    usuario = db.session.get(Usuario, usuario_id)
    if not registro or not usuario or registro.usuario_id != usuario.id or registro.expira_em < datetime.utcnow():
        return erro_token

    usuario.senha = gerar_senha_hash(nova_senha)
    db.session.delete(registro)   # o código só vale uma vez
    db.session.commit()
    return {"msg": "Senha redefinida com sucesso!"}, 200
