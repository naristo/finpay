import express from "express";
import { createChaos } from "./chaos.js";
import { openStore } from "./store.js";

const port = Number(process.env.PORT || 8082);
const chaos = createChaos();
const store = await openStore();
const app = express();

app.disable("x-powered-by");
app.use(express.json({ limit: "256kb" }));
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
  res.json({ status: "UP", service: "balance" });
});

app.get("/api/v1/debug/chaos", (_req, res) => {
  res.json(chaos.snapshot());
});

app.put("/api/v1/debug/chaos", (req, res) => {
  const result = chaos.update(req.body);
  res.status(result.status).json(result.body);
});

app.post("/api/v1/debug/reset", async (_req, res, next) => {
  try {
    res.json(await store.reset());
  } catch (error) {
    next(error);
  }
});

app.use(async (req, res, next) => {
  if (req.path === "/health" || req.path.startsWith("/api/v1/debug")) {
    next();
    return;
  }
  try {
    const stopped = await chaos.guard(req, res);
    if (!stopped) next();
  } catch (error) {
    next(error);
  }
});

app.get("/api/v1/balance/:accountNumber", async (req, res, next) => {
  try {
    const result = await store.getBalance(req.params.accountNumber);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

app.get("/api/v1/statement/:accountNumber", async (req, res, next) => {
  try {
    const result = await store.getStatement(req.params.accountNumber);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

app.post("/api/v1/balance/mutate", async (req, res, next) => {
  try {
    const result = await store.mutate(req.body);
    res.status(result.status).json(result.body);
  } catch (error) {
    next(error);
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({
    error: "LEDGER_INTERNAL",
    message: "Balance service failed while reading the sandbox ledger.",
    status: 500,
    retryable: true,
    suggestion: "Retry. If the lab deadlock flag is on, turn it off first.",
  });
});

app.listen(port, "0.0.0.0", () => {
  console.log(`balance service listening on ${port}`);
});
