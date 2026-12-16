#!/usr/bin/env bash
set -euo pipefail

BASE="${BASE:-http://localhost:8080}"

echo "health"
curl -fsS "$BASE/api/v1/health"
echo
echo "balance"
curl -fsS "$BASE/api/v1/balance/1234567890"
echo
echo "inquiry"
curl -fsS -X POST "$BASE/api/v1/account/inquire" \
  -H 'content-type: application/json' \
  -d '{"bankCode":"002","accountNumber":"9876543210"}'
echo
echo "transfer"
curl -fsS -X POST "$BASE/api/v1/transfer/bi-fast" \
  -H 'content-type: application/json' \
  -d '{"sourceAccount":"1234567890","sourceBankCode":"014","destinationAccount":"9876543210","destinationBankCode":"002","amount":20000,"currency":"IDR","note":"smoke"}'
echo
echo "chat"
curl -fsS -X POST "$BASE/api/v1/chat" \
  -H 'content-type: application/json' \
  -d '{"message":"Why did the last transfer fail?","accountNumber":"1234567890"}'
echo
