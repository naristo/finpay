import asyncio
import json
import re
import time

import httpx

from app.config import Settings

_PROBE_TTL_SECONDS = 60
_THINKING = re.compile(r"<thinking>.*?</thinking>\s*", re.DOTALL | re.IGNORECASE)
_probe_cache: dict[str, tuple[float, dict]] = {}


class LlmError(Exception):
    pass


class LlmClient:
    def __init__(self, settings: Settings, http: httpx.AsyncClient) -> None:
        self.settings = settings
        self.http = http
        self._model = settings.model

    async def probe(self) -> dict:
        if self.settings.provider == "bedrock":
            return await self._probe_bedrock()
        if not self.settings.enabled:
            return {"reachable": False, "model": "", "reason": "disabled"}
        try:
            model = await self.resolve_model()
            return {"reachable": True, "model": model}
        except LlmError as exc:
            return {"reachable": False, "model": self.settings.model, "reason": str(exc)}

    async def resolve_model(self) -> str:
        if self._model:
            return self._model
        try:
            response = await self.http.get(
                f"{self.settings.base_url}/models",
                headers=self._headers(),
                timeout=httpx.Timeout(4.0, connect=2.0),
            )
        except httpx.HTTPError as exc:
            raise LlmError(exc.__class__.__name__) from exc
        if response.status_code >= 400:
            raise LlmError(f"models {response.status_code}")
        payload = response.json()
        models = payload.get("data") if isinstance(payload, dict) else None
        if not isinstance(models, list):
            raise LlmError("models payload")
        for item in models:
            if not isinstance(item, dict):
                continue
            name = str(item.get("id") or "")
            if name and "embed" not in name.lower():
                self._model = name
                return name
        raise LlmError("no chat model")

    async def complete(self, messages: list[dict], tools: list[dict] | None) -> tuple[dict, dict]:
        if self.settings.provider == "bedrock":
            return await self._complete_bedrock(messages, tools)
        model = await self.resolve_model()
        body: dict = {"model": model, "temperature": 0.2, "messages": messages}
        if tools:
            body["tools"] = tools
            body["tool_choice"] = "auto"
        payload = await self._post_chat(body)
        if payload is None and tools:
            plain = {key: value for key, value in body.items() if key not in {"tools", "tool_choice"}}
            payload = await self._post_chat(plain)
        if not payload:
            raise LlmError("empty completion")
        choices = payload.get("choices") if isinstance(payload, dict) else None
        if not isinstance(choices, list) or not choices:
            raise LlmError("no choices")
        message = choices[0].get("message") if isinstance(choices[0], dict) else None
        if not isinstance(message, dict):
            raise LlmError("no message")
        return message, token_usage(payload)

    async def _post_chat(self, body: dict) -> dict | None:
        try:
            response = await self.http.post(
                f"{self.settings.base_url}/chat/completions",
                headers=self._headers(),
                json=body,
                timeout=httpx.Timeout(35.0, connect=3.0),
            )
        except httpx.HTTPError as exc:
            raise LlmError(exc.__class__.__name__) from exc
        if response.status_code >= 400:
            return None
        data = response.json()
        return data if isinstance(data, dict) else None

    def _headers(self) -> dict:
        headers = {"content-type": "application/json"}
        if self.settings.api_key:
            headers["authorization"] = f"Bearer {self.settings.api_key}"
        return headers

    async def _probe_bedrock(self) -> dict:
        if not self.settings.enabled:
            return {"reachable": False, "model": "", "reason": self.settings.detail or "disabled"}
        cached = _probe_cache.get(self.settings.region + "\n" + self.settings.model)
        if cached and time.monotonic() - cached[0] < _PROBE_TTL_SECONDS:
            return cached[1]
        try:
            await self._converse_bedrock(
                [{"role": "user", "content": "Reply with ok."}],
                None,
                max_tokens=8,
                read_timeout=6,
            )
            result = {"reachable": True, "model": self.settings.model}
        except LlmError as exc:
            result = {"reachable": False, "model": self.settings.model, "reason": str(exc)}
        _probe_cache[self.settings.region + "\n" + self.settings.model] = (time.monotonic(), result)
        return result

    async def _complete_bedrock(self, messages: list[dict], tools: list[dict] | None) -> tuple[dict, dict]:
        if not self.settings.model:
            raise LlmError("model required")
        payload = await self._converse_bedrock(messages, tools, max_tokens=1024, read_timeout=35)
        if payload is None and tools:
            payload = await self._converse_bedrock(messages, None, max_tokens=1024, read_timeout=35)
        if not payload:
            raise LlmError("empty completion")
        return payload

    async def _converse_bedrock(self, messages: list[dict], tools: list[dict] | None, max_tokens: int, read_timeout: float) -> tuple[dict, dict] | None:
        system, bedrock_messages = to_bedrock_messages(messages)
        tool_config = to_tool_config(tools) if tools else None
        try:
            response = await asyncio.to_thread(
                _invoke_converse,
                self.settings.region,
                self.settings.model,
                system,
                bedrock_messages,
                tool_config,
                max_tokens,
                read_timeout,
            )
        except LlmError:
            raise
        if response is None:
            return None
        return _from_bedrock(response)


def to_bedrock_messages(messages: list) -> tuple[list[dict], list[dict]]:
    system: list[dict] = []
    converted: list[dict] = []
    pending: list[dict] = []
    for item in messages:
        if not isinstance(item, dict):
            continue
        role = item.get("role")
        if role == "system":
            text = str(item.get("content") or "").strip()
            if text:
                system.append({"text": text[:12000]})
            continue
        if role == "tool":
            pending.append(_tool_result(item))
            continue
        _flush_tools(converted, pending)
        pending = []
        if role == "assistant":
            blocks = _assistant_blocks(item)
            if blocks:
                _append_turn(converted, "assistant", blocks)
        elif role == "user":
            text = str(item.get("content") or "").strip()
            if text:
                _append_turn(converted, "user", [{"text": text[:4000]}])
    _flush_tools(converted, pending)
    if not converted:
        converted = [{"role": "user", "content": [{"text": "Hello"}]}]
    return system, converted


def to_tool_config(tools: list) -> dict | None:
    specs = []
    for tool in tools:
        if not isinstance(tool, dict):
            continue
        function = tool.get("function") if isinstance(tool.get("function"), dict) else None
        if function is None:
            continue
        name = str(function.get("name") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
            continue
        parameters = function.get("parameters") if isinstance(function.get("parameters"), dict) else {"type": "object", "properties": {}}
        specs.append({
            "toolSpec": {
                "name": name,
                "description": str(function.get("description") or name)[:1024],
                "inputSchema": {"json": parameters},
            }
        })
    if not specs:
        return None
    return {"tools": specs, "toolChoice": {"auto": {}}}


def _invoke_converse(region: str, model_id: str, system: list[dict], messages: list[dict], tool_config: dict | None, max_tokens: int, read_timeout: float):
    import boto3
    from botocore.config import Config
    from botocore.exceptions import BotoCoreError, ClientError

    client = boto3.client(
        "bedrock-runtime",
        region_name=region,
        config=Config(connect_timeout=3, read_timeout=read_timeout, retries={"max_attempts": 1}),
    )
    body = {
        "modelId": model_id,
        "messages": messages,
        "inferenceConfig": {"maxTokens": max_tokens, "temperature": 0.2},
    }
    if system:
        body["system"] = system
    if tool_config:
        body["toolConfig"] = tool_config
    try:
        return client.converse(**body)
    except ClientError as exc:
        code = _error_code(exc)
        if tool_config and code == "ValidationException":
            return None
        raise LlmError(code) from exc
    except BotoCoreError as exc:
        raise LlmError(exc.__class__.__name__) from exc


def _from_bedrock(response: dict) -> tuple[dict, dict]:
    message = response.get("output", {}).get("message", {}) if isinstance(response, dict) else {}
    blocks = message.get("content") if isinstance(message, dict) else None
    texts = []
    calls = []
    if isinstance(blocks, list):
        for block in blocks:
            if not isinstance(block, dict):
                continue
            if isinstance(block.get("text"), str):
                texts.append(block["text"])
            tool = block.get("toolUse")
            if not isinstance(tool, dict):
                continue
            name = str(tool.get("name") or "")
            raw_input = tool.get("input") if isinstance(tool.get("input"), dict) else {}
            calls.append({
                "id": _safe_id(str(tool.get("toolUseId") or ""), name),
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(raw_input)},
            })
    result = {"role": "assistant", "content": _THINKING.sub("", "\n".join(texts)).strip()}
    if calls:
        result["tool_calls"] = calls
    usage = response.get("usage") if isinstance(response, dict) else None
    tokens = {}
    if isinstance(usage, dict):
        prompt = usage.get("inputTokens")
        completion = usage.get("outputTokens")
        if isinstance(prompt, int) and not isinstance(prompt, bool):
            tokens["input_tokens"] = prompt
        if isinstance(completion, int) and not isinstance(completion, bool):
            tokens["output_tokens"] = completion
    return result, tokens


def _assistant_blocks(item: dict) -> list[dict]:
    blocks = []
    text = item.get("content")
    if isinstance(text, str) and text.strip():
        blocks.append({"text": text[:8000]})
    calls = item.get("tool_calls")
    if not isinstance(calls, list):
        return blocks
    for call in calls:
        if not isinstance(call, dict):
            continue
        function = call.get("function") if isinstance(call.get("function"), dict) else {}
        name = str(function.get("name") or "")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", name):
            continue
        raw = function.get("arguments", {})
        if isinstance(raw, str):
            try:
                parsed = json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                parsed = {}
        else:
            parsed = raw
        if not isinstance(parsed, dict):
            parsed = {}
        blocks.append({
            "toolUse": {
                "toolUseId": _safe_id(str(call.get("id") or ""), name),
                "name": name,
                "input": parsed,
            }
        })
    return blocks


def _tool_result(item: dict) -> dict:
    content = str(item.get("content") or "")[:3500]
    status = "success"
    try:
        parsed = json.loads(content) if content else {}
    except json.JSONDecodeError:
        parsed = {}
    if isinstance(parsed, dict) and "error" in parsed:
        status = "error"
    return {
        "toolResult": {
            "toolUseId": _safe_id(str(item.get("tool_call_id") or ""), "tool"),
            "content": [{"text": content or "{}"}],
            "status": status,
        }
    }


def _flush_tools(converted: list[dict], pending: list[dict]) -> None:
    if pending:
        _append_turn(converted, "user", pending)


def _append_turn(converted: list[dict], role: str, blocks: list[dict]) -> None:
    if converted and converted[-1]["role"] == role:
        converted[-1]["content"].extend(blocks)
        return
    converted.append({"role": role, "content": blocks})


def _safe_id(value: str, fallback: str) -> str:
    text = value.strip()
    if re.fullmatch(r"[A-Za-z0-9_-]{1,128}", text):
        return text
    if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", fallback):
        return fallback
    return "tool"


def _error_code(exc: Exception) -> str:
    response = getattr(exc, "response", None)
    if isinstance(response, dict):
        error = response.get("Error")
        if isinstance(error, dict):
            code = str(error.get("Code") or "")
            if re.fullmatch(r"[A-Za-z0-9]+", code):
                return code
    return "ClientError"


def token_usage(payload: dict) -> dict:
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        return {}
    prompt = usage.get("prompt_tokens")
    completion = usage.get("completion_tokens")
    result = {}
    if isinstance(prompt, int) and not isinstance(prompt, bool):
        result["input_tokens"] = prompt
    if isinstance(completion, int) and not isinstance(completion, bool):
        result["output_tokens"] = completion
    return result
