import json
import os
import re

import httpx

from app.nlu import DIRECTORY, FEES, find_by_account, format_idr

BALANCE_URL = os.getenv("BALANCE_SERVICE_URL", "http://localhost:8082")
FUND_URL = os.getenv("FUND_TRANSFER_URL", "http://localhost:8081")
ACCOUNT_URL = os.getenv("ACCOUNT_SERVICE_URL", "http://localhost:8083")

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "get_balance",
            "description": "Read the live sandbox balance for the signed-in wallet or another sandbox account.",
            "parameters": {
                "type": "object",
                "properties": {
                    "accountNumber": {"type": "string", "description": "10-digit account. Defaults to the signed-in wallet."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_statement",
            "description": "Read the latest posted ledger entries for an account.",
            "parameters": {
                "type": "object",
                "properties": {
                    "accountNumber": {"type": "string"},
                    "limit": {"type": "integer"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "list_recent_transfers",
            "description": "Read recent transfer attempts, including rejected BI-Fast and real-time payments.",
            "parameters": {
                "type": "object",
                "properties": {
                    "accountNumber": {"type": "string"},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "inquire_account",
            "description": "Check whether a destination account is active and return the account name.",
            "parameters": {
                "type": "object",
                "properties": {
                    "bankCode": {"type": "string"},
                    "accountNumber": {"type": "string"},
                    "beneficiary": {"type": "string", "description": "Sample name such as Siti or Dewi."},
                },
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "prepare_transfer",
            "description": "Prepare a transfer confirmation card. Does not move money.",
            "parameters": {
                "type": "object",
                "properties": {
                    "amount": {"type": "integer"},
                    "bankCode": {"type": "string"},
                    "accountNumber": {"type": "string"},
                    "beneficiary": {"type": "string"},
                    "channel": {"type": "string", "enum": ["BI_FAST", "REALTIME"]},
                    "note": {"type": "string"},
                },
                "required": ["amount"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_knowledge",
            "description": "Search the sandbox banking knowledge base for fees, limits, rails, and failure meanings.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
]


class BankingTools:
    def __init__(self, http: httpx.AsyncClient, knowledge, account_number: str) -> None:
        self.http = http
        self.knowledge = knowledge
        self.account_number = account_number
        self.suggested_action: dict | None = None

    async def run(self, name: str, arguments: dict) -> dict:
        if name == "get_balance":
            return await self._balance(arguments.get("accountNumber") or self.account_number)
        if name == "get_statement":
            return await self._statement(arguments.get("accountNumber") or self.account_number, arguments.get("limit") or 5)
        if name == "list_recent_transfers":
            return await self._transfers(arguments.get("accountNumber") or self.account_number)
        if name == "inquire_account":
            return await self._inquire(arguments)
        if name == "prepare_transfer":
            return await self._prepare(arguments)
        if name == "search_knowledge":
            passages = self.knowledge.search(str(arguments.get("query") or ""), 3)
            return {"passages": [{"title": item.title, "body": item.body, "source": item.source} for item in passages]}
        return {"error": "UNKNOWN_TOOL", "message": f"{name} is not a banking tool."}

    async def _balance(self, account_number: str) -> dict:
        response = await self.http.get(f"{BALANCE_URL}/api/v1/balance/{account_number}")
        body = await read_json(response)
        if response.status_code >= 400:
            return body or {"error": f"HTTP_{response.status_code}"}
        amount = int(body.get("balance") or 0)
        self._remember({
            "type": "SHOW_BALANCE",
            "payload": {"balance": amount, "accountNumber": body.get("accountNumber") or account_number},
        })
        return {
            "accountNumber": body.get("accountNumber"),
            "accountName": body.get("accountName"),
            "bankName": body.get("bankName"),
            "balance": amount,
            "formatted": format_idr(amount),
            "status": body.get("status"),
        }

    async def _statement(self, account_number: str, limit: int) -> dict:
        response = await self.http.get(f"{BALANCE_URL}/api/v1/statement/{account_number}")
        body = await read_json(response)
        if response.status_code >= 400:
            return body or {"error": f"HTTP_{response.status_code}"}
        entries = body.get("entries") if isinstance(body, dict) else []
        trimmed = []
        for entry in (entries or [])[: max(1, min(int(limit), 8))]:
            trimmed.append({
                "description": entry.get("description"),
                "amount": entry.get("amount"),
                "fee": entry.get("fee"),
                "channel": entry.get("channel"),
                "status": entry.get("status"),
                "postedAt": entry.get("postedAt"),
                "balanceAfter": entry.get("balanceAfter"),
            })
        return {"accountNumber": account_number, "entries": trimmed}

    async def _transfers(self, account_number: str) -> dict:
        response = await self.http.get(
            f"{FUND_URL}/api/v1/transfer/recent",
            params={"accountNumber": account_number},
        )
        body = await read_json(response)
        if response.status_code >= 400:
            return body or {"error": f"HTTP_{response.status_code}"}
        transfers = []
        for item in (body.get("transfers") or [])[:5]:
            transfers.append({
                "transactionId": item.get("transactionId"),
                "status": item.get("status"),
                "error": item.get("error"),
                "message": item.get("message"),
                "suggestion": item.get("suggestion"),
                "channel": item.get("channel"),
                "amount": item.get("amount"),
                "destinationName": item.get("destinationName"),
                "destinationAccount": item.get("destinationAccount"),
                "destinationBankCode": item.get("destinationBankCode"),
                "note": item.get("note"),
            })
        if transfers:
            self._remember({"type": "SHOW_ACTIVITY", "payload": {"transactionId": transfers[0].get("transactionId")}})
        return {"transfers": transfers}

    async def _inquire(self, arguments: dict) -> dict:
        resolved = resolve_beneficiary(arguments)
        if resolved.get("error"):
            return resolved
        response = await self.http.post(
            f"{ACCOUNT_URL}/api/v1/account/inquire",
            json={"bankCode": resolved["bankCode"], "accountNumber": resolved["accountNumber"]},
        )
        body = await read_json(response)
        if response.status_code >= 400 or not body.get("valid"):
            return body or {"error": f"HTTP_{response.status_code}", "valid": False}
        return {
            "valid": True,
            "accountName": body.get("accountName"),
            "bankName": body.get("bankName"),
            "bankCode": body.get("bankCode"),
            "accountNumber": body.get("accountNumber"),
            "status": body.get("status"),
        }

    async def _prepare(self, arguments: dict) -> dict:
        resolved = resolve_beneficiary(arguments)
        amount = as_int(arguments.get("amount"))
        channel = str(arguments.get("channel") or "BI_FAST").upper()
        if channel not in {"BI_FAST", "REALTIME"}:
            channel = "BI_FAST"
        if amount is None or amount < 10000:
            return {"error": "INVALID_AMOUNT", "message": "Amount must be an integer of at least 10000 IDR."}
        if resolved.get("error"):
            return resolved
        inquiry = await self._inquire(resolved)
        if not inquiry.get("valid"):
            self._remember({
                "type": "PREFILL_TRANSFER",
                "payload": {
                    "channel": channel,
                    "bankCode": resolved["bankCode"],
                    "accountNumber": resolved["accountNumber"],
                    "amount": amount,
                    "note": str(arguments.get("note") or ""),
                },
            })
            return inquiry
        fee = FEES[channel]
        self._remember({
            "type": "EXECUTE_TRANSFER",
            "payload": {
                "channel": channel,
                "bankCode": inquiry["bankCode"],
                "accountNumber": inquiry["accountNumber"],
                "amount": amount,
                "accountName": inquiry["accountName"],
                "bankName": inquiry["bankName"],
                "fee": fee,
                "note": str(arguments.get("note") or ""),
            },
        })
        return {
            "prepared": True,
            "moved": False,
            "summary": f"{format_idr(amount)} to {inquiry['accountName']} via {channel}, fee {format_idr(fee)}. Waiting for customer confirmation.",
            **self.suggested_action["payload"],
        }


    def _remember(self, action: dict) -> None:
        rank = {"SHOW_BALANCE": 1, "SHOW_ACTIVITY": 2, "PREFILL_TRANSFER": 3, "EXECUTE_TRANSFER": 4}
        current = (self.suggested_action or {}).get("type")
        if rank.get(action["type"], 0) >= rank.get(current, 0):
            self.suggested_action = action


def as_int(value) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        return int(value)
    if isinstance(value, str):
        text = value.strip().replace(" ", "")
        if re.fullmatch(r"\d{1,3}(\.\d{3})+", text):
            return int(text.replace(".", ""))
        if re.fullmatch(r"\d{1,12}", text):
            return int(text)
    return None


def resolve_beneficiary(arguments: dict) -> dict:
    account = digits(str(arguments.get("accountNumber") or ""))
    bank = str(arguments.get("bankCode") or "").strip()
    name = str(arguments.get("beneficiary") or "").strip().lower()
    person = find_by_account(account) if account else None
    if person is None and name:
        matches = [item for item in DIRECTORY if any(alias == name or alias in name or name in alias for alias in item["aliases"])]
        person = matches[0] if len(matches) == 1 else None
        if len(matches) > 1:
            return {"error": "AMBIGUOUS_BENEFICIARY", "message": "More than one sample name matched."}
    if person and not account:
        account = person["accountNumber"]
    if person and not bank:
        bank = person["bankCode"]
    if len(account) != 10 or not bank:
        return {"error": "INCOMPLETE_BENEFICIARY", "message": "A bank and 10-digit account, or a known sample name, is required."}
    return {"bankCode": bank, "accountNumber": account}


def digits(value: str) -> str:
    return "".join(character for character in value if character.isdigit())


async def read_json(response: httpx.Response) -> dict:
    try:
        payload = response.json()
    except json.JSONDecodeError:
        return {}
    return payload if isinstance(payload, dict) else {}
