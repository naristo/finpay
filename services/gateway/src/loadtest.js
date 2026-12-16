const MAX_IN_FLIGHT = 40;
const SAMPLES = [
  { bankCode: "002", accountNumber: "9876543210" },
  { bankCode: "008", accountNumber: "1122334455" },
  { bankCode: "009", accountNumber: "5566778899" },
  { bankCode: "013", accountNumber: "6677889900" },
];

export function createLoadRunner({ transferUrl, inquiryUrl }) {
  let running = false;
  let inFlight = 0;
  let arm = 0;
  let pumpTimer = null;
  let sampleTimer = null;
  let deadline = 0;
  let cursor = 0;
  let metrics = emptyMetrics();
  let lastSample = { t: Date.now(), total: 0, latencySum: 0 };

  function snapshot() {
    const completed = metrics.success + metrics.failed;
    const successRate = completed === 0 ? 100 : (metrics.success / completed) * 100;
    const avgLatencyMs = completed === 0 ? 0 : metrics.latencySum / completed;
    return {
      running,
      tpsTarget: metrics.tpsTarget,
      durationSec: metrics.durationSec,
      total: metrics.total,
      success: metrics.success,
      failed: metrics.failed,
      saturated: metrics.saturated,
      inFlight,
      successRate: round(successRate),
      avgLatencyMs: round(avgLatencyMs),
      achievedTps: metrics.achievedTps,
      status: systemStatus(successRate, avgLatencyMs, completed),
      series: metrics.series,
      recentErrors: metrics.recentErrors,
      startedAt: metrics.startedAt,
      finishedAt: metrics.finishedAt,
      maxInFlight: MAX_IN_FLIGHT,
    };
  }

  async function fire(kind, epoch) {
    const started = performance.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let status = 0;
    let error = null;
    try {
      const response = await fetch(kind === "inquiry" ? inquiryUrl : transferUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-simulation-mode": "load-test",
        },
        body: JSON.stringify(kind === "inquiry" ? inquiryBody() : transferBody()),
        signal: controller.signal,
      });
      status = response.status;
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        error = data.error || `HTTP_${status}`;
      } else {
        await response.arrayBuffer();
      }
    } catch (err) {
      status = 0;
      error = err.name === "AbortError" ? "CLIENT_TIMEOUT" : "NETWORK";
    } finally {
      clearTimeout(timer);
    }
    if (epoch !== arm) return;
    const latency = performance.now() - started;
    metrics.total += 1;
    metrics.latencySum += latency;
    if (error) {
      metrics.failed += 1;
      metrics.recentErrors.unshift({
        at: new Date().toISOString(),
        target: kind,
        status,
        error,
        latencyMs: Math.round(latency),
      });
      if (metrics.recentErrors.length > 8) metrics.recentErrors.pop();
    } else {
      metrics.success += 1;
    }
  }

  function inquiryBody() {
    const sample = SAMPLES[cursor % SAMPLES.length];
    cursor += 1;
    return sample;
  }

  function transferBody() {
    const sample = SAMPLES[cursor % SAMPLES.length];
    cursor += 1;
    return {
      transactionId: `LT${Date.now().toString(36)}${cursor}`.slice(0, 40),
      sourceAccount: "1234567890",
      sourceBankCode: "014",
      destinationAccount: sample.accountNumber,
      destinationBankCode: sample.bankCode,
      amount: 10000,
      currency: "IDR",
      note: "load-test",
    };
  }

  function pump(epoch) {
    if (!running || epoch !== arm) return;
    if (Date.now() >= deadline) {
      finish();
      return;
    }
    const elapsed = Date.now() - metrics.startedMs;
    const shouldHaveSent = Math.floor((elapsed / 1000) * metrics.tpsTarget);
    if (inFlight >= MAX_IN_FLIGHT) {
      const behind = shouldHaveSent - metrics.dispatched;
      if (behind > 0) {
        metrics.saturated += behind;
        metrics.dispatched += behind;
      }
      pumpTimer = setTimeout(() => pump(epoch), 40);
      return;
    }
    if (metrics.dispatched >= shouldHaveSent) {
      pumpTimer = setTimeout(() => pump(epoch), 10);
      return;
    }
    const burst = Math.min(8, MAX_IN_FLIGHT - inFlight, shouldHaveSent - metrics.dispatched);
    for (let i = 0; i < burst; i += 1) {
      metrics.dispatched += 1;
      inFlight += 1;
      const kind = metrics.dispatched % 2 === 0 ? "inquiry" : "transfer";
      fire(kind, epoch).finally(() => {
        if (epoch === arm) inFlight = Math.max(0, inFlight - 1);
      });
    }
    pumpTimer = setTimeout(() => pump(epoch), 5);
  }

  function sample(epoch) {
    if (epoch !== arm) return;
    const now = Date.now();
    const dt = (now - lastSample.t) / 1000;
    const deltaTotal = metrics.total - lastSample.total;
    const deltaLatency = metrics.latencySum - lastSample.latencySum;
    const rps = dt > 0 ? deltaTotal / dt : 0;
    metrics.achievedTps = round(rps);
    const windowAvg = deltaTotal > 0 ? deltaLatency / deltaTotal : snapshot().avgLatencyMs;
    metrics.series.push({
      t: new Date().toISOString(),
      rps: round(rps),
      avgLatencyMs: round(windowAvg),
      successRate: snapshot().successRate,
    });
    if (metrics.series.length > 60) metrics.series.shift();
    lastSample = { t: now, total: metrics.total, latencySum: metrics.latencySum };
  }

  function start({ tps, durationSec }) {
    clearTimers();
    arm += 1;
    const epoch = arm;
    inFlight = 0;
    metrics = emptyMetrics();
    metrics.tpsTarget = clamp(tps, 10, 500);
    metrics.durationSec = clamp(durationSec, 5, 120);
    metrics.startedAt = new Date().toISOString();
    metrics.startedMs = Date.now();
    deadline = metrics.startedMs + metrics.durationSec * 1000;
    lastSample = { t: metrics.startedMs, total: 0, latencySum: 0 };
    running = true;
    sampleTimer = setInterval(() => sample(epoch), 1000);
    pump(epoch);
    return snapshot();
  }

  function finish() {
    running = false;
    clearTimers();
    if (metrics.startedAt && !metrics.finishedAt) {
      metrics.finishedAt = new Date().toISOString();
    }
    return snapshot();
  }

  function clearTimers() {
    if (pumpTimer) clearTimeout(pumpTimer);
    if (sampleTimer) clearInterval(sampleTimer);
    pumpTimer = null;
    sampleTimer = null;
  }

  return { start, stop: finish, snapshot };
}

function emptyMetrics() {
  return {
    tpsTarget: 0,
    durationSec: 0,
    total: 0,
    success: 0,
    failed: 0,
    saturated: 0,
    latencySum: 0,
    achievedTps: 0,
    dispatched: 0,
    startedAt: null,
    startedMs: 0,
    finishedAt: null,
    series: [],
    recentErrors: [],
  };
}

function systemStatus(successRate, avgLatencyMs, completed) {
  if (completed === 0) return "green";
  if (successRate < 90 || avgLatencyMs >= 3000) return "red";
  if (successRate < 98 || avgLatencyMs >= 800) return "yellow";
  return "green";
}

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function round(value) {
  return Math.round(value * 10) / 10;
}
