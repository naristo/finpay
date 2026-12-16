import { useEffect, useState } from "react";
import { api } from "../api";

const EMPTY = {
  latencyMs: 0,
  latencyTarget: "fundTransfer",
  latencyOn: false,
  bankOffline: false,
  randomFailure: false,
  fundError: "",
  accountError: "",
  balanceError: "",
};

const FUND_FAULTS = [
  ["", "None"],
  ["INSUFFICIENT_FUNDS", "Insufficient funds"],
  ["BANK_SYSTEM_OFFLINE", "Bank offline"],
  ["BI_FAST_TIMEOUT", "BI-Fast timeout"],
  ["DUPLICATE_TRANSACTION_ID", "Duplicate id"],
];

const ACCOUNT_FAULTS = [
  ["", "None"],
  ["INVALID_ACCOUNT", "Invalid account"],
  ["BANK_MAINTENANCE", "Bank maintenance"],
  ["RATE_LIMIT", "Rate limit"],
];

export default function SimulatorPanel({ onClose, onResetApp }) {
  const [form, setForm] = useState(EMPTY);
  const [notice, setNotice] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [health, setHealth] = useState([]);
  const [tps, setTps] = useState(40);
  const [durationSec, setDurationSec] = useState(20);
  const [confirmReset, setConfirmReset] = useState(false);

  useEffect(() => {
    let stop = false;
    async function tick() {
      const [nextMetrics, nextHealth] = await Promise.all([
        api.get("/api/v1/loadtest/metrics").catch(() => null),
        api.get("/api/v1/health").catch(() => null),
      ]);
      if (stop) return;
      if (nextMetrics) setMetrics(nextMetrics);
      if (nextHealth?.services) setHealth(nextHealth.services);
    }
    tick();
    const id = setInterval(tick, 1000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  function patch(partial) {
    setForm((current) => ({ ...current, ...partial }));
  }

  async function apply(next = form) {
    setForm(next);
    const latency = Number(next.latencyOn ? next.latencyMs || 4000 : 0);
    const forService = (key) => (next.latencyTarget === "all" || next.latencyTarget === key ? latency : 0);
    const fundError = next.bankOffline ? "BANK_SYSTEM_OFFLINE" : (next.fundError || null);
    const accountError = next.bankOffline ? "BANK_MAINTENANCE" : (next.accountError || null);
    try {
      const result = await api.put("/api/v1/debug/chaos", {
        fundTransfer: {
          latencyMs: forService("fundTransfer"),
          forceError: fundError,
          randomFailureRate: next.randomFailure ? 0.1 : 0,
        },
        accountChecking: {
          latencyMs: forService("accountChecking"),
          forceError: accountError,
          randomFailureRate: next.randomFailure ? 0.1 : 0,
        },
        balance: {
          latencyMs: forService("balance"),
          forceError: next.balanceError || null,
          randomFailureRate: next.randomFailure ? 0.1 : 0,
        },
      });
      const failed = ["fundTransfer", "accountChecking", "balance"].filter((key) => result[key] && result[key].ok === false);
      setNotice(failed.length ? `Saved with errors: ${failed.join(", ")}` : "Fault profile applied.");
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function startLoad() {
    const result = await api.post("/api/v1/loadtest/start", { tps: Number(tps), durationSec: Number(durationSec) });
    setMetrics(result);
  }

  async function stopLoad() {
    const result = await api.post("/api/v1/loadtest/stop", {});
    setMetrics(result);
  }

  async function resetLedger() {
    await api.post("/api/v1/debug/reset", {});
    setConfirmReset(false);
    setNotice("Ledger and transfer history restored.");
    if (onResetApp) await onResetApp();
  }

  const status = metrics?.status || "green";

  return (
    <aside className="w-full max-w-md rounded-[28px] border border-black/10 bg-cream p-5 text-ink shadow-xl">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-black/45">Dev & Load Simulator</p>
          <h2 className="font-serif text-3xl leading-none">Rail lab</h2>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-black/50">Close</button>
      </div>

      <div className={`mt-4 rounded-2xl px-4 py-3 text-sm text-white ${status === "red" ? "bg-[#9d3b2d]" : status === "yellow" ? "bg-[#a77716]" : "bg-[#1f7a45]"}`}>
        <p className="text-[11px] uppercase tracking-wide">System status</p>
        <p className="text-lg font-semibold">{status}</p>
        <p className="text-xs text-white/80">Red below 90% success or when mean latency reaches 3s. Yellow below 98% or 800ms.</p>
      </div>

      <div className="mt-4 flex flex-wrap gap-2 text-xs">
        {health.map((service) => (
          <span key={service.name} className={`rounded-full px-2 py-1 ${service.up ? "bg-emerald-100 text-emerald-900" : "bg-red-100 text-red-800"}`}>
            {service.name} {service.up ? `${service.latencyMs}ms` : "down"}
          </span>
        ))}
      </div>

      <section className="mt-5 space-y-3">
        <h3 className="text-sm font-semibold">Fault injection</h3>
        <Toggle label="Artificial latency" checked={form.latencyOn} onChange={(latencyOn) => patch({ latencyOn })} />
        <label className="block text-xs text-black/55">
          Delay {form.latencyMs || 0} ms
          <input type="range" min="0" max="5000" step="100" value={form.latencyMs} onChange={(event) => patch({ latencyMs: Number(event.target.value), latencyOn: true })} className="mt-1 w-full" />
        </label>
        <label className="block text-xs text-black/55">
          Apply delay to
          <select value={form.latencyTarget} onChange={(event) => patch({ latencyTarget: event.target.value })} className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm">
            <option value="fundTransfer">Fund transfer only</option>
            <option value="accountChecking">Account inquiry only</option>
            <option value="balance">Balance ledger only</option>
            <option value="all">Every hop</option>
          </select>
        </label>
        <Toggle label="Bank offline / maintenance" checked={form.bankOffline} onChange={(bankOffline) => patch({ bankOffline })} />
        <Toggle label="Random 10% failure" checked={form.randomFailure} onChange={(randomFailure) => patch({ randomFailure })} />
        <Select label="Fund transfer fault" value={form.fundError} options={FUND_FAULTS} disabled={form.bankOffline} onChange={(fundError) => patch({ fundError })} />
        <Select label="Account inquiry fault" value={form.accountError} options={ACCOUNT_FAULTS} disabled={form.bankOffline} onChange={(accountError) => patch({ accountError })} />
        <Select label="Balance fault" value={form.balanceError} options={[["", "None"], ["DB_DEADLOCK", "DB lock / deadlock"]]} onChange={(balanceError) => patch({ balanceError })} />
        <div className="flex flex-wrap gap-2">
          <Mini onClick={() => apply({ ...EMPTY, latencyOn: true, latencyMs: 4000, latencyTarget: "fundTransfer" })}>BI-Fast slow 4s</Mini>
          <Mini onClick={() => apply({ ...EMPTY, bankOffline: true })}>Bank offline</Mini>
          <Mini onClick={() => apply({ ...EMPTY, randomFailure: true })}>Random 10%</Mini>
          <Mini onClick={() => apply(EMPTY)}>Clear</Mini>
        </div>
        <button type="button" onClick={() => apply()} className="w-full rounded-2xl bg-ink py-2.5 text-sm text-cream">Apply faults</button>
        {notice && <p className="text-xs text-black/60">{notice}</p>}
        <p className="text-xs text-black/45">A specific fault overrides the 10% roll for that service. Delays on every hop add up across inquiry, debit, and credit.</p>
      </section>

      <section className="mt-6 space-y-3">
        <h3 className="text-sm font-semibold">Traffic generator</h3>
        <label className="block text-xs text-black/55">
          Target {tps} TPS
          <input type="range" min="10" max="500" step="10" value={tps} onChange={(event) => setTps(Number(event.target.value))} className="mt-1 w-full" />
        </label>
        <div className="flex gap-2">
          {[10, 20, 30, 60].map((value) => (
            <button key={value} type="button" onClick={() => setDurationSec(value)} className={`rounded-full px-3 py-1 text-xs ${durationSec === value ? "bg-ink text-cream" : "bg-white"}`}>
              {value}s
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={startLoad} disabled={metrics?.running} className="rounded-2xl bg-[#1f7a45] py-2.5 text-sm text-white disabled:opacity-40">Start</button>
          <button type="button" onClick={stopLoad} className="rounded-2xl bg-white py-2.5 text-sm">Stop</button>
        </div>
        <div className="grid grid-cols-2 gap-2 text-sm">
          <Metric label="Total" value={metrics?.total ?? 0} />
          <Metric label="Success" value={`${metrics?.successRate ?? 100}%`} />
          <Metric label="Failed" value={metrics?.failed ?? 0} />
          <Metric label="Avg latency" value={`${metrics?.avgLatencyMs ?? 0} ms`} />
          <Metric label="Achieved TPS" value={metrics?.achievedTps ?? 0} />
          <Metric label="Saturated" value={metrics?.saturated ?? 0} />
        </div>
        <Sparkline label="Completed / sec" points={(metrics?.series || []).map((point) => point.rps)} />
        <Sparkline label="Latency ms" points={(metrics?.series || []).map((point) => point.avgLatencyMs)} />
        <div className="space-y-1 text-xs text-black/60">
          {(metrics?.recentErrors || []).map((error, index) => (
            <p key={`${error.at}-${index}`}>{error.target} · {error.error} · {error.latencyMs}ms</p>
          ))}
          {(metrics?.recentErrors || []).length === 0 && <p>No failed samples in this run.</p>}
        </div>
        <p className="text-xs text-black/45">Load calls BI-Fast and account inquiry directly. The load-test header skips ledger posting, and in-flight work is capped at 40 so the lab stays controllable.</p>
      </section>

      <section className="mt-6">
        {confirmReset ? (
          <button type="button" onClick={resetLedger} className="w-full rounded-2xl border border-[#9d3b2d] py-2.5 text-sm text-[#9d3b2d]">Confirm ledger reset</button>
        ) : (
          <button type="button" onClick={() => setConfirmReset(true)} className="w-full rounded-2xl border border-black/10 py-2.5 text-sm">Reset demo ledger</button>
        )}
      </section>
    </aside>
  );
}

function Toggle({ label, checked, onChange }) {
  return (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
  );
}

function Select({ label, value, options, onChange, disabled }) {
  return (
    <label className="block text-xs text-black/55">
      {label}
      <select disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-xl border border-black/10 bg-white px-3 py-2 text-sm disabled:opacity-50">
        {options.map(([id, name]) => <option key={id || "none"} value={id}>{name}</option>)}
      </select>
    </label>
  );
}

function Mini({ children, onClick }) {
  return <button type="button" onClick={onClick} className="rounded-full bg-white px-3 py-1 text-xs">{children}</button>;
}

function Metric({ label, value }) {
  return (
    <div className="rounded-2xl bg-white px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-black/40">{label}</p>
      <p className="text-lg font-semibold">{value}</p>
    </div>
  );
}

function Sparkline({ label, points }) {
  const width = 320;
  const height = 52;
  const data = points.length > 1 ? points : [0, 0];
  const max = Math.max(...data, 1);
  const d = data.map((point, index) => {
    const x = (index / (data.length - 1)) * width;
    const y = height - 4 - (point / max) * (height - 8);
    return `${index === 0 ? "M" : "L"}${x} ${y}`;
  }).join(" ");
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-black/40">{label}</p>
      <svg viewBox={`0 0 ${width} ${height}`} className="spark">
        <path d={d} fill="none" stroke="#1f7a45" strokeWidth="2" />
      </svg>
    </div>
  );
}
