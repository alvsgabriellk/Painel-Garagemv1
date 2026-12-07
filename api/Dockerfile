# Imagem da API (Flask). Receita: parte de um Python pronto e acrescenta o nosso projeto.
FROM python:3.12-slim

# Tesseract = programa que "lê" fotos de CRLV (OCR), com o idioma português
RUN apt-get update \
 && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-por \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 1) instala as bibliotecas primeiro (o Docker guarda essa etapa em cache e o build fica rápido)
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 2) copia o código
COPY . .

EXPOSE 5000
CMD ["gunicorn", "--bind", "0.0.0.0:5000", "--workers", "1", "--threads", "4", "app:app"]
