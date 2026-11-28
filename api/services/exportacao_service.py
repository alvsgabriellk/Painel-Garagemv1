"""
Exportação do relatório de manutenção: CSV, planilha (XLSX), PDF e PDF completo (com gráficos).
Cada formato exige um recurso do plano (veja RECURSOS_POR_PLANO em plano_service.py).
Tudo é gerado aqui no servidor, então o bloqueio por plano não pode ser burlado pelo front.
"""
import csv
import io
from collections import defaultdict
from datetime import datetime

from flask_jwt_extended import get_jwt_identity
from sqlalchemy import select

from database import db, Manutencao, Veiculo, Usuario
from services.plano_service import plano_tem, PLANO_MINIMO

FORMATOS = {
    # formato: (recurso exigido, tipo MIME, extensão)
    "csv": ("exportar_csv", "text/csv; charset=utf-8", "csv"),
    "xlsx": ("exportar_xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
    "pdf": ("exportar_pdf", "application/pdf", "pdf"),
    "pdf-completo": ("exportar_pdf_completo", "application/pdf", "pdf"),
}
NOMES = {"csv": "CSV", "xlsx": "planilha (Excel)", "pdf": "PDF", "pdf-completo": "PDF completo"}
MESES_PT = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]


def _moeda(v):
    s = f"{float(v or 0):,.2f}"
    return "R$ " + s.replace(",", "X").replace(".", ",").replace("X", ".")


def _data(d):
    return d.strftime("%d/%m/%Y") if d else ""


def _coletar(veiculo, de, ate):
    itens = db.session.execute(
        select(Manutencao)
        .where(Manutencao.veiculo_id == veiculo.id, Manutencao.data_manutencao >= de, Manutencao.data_manutencao <= ate)
        .order_by(Manutencao.data_manutencao.asc(), Manutencao.id.asc())
    ).scalars().all()

    por_mes = defaultdict(float)
    por_tipo = defaultdict(lambda: [0, 0.0])
    for m in itens:
        v = float(m.valor or 0)
        por_mes[m.data_manutencao.strftime("%Y-%m")] += v
        chave = (m.tipo_manutencao or "Outros").strip()
        por_tipo[chave][0] += 1
        por_tipo[chave][1] += v

    meses = [(f"{MESES_PT[int(k[5:]) - 1]}/{k[2:4]}", round(v, 2)) for k, v in sorted(por_mes.items())]
    tipos = sorted(((n, q, round(t, 2)) for n, (q, t) in por_tipo.items()), key=lambda x: -x[2])
    total = round(sum(float(m.valor or 0) for m in itens), 2)

    # custo por km (últimos 6 meses), igual ao do relatório da tela
    from services.relatorio_service import relatorio_gerar
    resumo, status = relatorio_gerar(veiculo.id, de.isoformat(), ate.isoformat())
    custo_km = resumo.get("custo_por_km") if status == 200 else None
    return itens, meses, tipos, total, custo_km


# ---------------- CSV ----------------
def _gerar_csv(veiculo, de, ate, itens, *_):
    buf = io.StringIO()
    w = csv.writer(buf, delimiter=";")
    w.writerow(["Data", "Tipo", "Oficina", "Km", "Valor (R$)", "Garantia (dias)"])

    def seguro(t):  # evita que o Excel execute fórmulas
        t = "" if t is None else str(t)
        return "'" + t if t[:1] in "=+-@" else t

    for m in itens:
        w.writerow([_data(m.data_manutencao), seguro(m.tipo_manutencao), seguro(m.oficina),
                    int(m.km_manutencao or 0), f"{float(m.valor or 0):.2f}".replace(".", ","), m.garantia_dias or 0])
    return ("﻿" + buf.getvalue()).encode("utf-8")


# ---------------- XLSX ----------------
def _gerar_xlsx(veiculo, de, ate, itens, meses, tipos, total, custo_km):
    from openpyxl import Workbook
    from openpyxl.chart import BarChart, Reference
    from openpyxl.styles import Font, PatternFill, Alignment

    wb = Workbook()
    cab_fill = PatternFill("solid", fgColor="1F4D45")
    cab_font = Font(bold=True, color="FFFFFF")

    def cabecalho(ws, linha, nomes):
        for i, n in enumerate(nomes, 1):
            c = ws.cell(row=linha, column=i, value=n)
            c.fill, c.font = cab_fill, cab_font
            c.alignment = Alignment(horizontal="center")

    def larguras(ws, ls):
        for i, l in enumerate(ls):
            ws.column_dimensions[chr(65 + i)].width = l

    # Resumo
    ws = wb.active
    ws.title = "Resumo"
    ws["A1"], ws["A1"].font = "Relatório de manutenção", Font(bold=True, size=14)
    linhas = [
        ("Veículo", f"{veiculo.marca_modelo} {veiculo.ano_modelo}"), ("Placa", veiculo.placa),
        ("Período", f"{_data(de)} a {_data(ate)}"), ("Total gasto", float(total)),
        ("Manutenções", len(itens)), ("Custo por km (6 meses)", custo_km if custo_km is not None else "—"),
    ]
    for i, (k, v) in enumerate(linhas, 3):
        ws.cell(row=i, column=1, value=k).font = Font(bold=True)
        c = ws.cell(row=i, column=2, value=v)
        if k in ("Total gasto",) or (k.startswith("Custo") and isinstance(v, float)):
            c.number_format = '"R$" #,##0.00'
    larguras(ws, [26, 34])

    # Manutenções
    ws = wb.create_sheet("Manutenções")
    cabecalho(ws, 1, ["Data", "Tipo", "Oficina", "Km", "Valor (R$)", "Garantia (dias)"])
    for r, m in enumerate(itens, 2):
        ws.cell(row=r, column=1, value=m.data_manutencao).number_format = "DD/MM/YYYY"
        ws.cell(row=r, column=2, value=m.tipo_manutencao)
        ws.cell(row=r, column=3, value=m.oficina)
        ws.cell(row=r, column=4, value=int(m.km_manutencao or 0)).number_format = "#,##0"
        ws.cell(row=r, column=5, value=float(m.valor or 0)).number_format = '"R$" #,##0.00'
        ws.cell(row=r, column=6, value=m.garantia_dias or 0)
    if itens:
        r = len(itens) + 2
        ws.cell(row=r, column=4, value="Total").font = Font(bold=True)
        t = ws.cell(row=r, column=5, value=f"=SUM(E2:E{r - 1})")
        t.font, t.number_format = Font(bold=True), '"R$" #,##0.00'
    ws.freeze_panes = "A2"
    larguras(ws, [13, 30, 26, 12, 16, 16])

    def aba_com_grafico(titulo, cab, linhas, titulo_grafico):
        ws = wb.create_sheet(titulo)
        cabecalho(ws, 1, cab)
        for r, linha in enumerate(linhas, 2):
            for c, v in enumerate(linha, 1):
                cel = ws.cell(row=r, column=c, value=v)
                if cab[c - 1].startswith("Valor") or cab[c - 1].startswith("Total"):
                    cel.number_format = '"R$" #,##0.00'
        larguras(ws, [26, 14, 16])
        if linhas:
            graf = BarChart()
            graf.title, graf.y_axis.title, graf.legend = titulo_grafico, "R$", None
            col_valor = len(cab)
            graf.add_data(Reference(ws, min_col=col_valor, min_row=1, max_row=len(linhas) + 1), titles_from_data=True)
            graf.set_categories(Reference(ws, min_col=1, min_row=2, max_row=len(linhas) + 1))
            graf.height, graf.width = 8, 16
            ws.add_chart(graf, "E2")

    aba_com_grafico("Por mês", ["Mês", "Valor (R$)"], meses, "Gasto por mês")
    aba_com_grafico("Por tipo", ["Serviço", "Qtd.", "Total (R$)"], tipos, "Gasto por tipo de serviço")

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# ---------------- PDF ----------------
def _gerar_pdf(veiculo, de, ate, itens, meses, tipos, total, custo_km, completo=False):
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
    from reportlab.graphics.shapes import Drawing
    from reportlab.graphics.charts.barcharts import VerticalBarChart, HorizontalBarChart
    from xml.sax.saxutils import escape

    verde = colors.HexColor("#1F4D45")
    estilos = getSampleStyleSheet()
    h1 = ParagraphStyle("h1", parent=estilos["Heading1"], textColor=verde, fontSize=18, spaceAfter=2)
    h2 = ParagraphStyle("h2", parent=estilos["Heading2"], textColor=verde, fontSize=13, spaceBefore=10, spaceAfter=4)
    normal = ParagraphStyle("n", parent=estilos["Normal"], fontSize=9.5, leading=13)
    pequeno = ParagraphStyle("p", parent=estilos["Normal"], fontSize=8, textColor=colors.grey)

    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm, bottomMargin=16 * mm,
                            title="Relatório de manutenção")
    el = [Paragraph("garagem.", pequeno), Paragraph("Relatório de manutenção", h1),
          Paragraph(escape(f"{veiculo.marca_modelo} {veiculo.ano_modelo} · Placa {veiculo.placa}"), normal),
          Paragraph(f"Período: {_data(de)} a {_data(ate)}", normal), Spacer(1, 6)]

    resumo = [["Total gasto", "Manutenções", "Custo por km (6 meses)"],
              [_moeda(total), str(len(itens)), (_moeda(custo_km) + "/km") if custo_km is not None else "—"]]
    t = Table(resumo, colWidths=[58 * mm] * 3)
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), verde), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                           ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTSIZE", (0, 1), (-1, 1), 13),
                           ("ALIGN", (0, 0), (-1, -1), "CENTER"), ("BOX", (0, 0), (-1, -1), 0.5, colors.lightgrey),
                           ("TOPPADDING", (0, 0), (-1, -1), 6), ("BOTTOMPADDING", (0, 0), (-1, -1), 6)]))
    el += [t]

    if completo and meses:
        el.append(Paragraph("Gasto por mês", h2))
        d = Drawing(170 * mm, 62 * mm)
        g = VerticalBarChart()
        g.x, g.y, g.width, g.height = 12 * mm, 10 * mm, 150 * mm, 46 * mm
        g.data = [[v for _, v in meses]]
        g.categoryAxis.categoryNames = [n for n, _ in meses]
        g.bars[0].fillColor = verde
        g.barWidth = min(14 * mm, (150 * mm / max(len(meses), 1)) * 0.55)
        g.groupSpacing = g.barWidth * 0.7
        g.valueAxis.valueMin = 0
        g.valueAxis.labels.fontSize = 7
        g.categoryAxis.labels.fontSize = 7
        d.add(g)
        el.append(d)

    if completo and tipos:
        el.append(Paragraph("Gasto por tipo de serviço", h2))
        linhas = [["Serviço", "Qtd.", "Total", "% do gasto"]]
        for n, q, v in tipos:
            linhas.append([Paragraph(escape(n), normal), str(q), _moeda(v), f"{(v / total * 100) if total else 0:.0f}%"])
        t = Table(linhas, colWidths=[78 * mm, 20 * mm, 40 * mm, 30 * mm], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), verde), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                               ("FONTSIZE", (0, 0), (-1, -1), 9), ("ALIGN", (1, 0), (-1, -1), "RIGHT"),
                               ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F3F7F5")]),
                               ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
        el.append(t)

    el.append(Paragraph("Manutenções do período", h2))
    if itens:
        linhas = [["Data", "Serviço", "Oficina", "Km", "Valor"]]
        for m in itens:
            linhas.append([_data(m.data_manutencao), Paragraph(escape(m.tipo_manutencao or ""), normal),
                           Paragraph(escape(m.oficina or "—"), normal), f"{int(m.km_manutencao or 0):,}".replace(",", "."),
                           _moeda(m.valor)])
        linhas.append(["", "", "", "Total", _moeda(total)])
        t = Table(linhas, colWidths=[24 * mm, 56 * mm, 44 * mm, 22 * mm, 28 * mm], repeatRows=1)
        t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), verde), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                               ("FONTSIZE", (0, 0), (-1, -1), 9), ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
                               ("ROWBACKGROUNDS", (0, 1), (-1, -2), [colors.white, colors.HexColor("#F3F7F5")]),
                               ("FONTNAME", (3, -1), (-1, -1), "Helvetica-Bold"), ("LINEABOVE", (0, -1), (-1, -1), 0.8, verde),
                               ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]))
        el.append(t)
    else:
        el.append(Paragraph("Nenhuma manutenção registrada neste período.", normal))

    el += [Spacer(1, 10), Paragraph(f"Gerado em {datetime.now().strftime('%d/%m/%Y %H:%M')} pelo garagem.", pequeno)]
    doc.build(el)
    return buf.getvalue()


def exportar_relatorio(veiculo_id, formato, data_de=None, data_ate=None):
    """Devolve (conteudo_bytes, mime, nome_do_arquivo) ou ({"error": ...}, status)."""
    if formato not in FORMATOS:
        return {"error": "Formato inválido. Use: csv, xlsx, pdf ou pdf-completo"}, 400

    usuario_id = int(get_jwt_identity())
    usuario = db.session.get(Usuario, usuario_id)
    recurso, mime, ext = FORMATOS[formato]
    if not plano_tem(usuario, recurso):
        return {
            "error": f"Exportar em {NOMES[formato]} está disponível a partir do plano {PLANO_MINIMO[recurso]}.",
            "recurso": recurso, "plano_minimo": PLANO_MINIMO[recurso],
        }, 403

    veiculo = db.session.execute(
        select(Veiculo).where(Veiculo.id == veiculo_id, Veiculo.usuario_id == usuario_id)
    ).scalar_one_or_none()
    if not veiculo:
        return {"error": "Veículo não encontrado"}, 404

    hoje = datetime.utcnow().date()
    try:
        de = datetime.strptime(data_de, "%Y-%m-%d").date() if data_de else hoje.replace(day=1)
        ate = datetime.strptime(data_ate, "%Y-%m-%d").date() if data_ate else hoje
    except ValueError:
        return {"error": "Data inválida. Use o formato AAAA-MM-DD"}, 400
    if de > ate:
        return {"error": "A data inicial não pode ser depois da final"}, 400

    itens, meses, tipos, total, custo_km = _coletar(veiculo, de, ate)
    if formato == "csv":
        conteudo = _gerar_csv(veiculo, de, ate, itens)
    elif formato == "xlsx":
        conteudo = _gerar_xlsx(veiculo, de, ate, itens, meses, tipos, total, custo_km)
    else:
        conteudo = _gerar_pdf(veiculo, de, ate, itens, meses, tipos, total, custo_km, completo=(formato == "pdf-completo"))

    sufixo = "-completo" if formato == "pdf-completo" else ""
    nome = f"relatorio{sufixo}-{veiculo.placa}-{de.isoformat()}_a_{ate.isoformat()}.{ext}"
    return (conteudo, mime, nome), 200
