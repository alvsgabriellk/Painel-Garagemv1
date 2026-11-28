from datetime import datetime
from database.db import db


class CodigoRecuperacao(db.Model):
    """Código de 6 dígitos enviado por e-mail para redefinir a senha.
    Guardamos só o hash (HMAC) do código, nunca o código em si."""
    __tablename__ = "codigos_recuperacao"

    id = db.Column(db.Integer, primary_key=True)
    usuario_id = db.Column(db.Integer, db.ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False, index=True)
    codigo_hash = db.Column(db.String(64), nullable=False)
    criado_em = db.Column(db.DateTime, default=datetime.utcnow, nullable=False)
    expira_em = db.Column(db.DateTime, nullable=False)
    tentativas = db.Column(db.Integer, default=0, nullable=False)
