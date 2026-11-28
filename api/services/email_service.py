from flask import current_app
from utils import gerar_token
from services.email_service_2 import enviar_email

def enviar_email_confirmacao(usuario):
    token = gerar_token(usuario.email,
    salt="confirmar-email")

    app_url = current_app.config.get("APP_URL")

    link = f"{app_url}/templates/confirmar-email/?token={token}"\
    #link = f"{app_url}/frontend/templates/confirmar-email/index.html?token={token}"\

    corpo = f"""Olá, {usuario.nome}!

    Clique no link abaixo para confirmar seu e-mail:

    {link}

    Esse link expira em 1 hora.

    Se você não criou uma conta, ignore este e-mail.
    """

    enviar_email(
        destinatario=usuario.email,
        assunto="Confirme seu e-mail",
        corpo=corpo
    )

    
def enviar_email_recuperacao(usuario, codigo, validade_min=15):
    corpo = f"""Olá, {usuario.nome}!

    Seu código para criar uma nova senha é:

    {codigo}

    Digite esse código na página de recuperação de senha. Ele vale por {validade_min} minutos e só pode ser usado uma vez.

    Se você não solicitou isso, ignore este e-mail: sua senha continua a mesma.
    """

    enviar_email(
        destinatario=usuario.email,
        assunto="Seu código de recuperação de senha",
        corpo=corpo
    )
