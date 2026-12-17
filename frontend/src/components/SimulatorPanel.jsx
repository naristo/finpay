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

const NODES = [
  { id: "phone", name: "FinPay phone", detail: "Customer app", key: null },
  { id: "gateway", name: "API gateway", detail: "/api/v1", key: "gateway" },
  { id: "accountChecking", name: "Account inquiry", detail: "Go", key: "accountChecking" },
  { id: "balance", name: "Balance ledger", detail: "Node", key: "balance" },
  { id: "fundTransfer", name: "Fund transfer", detail: "BI-Fast", key: "fundTransfer" },
  { id: "aiAssistant", name: "AI assistant", detail: "Bedrock", key: "aiAssistant" },
];

export default function SimulatorPanel({ onResetApp }) {
  const [form, setForm] = useState(EMPTY);
  const [notice, setNotice] = useState("");
  const [metrics, setMetrics] = useState(null);
  const [health, setHealth] = useState([]);
  const [gatewayUp, setGatewayUp] = useState(true);
  const [tps, setTps] = useState(40);
  const [durationSec, setDurationSec] = useState(20);
  const [now, setNow] = useState(() => new Date());
  const [activePreset, setActivePreset] = useState("baseline");
  const [hallucinations, setHallucinations] = useState([]);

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
      setGatewayUp(Boolean(nextHealth?.gateway?.up ?? nextHealth));
    }
    tick();
    const id = setInterval(tick, 1000);
    const clock = setInterval(() => setNow(new Date()), 1000);
    return () => {
      stop = true;
      clearInterval(id);
      clearInterval(clock);
    };
  }, []);

  useEffect(() => {
    let stop = false;
    async function tick() {
      const payload = await api.get("/api/v1/assistant/hallucinations").catch(() => null);
      if (!stop && payload?.events) setHallucinations(payload.events);
    }
    tick();
    const id = setInterval(tick, 3000);
    return () => {
      stop = true;
      clearInterval(id);
    };
  }, []);

  function patch(partial) {
    setForm((current) => ({ ...current, ...partial }));
  }

  async function apply(next = form, preset = "custom") {
    setForm(next);
    setActivePreset(preset);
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
    setNotice("Ledger and transfer history restored.");
    if (onResetApp) await onResetApp();
  }

  const byName = Object.fromEntries(health.map((service) => [service.name, service]));
  const servicesUp = health.length > 0 && health.every((service) => service.up) && gatewayUp;
  const upCount = health.filter((service) => service.up).length;
  const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now);
  const top = NODES.slice(0, 4);
  const bottom = NODES.slice(4);

  return (
    <section id="command-center" className="min-w-0 flex-1 text-slate-100">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white sm:text-xl">FinPay — Sandbox command center</h1>
          <p className="mt-1 text-[11px] text-slate-400">Phone · Gateway · Account inquiry · Balance ledger · BI-Fast · Assistant</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <Pill tone="ok">Sandbox</Pill>
          <Pill tone={gatewayUp ? "ok" : "bad"}>{gatewayUp ? "Gateway connected" : "Gateway down"}</Pill>
          <Pill tone={servicesUp ? "ok" : "bad"}>{servicesUp ? "Services healthy" : "Service down"}</Pill>
          <span className="text-slate-500">Live {clock}</span>
        </div>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-[10px] uppercase tracking-[0.16em] text-slate-500">Simulators</span>
        <SimButton active={activePreset === "inquiry"} onClick={() => apply({ ...EMPTY, latencyOn: true, latencyMs: 2000, latencyTarget: "accountChecking" }, "inquiry")}>Inquiry spike</SimButton>
        <SimButton active={activePreset === "stall"} onClick={() => apply({ ...EMPTY, latencyOn: true, latencyMs: 4000, latencyTarget: "fundTransfer" }, "stall")}>Transfer stall</SimButton>
        <SimButton active={activePreset === "random"} onClick={() => apply({ ...EMPTY, randomFailure: true }, "random")}>Random 10%</SimButton>
        <SimButton active={activePreset === "offline"} onClick={() => apply({ ...EMPTY, bankOffline: true }, "offline")}>Bank offline</SimButton>
        <SimButton active={activePreset === "baseline"} onClick={() => apply(EMPTY, "baseline")}>Reset baseline</SimButton>
        <span className="ml-auto text-[11px] text-slate-500">{upCount}/{health.length || 0} services up</span>
      </div>
      {notice && <p className="mt-2 text-xs text-slate-400">{notice}</p>}

      <div className="mt-4 rounded-xl border border-slate-800 bg-[#10182a] p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-slate-100">Sandbox traffic</h2>
          <span className="text-[11px] text-slate-500">{metrics?.running ? "Load running" : "Idle"}</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          <Stat label="Success" value={`${metrics?.successRate ?? 100}%`} hint="Load samples" />
          <Stat label="Failed" value={metrics?.failed ?? 0} hint="This run" />
          <Stat label="Avg latency" value={`${metrics?.avgLatencyMs ?? 0} ms`} hint="Achieved mean" />
          <Stat label="TPS" value={metrics?.achievedTps ?? 0} hint={`Target ${tps}`} />
          <Stat label="Total" value={metrics?.total ?? 0} hint="Requests" />
          <Stat label="Saturated" value={metrics?.saturated ?? 0} hint="In-flight cap" />
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-slate-800 bg-[#10182a] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-slate-100">Payment path</h2>
          <div className="flex gap-3 text-[10px] text-slate-400">
            <Legend color="bg-emerald-500" label="Healthy" />
            <Legend color="bg-amber-400" label="Slow" />
            <Legend color="bg-rose-500" label="Down" />
          </div>
        </div>
        <div className="mt-3 flex items-stretch gap-1 overflow-x-auto pb-1">
          {top.map((node, index) => (
            <FlowNode key={node.id} node={node} index={index} last={index === top.length - 1} form={form} gatewayUp={gatewayUp} byName={byName} activePreset={activePreset} />
          ))}
        </div>
        <div className="mt-2 flex items-stretch gap-1 overflow-x-auto pb-1 pl-8">
          {bottom.map((node, index) => (
            <FlowNode key={node.id} node={node} index={index} last={index === bottom.length - 1} form={form} gatewayUp={gatewayUp} byName={byName} activePreset={activePreset} />
          ))}
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-slate-800 bg-[#10182a] p-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-slate-100">Assistant hallucinations</h2>
          <span className="text-[11px] text-slate-500">{hallucinations.length} logged</span>
        </div>
        <div className="mt-2 space-y-2">
          {hallucinations.length === 0 && <p className="text-[11px] text-slate-500">No ungrounded reply logged in this process.</p>}
          {hallucinations.slice(0, 4).map((event, index) => (
            <article key={`${event.at}-${index}`} className="rounded-lg border border-amber-900/60 bg-[#1a1408] px-3 py-2">
              <p className="text-[10px] uppercase tracking-wide text-amber-300">{event.kinds.map((kind) => kind.replaceAll("_", " ")).join(" · ")}</p>
              <p className="mt-1 text-xs text-slate-200">{event.findings?.[0]?.claim}</p>
              <p className="mt-1 text-[10px] text-slate-500">{event.at} · {event.questionExcerpt}</p>
            </article>
          ))}
        </div>
      </div>

      <div className="mt-4 grid gap-3 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="rounded-xl border border-slate-800 bg-[#10182a] p-3">
          <h2 className="text-sm font-medium text-slate-100">Instrument faults</h2>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <label className="text-[11px] text-slate-400">
              Delay {form.latencyMs || 0} ms
              <input type="range" min="0" max="5000" step="100" value={form.latencyMs} onChange={(event) => patch({ latencyMs: Number(event.target.value), latencyOn: true })} className="mt-1 w-full" />
            </label>
            <label className="text-[11px] text-slate-400">
              Apply delay to
              <select value={form.latencyTarget} onChange={(event) => patch({ latencyTarget: event.target.value })} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#0c1322] px-2 py-1.5 text-sm text-slate-100">
                <option value="fundTransfer">Fund transfer</option>
                <option value="accountChecking">Account inquiry</option>
                <option value="balance">Balance ledger</option>
                <option value="all">Every hop</option>
              </select>
            </label>
            <Select label="Fund transfer fault" value={form.fundError} options={FUND_FAULTS} disabled={form.bankOffline} onChange={(fundError) => patch({ fundError })} />
            <Select label="Account inquiry fault" value={form.accountError} options={ACCOUNT_FAULTS} disabled={form.bankOffline} onChange={(accountError) => patch({ accountError })} />
            <Select label="Balance fault" value={form.balanceError} options={[["", "None"], ["DB_DEADLOCK", "DB lock / deadlock"]]} onChange={(balanceError) => patch({ balanceError })} />
          </div>
          <button type="button" onClick={() => apply()} className="mt-3 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-950">Apply faults</button>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#10182a] p-3">
          <h2 className="text-sm font-medium text-slate-100">Traffic generator</h2>
          <label className="mt-3 block text-[11px] text-slate-400">
            Target {tps} TPS
            <input type="range" min="10" max="500" step="10" value={tps} onChange={(event) => setTps(Number(event.target.value))} className="mt-1 w-full" />
          </label>
          <div className="mt-2 flex gap-2">
            {[10, 20, 30, 60].map((value) => (
              <button key={value} type="button" onClick={() => setDurationSec(value)} className={`rounded-full px-2.5 py-1 text-[11px] ${durationSec === value ? "bg-slate-100 text-slate-950" : "bg-slate-800 text-slate-300"}`}>
                {value}s
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={startLoad} disabled={metrics?.running} className="rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white disabled:opacity-40">Start</button>
            <button type="button" onClick={stopLoad} className="rounded-lg bg-slate-800 py-2 text-xs text-slate-100">Stop</button>
          </div>
          <button type="button" onClick={resetLedger} className="mt-3 w-full rounded-lg border border-rose-900/80 py-2 text-xs text-rose-300">Reset demo ledger</button>
          <div className="mt-3 space-y-1 text-[11px] text-slate-400">
            {(metrics?.recentErrors || []).slice(0, 4).map((error, index) => (
              <p key={`${error.at}-${index}`}>{error.target} · {error.error} · {error.latencyMs}ms</p>
            ))}
            {(metrics?.recentErrors || []).length === 0 && <p>No failed samples in this run.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}

function nodeHot(node, preset) {
  if (preset === "inquiry") return node.id === "accountChecking";
  if (preset === "stall") return node.id === "fundTransfer";
  if (preset === "offline") return node.id === "accountChecking" || node.id === "fundTransfer";
  if (preset === "random") return node.id !== "phone";
  return false;
}

function nodeStats(node, service, form) {
  if (node.id === "phone") return { latency: "local", success: "100%", failure: "0%", tone: "ok" };
  if (!service && !((node.id === "fundTransfer" && (form.bankOffline || form.fundError)) || (node.id === "accountChecking" && (form.bankOffline || form.accountError)) || (node.id === "balance" && form.balanceError))) {
    return { latency: "—", success: "—", failure: "—", tone: "ok" };
  }
  const forced = (node.id === "fundTransfer" && (form.bankOffline || form.fundError))
    || (node.id === "accountChecking" && (form.bankOffline || form.accountError))
    || (node.id === "balance" && form.balanceError);
  const injected = form.latencyOn && (form.latencyTarget === "all" || form.latencyTarget === node.id) ? Number(form.latencyMs) : 0;
  const shown = injected || service?.latencyMs;
  const latency = shown == null ? "—" : `${shown} ms`;
  const slow = injected >= 800 || (service?.latencyMs ?? 0) >= 800;
  if (!service?.up || forced) return { latency, success: "0%", failure: "100%", tone: "bad" };
  if (form.randomFailure) return { latency, success: "90%", failure: "10%", tone: slow ? "warn" : "ok" };
  return { latency, success: "100%", failure: "0%", tone: slow ? "warn" : "ok" };
}

function FlowNode({ node, last, form, gatewayUp, byName, activePreset }) {
  const service = node.key === "gateway" ? { name: "gateway", up: gatewayUp, latencyMs: null } : byName[node.key];
  const stats = nodeStats(node, service, form);
  const box = stats.tone === "bad" ? "bg-rose-600" : stats.tone === "warn" ? "bg-amber-400 text-slate-950" : "bg-emerald-500";
  const mobile = node.id === "phone";
  return (
    <>
      <article className={`w-[148px] shrink-0 rounded-lg border p-2 ${mobile ? "border-sky-800 bg-[#102033]" : "border-slate-800 bg-[#0c1322]"} ${nodeHot(node, activePreset) ? "ring-2 ring-amber-400" : ""}`}>
        <p className="truncate text-[11px] font-medium text-slate-100">{node.name}</p>
        <p className="truncate text-[10px] text-slate-500">{node.detail}</p>
        <div className={`mt-2 rounded-md px-2 py-1.5 ${box}`}>
          <p className={`text-[9px] uppercase tracking-wide ${stats.tone === "warn" ? "text-slate-800" : "text-white/80"}`}>Response time</p>
          <p className={`text-sm font-semibold ${stats.tone === "warn" ? "text-slate-950" : "text-white"}`}>{stats.latency}</p>
        </div>
        <div className="mt-2 grid grid-cols-2 gap-1 text-[10px]">
          <div>
            <p className="text-slate-500">Success</p>
            <p className="font-semibold text-emerald-400">{stats.success}</p>
          </div>
          <div>
            <p className="text-slate-500">Failure</p>
            <p className={`font-semibold ${stats.failure === "0%" ? "text-slate-300" : "text-amber-300"}`}>{stats.failure}</p>
          </div>
        </div>
      </article>
      {!last && <span className="self-center px-0.5 text-slate-600">›</span>}
    </>
  );
}

function Stat({ label, value, hint }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-[#0c1322] px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-xl font-semibold text-emerald-400">{value}</p>
      <p className="text-[10px] text-slate-500">{hint}</p>
    </div>
  );
}

function Pill({ children, tone }) {
  const color = tone === "bad" ? "border-rose-800 text-rose-300" : tone === "warn" ? "border-amber-700 text-amber-300" : "border-emerald-800 text-emerald-300";
  return <span className={`rounded-full border px-2 py-1 ${color}`}>{children}</span>;
}

function SimButton({ children, onClick, active }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-full px-3 py-1 text-[11px] ${active ? "bg-amber-400 text-slate-950" : "bg-slate-800 text-slate-200"}`}>
      {children}
    </button>
  );
}

function Legend({ color, label }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`h-2 w-2 rounded-full ${color}`} />
      {label}
    </span>
  );
}

function Select({ label, value, options, onChange, disabled }) {
  return (
    <label className="block text-[11px] text-slate-400">
      {label}
      <select disabled={disabled} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-700 bg-[#0c1322] px-2 py-1.5 text-sm text-slate-100 disabled:opacity-50">
        {options.map(([id, name]) => <option key={id || "none"} value={id}>{name}</option>)}
      </select>
    </label>
  );
}
