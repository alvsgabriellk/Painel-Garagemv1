from flask import request, jsonify
from flask_jwt_extended import jwt_required
from routes import assistente_bp
from controllers.assistente_controller import assistente_dados


@assistente_bp.route("/perguntar", methods=["POST"])
@jwt_required()
def perguntar_assistente():
    dados = request.get_json(silent=True) or {}
    resposta, status = assistente_dados(dados)
    return jsonify(resposta), status
