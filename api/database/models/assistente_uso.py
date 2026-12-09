from database.db import db


class AssistenteUso(db.Model):
    """Quantas perguntas o usuário já fez ao assistente em cada dia (limite diário, controla o custo da IA)."""
    __tablename__ = "assistente_uso"
    __table_args__ = (db.UniqueConstraint("usuario_id", "data", name="uq_assistente_uso_usuario_data"),)

    id = db.Column(db.Integer, primary_key=True)
    usuario_id = db.Column(db.Integer, db.ForeignKey("usuarios.id", ondelete="CASCADE"), nullable=False, index=True)
    data = db.Column(db.Date, nullable=False)
    quantidade = db.Column(db.Integer, default=0, nullable=False)
