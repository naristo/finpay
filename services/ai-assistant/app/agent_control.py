"""Splunk Agent Control for assistant replies and tool results.

The account-number mask is not in this process. Add it in the Agent Control
console as a post-stage control on step banking-assistant-llm, selector path
output. This module only evaluates the controls the server sends.
"""

import contextvars
import logging
import os
import re
from urllib.parse import urlsplit

log = logging.getLogger("finpay.agent-control")
if not log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    log.propagate = False

_REALM = re.compile(r"^[a-z0-9]{1,32}$")
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{1,512}$")
_NAME = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_DIGITS = re.compile(r"\d{6,}")
_LINES = re.compile(r"[\r\n\x00]+")

BLOCKED_REPLY = "I can't show that reply. Please ask again and I will leave out full account numbers."
_HELD_TOOL = '{"blocked":true,"message":"This tool result was held by a control."}'

_ready = False
_detail = "off"
_logger = None
_session_ready = False
_reply_check = None
_tool_check = None
_transport_logged = False
_traced: contextvars.ContextVar[bool] = contextvars.ContextVar("finpay_ao_trace", default=False)

_STEPS = (
    {"type": "llm", "name": "banking-assistant-llm"},
    {"type": "tool", "name": "banking-tool"},
)


def status() -> dict:
    return {"enabled": _ready, "detail": _detail}


def control_base_url(realm: str) -> str:
    """Return the Cloud Agent Control URL for this realm, or reject an override."""
    expected_host = f"app.{realm}.observability.splunkcloud.com"
    expected = f"https://{expected_host}/ao/agent-control"
    override = os.getenv("AGENT_CONTROL_URL", "").strip()
    if not override:
        return expected
    parts = urlsplit(override)
    host = parts.hostname or ""
    if (
        parts.scheme == "https"
        and host == expected_host
        and parts.port is None
        and parts.username is None
        and parts.path.rstrip("/") == "/ao/agent-control"
        and not parts.query
        and not parts.fragment
    ):
        return expected
    log.warning("AGENT_CONTROL_URL was rejected")
    return ""


def scrub_instruction(text: str) -> str:
    cleaned = _DIGITS.sub("[digits]", _LINES.sub(" ", text)).strip()[:400]
    if not cleaned or cleaned == "No steering context provided":
        return "Mask any account number and keep at most the last four digits."
    return cleaned


def enable() -> bool:
    """Register the assistant with Cloud Agent Control. Chat keeps working if this fails."""
    global _ready, _detail, _logger, _session_ready, _reply_check, _tool_check
    if _ready:
        return True
    if os.getenv("SPLUNK_AO_API_KEY", "").strip() or os.getenv("SPLUNK_AO_CONSOLE_URL", "").strip():
        log.warning("Agent Control stays on Observability Cloud and ignores on-premises console settings")
    realm = os.getenv("SPLUNK_AO_REALM", "").strip()
    token = os.getenv("SPLUNK_AO_O11Y_API_TOKEN", "").strip() or os.getenv("SPLUNK_AO_O11Y_TOKEN", "").strip()
    project = os.getenv("SPLUNK_AO_PROJECT", "").strip()
    stream = os.getenv("SPLUNK_AO_AGENT_STREAM", "").strip()
    if not _REALM.fullmatch(realm) or not _TOKEN.fullmatch(token):
        _detail = "off"
        log.info("Agent Control is off")
        return False
    if (project and not _NAME.fullmatch(project)) or (stream and not _NAME.fullmatch(stream)):
        _detail = "off"
        log.warning("Agent Control project or agent stream name was rejected")
        return False
    url = control_base_url(realm)
    if not url:
        _detail = "off"
        return False

    try:
        import agent_control
        from splunk_ao.logger import SplunkAOLogger
    except Exception as exc:
        _detail = "off"
        log.warning("Agent Control SDK was not loaded: %s", exc.__class__.__name__)
        return False

    _reply_check = agent_control.control(step_name="banking-assistant-llm", step_type="llm")(_echo_reply)
    _tool_check = agent_control.control(step_name="banking-tool", step_type="tool")(_echo_tool)

    bridge_ok = False
    stream_id = ""
    try:
        logger = SplunkAOLogger(project=project or None, agent_stream=stream or None)
        logger.enable_agent_control()
        bridge_ok = True
        _logger = logger
        try:
            logger.start_session(name="banking-assistant", external_id="finpay-banking-assistant")
            _session_ready = True
        except Exception as exc:
            log.warning("Agent Control session was not started: %s", exc.__class__.__name__)
        candidate = getattr(logger, "agent_stream_id", None)
        if isinstance(candidate, str) and _NAME.fullmatch(candidate):
            stream_id = candidate
    except Exception as exc:
        log.warning("Agent Control trace bridge was not registered: %s", exc.__class__.__name__)

    mode = os.getenv("AGENT_CONTROL_RUNTIME_AUTH_MODE", "").strip()
    if mode not in {"jwt", "auto", "api_key", "none"}:
        os.environ["AGENT_CONTROL_RUNTIME_AUTH_MODE"] = "jwt"
    os.environ["AGENT_CONTROL_RUNTIME_TOKEN_HEADER"] = "X-Agent-Control-Runtime-Token"
    os.environ["AGENT_CONTROL_API_KEY_HEADER"] = "X-SF-Token"

    init_kwargs = {
        "agent_name": "banking-assistant",
        "agent_description": "FinPay sandbox banking assistant",
        "server_url": url,
        "api_key": token,
        "api_key_header": "X-SF-Token",
        "runtime_token_header": "X-Agent-Control-Runtime-Token",
        "observability_enabled": bridge_ok,
        "steps": [dict(step) for step in _STEPS],
        "policy_refresh_interval_seconds": 60,
    }
    if bridge_ok:
        init_kwargs["observability_sink_name"] = "registered"
    if stream_id:
        init_kwargs["target_type"] = "log_stream"
        init_kwargs["target_id"] = stream_id
    else:
        log.info("Agent Control has no agent stream id, so stream-scoped controls are not loaded yet")

    try:
        agent_control.init(**init_kwargs)
    except Exception as exc:
        _ready = False
        status_code = getattr(getattr(exc, "response", None), "status_code", None)
        if status_code == 403:
            _detail = "the Observability token cannot register agents"
            log.warning("Agent Control registration was forbidden")
        else:
            _detail = "the control service did not accept the agent"
            log.warning("Agent Control was not initialized: %s", exc.__class__.__name__)
        return False

    _ready = True
    _detail = "checking replies"
    log.info("Agent Control is checking assistant replies")
    return True


async def _echo_reply(payload: str) -> str:
    return payload


async def _echo_tool(payload: str) -> str:
    return payload


def begin_trace(message: str) -> None:
    if _logger is None or not _session_ready:
        return
    try:
        _logger.start_trace(input=scrub_instruction(message)[:500], name="banking-assistant")
        _traced.set(True)
    except Exception as exc:
        log.warning("Agent Control trace was not started: %s", exc.__class__.__name__)


def finish_trace() -> None:
    if not _traced.get() or _logger is None:
        return
    _traced.set(False)
    try:
        _logger.conclude()
    except Exception as exc:
        log.warning("Agent Control trace was not closed: %s", exc.__class__.__name__)


async def review_reply(reply: str) -> tuple[str, str | None]:
    """Return the reply to show, and a steer instruction when the model must try once more."""
    if not _ready or _reply_check is None:
        return reply, None
    try:
        return await _reply_check(reply), None
    except Exception as exc:
        return _handle_control(exc, reply)


async def review_tool(payload: str) -> str:
    if not _ready or _tool_check is None:
        return payload
    try:
        return await _tool_check(payload)
    except Exception as exc:
        text, instruction = _handle_control(exc, payload)
        if instruction or text == BLOCKED_REPLY:
            return _HELD_TOOL
        return text


def _handle_control(exc: Exception, original: str) -> tuple[str, str | None]:
    global _transport_logged
    name = exc.__class__.__name__
    if name == "ControlViolationError":
        log.warning("Agent Control denied a result")
        return BLOCKED_REPLY, None
    if name == "ControlSteerError":
        log.warning("Agent Control steered a result")
        return BLOCKED_REPLY, (
            "A control reviewed the draft and did not accept it. "
            + scrub_instruction(str(getattr(exc, "steering_context", "") or ""))
            + " Write a new short reply that follows that instruction. Do not include a full account number."
        )
    if not _transport_logged:
        _transport_logged = True
        log.warning("Agent Control could not review a result, so the sandbox kept it: %s", name)
    return original, None
