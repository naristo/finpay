import logging
import os
import re

from opentelemetry import trace
from opentelemetry.sdk.trace import TracerProvider

log = logging.getLogger("finpay.splunk-ao")
if not log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    log.propagate = False

_REALM = re.compile(r"^[a-z0-9]{1,32}$")
_TOKEN = re.compile(r"^[A-Za-z0-9_-]{1,256}$")
_NAME = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_attached = False


def attach() -> bool:
    global _attached
    if _attached:
        return True
    if os.getenv("SPLUNK_AO_API_KEY", "").strip() or os.getenv("SPLUNK_AO_CONSOLE_URL", "").strip():
        log.warning("Splunk Agent Observability on-premises variables are set, so Cloud export stays off")
        return False
    realm = os.getenv("SPLUNK_AO_REALM", "").strip()
    token = os.getenv("SPLUNK_AO_O11Y_TOKEN", "").strip()
    project = os.getenv("SPLUNK_AO_PROJECT", "").strip()
    stream = os.getenv("SPLUNK_AO_AGENT_STREAM", "").strip()
    if not _REALM.fullmatch(realm) or not _TOKEN.fullmatch(token):
        log.info("Splunk Agent Observability export is off")
        return False
    if (project and not _NAME.fullmatch(project)) or (stream and not _NAME.fullmatch(stream)):
        log.warning("Splunk Agent Observability project or agent stream name was rejected")
        return False
    provider = trace.get_tracer_provider()
    if not isinstance(provider, TracerProvider):
        log.warning("Splunk Agent Observability processor was not attached")
        return False
    for on_prem in ("SPLUNK_AO_API_KEY", "SPLUNK_AO_CONSOLE_URL", "SPLUNK_AO_API_URL"):
        os.environ.pop(on_prem, None)
    try:
        from splunk_ao import otel

        kwargs = {}
        if project:
            kwargs["project"] = project
        if stream:
            kwargs["agentstream"] = stream
        otel.add_splunk_ao_span_processor(provider, **kwargs)
    except Exception as exc:
        log.warning("Splunk Agent Observability processor was not attached: %s", exc.__class__.__name__)
        return False
    _attached = True
    log.info("Splunk Agent Observability span processor attached")
    return True
