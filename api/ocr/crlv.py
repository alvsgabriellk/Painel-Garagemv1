"""
Leitura automática do CRLV.

- PDF com texto (o CRLV-e baixado do Detran/Senatran): lê o texto direto, com pypdf. Rápido e grátis.
- Foto/imagem (JPG/PNG): usa OCR com Tesseract (pytesseract). Precisa do programa "tesseract" instalado
  no servidor (no Docker: apt-get install tesseract-ocr tesseract-ocr-por). Sem ele, devolve "indisponível"
  e o front segue com o cadastro manual.
- PDF escaneado (só imagem, sem texto): peça ao usuário uma foto JPG/PNG.

Devolve só os campos que conseguiu identificar. Nada é gravado: o usuário confere e confirma no formulário.
"""
import io
import re
import unicodedata

MAX_BYTES = 10 * 1024 * 1024


class OCRIndisponivelError(Exception):
    pass


# ---------- utilitários de texto ----------
def _sem_acento(t):
    return "".join(c for c in unicodedata.normalize("NFD", t) if unicodedata.category(c) != "Mn")


def _norm(t):
    return re.sub(r"\s+", " ", _sem_acento(t).upper()).strip()


# rótulos do documento (já sem acento e em maiúsculas). Usados para saber onde um valor termina.
ROTULOS = [
    "PLACA", "EXERCICIO", "ANO FABRICACAO", "ANO MODELO", "ANO DE FABRICACAO", "NUMERO DO CRV", "CODIGO DE SEGURANCA",
    "CAT", "CODIGO RENAVAM", "RENAVAM", "NOME", "CPF", "CNPJ", "LOCAL", "DATA", "MARCA / MODELO / VERSAO",
    "MARCA/MODELO/VERSAO", "MARCA / MODELO", "MARCA/MODELO", "ESPECIE / TIPO", "ESPECIE/TIPO", "PLACA ANTERIOR",
    "CHASSI", "COR PREDOMINANTE", "COR", "COMBUSTIVEL", "CAPACIDADE", "POTENCIA", "CILINDRADA", "PESO BRUTO",
    "MOTOR", "CMT", "EIXOS", "LOTACAO", "CARROCERIA", "CATEGORIA", "OBSERVACOES", "NOME DO PROPRIETARIO",
    "CPF / CNPJ", "CPF/CNPJ", "LOCAL DE EMISSAO", "DATA DE EMISSAO", "ASSINADO DIGITALMENTE",
    # campos opcionais de uma "ficha complementar" (não existem no CRLV oficial)
    "KM ATUAL", "QUILOMETRAGEM ATUAL", "KM NA COMPRA", "KM DE COMPRA", "KM DA COMPRA", "TIPO DE OLEO",
    "INTERVALO DE TROCA DE OLEO", "INTERVALO DO OLEO", "INTERVALO DE OLEO", "INTERVALO DA CORREIA",
    "INTERVALO DE TROCA DA CORREIA", "INTERVALO CORREIA", "INTERVALO OLEO",
]
_ROTULOS_ORDENADOS = sorted(set(ROTULOS), key=len, reverse=True)


def _eh_rotulo(linha_norm):
    return any(linha_norm == r or linha_norm.rstrip(":") == r for r in _ROTULOS_ORDENADOS)


def _valor_apos(linhas, rotulos):
    """Acha a linha com um dos rótulos e devolve o valor: o que vem depois dele na mesma linha,
    ou a próxima linha que não seja outro rótulo."""
    normas = [_norm(l) for l in linhas]
    for rot in rotulos:
        for i, ln in enumerate(normas):
            if ln == rot or ln == rot + ":":
                for j in range(i + 1, min(i + 4, len(linhas))):
                    if normas[j] and not _eh_rotulo(normas[j]):
                        return linhas[j].strip()
                continue
            if ln.startswith(rot + " ") or ln.startswith(rot + ":"):
                resto = re.sub(r"^\s*:?\s*", "", ln[len(rot):])
                if resto and not _eh_rotulo(resto):
                    return resto
    return None


def _combustivel(texto):
    t = _norm(texto)
    if "ALCOOL" in t and "GASOLINA" in t or "FLEX" in t:
        return "Flex"
    if "ELETRIC" in t and ("GASOLINA" in t or "HIBRID" in t):
        return "Híbrido"
    for chave, nome in (("DIESEL", "Diesel"), ("GNV", "GNV"), ("GAS NATURAL", "GNV"), ("ELETRIC", "Elétrico"),
                        ("HIBRID", "Híbrido"), ("ETANOL", "Etanol"), ("ALCOOL", "Etanol"), ("GASOLINA", "Gasolina")):
        if chave in t:
            return nome
    return _titulo(texto)


def _titulo(t):
    if not t:
        return t
    def p(w):
        if len(w) <= 3 and w.isalpha():
            return w.upper() if w.upper() in {"VW", "GM", "BMW", "BYD", "KIA", "JAC", "GWM", "RAM", "MG"} else w.capitalize()
        if any(c.isdigit() for c in w):
            return w.upper()
        return w.capitalize()
    return " ".join(p(w) for w in re.split(r"\s+", t.strip()))


# ---------- extração de texto do arquivo ----------
def _texto_pdf(dados):
    try:
        from pypdf import PdfReader
    except ImportError:
        raise OCRIndisponivelError("Leitura de PDF indisponível no servidor.")
    try:
        leitor = PdfReader(io.BytesIO(dados))
        return "\n".join((pg.extract_text() or "") for pg in leitor.pages[:3])
    except Exception:
        raise ValueError("Não foi possível ler esse PDF.")


def _texto_imagem(dados):
    try:
        import pytesseract
        from PIL import Image, ImageOps
    except ImportError:
        raise OCRIndisponivelError(
            "A leitura de fotos ainda não está disponível. Envie o CRLV-e em PDF ou preencha manualmente."
        )
    try:
        img = Image.open(io.BytesIO(dados))
        img = ImageOps.exif_transpose(img).convert("L")
        if img.width < 1600:  # imagens pequenas rendem melhor ampliadas
            fator = 1600 / img.width
            img = img.resize((int(img.width * fator), int(img.height * fator)))
    except Exception:
        raise ValueError("Não foi possível abrir essa imagem.")
    try:
        langs = pytesseract.get_languages(config="")
        lang = "por" if "por" in langs else "eng"
        return pytesseract.image_to_string(img, lang=lang, config="--psm 6")
    except Exception:
        raise OCRIndisponivelError(
            "A leitura de fotos ainda não está disponível. Envie o CRLV-e em PDF ou preencha manualmente."
        )


# ---------- interpretação ----------
def interpretar_texto(texto):
    linhas = [l for l in (texto or "").splitlines() if l.strip()]
    plano = _norm(texto or "")
    achados = {}

    m = re.search(r"\b([A-Z]{3}[0-9][A-Z0-9][0-9]{2})\b", plano.replace("-", ""))
    if m:
        achados["placa"] = m.group(1)

    m = re.search(r"RENAVAM\D{0,40}?(\d{9,11})\b", plano)
    if m:
        achados["renavam"] = m.group(1)
    else:
        v = _valor_apos(linhas, ["CODIGO RENAVAM", "RENAVAM"])
        d = re.sub(r"\D", "", v or "")
        if 9 <= len(d) <= 11:
            achados["renavam"] = d
        else:
            # o OCR às vezes perde o rótulo: se só existe UM número de 11 dígitos no documento, é o Renavam
            soltos = set(re.findall(r"(?<![\d.\-])(\d{11})(?![\d.\-])", plano))
            if len(soltos) == 1:
                achados["renavam"] = soltos.pop()

    mm = _valor_apos(linhas, ["MARCA / MODELO / VERSAO", "MARCA/MODELO/VERSAO", "MARCA / MODELO", "MARCA/MODELO"])
    if mm:
        if "/" in mm:
            marca, _, modelo = mm.partition("/")
        else:
            marca, _, modelo = mm.partition(" ")
        if marca.strip():
            achados["marca"] = _titulo(marca)
        if modelo.strip():
            achados["modelo"] = _titulo(modelo)

    for rotulos, chave in ((["ANO MODELO"], "ano_modelo"), (["ANO FABRICACAO", "ANO DE FABRICACAO"], "ano_fabricacao")):
        v = _valor_apos(linhas, rotulos)
        m = re.search(r"\b(19[5-9]\d|20[0-4]\d)\b", v or "")
        if m:
            achados[chave] = int(m.group(1))
    if "ano_modelo" not in achados:  # rótulo e valor na mesma linha, no meio do texto
        m = re.search(r"ANO (?:DO )?MODELO\W{0,3}((?:19[5-9]|20[0-4])\d)\b", plano)
        if m:
            achados["ano_modelo"] = int(m.group(1))
    if "ano_modelo" not in achados and "ano_fabricacao" in achados:
        achados["ano_modelo"] = achados["ano_fabricacao"]

    cor = _valor_apos(linhas, ["COR PREDOMINANTE", "COR"])
    if cor and len(cor) <= 30:
        achados["cor"] = cor.strip().capitalize()

    m = re.search(r"\b([A-HJ-NPR-Z0-9]{17})\b", plano)
    if m:
        achados["chassi"] = m.group(1)

    comb = _valor_apos(linhas, ["COMBUSTIVEL"])
    if comb and len(comb) <= 40:
        achados["combustivel"] = _combustivel(comb)

    # ---- campos opcionais (ficha complementar; o CRLV oficial NÃO traz estes dados) ----
    def numero(rotulos):
        v = _valor_apos(linhas, rotulos)
        d = re.sub(r"\D", "", (v or "").split(",")[0])
        return int(d) if d else None

    for chave, rotulos in (
        ("km_atual", ["KM ATUAL", "QUILOMETRAGEM ATUAL"]),
        ("km_compra", ["KM NA COMPRA", "KM DE COMPRA", "KM DA COMPRA"]),
        ("oleo_intervalo", ["INTERVALO DE TROCA DE OLEO", "INTERVALO DO OLEO", "INTERVALO DE OLEO", "INTERVALO OLEO"]),
        ("correia_intervalo", ["INTERVALO DA CORREIA", "INTERVALO DE TROCA DA CORREIA", "INTERVALO CORREIA"]),
    ):
        n = numero(rotulos)
        if n is not None:
            achados[chave] = n

    tipo_oleo = _valor_apos(linhas, ["TIPO DE OLEO"])
    if tipo_oleo and len(tipo_oleo) <= 50:
        achados["oleo_tipo"] = " ".join(w if any(ch.isdigit() for ch in w) else w.lower() for w in tipo_oleo.strip().split())

    return achados


def extrair_dados_crlv(arquivo):
    nome = (getattr(arquivo, "filename", "") or "").lower()
    dados = arquivo.read(MAX_BYTES + 1)
    if not dados:
        raise ValueError("Arquivo vazio.")
    if len(dados) > MAX_BYTES:
        raise ValueError("Arquivo muito grande (máximo 10 MB).")

    if dados[:4] == b"%PDF" or nome.endswith(".pdf"):
        texto = _texto_pdf(dados)
        if len(texto.strip()) < 30:
            raise OCRIndisponivelError(
                "Esse PDF é uma imagem (sem texto). Envie o CRLV-e original em PDF ou uma foto JPG/PNG nítida."
            )
    else:
        texto = _texto_imagem(dados)

    return interpretar_texto(texto)
