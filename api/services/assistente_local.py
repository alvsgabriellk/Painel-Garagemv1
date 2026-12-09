"""
Assistente SEM IA externa: grátis, instantâneo e offline.

Entende a pergunta por palavras-chave (óleo, pneu, gastos, IPVA...) e responde com dados REAIS do banco.
As contas (somas, datas, km que faltam) são feitas aqui em Python, então os números são exatos.
Só enxerga os veículos do usuário logado.
"""
import re
import unicodedata
from datetime import datetime, timedelta, timezone

from sqlalchemy import select

from database import db, Manutencao, Pneu, Sinistro
from services.veiculo_service import _veiculo_para_json

FUSO_BR = timezone(timedelta(hours=-3))

EXEMPLOS = [
    "Qual o tipo de óleo do meu carro?",
    "Quanto falta para trocar o óleo?",
    "Quando foi a última troca de pneu?",
    "Quanto gastei nos últimos 30 dias?",
    "Quanto gastei com freios este ano?",
    "Como está o IPVA?",
]

# (trecho procurado no nome do serviço, palavras que o usuário pode usar)
TIPOS = [
    ("oleo", ["oleo", "lubrificante"]),
    ("pneu", ["pneu"]),
    ("freio", ["freio", "pastilha"]),
    ("correia", ["correia"]),
    ("bateria", ["bateria"]),
    ("filtro", ["filtro"]),
    ("revisao", ["revisao", "revisoes"]),
    ("alinhamento", ["alinhamento"]),
    ("balanceamento", ["balanceamento"]),
    ("suspensao", ["suspensao", "amortecedor"]),
    ("vela", ["vela"]),
]
STOP = {"troca", "trocar", "trocas", "manutencao", "manutencoes", "servico", "servicos", "geral", "completa",
        "completo", "periodica", "preventiva", "para", "com", "dos", "das"}


# ---------- utilidades ----------

def _norm(texto):
    sem = "".join(c for c in unicodedata.normalize("NFD", str(texto or "")) if unicodedata.category(c) != "Mn")
    return sem.lower()


def _tem(t, *padroes):
    """True se algum padrão aparece começando no início de uma palavra (pneu casa com pneus)."""
    return any(re.search(r"\b" + re.escape(p), t) for p in padroes)


def _reais(v):
    return "R$ " + f"{float(v or 0):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _km(n):
    return f"{int(n):,}".replace(",", ".") + " km"


def _dt(d):
    return d.strftime("%d/%m/%Y")


def _ha(d, hoje):
    n = (hoje - d).days
    if n == 0:
        return "hoje"
    if n == 1:
        return "ontem"
    if n > 0:
        return f"há {n} dias"
    return f"em {-n} dias"


def _plural(n, singular, plural):
    return f"{n} {singular if n == 1 else plural}"


def _periodo(t, hoje):
    """Devolve (data_de, data_ate, rotulo) ou None."""
    m = re.search(r"(\d+)\s*dias?\b", t)
    if m:
        n = int(m.group(1))
        return hoje - timedelta(days=n), hoje, f"nos últimos {n} dias"
    m = re.search(r"(\d+)\s*(mes|meses)\b", t)
    if m:
        n = int(m.group(1))
        return hoje - timedelta(days=30 * n), hoje, f"nos últimos {_plural(n, 'mês', 'meses')}"
    m = re.search(r"(\d+)\s*anos?\b", t)
    if m:
        n = int(m.group(1))
        return hoje - timedelta(days=365 * n), hoje, f"nos últimos {_plural(n, 'ano', 'anos')}"
    if _tem(t, "hoje"):
        return hoje, hoje, "hoje"
    if _tem(t, "semana"):
        return hoje - timedelta(days=7), hoje, "nos últimos 7 dias"
    if _tem(t, "mes passado", "mes anterior"):
        fim = hoje.replace(day=1) - timedelta(days=1)
        return fim.replace(day=1), fim, "no mês passado"
    if _tem(t, "este mes", "esse mes", "neste mes", "nesse mes", "mes atual"):
        return hoje.replace(day=1), hoje, "neste mês"
    if _tem(t, "ultimo mes"):
        return hoje - timedelta(days=30), hoje, "nos últimos 30 dias"
    if _tem(t, "ano passado"):
        a = hoje.year - 1
        return hoje.replace(year=a, month=1, day=1), hoje.replace(year=a, month=12, day=31), "no ano passado"
    if _tem(t, "este ano", "esse ano", "neste ano", "nesse ano", "ano atual"):
        return hoje.replace(month=1, day=1), hoje, "neste ano"
    if _tem(t, "ultimo ano"):
        return hoje - timedelta(days=365), hoje, "nos últimos 12 meses"
    return None


class Contexto:
    """Dados do usuário carregados uma vez por pergunta."""

    def __init__(self, usuario, ativo, veiculos):
        self.usuario = usuario
        self.ativo = ativo
        self.veiculos = veiculos
        self.v = _veiculo_para_json(ativo)
        self.nome = ativo.marca_modelo or "seu veículo"
        self.hoje = datetime.now(FUSO_BR).date()
        ids = [x.id for x in veiculos]
        self.todas = db.session.execute(
            select(Manutencao).where(Manutencao.veiculo_id.in_(ids))
            .order_by(Manutencao.data_manutencao.desc(), Manutencao.id.desc())
        ).scalars().all()
        self.do_ativo = [m for m in self.todas if m.veiculo_id == ativo.id]

    def tipos_do_usuario(self):
        return {m.tipo_manutencao for m in self.todas if m.tipo_manutencao}

    def filtrar(self, base, tipo=None, periodo=None):
        saida = []
        for m in base:
            if tipo and tipo not in _norm(m.tipo_manutencao):
                continue
            if periodo:
                de, ate, _ = periodo
                if not m.data_manutencao or m.data_manutencao < de or m.data_manutencao > ate:
                    continue
            saida.append(m)
        return saida


def _detectar_tipo(t, tipos_usuario):
    for chave, palavras in TIPOS:
        if _tem(t, *palavras):
            return chave
    palavras_msg = set(re.findall(r"[a-z0-9]+", t))
    for tp in tipos_usuario:
        for tok in re.findall(r"[a-z0-9]+", _norm(tp)):
            if len(tok) >= 4 and tok not in STOP and (tok in palavras_msg or tok.rstrip("s") in palavras_msg):
                return tok
    return None


def _linha_manut(m, hoje, com_veiculo=None):
    partes = [f"{m.tipo_manutencao} em {_dt(m.data_manutencao)} ({_ha(m.data_manutencao, hoje)})"]
    if m.km_manutencao:
        partes.append(f"aos {_km(m.km_manutencao)}")
    if m.valor:
        partes.append(_reais(m.valor))
    if m.oficina:
        partes.append(f"na {m.oficina}" if not _norm(m.oficina).startswith(("oficina", "auto", "mecanica")) else m.oficina)
    return ", ".join(partes)


ROTULOS = {"oleo": "óleo", "pneu": "pneus", "freio": "freios", "revisao": "revisão", "suspensao": "suspensão",
           "vela": "velas", "filtro": "filtros", "correia": "correia", "bateria": "bateria"}


def _rotulo_tipo(tipo):
    return ROTULOS.get(tipo, tipo) if tipo else "manutenção"


# ---------- respostas ----------

def _saudacao(c):
    primeiro = (c.usuario.nome or "").strip().split(" ")[0]
    return (f"Olá, {primeiro}! Sou o assistente do Painel Garagem e respondo com os dados do seu {c.nome}.\n"
            "Pode perguntar, por exemplo:\n" + "\n".join("• " + e for e in EXEMPLOS))


def _fallback(c):
    return ("Não entendi bem essa pergunta. Eu respondo sobre óleo, correia, pneus, alinhamento, IPVA, "
            "licenciamento, quilometragem, garantias, sinistros e gastos com manutenção. Tente algo como:\n"
            + "\n".join("• " + e for e in EXEMPLOS))


def _h_gastos(c, t, tipo, periodo):
    todos = _tem(t, "todos", "todas") and _tem(t, "veiculo", "carro", "meus")
    base = c.todas if todos else c.do_ativo
    regs = c.filtrar(base, tipo, periodo)
    onde = "em todos os seus veículos" if todos else f"no {c.nome}"
    com = f" com {_rotulo_tipo(tipo)}" if tipo else ""
    quando = f" {periodo[2]}" if periodo else " ao todo"
    if not regs:
        return f"Não encontrei manutenções{com}{quando} {onde}, então o gasto é {_reais(0)}."
    total = sum(float(m.valor or 0) for m in regs)
    txt = f"Você gastou {_reais(total)}{com}{quando} {onde}, em {_plural(len(regs), 'serviço', 'serviços')}."
    linhas = ["• " + _linha_manut(m, c.hoje) for m in regs[:5]]
    if linhas:
        txt += "\n" + "\n".join(linhas)
        if len(regs) > 5:
            txt += f"\n(e mais {len(regs) - 5})"
    return txt


def _h_preco(c, tipo):
    regs = c.filtrar(c.do_ativo, tipo) if tipo else []
    if regs:
        m = regs[0]
        return (f"Não sei preços de mercado, mas na última vez ({_dt(m.data_manutencao)}) você pagou "
                f"{_reais(m.valor)} em {m.tipo_manutencao}.")
    return "Não sei preços de mercado. Posso te dizer quanto você já gastou, por exemplo: “Quanto gastei com freios?”."


def _h_oleo(c, t):
    o = c.v["oleo"]
    regs = c.filtrar(c.do_ativo, "oleo")
    tipo = o.get("tipo")
    p_tipo = (f"O óleo cadastrado para o {c.nome} é {tipo}." if tipo else
              f"Você ainda não cadastrou o tipo de óleo do {c.nome}. Dá pra preencher em “Óleo e correia”; "
              "a especificação certa está no manual do veículo.")
    if regs:
        m = regs[0]
        p_ultima = (f"A última troca de óleo registrada foi em {_dt(m.data_manutencao)} ({_ha(m.data_manutencao, c.hoje)})"
                    + (f", aos {_km(m.km_manutencao)}" if m.km_manutencao else "") + ".")
    elif o.get("km_ultima_troca") is not None:
        p_ultima = f"A última troca de óleo foi aos {_km(o['km_ultima_troca'])}."
    else:
        p_ultima = "Não encontrei registro de troca de óleo."
    p_prox = _prox(c, "óleo", o)
    if _tem(t, "tipo", "qual oleo", "viscosidade", "especificacao", "que oleo"):
        partes = [p_tipo, p_prox]
    elif _tem(t, "falta", "faltam", "proxima", "proximo", "quando devo", "quando trocar", "preciso", "devo", "hora de"):
        partes = [p_prox, p_ultima]
    else:
        partes = [p_ultima, p_prox, p_tipo if tipo else ""]
    return " ".join(p for p in partes if p)


def _prox(c, nome, info):
    if info.get("km_proxima_troca") is None or not info.get("intervalo"):
        return f"Ainda não há intervalo de troca de {nome} cadastrado."
    faltam = info["km_faltam"]
    if faltam > 0:
        return (f"A próxima troca de {nome} é aos {_km(info['km_proxima_troca'])}: faltam {_km(faltam)} "
                f"(o carro está com {_km(c.v['km_atual'])}).")
    if faltam == 0:
        return f"A troca de {nome} é agora: o carro chegou aos {_km(info['km_proxima_troca'])} previstos."
    return (f"A troca de {nome} já passou do prazo em {_km(-faltam)} (era aos {_km(info['km_proxima_troca'])}). "
            "Vale trocar o quanto antes.")


def _h_correia(c, t):
    cor = c.v["correia"]
    regs = c.filtrar(c.do_ativo, "correia")
    if regs:
        m = regs[0]
        ultima = (f"A última troca de correia registrada foi em {_dt(m.data_manutencao)} ({_ha(m.data_manutencao, c.hoje)})"
                  + (f", aos {_km(m.km_manutencao)}" if m.km_manutencao else "") + ".")
    elif cor.get("km_ultima_troca") is not None:
        ultima = f"A última troca de correia foi aos {_km(cor['km_ultima_troca'])}."
    else:
        ultima = "Não encontrei registro de troca de correia."
    prox = _prox(c, "correia", cor)
    if _tem(t, "falta", "faltam", "proxima", "proximo", "quando devo", "quando trocar", "preciso", "devo", "hora de"):
        return f"{prox} {ultima}"
    return f"{ultima} {prox}"


def _h_pneu(c):
    pneus = db.session.execute(select(Pneu).where(Pneu.veiculo_id == c.ativo.id)).scalars().all()
    com_data = [p for p in pneus if p.data_troca]
    regs = c.filtrar(c.do_ativo, "pneu")
    partes = []
    if com_data:
        ult = max(p.data_troca for p in com_data)
        partes.append(f"A última troca de pneu registrada no {c.nome} foi em {_dt(ult)} ({_ha(ult, c.hoje)}).")
        partes.append("\n".join(
            f"• {p.posicao}{' (' + p.marca + ')' if p.marca else ''}: "
            + (_dt(p.data_troca) if p.data_troca else "sem data de troca") for p in pneus))
    elif pneus:
        partes.append(f"Você cadastrou {_plural(len(pneus), 'pneu', 'pneus')}, mas nenhum tem data de troca. "
                      "Preencha na tela de Pneus para eu saber.")
    if regs:
        partes.append("Nas manutenções: " + _linha_manut(regs[0], c.hoje) + ".")
    if not partes:
        return "Não encontrei registro de pneus nem de troca de pneus. Cadastre em “Pneus” ou em “Manutenções”."
    return "\n".join(partes)


def _h_alinhamento(c):
    a = c.v["alinhamento"]
    regs = c.filtrar(c.do_ativo, "alinhamento") + c.filtrar(c.do_ativo, "balanceamento")
    regs.sort(key=lambda m: m.data_manutencao or c.hoje.replace(year=2000), reverse=True)
    partes = []
    if a.get("status") or a.get("data"):
        s = f"Alinhamento do {c.nome}: {a.get('status') or 'sem status'}"
        if a.get("data"):
            d = datetime.strptime(a["data"], "%Y-%m-%d").date()
            s += f", feito em {_dt(d)} ({_ha(d, c.hoje)})"
        partes.append(s + ".")
    if regs:
        partes.append("Nas manutenções: " + _linha_manut(regs[0], c.hoje) + ".")
    return " ".join(partes) or "Não encontrei registro de alinhamento ou balanceamento."


def _imposto(c, chave, titulo):
    i = c.v[chave]
    if not i.get("status") and not i.get("valor"):
        return f"{titulo}: ainda não há informações cadastradas. Preencha em “Meu carro”."
    s = f"{titulo}: {i.get('status') or 'sem status'}"
    if i.get("valor"):
        s += f", valor {_reais(i['valor'])}"
    s += ". Comprovante anexado." if i.get("tem_comprovante") else ". Sem comprovante anexado."
    return s


def _h_sinistros(c):
    regs = db.session.execute(
        select(Sinistro).where(Sinistro.veiculo_id == c.ativo.id).order_by(Sinistro.data_ocorrido.desc())
    ).scalars().all()
    if not regs:
        return f"Nenhum sinistro registrado para o {c.nome}."
    linhas = []
    for s in regs[:5]:
        d = _dt(s.data_ocorrido) if s.data_ocorrido else "sem data"
        linhas.append(f"• {d}: {s.tipo or 'sinistro'}" + (f" em {s.local}" if s.local else "")
                      + (" (seguro acionado)" if s.seguro_acionado else ""))
    return f"O {c.nome} tem {_plural(len(regs), 'sinistro registrado', 'sinistros registrados')}:\n" + "\n".join(linhas)


def _h_garantia(c):
    ativas = []
    for m in c.do_ativo:
        if m.garantia_dias and m.data_manutencao:
            ate = m.data_manutencao + timedelta(days=m.garantia_dias)
            if ate >= c.hoje:
                ativas.append((ate, m))
    if not ativas:
        return f"Nenhuma manutenção do {c.nome} está com garantia ativa agora."
    ativas.sort(key=lambda x: x[0])
    linhas = [f"• {m.tipo_manutencao}: até {_dt(ate)} (faltam {(ate - c.hoje).days} dias)" for ate, m in ativas[:6]]
    return f"Garantias ativas do {c.nome}:\n" + "\n".join(linhas)


def _h_km(c):
    v = c.v
    s = f"O {c.nome} está com {_km(v['km_atual'])}."
    if v.get("km_compra") is not None and v["km_atual"] >= v["km_compra"]:
        s += f" Você comprou com {_km(v['km_compra'])}, ou seja, já rodou {_km(v['km_atual'] - v['km_compra'])} com ele."
    return s


def _h_dados(c):
    v = c.v
    partes = [v.get("marca_modelo") or "Veículo"]
    if v.get("ano_modelo"):
        partes[0] += f" {v['ano_modelo']}"
    if v.get("placa"):
        partes.append(f"placa {v['placa']}")
    if v.get("cor"):
        partes.append(f"cor {v['cor']}")
    if v.get("combustivel"):
        partes.append(f"combustível {v['combustivel']}")
    partes.append(_km(v["km_atual"]))
    txt = "Seu veículo: " + ", ".join(partes) + "."
    if len(c.veiculos) > 1:
        txt += f" Você tem {len(c.veiculos)} veículos cadastrados; estou respondendo sobre o ativo."
    return txt


def _h_ultima(c, tipo, periodo):
    regs = c.filtrar(c.do_ativo, tipo, periodo)
    if not regs:
        if tipo:
            return f"Não encontrei registro de {_rotulo_tipo(tipo)} nas manutenções do {c.nome}."
        return f"Ainda não há manutenções registradas para o {c.nome}."
    txt = "A última " + (f"manutenção de {_rotulo_tipo(tipo)}" if tipo else "manutenção") + f" foi: {_linha_manut(regs[0], c.hoje)}."
    if len(regs) > 1:
        txt += f" No total são {len(regs)} registros."
    return txt


def _h_quantas(c, tipo, periodo):
    regs = c.filtrar(c.do_ativo, tipo, periodo)
    com = f" de {_rotulo_tipo(tipo)}" if tipo else ""
    quando = f" {periodo[2]}" if periodo else ""
    if not regs:
        return f"Nenhuma manutenção{com}{quando} registrada no {c.nome}."
    total = sum(float(m.valor or 0) for m in regs)
    return f"Foram {_plural(len(regs), 'manutenção', 'manutenções')}{com}{quando} no {c.nome}, somando {_reais(total)}."


def _h_listar(c, tipo, periodo):
    regs = c.filtrar(c.do_ativo, tipo, periodo)
    if not regs:
        return f"Não encontrei manutenções para esse filtro no {c.nome}."
    linhas = ["• " + _linha_manut(m, c.hoje) for m in regs[:5]]
    cab = f"{'Últimas manutenções' if len(regs) > 1 else 'Manutenção'} do {c.nome}:"
    extra = f"\n(mostrando 5 de {len(regs)})" if len(regs) > 5 else ""
    return cab + "\n" + "\n".join(linhas) + extra


def _h_resumo(c):
    v = c.v
    linhas = [_h_dados(c), _prox(c, "óleo", v["oleo"]), _prox(c, "correia", v["correia"]),
              _imposto(c, "ipva", "IPVA"), _imposto(c, "licenciamento", "Licenciamento")]
    if c.do_ativo:
        linhas.append("Última manutenção: " + _linha_manut(c.do_ativo[0], c.hoje) + ".")
        linhas.append(f"Gasto total com manutenção: {_reais(sum(float(m.valor or 0) for m in c.do_ativo))}.")
    return "\n".join(linhas)


# ---------- roteador ----------

def responder(mensagem, usuario, ativo, veiculos):
    c = Contexto(usuario, ativo, veiculos)
    t = _norm(mensagem)
    palavras = re.findall(r"[a-z0-9]+", t)
    tipo = _detectar_tipo(t, c.tipos_do_usuario())
    periodo = _periodo(t, c.hoje)

    if len(palavras) <= 4 and _tem(t, "oi", "ola", "bom dia", "boa tarde", "boa noite", "e ai", "eae", "opa"):
        return _saudacao(c)
    if _tem(t, "ajuda", "o que voce faz", "o que voce sabe", "o que posso perguntar", "comandos", "como funciona"):
        return _saudacao(c)

    if _tem(t, "ipva", "licenciamento", "crlv", "imposto", "documento"):
        if _tem(t, "ipva"):
            return _imposto(c, "ipva", "IPVA")
        if _tem(t, "licenciamento", "crlv"):
            return _imposto(c, "licenciamento", "Licenciamento")
        return _imposto(c, "ipva", "IPVA") + "\n" + _imposto(c, "licenciamento", "Licenciamento")

    if _tem(t, "custa", "preco", "orcamento"):
        return _h_preco(c, tipo)

    perguntou_quanto = _tem(t, "quanto", "quantos reais") and not _tem(
        t, "falta", "faltam", "km", "rodei", "rodou", "tempo", "dias para", "ainda")
    if _tem(t, "gast", "custou", "paguei", "pagou", "valor total", "total gasto", "despesa", "investi") or perguntou_quanto:
        return _h_gastos(c, t, tipo, periodo)

    if _tem(t, "oleo", "lubrificante"):
        return _h_oleo(c, t)
    if _tem(t, "correia"):
        return _h_correia(c, t)
    if _tem(t, "pneu"):
        return _h_pneu(c)
    if _tem(t, "alinhamento", "balanceamento") and not _tem(t, "ultim", "quando foi", "quando fiz") or \
            (tipo in ("alinhamento", "balanceamento") and _tem(t, "ultim", "quando")):
        return _h_alinhamento(c)

    if _tem(t, "sinistro", "acidente", "batida", "colisao", "seguro"):
        return _h_sinistros(c)
    if _tem(t, "garantia"):
        return _h_garantia(c)
    if _tem(t, "km atual", "quilometragem", "quantos km", "quantos quilometros", "hodometro", "rodou", "rodei", "km do"):
        return _h_km(c)
    if _tem(t, "placa", "modelo", "qual meu carro", "qual o meu carro", "dados do", "meu carro", "meu veiculo", "ano do",
            "cor do", "combustivel"):
        return _h_dados(c)

    if _tem(t, "quantas", "quantidade", "quantos servicos", "quantas vezes"):
        return _h_quantas(c, tipo, periodo)
    if _tem(t, "ultim", "quando foi", "quando fiz", "quando troquei", "ja fiz", "recente"):
        if _tem(t, "manutencoes", "historico", "servicos") and not tipo:
            return _h_listar(c, tipo, periodo)
        return _h_ultima(c, tipo, periodo)
    if _tem(t, "liste", "lista", "historico", "mostre", "quais manutencoes", "manutencoes", "servicos"):
        return _h_listar(c, tipo, periodo)
    if tipo:
        return _h_ultima(c, tipo, periodo)

    if _tem(t, "resumo", "situacao", "como esta", "status", "pendencia", "pendente", "atrasad", "proxima", "proximo",
            "preciso", "tudo"):
        return _h_resumo(c)
    return _fallback(c)
