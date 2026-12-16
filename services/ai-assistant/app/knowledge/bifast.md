# BI-Fast rail

BI-Fast in this sandbox is an instant interbank credit transfer. The fund-transfer service builds an ISO 20022 pacs.008.001.08 message with local instrument INST and settlement method CLRG.

Fee is Rp 2.500, charged to the sender only when status is ACSC. The per-payment limit is Rp 250.000.000 and the minimum is Rp 10.000. Currency is IDR.

An optional proxy id (phone or email) can be attached on BI-Fast only. It is stored on the creditor as cdtrProxyId. Real-time Online rejects a proxy id.

A settled payment debits amount plus fee from the source ledger and credits the amount to the beneficiary ledger. Status ACSC means accepted settlement completed. Status RJCT means rejected and the source account was not debited, unless a credit failed after debit and the reversal also failed. In that case the lab panel can reset the sandbox ledger.
