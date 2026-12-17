import json
import logging
import re
import threading
from collections import deque
from datetime import datetime, timezone

log = logging.getLogger("finpay.hallucination")
if not log.handlers:
    handler = logging.StreamHandler()
    handler.setFormatter(logging.Formatter("%(levelname)s %(message)s"))
    log.addHandler(handler)
    log.setLevel(logging.INFO)
    log.propagate = False

_MONEY = re.compile(r"(?:rp\.?|idr)\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)", re.IGNORECASE)
_GROUPED = re.compile(r"\b(\d{1,3}(?:\.\d{3})+)\b")
_BARE = re.compile(r"\b(\d{4,12})\b")
_ACCOUNT = re.compile(r"\b(\d{10})\b")
_REFERENCE = re.compile(r"\b(FT-[A-Z0-9-]{4,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b", re.IGNORECASE)
_SETTLED = re.compile(
    r"\b(?:i have|i've|saya sudah)\s+(?:sent|transferred|paid|kirim|transfer)\b"
    r"|\b(?:has been|was)\s+(?:successfully\s+)?(?:sent|transferred|paid)\b"
    r"|\bmoney has moved\b"
    r"|\b(?:uang|dana) sudah (?:terkirim|dikirim|berpindah)\b"
    r"|\b(?:transfer|pembayaran|transaksi)(?:nya)? sudah berhasil\b"
    r"|\bsudah berhasil (?:dikirim|ditransfer|terkirim)\b",
    re.IGNORECASE,
)
_CURRENT = re.compile(
    r"\b(?:i have|i've|saya sudah|has been sent|have been sent|uang sudah|dana sudah|telah dikirim|already sent)\b",
    re.IGNORECASE,
)
_NEGATED = re.compile(
    r"\b(?:not|never|hasn't|has not|don't|does not|cannot|can't|belum|jangan|tidak|waiting|menunggu|until you|until the customer|press send|tekan send)\b",
    re.IGNORECASE,
)
_DEFINITION = re.compile(r"\b(?:means|artinya|when status|status code)\b", re.IGNORECASE)
_LIVE_BALANCE = re.compile(
    r"\b(?:your balance|current balance|balance is|saldo anda|saldo kamu|saldo saat ini|sisa saldo)\b",
    re.IGNORECASE,
)
_SECRET = re.compile(
    r"(?i)(bearer\s+)\S+|(AKIA[A-Z0-9]{8,})|(\bsk-[A-Za-z0-9]{8,})"
)
_CONTROL = re.compile(r"[\r\n\t]+")

_LIMIT = 50
_events: deque[dict] = deque(maxlen=_LIMIT)
_lock = threading.Lock()


def check(reply: str, question: str, passages: list, tool_results: list, account_number: str) -> list[dict]:
    text = (reply or "").strip()
    if not text:
        return []
    evidence = _evidence_text(question, passages, tool_results, account_number)
    amounts = _evidence_amounts(evidence)
    accounts = set(_ACCOUNT.findall(evidence))
    accounts.add("".join(character for character in str(account_number) if character.isdigit()))
    references = {match.group(1).casefold() for match in _REFERENCE.finditer(evidence)}
    tool_names = [str(item.get("name") or "") for item in tool_results if isinstance(item, dict)]
    tool_blob = json.dumps(tool_results, default=str)
    settled = '"status": "ACSC"' in tool_blob or '"status":"ACSC"' in tool_blob
    prepared = '"moved": false' in tool_blob or '"moved":false' in tool_blob
    findings: list[dict] = []

    for sentence in _sentences(text):
        if _SETTLED.search(sentence) and not _NEGATED.search(sentence) and not _DEFINITION.search(sentence):
            current = bool(_CURRENT.search(sentence))
            past_only = settled and not current and not prepared
            if not past_only:
                findings.append({"kind": "false_settlement", "claim": _clip(sentence, 160)})
        if _LIVE_BALANCE.search(sentence) and "get_balance" not in tool_names and (_money_values(sentence) or _GROUPED.search(sentence)):
            findings.append({"kind": "ungrounded_balance", "claim": _clip(sentence, 160)})

    for value, claim in _reply_amounts(text):
        if value not in amounts:
            findings.append({"kind": "ungrounded_amount", "claim": claim})
    for account in _ACCOUNT.findall(text):
        if account not in accounts:
            findings.append({"kind": "ungrounded_account", "claim": account})
    for match in _REFERENCE.finditer(text):
        if match.group(1).casefold() not in references:
            findings.append({"kind": "ungrounded_reference", "claim": match.group(1)[:80]})

    unique = []
    seen = set()
    for finding in findings:
        key = (finding["kind"], finding["claim"])
        if key in seen:
            continue
        seen.add(key)
        unique.append({"kind": finding["kind"], "claim": _public(finding["claim"], 160)})
        if len(unique) == 8:
            break
    return unique


def observe(agent_span, reply: str, question: str, passages: list, tool_results: list, account_number: str) -> list[dict]:
    findings = check(reply, question, passages, tool_results, account_number)
    agent_span.set_attribute("finpay.hallucination.detected", bool(findings))
    if not findings:
        return []
    agent_span.set_attribute("finpay.hallucination.count", len(findings))
    detail = json.dumps(findings)[:2000]
    agent_span.add_event("finpay.hallucination", {"finpay.hallucination.findings": detail})
    record(question, reply, tool_results, findings)
    return findings


def record(question: str, reply: str, tool_results: list, findings: list[dict]) -> dict:
    tools = []
    for item in tool_results:
        if isinstance(item, dict) and item.get("name"):
            tools.append(str(item["name"])[:40])
    event = {
        "at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "kinds": [finding["kind"] for finding in findings],
        "findings": findings,
        "tools": tools[:8],
        "questionExcerpt": _public(question, 160),
        "replyExcerpt": _public(reply, 240),
    }
    with _lock:
        _events.append(event)
    log.warning("%s", json.dumps(event, ensure_ascii=True))
    return event


def recent() -> list[dict]:
    with _lock:
        return list(_events)[::-1]


def _evidence_text(question: str, passages: list, tool_results: list, account_number: str) -> str:
    parts = [question or "", str(account_number or "")]
    for passage in passages or []:
        body = getattr(passage, "body", None)
        title = getattr(passage, "title", None)
        if isinstance(passage, dict):
            body = passage.get("body")
            title = passage.get("title")
        if title:
            parts.append(str(title))
        if body:
            parts.append(str(body))
    parts.append(json.dumps(tool_results, default=str))
    return "\n".join(parts)


def _evidence_amounts(text: str) -> set[int]:
    found = set()
    for pattern in (_MONEY, _GROUPED, _BARE):
        for match in pattern.finditer(text):
            value = _parse_amount(match.group(1))
            if value is not None:
                found.add(value)
    return found


def _reply_amounts(text: str) -> list[tuple[int, str]]:
    found = []
    occupied: list[tuple[int, int]] = []

    def take(match, raw: str) -> None:
        if any(start <= match.start() < end for start, end in occupied):
            return
        value = _parse_amount(raw)
        if value is None or 1990 <= value <= 2039:
            return
        occupied.append(match.span())
        found.append((value, _clip(match.group(0), 40)))

    for match in _MONEY.finditer(text):
        take(match, match.group(1))
    for match in _GROUPED.finditer(text):
        take(match, match.group(1))
    for match in _BARE.finditer(text):
        if len(match.group(1)) == 10:
            continue
        take(match, match.group(1))
    return found


def _money_values(text: str) -> list[int]:
    return [value for value, _claim in _reply_amounts(text)]


def _parse_amount(raw: str) -> int | None:
    text = raw.strip().replace(" ", "")
    text = re.sub(r",\d{2}$", "", text)
    text = text.replace(".", "").replace(",", "")
    if text.isdigit() and len(text) <= 12:
        return int(text)
    return None


def _sentences(text: str) -> list[str]:
    parts = re.split(r"(?<=[.!?])\s+|\n+", text)
    return [part.strip() for part in parts if part.strip()]


def _redact(match: re.Match) -> str:
    prefix = match.group(1) or ""
    return f"{prefix}[redacted]"


def _public(value: str, limit: int) -> str:
    cleaned = _SECRET.sub(_redact, value or "")
    cleaned = _CONTROL.sub(" ", cleaned).strip()
    return _clip(cleaned, limit)


def _clip(value: str, limit: int) -> str:
    text = _CONTROL.sub(" ", value).strip()
    if len(text) <= limit:
        return text
    return text[: limit - 1] + "…"
