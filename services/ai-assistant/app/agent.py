import json

import httpx
from opentelemetry.trace import SpanKind

from app.agent_control import BLOCKED_REPLY, begin_trace, finish_trace, review_reply, review_tool
from app.assistant import answer
from app.config import Settings
from app.genai import assistant_message, chat_messages, documents, provider_name, record_usage, span, user_message
from app.hallucination import observe
from app.llm import LlmClient, LlmError
from app.nlu import detect_intent, detect_language, parse_transfer
from app.rag import KnowledgeBase
from app.tools import TOOL_SCHEMAS, BankingTools

MAX_ROUNDS = 3


async def respond(
    client: httpx.AsyncClient,
    settings: Settings,
    knowledge: KnowledgeBase,
    message: str,
    account_number: str,
    context: dict | None,
    history: list | None,
) -> dict:
    begin_trace(message)
    try:
        return await _respond(client, settings, knowledge, message, account_number, context, history)
    finally:
        finish_trace()


async def _respond(
    client: httpx.AsyncClient,
    settings: Settings,
    knowledge: KnowledgeBase,
    message: str,
    account_number: str,
    context: dict | None,
    history: list | None,
) -> dict:
    model_name = settings.model or "banking-assistant"
    with span(
        "invoke_agent banking-assistant",
        SpanKind.INTERNAL,
        {
            "gen_ai.operation.name": "invoke_agent",
            "gen_ai.provider.name": provider_name(settings.provider),
            "gen_ai.agent.name": "banking-assistant",
            "gen_ai.request.model": model_name,
            "finpay.llm.backend": settings.provider,
            "gen_ai.input.messages": user_message(message),
        },
    ) as agent_span:
        with span(
            "retrieval knowledge",
            SpanKind.INTERNAL,
            {
                "gen_ai.operation.name": "retrieval",
                "gen_ai.retrieval.query.text": message[:2000],
            },
        ) as retrieval_span:
            passages = knowledge.search(message, 3)
            retrieval_span.set_attribute("gen_ai.retrieval.documents", documents(passages))
        sources = [passage.as_dict() for passage in passages]
        if not settings.enabled:
            result = await rules_result(client, message, account_number, context, settings.provider, sources, [])
            agent_span.set_attribute("gen_ai.output.messages", assistant_message(result["reply"]))
            agent_span.set_attribute("finpay.hallucination.detected", False)
            return result

        llm = LlmClient(settings, client)
        tools = BankingTools(client, knowledge, account_number)
        messages = [
            {"role": "system", "content": system_prompt(account_number, knowledge.format_context(passages))},
            *prior_turns(history),
            {"role": "user", "content": message},
        ]
        used: list[str] = []
        tool_results: list[dict] = []
        reply = ""
        try:
            for round_index in range(MAX_ROUNDS):
                allow_tools = round_index < MAX_ROUNDS - 1
                with span(
                    f"chat {model_name}",
                    SpanKind.CLIENT,
                    {
                        "gen_ai.operation.name": "chat",
                        "gen_ai.provider.name": provider_name(settings.provider),
                        "gen_ai.request.model": model_name,
                        "finpay.llm.backend": settings.provider,
                        "gen_ai.input.messages": chat_messages(messages),
                    },
                ) as chat_span:
                    completion, usage = await llm.complete(messages, TOOL_SCHEMAS if allow_tools else None)
                    chat_span.set_attribute("gen_ai.request.model", llm._model or model_name)
                    record_usage(chat_span, usage)
                    reply = str(completion.get("content") or "").strip()
                calls = completion.get("tool_calls") if allow_tools else None
                if not isinstance(calls, list) or not calls:
                    break
                messages.append({
                    "role": "assistant",
                    "content": reply,
                    "tool_calls": calls,
                })
                for call in calls:
                    if not isinstance(call, dict):
                        continue
                    name, arguments, call_id = parse_call(call)
                    if not name:
                        continue
                    with span(
                        f"execute_tool {name}",
                        SpanKind.INTERNAL,
                        {
                            "gen_ai.operation.name": "execute_tool",
                            "gen_ai.tool.name": name,
                            "gen_ai.tool.call.id": call_id,
                            "gen_ai.tool.call.arguments": json.dumps(arguments)[:4000],
                        },
                    ) as tool_span:
                        try:
                            result = await tools.run(name, arguments)
                        except (httpx.HTTPError, TypeError, ValueError) as exc:
                            result = {"error": exc.__class__.__name__, "message": "The sandbox tool could not finish."}
                        encoded = json.dumps(result)[:3500]
                        guarded = await review_tool(encoded)
                        if guarded != encoded:
                            result = {"blocked": True, "message": "This tool result was held by a control."}
                            encoded = guarded
                        tool_span.set_attribute("gen_ai.tool.call.result", encoded[:4000])
                    used.append(name)
                    tool_results.append({"name": name, "result": result})
                    messages.append({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": encoded,
                    })
                reply = ""
            if not reply:
                raise LlmError("empty completion")
            reply = await enforce_reply(llm, messages, reply)
        except (LlmError, httpx.HTTPError, json.JSONDecodeError, KeyError, TypeError, ValueError):
            fallback = await rules_result(client, message, account_number, context, settings.provider, sources, used)
            fallback["mode"] = "rules"
            agent_span.set_attribute("gen_ai.output.messages", assistant_message(fallback["reply"]))
            agent_span.set_attribute("finpay.hallucination.detected", False)
            return fallback

        rules = None
        tool_type = (tools.suggested_action or {}).get("type")
        intent = detect_intent(message)
        needs_card = intent in {"TRANSFER", "TRANSACTION_STATUS", "ACCOUNT_INQUIRY"} and tool_type not in {"EXECUTE_TRANSFER", "PREFILL_TRANSFER"}
        needs_view = intent in {"BALANCE", "TRANSACTION_STATUS"} and tool_type not in {"SHOW_BALANCE", "SHOW_ACTIVITY", "PREFILL_TRANSFER", "EXECUTE_TRANSFER"}
        if needs_card or needs_view:
            rules = await answer(client, message, account_number, context)

        action = choose_action(tools.suggested_action, (rules or {}).get("suggestedAction"))
        entities = (rules or {}).get("entities")
        if entities is None and intent in {"TRANSFER", "ACCOUNT_INQUIRY"}:
            entities = parse_transfer(message)
        result = {
            "intent": (rules or {}).get("intent") or intent,
            "reply": reply,
            "language": detect_language(message),
            "suggestedAction": action,
            "entities": entities,
            "mode": "llm",
            "provider": settings.provider,
            "sources": sources,
            "tools": used,
            "hallucinations": observe(agent_span, reply, message, passages, tool_results, account_number),
        }
        agent_span.set_attribute("gen_ai.output.messages", assistant_message(reply))
        return result


async def rules_result(client, message, account_number, context, provider, sources, tools) -> dict:
    result = await answer(client, message, account_number, context)
    result["mode"] = "rules"
    result["provider"] = provider
    result["sources"] = sources if result.get("intent") in {"FAQ", "TRANSACTION_STATUS", "HELP"} else []
    result["tools"] = tools
    return result


async def enforce_reply(llm: LlmClient, messages: list[dict], reply: str) -> str:
    text, instruction = await review_reply(reply)
    if not instruction:
        return text
    messages.append({"role": "system", "content": instruction})
    completion, _usage = await llm.complete(messages, None)
    revised = str(completion.get("content") or "").strip()
    text, instruction = await review_reply(revised)
    if instruction or not text:
        return BLOCKED_REPLY
    return text


def choose_action(tool_action: dict | None, rules_action: dict | None) -> dict:
    tool_type = (tool_action or {}).get("type")
    rules_type = (rules_action or {}).get("type")
    if tool_type in {"EXECUTE_TRANSFER", "PREFILL_TRANSFER"}:
        return tool_action
    if rules_type in {"EXECUTE_TRANSFER", "PREFILL_TRANSFER"}:
        return rules_action
    if tool_type in {"SHOW_BALANCE", "SHOW_ACTIVITY"}:
        return tool_action
    if rules_type and rules_type != "NONE":
        return rules_action
    return tool_action or {"type": "NONE", "payload": {}}


def system_prompt(account_number: str, knowledge: str) -> str:
    return (
        "You are the FinPay sandbox banking assistant for wallet account "
        f"{account_number}. Use tools for live balances, statements, account names, and transfer history. "
        "prepare_transfer only stages a confirmation card in the phone. Never say the money has moved. "
        "The customer confirms with Send. Reply in Indonesian when the customer writes Indonesian, otherwise English. "
        "Keep the answer short and use the error code when one is present. "
        "If a tool returns an error, explain that error. Do not invent a balance, name, or transaction id. "
        "Prefer tool results over these knowledge notes when they disagree.\n\n"
        f"{knowledge}"
    )


def prior_turns(history: list | None) -> list[dict]:
    if not isinstance(history, list):
        return []
    turns = []
    for item in history[-6:]:
        role = getattr(item, "role", None) or (item.get("role") if isinstance(item, dict) else None)
        content = getattr(item, "content", None) or (item.get("content") if isinstance(item, dict) else None)
        if role not in {"user", "assistant"} or not isinstance(content, str):
            continue
        text = content.strip()[:500]
        if text:
            turns.append({"role": role, "content": text})
    return turns


def parse_call(call: dict) -> tuple[str, dict, str]:
    function = call.get("function") if isinstance(call.get("function"), dict) else {}
    name = str(function.get("name") or call.get("name") or "")
    raw = function.get("arguments", call.get("arguments", {}))
    call_id = str(call.get("id") or name or "tool")
    if isinstance(raw, dict):
        return name, raw, call_id
    if isinstance(raw, str) and raw.strip():
        parsed = json.loads(raw)
        return name, parsed if isinstance(parsed, dict) else {}, call_id
    return name, {}, call_id
