import { formatIdr, formatTime } from "../data";

export default function HomeScreen({ balance, transfers, hidden, onToggleHidden, onTransfer, onChat, error, onRefresh }) {
  const posted = (transfers || []).filter((item) => item.status === "ACSC");
  const failed = (transfers || []).filter((item) => item.status !== "ACSC");
  const outflow = posted.reduce((sum, item) => sum + Number(item.totalDebit || 0), 0);

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-[28px] bg-gradient-to-br from-[#21483b] via-[#14261f] to-[#0c1411] p-5">
        <div className="flex items-center justify-between text-[11px] uppercase tracking-[0.16em] text-gold/80">
          <span>Available balance</span>
          <button type="button" onClick={onToggleHidden} className="tracking-normal text-cream/70">
            {hidden ? "Show" : "Hide"}
          </button>
        </div>
        <p className="mt-3 font-serif text-4xl text-cream">
          {balance ? (hidden ? "Rp ••••••" : formatIdr(balance.balance)) : "—"}
        </p>
        <p className="mt-2 text-sm text-cream/60">
          {balance ? `${balance.accountName} · ${balance.accountNumber}` : "Waiting for the ledger"}
        </p>
        <p className="mt-4 text-[11px] text-moss/80">Simulated funds only. Nothing here is a real bank balance.</p>
      </section>

      {error && (
        <div className="rounded-2xl border border-clay/40 bg-clay/10 px-4 py-3 text-sm text-clay">
          <p>{error}</p>
          <button type="button" onClick={onRefresh} className="mt-2 text-xs uppercase tracking-wide text-cream">
            Retry
          </button>
        </div>
      )}

      <section className="grid grid-cols-3 gap-2 text-center text-xs">
        <Stat label="Posted out" value={hidden ? "—" : formatIdr(outflow)} />
        <Stat label="Settled" value={String(posted.length)} />
        <Stat label="Rejected" value={String(failed.length)} />
      </section>

      <section className="grid grid-cols-2 gap-2">
        <Action title="BI-Fast" detail="Instant · Rp 2.500" onClick={() => onTransfer("BI_FAST")} />
        <Action title="Real-time" detail="Switch · Rp 6.500" onClick={() => onTransfer("REALTIME")} />
        <Action title="Inquiry" detail="Check a beneficiary" onClick={() => onTransfer("BI_FAST")} />
        <Action title="Assistant" detail="Ask in plain language" onClick={onChat} />
      </section>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm text-cream/80">Latest rails</h2>
          <button type="button" onClick={onRefresh} className="text-xs text-gold">Refresh</button>
        </div>
        <div className="space-y-2">
          {(transfers || []).slice(0, 4).map((item) => (
            <article key={item.transactionId} className="rounded-2xl bg-white/5 px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm">{item.destinationName || item.destinationAccount || "Payment"}</p>
                  <p className="text-xs text-cream/45">{item.channel === "BI_FAST" ? "BI-Fast" : "Real-time"} · {formatTime(item.createdAt)}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm">{item.amount ? formatIdr(item.amount) : ""}</p>
                  <p className={`text-[11px] ${item.status === "ACSC" ? "text-moss" : "text-clay"}`}>{item.status}</p>
                </div>
              </div>
            </article>
          ))}
          {(transfers || []).length === 0 && <p className="text-sm text-cream/50">No transfers yet.</p>}
        </div>
      </section>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-2xl bg-white/5 px-2 py-3">
      <p className="text-[10px] uppercase tracking-wide text-cream/40">{label}</p>
      <p className="mt-1 text-sm text-cream">{value}</p>
    </div>
  );
}

function Action({ title, detail, onClick }) {
  return (
    <button type="button" onClick={onClick} className="rounded-2xl border border-white/10 bg-white/5 px-3 py-4 text-left">
      <p className="text-sm text-cream">{title}</p>
      <p className="mt-1 text-xs text-cream/45">{detail}</p>
    </button>
  );
}
