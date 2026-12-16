import os

import httpx

from app.nlu import FEES, detect_intent, detect_language, find_by_account, format_idr, parse_transfer

BALANCE_URL = os.getenv("BALANCE_SERVICE_URL", "http://localhost:8082")
FUND_URL = os.getenv("FUND_TRANSFER_URL", "http://localhost:8081")
ACCOUNT_URL = os.getenv("ACCOUNT_SERVICE_URL", "http://localhost:8083")

EXPLAINS = {
    "BI_FAST_TIMEOUT": {
        "id": "Transfer BI-Fast terakhir tidak terselesaikan karena timeout ke penyelenggara. Sistem BI-Fast tujuan sedang lambat atau maintenance, coba gunakan Real-time Online. Saldo tidak dipotong saat statusnya gagal.",
        "en": "The latest BI-Fast payment timed out before settlement. The destination rail is slow or in maintenance — try Real-time Online. A failed status means the balance was not debited.",
    },
    "BANK_SYSTEM_OFFLINE": {
        "id": "Bank tujuan sedang offline, jadi pembayaran tidak diteruskan. Tunggu beberapa menit atau pilih bank lain.",
        "en": "The destination bank core is offline, so the payment was not forwarded. Wait a few minutes or choose another bank.",
    },
    "BANK_MAINTENANCE": {
        "id": "Sistem BI-Fast tujuan sedang maintenance, coba gunakan Real-time Online.",
        "en": "The destination bank is in maintenance. Use Real-time Online, or wait until inquiry succeeds again.",
    },
    "INSUFFICIENT_FUNDS": {
        "id": "Saldo sandbox tidak cukup untuk nominal plus biaya. Turunkan nominal atau reset ledger demo.",
        "en": "The sandbox balance cannot cover the amount plus fee. Lower the amount or reset the demo ledger.",
    },
    "DUPLICATE_TRANSACTION_ID": {
        "id": "ID transaksi itu sudah pernah dipakai. Buat pembayaran baru, jangan diulang dengan ID yang sama.",
        "en": "That transaction id was already used. Create a new payment instead of replaying it.",
    },
    "INVALID_ACCOUNT": {
        "id": "Nomor rekening tujuan tidak ditemukan. Cek lagi angka dan kode banknya.",
        "en": "The destination account number was not found. Check the digits and the bank.",
    },
    "ACCOUNT_INACTIVE": {
        "id": "Rekening tujuan tidak aktif, jadi transfer tidak bisa dilanjutkan.",
        "en": "The destination account is inactive, so the transfer cannot continue.",
    },
    "RATE_LIMIT": {
        "id": "Pengecekan rekening sedang dibatasi (HTTP 429). Tunggu sebentar lalu coba lagi.",
        "en": "Account inquiry is rate limited right now. Wait a moment and try the name check again.",
    },
    "DB_DEADLOCK": {
        "id": "Layanan saldo sedang mengalami lock / deadlock database karena beban tinggi. Tunggu beberapa detik lalu coba lagi. Pembayaran yang gagal tidak dipotong.",
        "en": "The balance service hit a simulated database lock / deadlock. Wait a few seconds and retry. Failed payments are not posted.",
    },
    "UNKNOWN_BANK": {
        "id": "Kode bank itu tidak ada di direktori sandbox.",
        "en": "That bank code is not in the sandbox directory.",
    },
}


async def answer(client: httpx.AsyncClient, message: str, account_number: str, context: dict | None) -> dict:
    language = detect_language(message)
    intent = detect_intent(message)
    entities = parse_transfer(message) if intent in {"TRANSFER", "ACCOUNT_INQUIRY"} else None
    try:
        if intent == "BALANCE":
            return await balance_reply(client, language, account_number)
        if intent == "TRANSACTION_STATUS":
            return await status_reply(client, language, account_number, context)
        if intent == "TRANSFER":
            return await transfer_reply(client, language, message, entities)
        if intent == "ACCOUNT_INQUIRY":
            return await inquiry_reply(client, language, entities)
        if intent == "FAQ":
            return faq_reply(language, message)
        return help_reply(language)
    except httpx.TimeoutException:
        return {
            "intent": intent,
            "language": language,
            "reply": "Layanan sedang lambat. Coba lagi sebentar lagi — fault latency di panel lab bisa menahan jawaban."
            if language == "id"
            else "A sandbox service timed out. Retry in a moment — a latency fault in the lab panel can stall the answer.",
            "suggestedAction": {"type": "NONE", "payload": {}},
            "entities": entities,
        }
    except httpx.HTTPError as exc:
        return {
            "intent": intent,
            "language": language,
            "reply": f"Saya tidak bisa menghubungi layanan sandbox ({exc.__class__.__name__}).",
            "suggestedAction": {"type": "NONE", "payload": {}},
            "entities": entities,
        }


async def balance_reply(client: httpx.AsyncClient, language: str, account_number: str) -> dict:
    response = await client.get(f"{BALANCE_URL}/api/v1/balance/{account_number}")
    payload = safe_json(response)
    if response.status_code >= 400:
        return explain_http(language, "BALANCE", payload, response.status_code)
    amount = int(payload.get("balance") or 0)
    if language == "id":
        reply = f"Saldo rekening {account_number} ({payload.get('accountName')}) saat ini {format_idr(amount)}."
    else:
        reply = f"Account {account_number} ({payload.get('accountName')}) has {format_idr(amount)} available in the sandbox ledger."
    return {
        "intent": "BALANCE",
        "language": language,
        "reply": reply,
        "suggestedAction": {"type": "SHOW_BALANCE", "payload": {"balance": amount, "accountNumber": account_number}},
        "entities": None,
    }


async def status_reply(client: httpx.AsyncClient, language: str, account_number: str, context: dict | None) -> dict:
    response = await client.get(f"{FUND_URL}/api/v1/transfer/recent", params={"accountNumber": account_number})
    payload = safe_json(response)
    if response.status_code >= 400:
        fallback = (context or {}).get("lastError")
        if isinstance(fallback, dict) and fallback.get("error"):
            return explain_code(language, str(fallback.get("error")), fallback, "TRANSACTION_STATUS")
        return explain_http(language, "TRANSACTION_STATUS", payload, response.status_code)
    transfers = payload.get("transfers") or []
    if not transfers:
        fallback = (context or {}).get("lastError")
        if isinstance(fallback, dict) and fallback.get("error"):
            return explain_code(language, str(fallback.get("error")), fallback, "TRANSACTION_STATUS")
        reply = "Belum ada riwayat transfer pada sandbox ini." if language == "id" else "There is no transfer history in this sandbox yet."
        return {"intent": "TRANSACTION_STATUS", "language": language, "reply": reply, "suggestedAction": {"type": "SHOW_ACTIVITY", "payload": {}}, "entities": None}
    latest = transfers[0]
    code = latest.get("error")
    if code:
        explained = explain_code(language, code, latest, "TRANSACTION_STATUS")
        action = {"type": "SHOW_ACTIVITY", "payload": {"transactionId": latest.get("transactionId")}}
        if code in {"BI_FAST_TIMEOUT", "BANK_MAINTENANCE"} and latest.get("destinationAccount"):
            action = {
                "type": "PREFILL_TRANSFER",
                "payload": {
                    "channel": "REALTIME",
                    "bankCode": latest.get("destinationBankCode"),
                    "accountNumber": latest.get("destinationAccount"),
                    "amount": latest.get("amount"),
                    "note": latest.get("note") or "",
                },
            }
            extra = " Tombol di bawah menyiapkan ulang pembayaran yang sama lewat Real-time Online." if language == "id" else " The card below prepares the same payment on Real-time Online."
            explained["reply"] += extra
        explained["suggestedAction"] = action
        return explained
    reply = (
        f"Transaksi {latest.get('transactionId')} berstatus {latest.get('status')} sebesar {format_idr(latest.get('amount') or 0)} ke {latest.get('destinationName') or latest.get('destinationAccount')}."
        if language == "id"
        else f"Transaction {latest.get('transactionId')} is {latest.get('status')} for {format_idr(latest.get('amount') or 0)} to {latest.get('destinationName') or latest.get('destinationAccount')}."
    )
    return {
        "intent": "TRANSACTION_STATUS",
        "language": language,
        "reply": reply,
        "suggestedAction": {"type": "SHOW_ACTIVITY", "payload": {"transactionId": latest.get("transactionId")}},
        "entities": None,
    }


async def transfer_reply(client: httpx.AsyncClient, language: str, message: str, entities: dict) -> dict:
    if entities.get("ambiguousName"):
        reply = "Ada lebih dari satu nama yang cocok. Sebut nomor rekeningnya." if language == "id" else "More than one sample name matched. Include the 10-digit account number."
        return {"intent": "TRANSFER", "language": language, "reply": reply, "suggestedAction": {"type": "PREFILL_TRANSFER", "payload": {}}, "entities": entities}
    missing = []
    if not entities.get("amount"):
        missing.append("nominal" if language == "id" else "amount")
    if not entities.get("accountNumber"):
        missing.append("nomor rekening" if language == "id" else "account number")
    if not entities.get("bankCode"):
        missing.append("bank")
    prefill = {
        "channel": entities.get("channel") or "BI_FAST",
        "bankCode": entities.get("bankCode"),
        "accountNumber": entities.get("accountNumber"),
        "amount": entities.get("amount"),
    }
    if missing:
        joined = ", ".join(missing)
        reply = f"Saya butuh {joined} sebelum pembayaran bisa disiapkan." if language == "id" else f"I still need the {joined} before I can prepare the payment."
        return {"intent": "TRANSFER", "language": language, "reply": reply, "suggestedAction": {"type": "PREFILL_TRANSFER", "payload": prefill}, "entities": entities}
    inquiry = await client.post(f"{ACCOUNT_URL}/api/v1/account/inquire", json={
        "bankCode": entities["bankCode"],
        "accountNumber": entities["accountNumber"],
    })
    inquiry_body = safe_json(inquiry)
    if inquiry.status_code >= 400 or not inquiry_body.get("valid"):
        explained = explain_http(language, "TRANSFER", inquiry_body, inquiry.status_code)
        explained["suggestedAction"] = {"type": "PREFILL_TRANSFER", "payload": prefill}
        explained["entities"] = entities
        return explained
    fee = FEES.get(entities["channel"], FEES["BI_FAST"])
    name = inquiry_body.get("accountName")
    bank = inquiry_body.get("bankName")
    channel_label = "BI-Fast" if entities["channel"] == "BI_FAST" else "Real-time Online"
    if language == "id":
        reply = f"Siap mengirim {format_idr(entities['amount'])} ke {name} ({bank} {entities['accountNumber']}) lewat {channel_label}. Biaya {format_idr(fee)}. Konfirmasi di kartu di bawah — saldo baru dipotong setelah kamu menekan kirim."
    else:
        reply = f"Ready to send {format_idr(entities['amount'])} to {name} ({bank} {entities['accountNumber']}) via {channel_label}. Fee {format_idr(fee)}. Confirm on the card below — nothing is debited until you send it."
    return {
        "intent": "TRANSFER",
        "language": language,
        "reply": reply,
        "suggestedAction": {
            "type": "EXECUTE_TRANSFER",
            "payload": {
                **prefill,
                "accountName": name,
                "bankName": bank,
                "fee": fee,
            },
        },
        "entities": entities,
    }


async def inquiry_reply(client: httpx.AsyncClient, language: str, entities: dict) -> dict:
    if not entities.get("accountNumber") or not entities.get("bankCode"):
        reply = "Sebut kode bank dan 10 digit rekening yang ingin dicek." if language == "id" else "Tell me the bank and the 10-digit account you want to check."
        return {"intent": "ACCOUNT_INQUIRY", "language": language, "reply": reply, "suggestedAction": {"type": "PREFILL_TRANSFER", "payload": {}}, "entities": entities}
    known = find_by_account(entities["accountNumber"])
    response = await client.post(f"{ACCOUNT_URL}/api/v1/account/inquire", json={
        "bankCode": entities["bankCode"],
        "accountNumber": entities["accountNumber"],
    })
    body = safe_json(response)
    if response.status_code >= 400 or not body.get("valid"):
        explained = explain_http(language, "ACCOUNT_INQUIRY", body, response.status_code)
        explained["entities"] = entities
        return explained
    owner = body.get("accountName") or (known or {}).get("accountName")
    if language == "id":
        reply = f"Rekening {body.get('bankName')} {body.get('accountNumber')} aktif atas nama {owner}."
    else:
        reply = f"{body.get('bankName')} account {body.get('accountNumber')} is active under the name {owner}."
    return {
        "intent": "ACCOUNT_INQUIRY",
        "language": language,
        "reply": reply,
        "suggestedAction": {
            "type": "PREFILL_TRANSFER",
            "payload": {"bankCode": body.get("bankCode"), "accountNumber": body.get("accountNumber")},
        },
        "entities": entities,
    }


def faq_reply(language: str, message: str) -> dict:
    lowered = message.lower()
    if "timeout" in lowered or "bi_fast_timeout" in lowered:
        return explain_code(language, "BI_FAST_TIMEOUT", {}, "FAQ")
    if "limit" in lowered:
        reply = "Limit sandbox: BI-Fast Rp 250.000.000 per transaksi, Real-time Online Rp 1.000.000.000. Minimum Rp 10.000." if language == "id" else "Sandbox limits: BI-Fast Rp 250.000.000 per payment, Real-time Online Rp 1.000.000.000. Minimum Rp 10.000."
    elif "real" in lowered:
        reply = "Real-time Online lewat switching antar bank. Biaya sandbox Rp 6.500. Pakai jalur ini bila BI-Fast timeout atau maintenance." if language == "id" else "Real-time Online uses the interbank switch. The sandbox fee is Rp 6.500. Use it when BI-Fast times out or the destination rail is in maintenance."
    elif "biaya" in lowered or "fee" in lowered:
        reply = "Biaya sandbox: BI-Fast Rp 2.500, Real-time Online Rp 6.500. Biaya hanya dipotong jika status settlement ACSC." if language == "id" else "Sandbox fees: BI-Fast Rp 2.500, Real-time Online Rp 6.500. The fee is debited only when settlement status is ACSC."
    else:
        reply = "BI-Fast adalah simulasi transfer instan (ISO 20022 pacs.008) dengan biaya Rp 2.500. Real-time Online adalah jalur cadangan dengan biaya Rp 6.500. Keduanya hanya menggerakkan ledger sandbox." if language == "id" else "BI-Fast here is an instant pacs.008-style transfer with a Rp 2.500 sandbox fee. Real-time Online is the fallback rail at Rp 6.500. Both move only the in-memory ledger."
    return {"intent": "FAQ", "language": language, "reply": reply, "suggestedAction": {"type": "NONE", "payload": {}}, "entities": None}


def help_reply(language: str) -> dict:
    reply = "Saya bisa cek saldo, menyiapkan transfer, atau menjelaskan transfer yang gagal. Contoh: \"Kenapa transfer terakhir gagal?\" atau \"Transfer 100rb ke Siti via BI-Fast\"." if language == "id" else "I can check the sandbox balance, prepare a transfer, or explain a failed payment. Try: \"Why did the last transfer fail?\" or \"Transfer Rp 100.000 to Siti via BI-Fast\"."
    return {"intent": "HELP", "language": language, "reply": reply, "suggestedAction": {"type": "NONE", "payload": {}}, "entities": None}


def explain_http(language: str, intent: str, payload: dict, status: int) -> dict:
    code = str((payload or {}).get("error") or f"HTTP_{status}")
    return explain_code(language, code, payload or {}, intent)


def explain_code(language: str, code: str, payload: dict, intent: str) -> dict:
    template = EXPLAINS.get(code)
    if template:
        reply = template[language]
    else:
        message = (payload or {}).get("message") or code
        suggestion = (payload or {}).get("suggestion")
        reply = f"{message} {suggestion or ''}".strip()
    return {
        "intent": intent,
        "language": language,
        "reply": reply,
        "suggestedAction": {"type": "NONE", "payload": {}},
        "entities": None,
    }


def safe_json(response: httpx.Response) -> dict:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}
