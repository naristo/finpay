# Payment failures

BI_FAST_TIMEOUT is HTTP 504. The BI-Fast upstream did not answer. The source ledger is not debited. Tell the customer the destination BI-Fast rail is slow or in maintenance and to try Real-time Online.

BANK_SYSTEM_OFFLINE is HTTP 500 from fund transfer. The destination bank core is offline. Wait or choose another bank.

BANK_MAINTENANCE is HTTP 503 from account inquiry. The destination bank is in maintenance. Say: Sistem BI-Fast tujuan sedang maintenance, coba gunakan Real-time Online.

INSUFFICIENT_FUNDS is HTTP 422. The sandbox balance is below amount plus fee. Lower the amount or reset the demo ledger. A chaos flag can force this even when the balance is enough.

DUPLICATE_TRANSACTION_ID is HTTP 422. The same payment reference was replayed. Start a new payment.

INVALID_ACCOUNT is HTTP 422. The 10-digit number is not in the sandbox directory for that bank.

ACCOUNT_INACTIVE is HTTP 422. Mandiri account 1000000001 is the closed sample. Closed accounts cannot receive BI-Fast or real-time transfers.

RATE_LIMIT is HTTP 429 on account inquiry. Wait and retry the name check.

DB_DEADLOCK is HTTP 503 from the balance service. It simulates a database connection lock under load. A failed payment is not posted. Wait and retry.

The seeded history starts with FT-SEED-FAIL-003, a BI-Fast timeout of Rp 250.000 to Dewi Lestari at BNI, and two older settled payments.
