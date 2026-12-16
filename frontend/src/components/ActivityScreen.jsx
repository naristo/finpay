import { useState } from "react";
import { formatIdr, formatTime } from "../data";

export default function ActivityScreen({ transfers, statement }) {
  const [tab, setTab] = useState("transfers");
  const [open, setOpen] = useState(null);
  const rows = tab === "transfers" ? transfers : statement;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 rounded-2xl bg-white/5 p-1 text-sm">
        <button type="button" onClick={() => setTab("transfers")} className={`rounded-xl py-2 ${tab === "transfers" ? "bg-white/10 text-gold" : "text-cream/50"}`}>Transfers</button>
        <button type="button" onClick={() => setTab("statement")} className={`rounded-xl py-2 ${tab === "statement" ? "bg-white/10 text-gold" : "text-cream/50"}`}>Statement</button>
      </div>
      <div className="space-y-2">
        {(rows || []).map((item) => {
          const id = item.transactionId || item.id;
          const expanded = open === id;
          return (
            <button key={id} type="button" onClick={() => setOpen(expanded ? null : id)} className="w-full rounded-2xl bg-white/5 px-4 py-3 text-left">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-sm">{item.destinationName || item.description || item.counterparty || "Ledger entry"}</p>
                  <p className="text-xs text-cream/40">{formatTime(item.createdAt || item.postedAt)} · {item.channel}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm">{formatIdr(item.amount)}</p>
                  <p className={`text-[11px] ${item.status === "ACSC" || item.status === "SUCCESS" ? "text-moss" : "text-clay"}`}>{item.status}</p>
                </div>
              </div>
              {expanded && (
                <div className="mt-3 space-y-1 text-xs text-cream/65">
                  {item.error && <p>{item.error}: {item.message}</p>}
                  {item.suggestion && <p>{item.suggestion}</p>}
                  {item.balanceAfter !== undefined && <p>Balance after {formatIdr(item.balanceAfter)}</p>}
                  {item.fee !== undefined && <p>Fee {formatIdr(item.fee)} · debit {formatIdr(item.totalDebit || item.amount)}</p>}
                  {item.reference && <p>Ref {item.reference}</p>}
                  {(item.steps || []).map((step) => <p key={step}>· {step}</p>)}
                </div>
              )}
            </button>
          );
        })}
        {(rows || []).length === 0 && <p className="text-sm text-cream/45">Nothing in this list yet.</p>}
      </div>
    </div>
  );
}
