"""Dense embedding service for Fine Tuning RAG.

Loads a multilingual sentence-embedding model (ONNX via fastembed) once at
startup and exposes POST /embed {texts:[...]} -> {dim, vectors}. The model
cache is baked into the image at build time so startup never needs network.
"""
import os

from fastapi import FastAPI, HTTPException
from fastembed import TextEmbedding
from pydantic import BaseModel

MODEL_NAME = os.environ.get(
    "EMBEDDING_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)
CACHE_DIR = os.environ.get("FASTEMBED_CACHE", "/app/fastembed_cache")

_model = TextEmbedding(model_name=MODEL_NAME, cache_dir=CACHE_DIR)
_dim = len(next(iter(_model.embed(["dimension probe"]))))

app = FastAPI(title="agentfactory-embeddings")


class EmbedRequest(BaseModel):
    texts: list[str]


@app.get("/health")
def health() -> dict:
    return {"ok": True, "dim": _dim, "model": MODEL_NAME}


@app.post("/embed")
def embed(req: EmbedRequest) -> dict:
    texts = [str(t)[:4000] for t in req.texts[:256]]
    if not texts:
        raise HTTPException(status_code=422, detail="texts required")
    vectors = [v.tolist() for v in _model.embed(texts)]
    if len(vectors) != len(texts):
        raise HTTPException(status_code=500, detail="embedding count mismatch")
    return {"dim": _dim, "vectors": vectors}
