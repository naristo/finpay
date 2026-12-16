import re

DIRECTORY = [
    {"aliases": ("siti rahma", "siti"), "accountNumber": "9876543210", "bankCode": "002", "bankName": "BRI", "accountName": "SITI RAHMA"},
    {"aliases": ("budi santoso", "budi"), "accountNumber": "1122334455", "bankCode": "008", "bankName": "Mandiri", "accountName": "BUDI SANTOSO"},
    {"aliases": ("dewi lestari", "dewi"), "accountNumber": "5566778899", "bankCode": "009", "bankName": "BNI", "accountName": "DEWI LESTARI"},
    {"aliases": ("andi wijaya", "andi"), "accountNumber": "9988776655", "bankCode": "022", "bankName": "CIMB Niaga", "accountName": "ANDI WIJAYA"},
    {"aliases": ("linda kusuma", "linda"), "accountNumber": "6677889900", "bankCode": "013", "bankName": "Permata", "accountName": "LINDA KUSUMA"},
    {"aliases": ("rizky pratama", "rizky"), "accountNumber": "4455667788", "bankCode": "011", "bankName": "Danamon", "accountName": "RIZKY PRATAMA"},
    {"aliases": ("agus setiawan", "agus"), "accountNumber": "3344556677", "bankCode": "200", "bankName": "BTN", "accountName": "AGUS SETIAWAN"},
]

BANKS = (
    ("cimb niaga", "022", "CIMB Niaga"),
    ("permata", "013", "Permata"),
    ("danamon", "011", "Danamon"),
    ("mandiri", "008", "Mandiri"),
    ("cimb", "022", "CIMB Niaga"),
    ("bca", "014", "BCA"),
    ("bri", "002", "BRI"),
    ("bni", "009", "BNI"),
    ("btn", "200", "BTN"),
)

FEES = {"BI_FAST": 2500, "REALTIME": 6500}


def detect_language(text: str) -> str:
    lowered = text.lower()
    hints = ("saldo", "kirim", "gagal", "kenapa", "tolong", "biaya", "rekening", "transaksi", "berapa", "bantu", "cek", "rupiah", "sedang")
    return "id" if any(hint in lowered for hint in hints) else "en"


def detect_intent(text: str) -> str:
    lowered = text.lower()
    if any(phrase in lowered for phrase in ("what does", "apa itu", "artinya", "what is a ", "what is the bi")):
        return "FAQ"
    fail_words = ("gagal", "failed", "failure", "timeout", "maintenance", "kenapa", "why did", "why was", "ditolak", "rejected", "error", "pending", "offline", "deadlock")
    status_words = ("status", "last transfer", "transaksi terakhir", "transfer terakhir")
    balance_words = ("saldo", "balance", "sisa dana")
    transfer_words = ("transfer", "kirim", "bayar", "send ")
    inquiry_words = ("inquiry", "atas nama", "account name", "cek rekening", "nama rekening", "check ", "cek ")
    faq_words = ("fee", "biaya", "limit", "apa itu", "what is", "how does", "cara ", "help", "bantuan", "bi-fast", "bifast", "real-time", "realtime")

    if any(word in lowered for word in fail_words) or any(word in lowered for word in status_words):
        if not any(word in lowered for word in balance_words) or any(word in lowered for word in fail_words):
            return "TRANSACTION_STATUS"
    if any(word in lowered for word in balance_words) and not any(word in lowered for word in transfer_words):
        return "BALANCE"
    if any(word in lowered for word in transfer_words):
        return "TRANSFER"
    if any(word in lowered for word in inquiry_words):
        return "ACCOUNT_INQUIRY"
    if any(word in lowered for word in faq_words):
        return "FAQ"
    if any(word in lowered for word in balance_words):
        return "BALANCE"
    return "HELP"


def parse_transfer(text: str) -> dict:
    lowered = text.lower()
    account = None
    account_match = re.search(r"\b(\d{10})\b", lowered)
    if account_match:
        account = account_match.group(1)

    person = find_by_account(account) if account else None
    if person is None:
        matches = [item for item in DIRECTORY if any(re.search(rf"\b{re.escape(alias)}\b", lowered) for alias in item["aliases"])]
        person = matches[0] if len(matches) == 1 else None

    bank_code = person["bankCode"] if person else None
    bank_name = person["bankName"] if person else None
    for name, code, label in BANKS:
        if re.search(rf"\b{re.escape(name)}\b", lowered):
            bank_code = code
            bank_name = label
            break
    if person and bank_code == person["bankCode"]:
        bank_name = person["bankName"]

    if re.search(r"real[-\s]?time|\brtol\b|online", lowered):
        channel = "REALTIME"
    elif re.search(r"bi[-\s]?fast|bifast", lowered):
        channel = "BI_FAST"
    else:
        channel = "BI_FAST" if detect_intent(text) == "TRANSFER" else None

    return {
        "amount": parse_amount(lowered),
        "accountNumber": account or (person["accountNumber"] if person else None),
        "accountName": person["accountName"] if person else None,
        "bankCode": bank_code,
        "bankName": bank_name,
        "channel": channel,
        "ambiguousName": len([item for item in DIRECTORY if any(alias in lowered for alias in item["aliases"])]) > 1,
    }


def parse_amount(text: str) -> int | None:
    scrubbed = re.sub(r"\b\d{10}\b", " ", text)
    unit = re.search(r"(\d+(?:[.,]\d+)*)\s*(juta|jt|ribu|rb|k)\b", scrubbed)
    if unit:
        return int(round(to_number(unit.group(1)) * {"juta": 1_000_000, "jt": 1_000_000, "ribu": 1_000, "rb": 1_000, "k": 1_000}[unit.group(2)]))
    grouped = re.search(r"\b(\d{1,3}(?:\.\d{3})+)\b", scrubbed)
    if grouped:
        return int(grouped.group(1).replace(".", ""))
    plain = re.search(r"\b(\d{5,9})\b", scrubbed)
    if plain:
        return int(plain.group(1))
    return None


def to_number(raw: str) -> float:
    if re.fullmatch(r"\d{1,3}(\.\d{3})+", raw):
        return float(raw.replace(".", ""))
    if "," in raw and "." not in raw:
        return float(raw.replace(",", "."))
    return float(raw)


def find_by_account(account: str | None):
    if not account:
        return None
    for person in DIRECTORY:
        if person["accountNumber"] == account:
            return person
    return None


def format_idr(value: int) -> str:
    return "Rp " + f"{int(value):,}".replace(",", ".")
