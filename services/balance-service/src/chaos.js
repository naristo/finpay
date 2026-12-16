const ALLOWED = ["DB_DEADLOCK"];

export function createChaos() {
  let state = { latencyMs: 0, forceError: null, randomFailureRate: 0 };

  function snapshot() {
    return { ...state, allowedErrors: ALLOWED };
  }

  function update(input) {
    const latencyMs = Number(input?.latencyMs ?? 0);
    const randomFailureRate = Number(input?.randomFailureRate ?? 0);
    let forceError = input?.forceError ?? null;
    if (forceError === "") forceError = null;
    if (!Number.isFinite(latencyMs) || latencyMs < 0 || latencyMs > 15000) {
      return invalid("latencyMs must be between 0 and 15000.");
    }
    if (!Number.isFinite(randomFailureRate) || randomFailureRate < 0 || randomFailureRate > 1) {
      return invalid("randomFailureRate must be between 0 and 1.");
    }
    if (forceError !== null && !ALLOWED.includes(forceError)) {
      return invalid(`Unsupported forceError: ${forceError}`);
    }
    state = { latencyMs: Math.round(latencyMs), forceError, randomFailureRate };
    return { ok: true, status: 200, body: snapshot() };
  }

  function pickFault() {
    let code = state.forceError;
    if (!code && state.randomFailureRate > 0 && Math.random() < state.randomFailureRate) {
      code = ALLOWED[Math.floor(Math.random() * ALLOWED.length)];
    }
    if (!code) return null;
    if (code === "DB_DEADLOCK") {
      return {
        error: "DB_DEADLOCK",
        message: "Simulated database connection lock / deadlock under high concurrency.",
        status: 503,
        retryable: true,
        suggestion: "Wait a few seconds and retry. A failed payment is not posted to the sandbox ledger.",
      };
    }
    return {
      error: "CHAOS_UNKNOWN",
      message: "Unknown balance chaos fault.",
      status: 500,
      retryable: true,
      suggestion: "Clear the lab fault and retry.",
    };
  }

  async function guard(req, res) {
    if (state.latencyMs > 0) {
      await delay(state.latencyMs);
    }
    const fault = pickFault();
    if (!fault) return false;
    res.status(fault.status).json(fault);
    return true;
  }

  return { snapshot, update, guard };
}

function invalid(message) {
  return {
    ok: false,
    status: 400,
    body: {
      error: "INVALID_CHAOS_CONFIG",
      message,
      status: 400,
      retryable: false,
    },
  };
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
