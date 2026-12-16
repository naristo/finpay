export default function PhoneShell({ screen, onScreen, onOpenLab, onOpenChat, children, overlay }) {
  return (
    <div className="relative mx-auto h-[100dvh] w-full max-w-[420px] overflow-hidden bg-ink text-cream shadow-phone sm:h-[800px] sm:w-[390px] sm:rounded-[42px] sm:border sm:border-black/40">
      <div className="pointer-events-none absolute left-1/2 top-2 z-20 h-6 w-28 -translate-x-1/2 rounded-full bg-black" />
      <div className="flex items-center justify-between px-6 pb-2 pt-8 text-[11px] tracking-wide text-cream/70">
        <span>{clock()}</span>
        <span className="rounded-full border border-gold/40 px-2 py-0.5 text-[10px] uppercase text-gold">Sandbox</span>
      </div>
      <div className="flex items-center justify-between px-5 pb-3">
        <div>
          <p className="text-[11px] uppercase tracking-[0.18em] text-cream/45">FinPay</p>
          <p className="text-sm text-cream/80">Demo wallet · BCA</p>
        </div>
        <button type="button" onClick={onOpenLab} className="rounded-full border border-white/15 px-3 py-1.5 text-xs text-gold">
          Dev lab
        </button>
      </div>
      <div className="phone-scroll h-[calc(100%-148px)] overflow-y-auto px-4 pb-4">{children}</div>
      <nav className="absolute inset-x-0 bottom-0 grid grid-cols-3 border-t border-white/10 bg-ink/95 px-2 py-2 text-xs">
        <NavButton active={screen === "home"} onClick={() => onScreen("home")} label="Home" />
        <NavButton active={screen === "transfer"} onClick={() => onScreen("transfer")} label="Pay" />
        <NavButton active={screen === "activity"} onClick={() => onScreen("activity")} label="Activity" />
      </nav>
      {!overlay && (
        <button type="button" onClick={onOpenChat} className="absolute bottom-[76px] right-4 z-10 rounded-full bg-gold px-4 py-2 text-xs font-semibold text-ink">
          Ask
        </button>
      )}
      {overlay}
    </div>
  );
}

function NavButton({ active, onClick, label }) {
  return (
    <button type="button" onClick={onClick} className={`rounded-2xl py-3 ${active ? "bg-white/10 text-gold" : "text-cream/55"}`}>
      {label}
    </button>
  );
}

function clock() {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(new Date());
}
