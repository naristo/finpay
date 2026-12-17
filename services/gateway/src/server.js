import express from "express";
import { createLoadRunner } from "./loadtest.js";

const port = Number(process.env.PORT || 8080);
const fundUrl = process.env.FUND_TRANSFER_URL || "http://localhost:8081";
const balanceUrl = process.env.BALANCE_SERVICE_URL || "http://localhost:8082";
const accountUrl = process.env.ACCOUNT_SERVICE_URL || "http://localhost:8083";
const aiUrl = process.env.AI_SERVICE_URL || "http://localhost:8084";

const runner = createLoadRunner({
  transferUrl: `${fundUrl}/api/v1/transfer/bi-fast`,
  inquiryUrl: `${accountUrl}/api/v1/account/inquire`,
});

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "512kb" }));
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Simulation-Mode");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

app.get("/health", (_req, res) => {
  res.json({ status: "UP", service: "gateway" });
});

app.get("/api/v1/health", async (_req, res) => {
  const services = await Promise.all([
    ping("fundTransfer", fundUrl),
    ping("balance", balanceUrl),
    ping("accountChecking", accountUrl),
    ping("aiAssistant", aiUrl),
  ]);
  res.json({
    gateway: { up: true, service: "gateway" },
    services,
  });
});

app.get("/api/v1/debug/chaos", async (_req, res) => {
  const [fundTransfer, accountChecking, balance] = await Promise.all([
    readChaos(fundUrl),
    readChaos(accountUrl),
    readChaos(balanceUrl),
  ]);
  res.json({ fundTransfer, accountChecking, balance });
});

app.put("/api/v1/debug/chaos", async (req, res) => {
  const body = req.body || {};
  const [fundTransfer, accountChecking, balance] = await Promise.all([
    writeChaos(fundUrl, body.fundTransfer || {}),
    writeChaos(accountUrl, body.accountChecking || {}),
    writeChaos(balanceUrl, body.balance || {}),
  ]);
  const ok = fundTransfer.ok && accountChecking.ok && balance.ok;
  res.status(ok ? 200 : 207).json({ fundTransfer, accountChecking, balance });
});

app.post("/api/v1/debug/reset", async (_req, res) => {
  const [balance, fundTransfer] = await Promise.all([
    postJson(`${balanceUrl}/api/v1/debug/reset`, {}),
    postJson(`${fundUrl}/api/v1/debug/reset`, {}),
  ]);
  res.status(balance.ok && fundTransfer.ok ? 200 : 207).json({ balance, fundTransfer });
});

app.post("/api/v1/loadtest/start", (req, res) => {
  const tps = Number(req.body?.tps ?? 20);
  const durationSec = Number(req.body?.durationSec ?? 20);
  if (!Number.isFinite(tps) || !Number.isFinite(durationSec)) {
    res.status(400).json({
      error: "INVALID_LOADTEST",
      message: "tps and durationSec must be numbers.",
      status: 400,
      retryable: false,
    });
    return;
  }
  res.json(runner.start({ tps, durationSec }));
});

app.post("/api/v1/loadtest/stop", (_req, res) => {
  res.json(runner.stop());
});

app.get("/api/v1/loadtest/metrics", (_req, res) => {
  res.json(runner.snapshot());
});

app.post("/api/v1/transfer/bi-fast", (req, res) => forward(req, res, fundUrl));
app.post("/api/v1/transfer/realtime", (req, res) => forward(req, res, fundUrl));
app.get("/api/v1/transfer/recent", (req, res) => forward(req, res, fundUrl));
app.get("/api/v1/transfer/:transactionId", (req, res) => forward(req, res, fundUrl));
app.get("/api/v1/balance/:accountNumber", (req, res) => forward(req, res, balanceUrl));
app.get("/api/v1/statement/:accountNumber", (req, res) => forward(req, res, balanceUrl));
app.post("/api/v1/account/inquire", (req, res) => forward(req, res, accountUrl));
app.get("/api/v1/banks", (req, res) => forward(req, res, accountUrl));
app.get("/api/v1/assistant/status", (req, res) => forward(req, res, aiUrl, 8000));
app.get("/api/v1/assistant/hallucinations", (req, res) => forward(req, res, aiUrl, 8000));
app.post("/api/v1/chat", (req, res) => forward(req, res, aiUrl, 90000));

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({
    error: "GATEWAY_ERROR",
    message: "The gateway failed before reaching a rail.",
    status: 500,
    retryable: true,
  });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`gateway listening on ${port}`);
});

async function forward(req, res, base, timeoutMs = 30000) {
  const headers = { accept: "application/json" };
  const hasBody = !["GET", "HEAD"].includes(req.method);
  if (hasBody) headers["content-type"] = "application/json";
  const simulation = req.get("x-simulation-mode");
  if (simulation) headers["x-simulation-mode"] = simulation;
  try {
    const response = await fetch(base + req.originalUrl, {
      method: req.method,
      headers,
      body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    res.status(response.status);
    res.setHeader("content-type", response.headers.get("content-type") || "application/json");
    res.send(text);
  } catch (error) {
    res.status(502).json({
      error: "UPSTREAM_UNAVAILABLE",
      message: "The gateway could not reach the target service.",
      status: 502,
      retryable: true,
      suggestion: "Wait for every container to finish starting, then retry.",
      detail: error.name,
    });
  }
}

async function readChaos(base) {
  try {
    const response = await fetch(`${base}/api/v1/debug/chaos`, { signal: AbortSignal.timeout(4000) });
    const state = await response.json();
    return { ok: response.ok, status: response.status, state };
  } catch (error) {
    return { ok: false, error: error.name };
  }
}

async function writeChaos(base, state) {
  return postJson(`${base}/api/v1/debug/chaos`, state, "PUT");
}

async function postJson(url, body, method = "POST") {
  try {
    const response = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, state: data };
  } catch (error) {
    return { ok: false, error: error.name };
  }
}

async function ping(name, url) {
  const started = performance.now();
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
    return { name, up: response.ok, latencyMs: Math.round(performance.now() - started) };
  } catch (error) {
    return { name, up: false, latencyMs: null, error: error.name };
  }
}
