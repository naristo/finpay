import os
import re
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    provider: str
    base_url: str
    api_key: str
    model: str
    embedding_model: str
    enabled: bool
    region: str
    detail: str


def load_settings() -> Settings:
    requested = os.getenv("LLM_PROVIDER", "auto").strip().lower() or "auto"
    if requested not in {"auto", "lmstudio", "openai", "bedrock", "off"}:
        requested = "auto"

    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    studio_key = os.getenv("LM_STUDIO_API_KEY", "").strip()
    explicit = _clean_base(os.getenv("LLM_BASE_URL", ""))
    openai_base = _clean_base(os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1"))
    studio_base = _clean_base(os.getenv("LM_STUDIO_BASE_URL", "http://host.docker.internal:1234/v1"))
    region = _clean_region(os.getenv("AWS_REGION", "") or os.getenv("AWS_DEFAULT_REGION", ""))
    raw_model = os.getenv("LLM_MODEL", "").strip()
    model = _clean_model(raw_model)

    provider = requested
    if requested == "auto":
        if _bedrock_configured(region, model):
            provider = "bedrock"
        else:
            provider = "openai" if openai_key else "lmstudio"
    if requested == "off":
        provider = "off"

    detail = ""
    if provider == "openai":
        base_url = explicit or openai_base
        api_key = openai_key
        chosen_model = raw_model
    elif provider == "lmstudio":
        base_url = explicit or studio_base
        api_key = studio_key
        chosen_model = raw_model
    elif provider == "bedrock":
        base_url = ""
        api_key = ""
        chosen_model = model
        if not region:
            detail = "region required"
        elif not model:
            detail = "model required"
    else:
        base_url = ""
        api_key = ""
        chosen_model = raw_model

    enabled = provider in {"openai", "lmstudio"} and base_url.startswith(("http://", "https://"))
    if provider == "openai" and not api_key:
        enabled = False
    if provider == "bedrock":
        enabled = detail == ""

    return Settings(
        provider=provider,
        base_url=base_url if enabled else "",
        api_key=api_key if enabled else "",
        model=chosen_model if provider != "bedrock" or enabled else "",
        embedding_model=os.getenv("LLM_EMBEDDING_MODEL", "").strip(),
        enabled=enabled,
        region=region if provider == "bedrock" and enabled else "",
        detail=detail,
    )


def _bedrock_configured(region: str, model: str) -> bool:
    if not region or not model:
        return False
    bearer = os.getenv("AWS_BEARER_TOKEN_BEDROCK", "").strip()
    access = os.getenv("AWS_ACCESS_KEY_ID", "").strip()
    secret = os.getenv("AWS_SECRET_ACCESS_KEY", "").strip()
    return bool(bearer or (access and secret))


def _clean_region(value: str) -> str:
    text = value.strip().lower()
    if re.fullmatch(r"[a-z]{2}(?:-gov)?-[a-z]+-\d{1,2}", text):
        return text
    return ""


def _clean_model(value: str) -> str:
    text = value.strip()
    if re.fullmatch(r"[A-Za-z0-9._:-]{1,128}", text):
        return text
    return ""


def _clean_base(value: str) -> str:
    text = value.strip().split("?", 1)[0].split("#", 1)[0].rstrip("/")
    if "://" not in text:
        return ""
    scheme, rest = text.split("://", 1)
    if scheme not in {"http", "https"} or not rest or "@" in rest.split("/")[0]:
        return ""
    return text
