FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    FASTEMBED_CACHE=/app/fastembed_cache \
    EMBEDDING_MODEL=sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2

WORKDIR /app
RUN pip install --no-cache-dir \
    "fastapi>=0.115,<0.118" \
    "uvicorn>=0.34,<0.37" \
    "fastembed>=0.4,<0.9"

COPY app.py .
# Bake the ONNX model into the image so the container starts offline, then drop root.
RUN useradd --create-home --uid 1000 appuser \
    && python -c "from fastembed import TextEmbedding; m = TextEmbedding(model_name='sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2', cache_dir='/app/fastembed_cache'); print('embedding dim:', len(next(iter(m.embed(['warmup'])))))" \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8101
HEALTHCHECK --interval=10s --timeout=5s --retries=12 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8101/health', timeout=4)" || exit 1
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8101"]
