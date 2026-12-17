# FinPay sandbox

A mobile payment-gateway demo: a phone UI talks to an API gateway, which fronts four rail services. Balances and transfer receipts are stored in Postgres and survive a restart. Nothing here moves real money.

![FinPay phone](finapps-mobile.png)

![FinPay command center](finapps-cc.png)

```
finance-app-with-ai-assistant/
├── docker-compose.yml
├── README.md
├── deploy/otel-collector/           Splunk OpenTelemetry collector
├── scripts/
│   ├── smoke.sh
│   └── load-test.mjs
├── frontend/                         React + Tailwind phone UI
└── services/
    ├── gateway/                      Node.js BFF, chaos fan-out, load runner
    ├── fund-transfer/                Java 17 / Spring Boot — BI-Fast + real-time
    ├── balance-service/              Node.js / Express ledger and statement
    ├── account-checking/             Go / Gin account inquiry
    └── ai-assistant/                 Python / FastAPI intent assistant
```

| Service | Port | Role |
| --- | --- | --- |
| Frontend | 3000 | Phone simulator |
| Gateway | 8080 | Single API the UI calls |
| Fund transfer | 8081 | `POST /api/v1/transfer/bi-fast`, `POST /api/v1/transfer/realtime` |
| Balance | 8082 | `GET /api/v1/balance/:account`, `GET /api/v1/statement/:account` |
| Account checking | 8083 | `POST /api/v1/account/inquire` |
| Assistant | 8084 | `POST /api/v1/chat` |
| Collector | internal 4318 | OpenTelemetry ingest for every service |

The signed-in sandbox wallet is **DEMO USER**, BCA `1234567890`, opening balance **Rp 25.000.000**. Sample beneficiaries live on the Pay screen. `1000000001` at Mandiri is a closed account.

## Run with Docker

```bash
docker compose up --build
```

Open http://localhost:3010. Port 3010 is the phone UI so it does not collide with another local service already bound to 3000. The container itself still listens on 3000. The first Spring Boot image build downloads Maven dependencies and takes a few minutes. The gateway returns 502 until that container is up; refresh the phone after the fund-transfer log says it is listening.

Postgres keeps every ledger posting and transfer receipt in the `finpay-db` volume. Restarting the containers does not clear them. **Reset demo ledger** restores the opening balances and the three seeded transfers. The database listens only on the Compose network. Set `POSTGRES_PASSWORD` to replace the local sandbox default.

## Splunk Observability Cloud

Every service emits OpenTelemetry traces, metrics, and logs to the `otel-collector` container. Trace sampling is `always_on` on every service, including health checks. When `SPLUNK_ACCESS_TOKEN` and `SPLUNK_REALM` are set, the collector forwards every trace and metric to Observability Cloud. Logs stay in the collector log. The phone loads Splunk RUM only when a RUM token is present.

| Service | Instrumentation |
| --- | --- |
| fund-transfer | Splunk OpenTelemetry Java agent 2.34.0 |
| gateway, balance-service | `@splunk/otel` 4.14.0 |
| account-checking | Splunk OpenTelemetry Go distro and Gin middleware |
| ai-assistant | `splunk-opentelemetry` 2.14.0, `splunk-ao` 0.9.0 span processor, `agent-control-sdk` 8.17.2, and GenAI spans for the assistant, model, retrieval, and tools |
| frontend | Splunk RUM, loaded only when configured |

Without a token, the collector prints telemetry in its own log and does not call Splunk. To export, set these in `.env` and recreate the collector and frontend:

```bash
SPLUNK_ACCESS_TOKEN=
SPLUNK_REALM=us0
SPLUNK_RUM_ACCESS_TOKEN=
```

`SPLUNK_REALM` is the short realm name, such as `us0` or `eu0`. Use an ingest token for `SPLUNK_ACCESS_TOKEN`. Use a separate RUM token for the browser. After a transfer or chat, the services appear in APM as `gateway`, `fund-transfer`, `balance-service`, `account-checking`, and `ai-assistant`, in the environment `naristo-finpay`. The browser RUM app uses the same environment name.

The assistant emits Splunk Agent Observability spans: `invoke_agent banking-assistant`, `chat`, `retrieval`, and `execute_tool`. They use the OpenTelemetry GenAI attributes. `splunk-ao` attaches `SplunkAOSpanProcessor` to the OpenTelemetry provider and exports those spans to Observability Cloud. Compose maps `SPLUNK_REALM` to `SPLUNK_AO_REALM` and the ingest token to `SPLUNK_AO_O11Y_TOKEN`. Project and agent stream default to `finpay` and `banking-assistant` (`SPLUNK_AO_PROJECT` and `SPLUNK_AO_AGENT_STREAM`). Do not set `SPLUNK_AO_API_KEY` or `SPLUNK_AO_CONSOLE_URL` alongside the Cloud realm and token. Local collector traces remain visible with `docker compose logs otel-collector`.

Agent Control reviews the assistant reply and each tool result before the customer sees them. The steps are `banking-assistant-llm` and `banking-tool`. Nothing in this repo masks account numbers. In Agent Observability, open the `banking-assistant` agent stream and add a post-stage control with selector path `output`. A regex such as `\b\d{10}\b`, or a PII check, can steer ("Mask account numbers and keep only the last four digits") or deny. A steer is sent back to the model once. A second steer, or a deny, is replaced with a fixed sentence that does not contain the match. If the control service cannot be reached, the sandbox still answers. The assistant calls `https://app.<realm>.observability.splunkcloud.com/ao/agent-control` with the Observability token on `X-SF-Token`. Set `SPLUNK_AO_O11Y_API_TOKEN` when the ingest token is not allowed to register agents. `GET /api/v1/assistant/status` includes `agentControl` and `agentControlDetail`.

## Run locally

Use the same ports as the table above. Each service defaults to `localhost` for the others. The balance service and fund transfer also need Postgres, with `DATABASE_HOST`, `DATABASE_PORT`, `DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD` set. Fund transfer reads `DATABASE_URL`, `DATABASE_USER`, and `DATABASE_PASSWORD`.

Run each block in its own terminal, from the repository root:

```bash
npm --prefix services/balance-service install && npm --prefix services/balance-service start
```

```bash
cd services/account-checking && go mod tidy && go run .
```

```bash
cd services/fund-transfer && mvn spring-boot:run
```

```bash
cd services/ai-assistant && python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && python -m app.main
```

```bash
npm --prefix services/gateway install && npm --prefix services/gateway start
```

```bash
npm --prefix frontend install && npm --prefix frontend run dev
```

The Vite dev server is http://localhost:5173 and proxies `/api` to the gateway. Account inquiry needs Go 1.23+. Fund transfer needs JDK 17 and Maven.

## Try the rails

```bash
chmod +x scripts/smoke.sh
./scripts/smoke.sh
```

Or a single BI-Fast payment:

```bash
curl -s -X POST http://localhost:8080/api/v1/transfer/bi-fast \
  -H 'content-type: application/json' \
  -d '{"sourceAccount":"1234567890","sourceBankCode":"014","destinationAccount":"9876543210","destinationBankCode":"002","amount":50000,"currency":"IDR","note":"demo"}'
```

BI-Fast fee is Rp 2.500. Real-time Online fee is Rp 6.500. Minimum payment is Rp 10.000. BI-Fast limit is Rp 250.000.000; real-time limit is Rp 1.000.000.000.

A successful BI-Fast response carries a pacs.008-style `iso20022` object and status `ACSC`. Rejected payments use `RJCT` and an HTTP error (422, 500, 503, or 504) without leaving a debit when the rail stops first.

## Assistant

The assistant answers with Amazon Bedrock or an OpenAI-compatible chat model when one is configured, and falls back to the rules parser when it is not. Both paths speak Indonesian and English. Live banking questions go through server-side tools: balance, statement, recent transfers, account inquiry, and transfer preparation. A local markdown knowledge base covers BI-Fast, Real-time Online, fees, limits, failure codes, and the sample directory. Retrieval is lexical, so it still works when the model has no embedding endpoint.

`prepare_transfer` only returns a confirmation card. The ledger moves after **Send**.

Copy `.env.example` to `.env` and set one provider, then recreate the assistant container:

```bash
# Amazon Bedrock. Enable the model in that region first.
# Some regions reject the bare model id. Use the geographic profile instead,
# for example apac.amazon.nova-lite-v1:0 in Asia Pacific.
LLM_PROVIDER=bedrock
AWS_REGION=us-east-1
LLM_MODEL=us.amazon.nova-lite-v1:0
AWS_BEARER_TOKEN_BEDROCK=

# or standard IAM keys. Leave the bearer token empty when you use these.
# AWS_ACCESS_KEY_ID=
# AWS_SECRET_ACCESS_KEY=
# AWS_SESSION_TOKEN=

# LM Studio on the host, OpenAI-compatible server on port 1234
LLM_PROVIDER=lmstudio
LLM_MODEL=

# or OpenAI. The key stays in the environment, not in source.
LLM_PROVIDER=openai
OPENAI_API_KEY=
LLM_MODEL=gpt-4o-mini
```

`LLM_PROVIDER=auto` uses Bedrock when a region, a model id, and either `AWS_BEARER_TOKEN_BEDROCK` or an access key pair are set. Otherwise it uses OpenAI when `OPENAI_API_KEY` is set, then LM Studio, then the rules engine. Bedrock calls the Converse API. The region and model id are checked against a fixed character set, and the client uses the AWS credential chain. `GET /api/v1/assistant/status` reports the mode, model, and knowledge files. It does not return credentials.

In the phone, open **Ask** and try:

- `Transfer Rp 100.000 to Siti via BI-Fast` — prepares a confirm card. Funds move only after **Send**.
- `Why did the last transfer fail?` — explains the newest transfer. The seeded history starts with a BI-Fast timeout.
- `Kenapa transfer terakhir gagal?` — same explanation in Indonesian, including the real-time fallback when the rail timed out or is in maintenance.
- `What does a BI-Fast timeout mean?` — answered from the knowledge base.

## Dev & Load Simulator

The lab panel sits beside the phone on a wide window, and opens from **Dev lab** on a narrow one.

Faults are pushed to `PUT /api/v1/debug/chaos` and applied on the next request. Debug and health routes stay exempt, so you can turn a fault off while a slow test is running.

| Control | Effect |
| --- | --- |
| Latency 0–5000 ms | Sleep before fund transfer, inquiry, and/or the ledger. A 4s BI-Fast preset is included. |
| Bank offline | Fund transfer returns `BANK_SYSTEM_OFFLINE` (500). Inquiry returns `BANK_MAINTENANCE` (503). |
| Random 10% | Each service rolls a fault from its own list. A specific fault overrides the roll. |
| Fund faults | `INSUFFICIENT_FUNDS` 422, `BANK_SYSTEM_OFFLINE` 500, `BI_FAST_TIMEOUT` 504, `DUPLICATE_TRANSACTION_ID` 422 |
| Inquiry faults | `INVALID_ACCOUNT` 422, `BANK_MAINTENANCE` 503, `RATE_LIMIT` 429 |
| Balance fault | `DB_DEADLOCK` 503 — simulated database lock / deadlock |

**Reset demo ledger** restores the opening balances and the three seeded transfers.

The traffic generator runs inside the gateway (`POST /api/v1/loadtest/start`). It alternates `POST /api/v1/transfer/bi-fast` and `POST /api/v1/account/inquire` at 10–500 TPS for 10–60 seconds. Those transfer calls send `X-Simulation-Mode: load-test`, so chaos still applies but the ledger is not posted. In-flight work is capped at 40; extra scheduled calls count as saturated rather than as business failures.

The panel shows total requests, success rate, failures, average latency, achieved TPS, and a green / yellow / red status:

- green: success ≥ 98% and mean latency < 800 ms
- yellow: success ≥ 90% and mean latency < 3 s
- red: success < 90% or mean latency ≥ 3 s

The same generator can be run from the shell against the services directly:

```bash
TPS=50 DURATION=10 node scripts/load-test.mjs
```

Arm a fault first if you want the script to record failures:

```bash
curl -s -X PUT http://localhost:8080/api/v1/debug/chaos \
  -H 'content-type: application/json' \
  -d '{"fundTransfer":{"latencyMs":0,"forceError":"BI_FAST_TIMEOUT","randomFailureRate":0},"accountChecking":{"latencyMs":0,"forceError":null,"randomFailureRate":0.1},"balance":{"latencyMs":0,"forceError":null,"randomFailureRate":0}}'
```

## Security notes

Service locations come from environment variables. The demo does not ship cloud API keys, tokens, or certificates. The ledger is Postgres. Its password comes from `POSTGRES_PASSWORD`; Compose uses a local sandbox default and does not publish the database port. An LLM key, when you add one, is read from `OPENAI_API_KEY`, `LM_STUDIO_API_KEY`, `AWS_BEARER_TOKEN_BEDROCK`, or the standard AWS key variables, and is not written into source, compose defaults, or logs. Bedrock traffic goes only to `bedrock-runtime.<region>.amazonaws.com` with certificate verification left on. The Splunk ingest token is read from `SPLUNK_ACCESS_TOKEN` by the collector and, for Agent Observability export, by the assistant. Agent Control uses that token, or `SPLUNK_AO_O11Y_API_TOKEN` when it is set, and does not write it into source or logs. The control URL is limited to `app.<realm>.observability.splunkcloud.com`. The browser receives `SPLUNK_RUM_ACCESS_TOKEN`, which is a different token, and only when it matches a restricted character set. The collector checks the Splunk HTTPS certificate with the system trust store. The model URL is operator configuration, not something the chat user can set. Payment references are random UUIDs. Chaos sampling uses a non-cryptographic random roll; it is not a security control.

This is a local sandbox. The published ports do not authenticate callers.
