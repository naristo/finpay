import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { DEMO, formatIdr } from "../data";

const CHIPS = [
  "Check balance",
  "Transfer Rp 100.000 to Siti via BI-Fast",
  "Why did the last transfer fail?",
  "Kenapa transfer terakhir gagal?",
  "What is the BI-Fast fee?",
  "What does a BI-Fast timeout mean?",
];

let messageSeq = 1;

function subtitle(status) {
  if (status?.mode === "llm") {
    return `${status.provider} · ${status.model || "chat model"} · knowledge base`;
  }
  if (status?.provider === "bedrock") {
    return status.detail ? `Bedrock · ${status.detail}` : "Bedrock · not reachable";
  }
  if (status) return "Rules fallback · knowledge base ready";
  return "Banking assistant";
}

export default function ChatOverlay({ lastError, onClose, onExecute, onPrefill, onShowBalance, onShowActivity }) {
  const [messages, setMessages] = useState([
    {
      id: "welcome",
      role: "assistant",
      text: "Sandbox assistant ready. Ask for a balance, prepare a transfer, or ask why the last payment failed.",
    },
  ]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(null);
  const scroller = useRef(null);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages, busy]);

  useEffect(() => {
    api.get("/api/v1/assistant/status").then(setStatus).catch(() => setStatus(null));
  }, []);

  async function send(message) {
    const content = message.trim();
    if (!content || busy) return;
    const history = messages
      .filter((item) => item.id !== "welcome" && item.text)
      .slice(-6)
      .map((item) => ({ role: item.role, content: item.text.slice(0, 500) }));
    setText("");
    setMessages((current) => [...current, { id: `u-${messageSeq++}`, role: "user", text: content }]);
    setBusy(true);
    try {
      const data = await api.post("/api/v1/chat", {
        message: content,
        accountNumber: DEMO.accountNumber,
        context: { lastError },
        history,
      });
      setMessages((current) => [...current, {
        id: `a-${messageSeq++}`,
        role: "assistant",
        text: data.reply,
        action: data.suggestedAction,
        entities: data.entities,
        sources: data.sources,
        tools: data.tools,
        hallucinations: data.hallucinations,
        mode: data.mode,
      }]);
    } catch (error) {
      setMessages((current) => [...current, {
        id: `a-${messageSeq++}`,
        role: "assistant",
        text: error.payload?.message || error.message,
      }]);
    } finally {
      setBusy(false);
    }
  }

  async function confirm(action) {
    setBusy(true);
    const outcome = await onExecute(action.payload);
    const receipt = outcome.ok ? outcome.receipt : outcome.error;
    const text = outcome.ok
      ? `Sent. ${receipt.transactionId} is ${receipt.status}.`
      : `${receipt?.error || "FAILED"}: ${receipt?.message || "The payment was rejected."} ${receipt?.suggestion || ""}`.trim();
    setMessages((current) => [...current, { id: `a-${messageSeq++}`, role: "assistant", text }]);
    setBusy(false);
  }

  return (
    <div className="absolute inset-x-0 bottom-0 top-16 z-30 flex flex-col rounded-t-[28px] border border-white/10 bg-[#121a17]">
      <div className="flex items-center justify-between px-4 py-3">
        <div>
          <p className="text-sm">Assistant</p>
          <p className="text-[11px] text-cream/40">{subtitle(status)}</p>
        </div>
        <button type="button" onClick={onClose} className="text-xs text-gold">Close</button>
      </div>
      <div ref={scroller} className="phone-scroll flex-1 space-y-3 overflow-y-auto px-4 pb-3">
        {messages.map((message) => (
          <div key={message.id} className={`max-w-[92%] rounded-2xl px-3 py-2 text-sm ${message.role === "user" ? "ml-auto bg-gold text-ink" : "bg-white/5 text-cream"}`}>
            <p>{message.text}</p>
            {message.sources?.length > 0 && (
              <p className="mt-1 text-[10px] text-cream/45">Knowledge: {[...new Set(message.sources.map((item) => item.source))].join(", ")}</p>
            )}
            {message.tools?.length > 0 && (
              <p className="mt-1 text-[10px] text-cream/45">Tools: {message.tools.join(", ")}</p>
            )}
            {message.hallucinations?.length > 0 && (
              <p className="mt-1 text-[10px] text-gold">Logged hallucination: {message.hallucinations.map((item) => item.kind.replaceAll("_", " ")).join(", ")}</p>
            )}
            {message.entities?.amount && (
              <p className="mt-1 text-[11px] text-cream/45">
                Parsed {message.entities.channel} · {message.entities.bankName || message.entities.bankCode || "bank?"} · {formatIdr(message.entities.amount)}
              </p>
            )}
            {message.action?.type === "EXECUTE_TRANSFER" && (
              <div className="mt-2 space-y-2 rounded-xl bg-black/20 p-2 text-xs">
                <p>{message.action.payload.accountName} · {formatIdr(message.action.payload.amount)} + fee {formatIdr(message.action.payload.fee || 0)}</p>
                <div className="flex gap-2">
                  <button type="button" disabled={busy} onClick={() => confirm(message.action)} className="rounded-full bg-gold px-3 py-1 font-semibold text-ink">Send</button>
                  <button type="button" onClick={() => onPrefill(message.action.payload)} className="rounded-full border border-white/15 px-3 py-1">Edit</button>
                </div>
              </div>
            )}
            {message.action?.type === "PREFILL_TRANSFER" && (
              <button type="button" onClick={() => onPrefill(message.action.payload)} className="mt-2 rounded-full border border-gold/40 px-3 py-1 text-xs text-gold">
                Open transfer form
              </button>
            )}
            {message.action?.type === "SHOW_BALANCE" && (
              <button type="button" onClick={onShowBalance} className="mt-2 text-xs text-gold">Show balance</button>
            )}
            {message.action?.type === "SHOW_ACTIVITY" && (
              <button type="button" onClick={onShowActivity} className="mt-2 text-xs text-gold">Open activity</button>
            )}
          </div>
        ))}
        {busy && <p className="text-xs text-cream/40">Thinking…</p>}
      </div>
      <div className="flex gap-2 overflow-x-auto px-4 pb-2">
        {CHIPS.map((chip) => (
          <button key={chip} type="button" onClick={() => send(chip)} className="shrink-0 rounded-full border border-white/10 px-3 py-1 text-[11px] text-cream/70">
            {chip}
          </button>
        ))}
      </div>
      <form
        className="flex gap-2 px-4 pb-4"
        onSubmit={(event) => {
          event.preventDefault();
          send(text);
        }}
      >
        <input
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Ask about a payment"
          className="flex-1 rounded-2xl border border-white/10 bg-white/5 px-3 py-3 text-sm outline-none"
        />
        <button type="submit" className="rounded-2xl bg-gold px-4 text-sm font-semibold text-ink">Send</button>
      </form>
    </div>
  );
}
