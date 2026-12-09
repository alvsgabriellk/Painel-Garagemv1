"""
Assistente do Painel Garagem (versão local, sem IA externa).

Fluxo de cada pergunta:
  1. valida a mensagem;
  2. confere se o plano do usuário inclui o assistente (Básico não tem);
  3. confere o limite diário de perguntas do plano;
  4. descobre o veículo ativo (precisa ser do usuário logado);
  5. responde via services/assistente_local.py, com dados reais do banco.
"""
from datetime import datetime, timedelta, timezone

from flask import current_app
from flask_jwt_extended import get_jwt_identity
from sqlalchemy import select

from database import db, Usuario, Veiculo, AssistenteUso
from services import assistente_local
from services.plano_service import plano_tem, normalizar_plano, PLANO_MINIMO

TAMANHO_MAX_MENSAGEM = 500

# perguntas por dia. 0 = sem acesso.
LIMITES_DIARIOS = {"free": 1, "basico": 0, "pro": 30, "premium": 100}

# Brasil não tem mais horário de verão: UTC-3 fixo evita depender do pacote tzdata no servidor
FUSO_BR = timezone(timedelta(hours=-3))


def _hoje():
    return datetime.now(FUSO_BR).date()


# ---------- limite diário ----------

def _uso_de_hoje(usuario_id):
    return db.session.execute(
        select(AssistenteUso).where(AssistenteUso.usuario_id == usuario_id, AssistenteUso.data == _hoje())
    ).scalar_one_or_none()


def _perguntas_feitas_hoje(usuario_id):
    uso = _uso_de_hoje(usuario_id)
    return uso.quantidade if uso else 0


def _registrar_uso(usuario_id):
    uso = _uso_de_hoje(usuario_id)
    if uso:
        uso.quantidade += 1
    else:
        db.session.add(AssistenteUso(usuario_id=usuario_id, data=_hoje(), quantidade=1))
    db.session.commit()


# ---------- pergunta ----------

def assistente_perguntar(dados):
    usuario_id = int(get_jwt_identity())
    usuario = db.session.get(Usuario, usuario_id)

    mensagem = str(dados.get("mensagem") or "").strip()
    if not mensagem:
        return {"error": "Digite uma pergunta."}, 400
    if len(mensagem) > TAMANHO_MAX_MENSAGEM:
        return {"error": f"Pergunta muito longa (máximo de {TAMANHO_MAX_MENSAGEM} caracteres)."}, 400

    # 1) o plano inclui o assistente?
    if not plano_tem(usuario, "assistente_ia"):
        return {
            "error": f"O assistente está disponível a partir do plano {PLANO_MINIMO['assistente_ia']}.",
            "recurso": "assistente_ia",
            "plano_minimo": PLANO_MINIMO["assistente_ia"],
        }, 403

    # 2) limite diário
    limite = LIMITES_DIARIOS.get(normalizar_plano(usuario.plano), 0)
    feitas = _perguntas_feitas_hoje(usuario_id)
    if feitas >= limite:
        plural = "pergunta" if limite == 1 else "perguntas"
        return {"error": f"Você atingiu o limite de {limite} {plural} por dia no seu plano. Volte amanhã!"}, 429

    # 3) veículo ativo (precisa ser do usuário)
    veiculos = db.session.execute(
        select(Veiculo).where(Veiculo.usuario_id == usuario_id).order_by(Veiculo.id)
    ).scalars().all()
    if not veiculos:
        return {"resposta": "Você ainda não tem um veículo cadastrado. Cadastre o seu em “Meu carro” e eu consigo responder com os seus dados."}, 200

    veiculo_id = dados.get("veiculo_id")
    ativo = veiculos[0]
    if veiculo_id not in (None, ""):
        try:
            ativo = next((v for v in veiculos if v.id == int(veiculo_id)), None)
        except (ValueError, TypeError):
            ativo = None
        if not ativo:
            return {"error": "Veículo não encontrado"}, 404

    # 4) responde
    try:
        texto = assistente_local.responder(mensagem, usuario, ativo, veiculos)
    except Exception:
        current_app.logger.exception("Assistente falhou")
        return {"error": "O assistente não conseguiu responder agora. Tente de novo em instantes."}, 503

    _registrar_uso(usuario_id)
    return {"resposta": texto, "perguntas_restantes_hoje": max(0, limite - feitas - 1)}, 200
