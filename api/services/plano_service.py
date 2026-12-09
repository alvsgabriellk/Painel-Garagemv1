from services.acesso_service import dias_restantes_trial, trial_expirado

# Planos: free (teste de 30 dias), basico, pro, premium.
# "plus" era o nome antigo do "pro": continua valendo para quem já tem esse valor salvo no banco.
PLANOS_ANTIGOS = {"plus": "pro"}

LIMITES_POR_PLANO = {
    "free": 1,
    "basico": 2,
    "pro": 5,
    "premium": 10,
}

# preco = valor mensal em reais (número). O front formata como "R$ 34,90/mês".
PLANOS_INFO = [
    {
        "id": "free",
        "nome": "Grátis (30 dias)",
        "preco": 0,
        "limite_veiculos": 1,
        "recursos": [
            "1 veículo",
            "Todas as telas durante o teste",
            "Alertas dentro da plataforma",
        ],
    },
    {
        "id": "basico",
        "nome": "Básico",
        "preco": 34.90,
        "limite_veiculos": 2,
        "recursos": [
            "Até 2 veículos",
            "Cadastro com OCR do CRLV",
            "Alertas de óleo, correia e impostos na plataforma",
            "Histórico de manutenções, pneus e sinistros",
        ],
    },
    {
        "id": "pro",
        "nome": "Pro",
        "preco": 59.90,
        "destaque": True,
        "limite_veiculos": 5,
        "recursos": [
            "Até 5 veículos",
            "Todos os recursos do plano Básico",
            "Notificações por e-mail, WhatsApp e SMS",
            "Relatórios em CSV, planilha (Excel) e PDF",
            "Imprimir relatórios",
            "Assistente com IA",
        ],
    },
    {
        "id": "premium",
        "nome": "Premium",
        "preco": 99.90,
        "limite_veiculos": 10,
        "recursos": [
            "Até 10 veículos",
            "Todos os recursos do plano Pro",
            "PDF completo com gráficos e análise por serviço",
            "Comparativo entre veículos",
            "Projeção de gastos do ano",
            "Relatório para venda do carro",
            "Valor de mercado pela tabela FIPE",
            "Compartilhar veículo com outro motorista",
            "Mais espaço para anexos",
            "Assistente com IA ampliado",
        ],
    },
]


# Recursos liberados por plano. O teste grátis (30 dias) libera TUDO; depois que acaba, nada.
RECURSOS_PRO = {"exportar_csv", "exportar_xlsx", "exportar_pdf", "imprimir_relatorio", "assistente_ia"}
RECURSOS_PREMIUM = RECURSOS_PRO | {"exportar_pdf_completo"}
RECURSOS_POR_PLANO = {
    "free": RECURSOS_PREMIUM,   # durante o teste
    "basico": set(),
    "pro": RECURSOS_PRO,
    "premium": RECURSOS_PREMIUM,
}

# Mensagem mostrada quando o plano não inclui o recurso
PLANO_MINIMO = {
    "exportar_csv": "Pro", "exportar_xlsx": "Pro", "exportar_pdf": "Pro", "imprimir_relatorio": "Pro",
    "exportar_pdf_completo": "Premium",
    "assistente_ia": "Pro",
}


def recursos_do_usuario(usuario):
    plano = normalizar_plano(usuario.plano)
    if plano == "free" and trial_expirado(usuario):
        return set()
    return RECURSOS_POR_PLANO.get(plano, set())


def plano_tem(usuario, recurso):
    return recurso in recursos_do_usuario(usuario)


def normalizar_plano(plano):
    return PLANOS_ANTIGOS.get(plano, plano)


def limite_de_veiculos(plano):
    return LIMITES_POR_PLANO.get(normalizar_plano(plano), LIMITES_POR_PLANO["free"])


def listar_planos():
    return {"planos": PLANOS_INFO}, 200


def status_plano(usuario):
    return {
        "plano": normalizar_plano(usuario.plano),
        "limite_veiculos": limite_de_veiculos(usuario.plano),
        "trial_expirado": trial_expirado(usuario),
        "dias_restantes_trial": dias_restantes_trial(usuario),
        "recursos_liberados": sorted(recursos_do_usuario(usuario)),
    }, 200


def fazer_upgrade(usuario, novo_plano):
    if novo_plano not in LIMITES_POR_PLANO or novo_plano == "free":
        return {"error": "Plano inválido"}, 400

    # TODO: quando o pagamento existir, chamar o provedor aqui e só então trocar o plano.
    # Enquanto isso NÃO trocamos o plano (senão qualquer um ganharia plano pago de graça).
    return {"error": "Pagamento ainda não disponível. Em breve você poderá assinar por aqui."}, 501
