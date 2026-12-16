import json
from contextlib import contextmanager

from opentelemetry import trace
from opentelemetry.trace import Span, SpanKind, Status, StatusCode

tracer = trace.get_tracer("finpay.banking-assistant")


@contextmanager
def span(name: str, kind: SpanKind, attributes: dict):
    with tracer.start_as_current_span(name, kind=kind) as current:
        for key, value in attributes.items():
            if value is not None:
                current.set_attribute(key, value)
        try:
            yield current
        except Exception as exc:
            current.set_status(Status(StatusCode.ERROR, exc.__class__.__name__))
            current.set_attribute("error.type", exc.__class__.__name__)
            raise


def provider_name(provider: str) -> str:
    if provider == "bedrock":
        return "aws.bedrock"
    if provider in {"openai", "lmstudio"}:
        return "openai"
    return "finpay"


def user_message(text: str) -> str:
    return json.dumps([{"role": "user", "content": text[:2000]}])


def assistant_message(text: str) -> str:
    return json.dumps([{"role": "assistant", "content": (text or "")[:4000]}])


def chat_messages(messages: list) -> str:
    cleaned = []
    for item in messages:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        content = item.get("content")
        if role not in {"system", "user", "assistant", "tool"} or not isinstance(content, str):
            continue
        cleaned.append({"role": role, "content": content[:2000]})
    return json.dumps(cleaned)[:8000]


def documents(passages: list) -> str:
    payload = []
    for passage in passages:
        payload.append({
            "content": passage.body[:1000],
            "metadata": {"id": passage.id, "source": passage.source},
        })
    return json.dumps(payload)[:8000]


def record_usage(current: Span, usage: dict) -> None:
    for source, target in (("input_tokens", "gen_ai.usage.input_tokens"), ("output_tokens", "gen_ai.usage.output_tokens")):
        value = usage.get(source)
        if isinstance(value, int) and not isinstance(value, bool):
            current.set_attribute(target, value)
