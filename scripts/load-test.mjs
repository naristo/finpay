const tps = clamp(process.env.TPS || 20, 10, 500);
const durationSec = clamp(process.env.DURATION || 10, 5, 120);
const fundUrl = process.env.FUND_TRANSFER_URL || "http://localhost:8081";
const accountUrl = process.env.ACCOUNT_CHECKING_URL || "http://localhost:8083";
const transferUrl = `${fundUrl}/api/v1/transfer/bi-fast`;
const inquiryUrl = `${accountUrl}/api/v1/account/inquire`;

const samples = [
  { bankCode: "002", accountNumber: "9876543210" },
  { bankCode: "008", accountNumber: "1122334455" },
  { bankCode: "009", accountNumber: "5566778899" },
];

let cursor = 0;
let inFlight = 0;
let dispatched = 0;
let success = 0;
let failed = 0;
let saturated = 0;
const maxInFlight = 40;
const started = Date.now();
const deadline = started + durationSec * 1000;

function pump() {
  if (Date.now() >= deadline) {
    return;
  }
  const shouldHaveSent = Math.floor(((Date.now() - started) / 1000) * tps);
  if (inFlight >= maxInFlight) {
    const behind = shouldHaveSent - dispatched;
    if (behind > 0) {
      saturated += behind;
      dispatched += behind;
    }
    setTimeout(pump, 40);
    return;
  }
  if (dispatched >= shouldHaveSent) {
    setTimeout(pump, 10);
    return;
  }
  const burst = Math.min(8, maxInFlight - inFlight, shouldHaveSent - dispatched);
  for (let i = 0; i < burst; i += 1) {
    dispatched += 1;
    inFlight += 1;
    const kind = dispatched % 2 === 0 ? "inquiry" : "transfer";
    fire(kind).finally(() => {
      inFlight = Math.max(0, inFlight - 1);
    });
  }
  setTimeout(pump, 5);
}

async function fire(kind) {
  const sample = samples[cursor % samples.length];
  cursor += 1;
  const body = kind === "inquiry"
    ? sample
    : {
        transactionId: `LT${Date.now().toString(36)}${cursor}`.slice(0, 40),
        sourceAccount: "1234567890",
        sourceBankCode: "014",
        destinationAccount: sample.accountNumber,
        destinationBankCode: sample.bankCode,
        amount: 10000,
        currency: "IDR",
        note: "load-test",
      };
  try {
    const response = await fetch(kind === "inquiry" ? inquiryUrl : transferUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-simulation-mode": "load-test",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    if (response.ok) success += 1;
    else failed += 1;
    await response.arrayBuffer().catch(() => undefined);
  } catch {
    failed += 1;
  }
}

const report = setInterval(() => {
  const completed = success + failed;
  const rate = completed === 0 ? 100 : Math.round((success / completed) * 1000) / 10;
  console.log(JSON.stringify({
    elapsedSec: Math.round((Date.now() - started) / 1000),
    success,
    failed,
    saturated,
    inFlight,
    successRate: rate,
  }));
  if (Date.now() >= deadline && inFlight === 0) {
    clearInterval(report);
    console.log("load test finished");
  }
}, 1000);

pump();
setTimeout(() => {
  const completed = success + failed;
  console.log(JSON.stringify({
    done: true,
    success,
    failed,
    saturated,
    successRate: completed === 0 ? 100 : Math.round((success / completed) * 1000) / 10,
  }));
  process.exit(0);
}, durationSec * 1000 + 3000);

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, Math.round(number)));
}
