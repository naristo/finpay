import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { DEMO } from "./data";
import ActivityScreen from "./components/ActivityScreen";
import ChatOverlay from "./components/ChatOverlay";
import HomeScreen from "./components/HomeScreen";
import PhoneShell from "./components/PhoneShell";
import SimulatorPanel from "./components/SimulatorPanel";
import TransferScreen, { emptyDraft } from "./components/TransferScreen";

export default function App() {
  const [screen, setScreen] = useState("home");
  const [chatOpen, setChatOpen] = useState(false);
  const [labOpen, setLabOpen] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [balance, setBalance] = useState(null);
  const [statement, setStatement] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [draft, setDraft] = useState(emptyDraft);
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState("");
  const [lastError, setLastError] = useState(null);

  const refresh = useCallback(async () => {
    const [nextBalance, nextStatement, nextTransfers] = await Promise.all([
      api.get(`/api/v1/balance/${DEMO.accountNumber}`),
      api.get(`/api/v1/statement/${DEMO.accountNumber}`),
      api.get(`/api/v1/transfer/recent?accountNumber=${DEMO.accountNumber}`),
    ]);
    setBalance(nextBalance);
    setStatement(nextStatement.entries || []);
    setTransfers(nextTransfers.transfers || []);
    setError("");
  }, []);

  useEffect(() => {
    refresh().catch((err) => setError(err.payload?.message || err.message));
  }, [refresh]);

  function openTransfer(channel) {
    setDraft((current) => ({ ...current, channel }));
    setScreen("transfer");
  }

  function prefill(payload) {
    setDraft((current) => ({
      ...current,
      channel: payload.channel || current.channel,
      bankCode: payload.bankCode || current.bankCode,
      accountNumber: payload.accountNumber || current.accountNumber,
      amount: payload.amount ? String(payload.amount) : current.amount,
      note: payload.note ?? current.note,
      proxyId: payload.proxyId ?? current.proxyId,
    }));
    setScreen("transfer");
    setChatOpen(false);
  }

  async function executeTransfer(payload) {
    const body = {
      sourceAccount: DEMO.accountNumber,
      sourceBankCode: DEMO.bankCode,
      destinationAccount: payload.accountNumber,
      destinationBankCode: payload.bankCode,
      amount: Number(payload.amount),
      currency: "IDR",
      note: payload.note || undefined,
      proxyId: payload.proxyId || undefined,
      transactionId: payload.transactionId || undefined,
    };
    const path = payload.channel === "REALTIME" ? "/api/v1/transfer/realtime" : "/api/v1/transfer/bi-fast";
    try {
      const receipt = await api.post(path, body);
      await refresh();
      setLastError(null);
      return { ok: true, receipt };
    } catch (err) {
      await refresh().catch(() => undefined);
      const payloadError = err.payload || { message: err.message, error: "NETWORK", status: err.status };
      setLastError(payloadError);
      return { ok: false, error: payloadError };
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col items-center gap-6 px-3 py-4 lg:flex-row lg:items-start lg:justify-center lg:px-6 lg:py-8">
      <PhoneShell
        screen={screen}
        onScreen={setScreen}
        onOpenLab={() => setLabOpen(true)}
        onOpenChat={() => setChatOpen(true)}
        overlay={chatOpen ? (
          <ChatOverlay
            lastError={lastError}
            onClose={() => setChatOpen(false)}
            onExecute={executeTransfer}
            onPrefill={prefill}
            onShowBalance={() => { setScreen("home"); setChatOpen(false); }}
            onShowActivity={() => { setScreen("activity"); setChatOpen(false); }}
          />
        ) : null}
      >
        {screen === "home" && (
          <HomeScreen
            balance={balance}
            transfers={transfers}
            hidden={hidden}
            onToggleHidden={() => setHidden((value) => !value)}
            onTransfer={openTransfer}
            onChat={() => setChatOpen(true)}
            error={error}
            onRefresh={() => refresh().catch((err) => setError(err.message))}
          />
        )}
        {screen === "transfer" && (
          <TransferScreen draft={draft} setDraft={setDraft} onSubmit={executeTransfer} />
        )}
        {screen === "activity" && (
          <ActivityScreen transfers={transfers} statement={statement} />
        )}
      </PhoneShell>

      {labOpen && (
        <div className="fixed inset-0 z-40 overflow-auto bg-black/40 p-3 lg:static lg:z-auto lg:overflow-visible lg:bg-transparent lg:p-0">
          <SimulatorPanel onClose={() => setLabOpen(false)} onResetApp={refresh} />
        </div>
      )}
    </main>
  );
}
