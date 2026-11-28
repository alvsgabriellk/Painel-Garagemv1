"""
Migração mínima: o db.create_all() cria tabelas novas, mas NÃO acrescenta colunas novas em tabelas que já existem.
Aqui acrescentamos, se faltarem, as colunas adicionadas depois da primeira versão (SQLite e PostgreSQL).
Para mudanças maiores no futuro, use o Flask-Migrate.
"""
from sqlalchemy import inspect, text

# (tabela, coluna, tipo SQL)
COLUNAS_NOVAS = [
    ("veiculos", "combustivel", "VARCHAR(30)"),
]


def garantir_colunas(db):
    inspetor = inspect(db.engine)
    tabelas = set(inspetor.get_table_names())
    for tabela, coluna, tipo in COLUNAS_NOVAS:
        if tabela not in tabelas:
            continue
        existentes = {c["name"] for c in inspetor.get_columns(tabela)}
        if coluna not in existentes:
            with db.engine.begin() as conexao:
                conexao.execute(text(f'ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo}'))
