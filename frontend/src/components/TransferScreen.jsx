import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { BANKS, DEMO, FEES, LIMITS, SAMPLES, bankName, formatIdr } from "../data";

const emptyDraft = {
  channel: "BI_FAST",
  bankCode: "002",
  accountNumber: "",
  amount: "",
  note: "",
  proxyId: "",
  transactionId: "",
};

export default function TransferScreen({ draft, setDraft, onSubmit }) {
  const [inquiry, setInquiry] = useState(null);
  const [phase, setPhase] = useState("idle");
  const [result, setResult] = useState(null);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const ticket = useRef(0);

  useEffect(() => {
    if (draft.accountNumber.length !== 10) {
      setInquiry(null);
      setPhase("idle");
      return undefined;
    }
    const current = ++ticket.current;
    setPhase("loading");
    const timer = setTimeout(async () => {
      try {
        const data = await api.post("/api/v1/account/inquire", {
          bankCode: draft.bankCode,
          accountNumber: draft.accountNumber,
        });
        if (current !== ticket.current) return;
        setInquiry(data);
        setPhase("ready");
      } catch (error) {
        if (current !== ticket.current) return;
        setInquiry(error.payload || { message: error.message });
        setPhase("error");
      }
    }, 280);
    return () => clearTimeout(timer);
  }, [draft.accountNumber, draft.bankCode]);

  const amount = Number(draft.amount || 0);
  const fee = FEES[draft.channel];
  const max = LIMITS[draft.channel];
  const amountOk = amount >= LIMITS.min && amount <= max;
  const canSend = phase === "ready" && inquiry?.valid && amountOk;

  async function submit(event) {
    event.preventDefault();
    if (!canSend) return;
    setPhase("paying");
    const payload = {
      channel: draft.channel,
      bankCode: draft.bankCode,
      accountNumber: draft.accountNumber,
      amount,
      note: draft.note,
      proxyId: draft.channel === "BI_FAST" ? draft.proxyId : "",
      transactionId: draft.transactionId,
      accountName: inquiry.accountName,
    };
    const outcome = await onSubmit(payload);
    setResult(outcome);
    setPhase(inquiry?.valid ? "ready" : "error");
  }

  if (result) {
    return <Receipt outcome={result} onClose={() => setResult(null)} onRealtime={() => {
      setDraft({ ...draft, channel: "REALTIME" });
      setResult(null);
    }} />;
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <RailButton active={draft.channel === "BI_FAST"} title="BI-Fast" detail={`${formatIdr(FEES.BI_FAST)} fee`} onClick={() => setDraft({ ...draft, channel: "BI_FAST" })} />
        <RailButton active={draft.channel === "REALTIME"} title="Real-time" detail={`${formatIdr(FEES.REALTIME)} fee`} onClick={() => setDraft({ ...draft, channel: "REALTIME" })} />
      </div>

      <label className="block text-xs text-cream/50">
        Destination bank
        <select
          value={draft.bankCode}
          onChange={(event) => setDraft({ ...draft, bankCode: event.target.value })}
          className="mt-1 w-full rounded-2xl border border-white/10 bg-[#17211d] px-3 py-3 text-sm text-cream"
        >
          {BANKS.filter((bank) => bank.code !== DEMO.bankCode).map((bank) => (
            <option key={bank.code} value={bank.code}>{bank.name}</option>
          ))}
          <option value={DEMO.bankCode}>BCA (own bank)</option>
        </select>
      </label>

      <label className="block text-xs text-cream/50">
        Account number
        <input
          inputMode="numeric"
          value={draft.accountNumber}
          onChange={(event) => setDraft({ ...draft, accountNumber: event.target.value.replace(/\D/g, "").slice(0, 10) })}
          placeholder="10 digits"
          className="mt-1 w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none focus:border-gold/60"
        />
      </label>

      <div className="flex gap-2 overflow-x-auto pb-1">
        {SAMPLES.map((sample) => (
          <button
            key={sample.accountNumber}
            type="button"
            onClick={() => setDraft({ ...draft, bankCode: sample.bankCode, accountNumber: sample.accountNumber })}
            className="shrink-0 rounded-full border border-white/10 px-3 py-1 text-[11px] text-cream/70"
          >
            {sample.accountName}
          </button>
        ))}
      </div>

      <InquiryBanner phase={phase} inquiry={inquiry} />

      <label className="block text-xs text-cream/50">
        Amount
        <input
          inputMode="numeric"
          value={draft.amount}
          onChange={(event) => setDraft({ ...draft, amount: event.target.value.replace(/\D/g, "").slice(0, 12) })}
          placeholder="100000"
          className="mt-1 w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none focus:border-gold/60"
        />
      </label>
      <div className="flex flex-wrap gap-2">
        {[50000, 100000, 250000, 500000].map((value) => (
          <button key={value} type="button" onClick={() => setDraft({ ...draft, amount: String(value) })} className="rounded-full bg-white/5 px-3 py-1 text-xs text-cream/80">
            {formatIdr(value)}
          </button>
        ))}
      </div>
      {draft.amount && !amountOk && (
        <p className="text-xs text-clay">Enter between {formatIdr(LIMITS.min)} and {formatIdr(max)}.</p>
      )}

      <label className="block text-xs text-cream/50">
        Note
        <input
          value={draft.note}
          maxLength={140}
          onChange={(event) => setDraft({ ...draft, note: event.target.value })}
          placeholder="Optional"
          className="mt-1 w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none focus:border-gold/60"
        />
      </label>

      {draft.channel === "BI_FAST" && (
        <label className="block text-xs text-cream/50">
          Proxy id
          <input
            value={draft.proxyId}
            onChange={(event) => setDraft({ ...draft, proxyId: event.target.value })}
            placeholder="Phone or email, optional"
            className="mt-1 w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none focus:border-gold/60"
          />
        </label>
      )}

      <button type="button" onClick={() => setShowAdvanced((value) => !value)} className="text-xs text-gold">
        {showAdvanced ? "Hide reference" : "Custom transaction id"}
      </button>
      {showAdvanced && (
        <input
          value={draft.transactionId}
          onChange={(event) => setDraft({ ...draft, transactionId: event.target.value })}
          placeholder="Replay an id to test duplicates"
          className="w-full rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none"
        />
      )}

      <div className="rounded-2xl bg-white/5 px-4 py-3 text-sm">
        <Row label="Fee" value={formatIdr(fee)} />
        <Row label="Total debit" value={amountOk ? formatIdr(amount + fee) : "—"} />
      </div>

      <button
        type="submit"
        disabled={!canSend || phase === "paying"}
        className="w-full rounded-2xl bg-gold py-3 text-sm font-semibold text-ink disabled:opacity-40"
      >
        {phase === "paying" ? "Waiting for the rail…" : `Send via ${draft.channel === "BI_FAST" ? "BI-Fast" : "real-time"}`}
      </button>
    </form>
  );
}

export { emptyDraft };

function RailButton({ active, title, detail, onClick }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-2xl border px-3 py-3 text-left ${active ? "border-gold bg-gold/10" : "border-white/10"}`}>
      <p className="text-sm">{title}</p>
      <p className="text-xs text-cream/45">{detail}</p>
    </button>
  );
}

function InquiryBanner({ phase, inquiry }) {
  if (phase === "loading") return <p className="text-xs text-cream/50">Checking the account…</p>;
  if (phase === "ready" && inquiry?.valid) {
    return (
      <div className="rounded-2xl border border-moss/30 bg-moss/10 px-4 py-3 text-sm">
        <p className="text-moss">{inquiry.accountName}</p>
        <p className="text-xs text-cream/55">{inquiry.bankName} · {inquiry.status}</p>
      </div>
    );
  }
  if (phase === "error") {
    return (
      <div className="rounded-2xl border border-clay/40 bg-clay/10 px-4 py-3 text-sm text-clay">
        <p>{inquiry?.message || "Inquiry failed."}</p>
        {inquiry?.suggestion && <p className="mt-1 text-xs text-cream/70">{inquiry.suggestion}</p>}
      </div>
    );
  }
  return <p className="text-xs text-cream/40">Enter 10 digits to run an account inquiry.</p>;
}

function Row({ label, value }) {
  return (
    <div className="flex justify-between py-1">
      <span className="text-cream/50">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function Receipt({ outcome, onClose, onRealtime }) {
  const receipt = outcome.ok ? outcome.receipt : outcome.error;
  const ok = outcome.ok && receipt?.status === "ACSC";
  return (
    <div className="space-y-4">
      <div className={`rounded-[28px] p-5 ${ok ? "bg-[#17352c]" : "bg-[#3a211c]"}`}>
        <p className="text-[11px] uppercase tracking-[0.16em] text-cream/50">{ok ? "Settled" : "Rejected"}</p>
        <p className="mt-2 font-serif text-3xl">{receipt?.amount ? formatIdr(receipt.amount) : "Payment"}</p>
        <p className="mt-2 text-sm text-cream/70">{receipt?.destinationName || bankName(receipt?.destinationBankCode) || receipt?.message}</p>
        <p className="mt-3 text-xs text-cream/50">{receipt?.transactionId}</p>
      </div>
      {receipt?.message && !ok && <p className="text-sm text-clay">{receipt.message}</p>}
      {receipt?.suggestion && <p className="text-sm text-cream/75">{receipt.suggestion}</p>}
      {receipt?.steps && (
        <ol className="space-y-2 text-sm text-cream/75">
          {receipt.steps.map((step) => (
            <li key={step} className="rounded-2xl bg-white/5 px-3 py-2">{step}</li>
          ))}
        </ol>
      )}
      {receipt?.iso20022 && (
        <p className="text-xs text-cream/40">ISO message {receipt.iso20022.messageType} · {receipt.iso20022.txSts}</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className="rounded-2xl bg-white/10 py-3 text-sm">New payment</button>
        {!ok && receipt?.error === "BI_FAST_TIMEOUT" && (
          <button type="button" onClick={onRealtime} className="rounded-2xl bg-gold py-3 text-sm font-semibold text-ink">Use real-time</button>
        )}
      </div>
    </div>
  );
}
