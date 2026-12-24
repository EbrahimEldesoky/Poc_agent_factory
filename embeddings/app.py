"""Dense embedding service for Fine Tuning RAG.

Lazily loads a multilingual sentence-embedding model (ONNX via fastembed) on
demand and exposes POST /embed {texts:[...]} -> {dim, vectors}. Unloads the
model from RAM after an idle period (EMBEDDING_IDLE_UNLOAD_SECONDS, default
300s) so an idle server does not keep ~650 MiB pinned 24/7. The model cache is
baked into the image at build time so loading never needs network.
"""
import gc
import os
import threading
import time

from fastapi import FastAPI, HTTPException
from fastembed import TextEmbedding
from pydantic import BaseModel

MODEL_NAME = os.environ.get(
    "EMBEDDING_MODEL",
    "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2",
)
CACHE_DIR = os.environ.get("FASTEMBED_CACHE", "/app/fastembed_cache")
# Keep the model warm for 15 minutes of active RAG traffic without pinning ~650 MiB
# forever on idle low-RAM servers (respects PR #48 tuning; set 0 to keep warm 24/7).
IDLE_UNLOAD_SECONDS = max(0, int(os.environ.get("EMBEDDING_IDLE_UNLOAD_SECONDS", "900")))
PRELOAD_ON_STARTUP = os.environ.get("EMBEDDING_PRELOAD", "0").strip().lower() not in ("0", "false", "no")

_lock = threading.Lock()
_model: TextEmbedding | None = None
_dim: int | None = None
_last_used_at: float = 0.0


def _get_model() -> tuple[TextEmbedding, int]:
    """Returns the loaded model (loading it from the local cache on first use)."""
    global _model, _dim, _last_used_at
    with _lock:
        if _model is None or _dim is None:
            model = TextEmbedding(model_name=MODEL_NAME, cache_dir=CACHE_DIR)
            _dim = len(next(iter(model.embed(["dimension probe"]))))
            _model = model
        _last_used_at = time.monotonic()
        return _model, _dim


def _idle_reaper() -> None:
    """Frees the ONNX model from RAM after IDLE_UNLOAD_SECONDS without /embed traffic."""
    global _model
    if IDLE_UNLOAD_SECONDS <= 0:
        return
    while True:
        time.sleep(min(30, max(5, IDLE_UNLOAD_SECONDS // 4)))
        unloaded = False
        with _lock:
            if _model is not None and _last_used_at > 0 and (time.monotonic() - _last_used_at) >= IDLE_UNLOAD_SECONDS:
                _model = None
                unloaded = True
        if unloaded:
            gc.collect()


threading.Thread(target=_idle_reaper, daemon=True, name="embedding-idle-reaper").start()
if PRELOAD_ON_STARTUP:
    threading.Thread(target=_get_model, daemon=True, name="embedding-preload").start()

app = FastAPI(title="agentfactory-embeddings")


class EmbedRequest(BaseModel):
    texts: list[str]


@app.get("/health")
def health() -> dict:
    return {"ok": True, "loaded": _model is not None, "dim": _dim, "model": MODEL_NAME}


@app.post("/embed")
def embed(req: EmbedRequest) -> dict:
    texts = [str(t)[:4000] for t in req.texts[:256]]
    if not texts:
        raise HTTPException(status_code=422, detail="texts required")
    model, dim = _get_model()
    with _lock:
        global _last_used_at
        vectors = [v.tolist() for v in model.embed(texts)]
        _last_used_at = time.monotonic()
    if len(vectors) != len(texts):
        raise HTTPException(status_code=500, detail="embedding count mismatch")
    return {"dim": dim, "vectors": vectors}
