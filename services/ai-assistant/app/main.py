import os
from contextlib import asynccontextmanager

import httpx
import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app.agent import respond
from app.agent_control import enable, status
from app.config import load_settings
from app.hallucination import recent
from app.llm import LlmClient
from app.otel_ao import attach
from app.rag import KnowledgeBase


class Turn(BaseModel):
    role: str
    content: str = Field(max_length=500)


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=500)
    accountNumber: str = "1234567890"
    context: dict | None = None
    history: list[Turn] | None = Field(default=None, max_length=6)


class ChatResponse(BaseModel):
    intent: str
    reply: str
    language: str
    suggestedAction: dict | None = None
    entities: dict | None = None
    mode: str = "rules"
    provider: str = "off"
    sources: list[dict] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    hallucinations: list[dict] = Field(default_factory=list)


@asynccontextmanager
async def lifespan(app: FastAPI):
    attach()
    enable()
    app.state.client = httpx.AsyncClient(timeout=httpx.Timeout(25.0, connect=3.0))
    app.state.settings = load_settings()
    app.state.knowledge = KnowledgeBase()
    yield
    await app.state.client.aclose()


app = FastAPI(title="FinPay sandbox assistant", version="1.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {"status": "UP", "service": "ai-assistant"}


@app.get("/api/v1/assistant/hallucinations")
def assistant_hallucinations() -> dict:
    return {"events": recent()}


@app.get("/api/v1/assistant/status")
async def assistant_status() -> dict:
    settings = app.state.settings
    probe = await LlmClient(settings, app.state.client).probe()
    return {
        "enabled": settings.enabled,
        "provider": settings.provider,
        "model": probe.get("model") or settings.model,
        "reachable": bool(probe.get("reachable")),
        "mode": "llm" if settings.enabled and probe.get("reachable") else "rules",
        "retrieval": "lexical",
        "baseUrl": settings.base_url,
        "region": settings.region,
        "detail": settings.detail,
        "knowledge": [passage.source for passage in app.state.knowledge.passages],
        "agentControl": status()["enabled"],
        "agentControlDetail": status()["detail"],
    }


@app.post("/api/v1/chat", response_model=ChatResponse)
async def chat(body: ChatRequest) -> ChatResponse:
    result = await respond(
        app.state.client,
        app.state.settings,
        app.state.knowledge,
        body.message.strip(),
        body.accountNumber.strip(),
        body.context,
        body.history,
    )
    return ChatResponse(**result)


if __name__ == "__main__":
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",
        port=int(os.getenv("PORT", "8084")),
        reload=False,
    )
