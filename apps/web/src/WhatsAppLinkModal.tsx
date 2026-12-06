import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowsClockwise, CheckCircle, LinkBreak, QrCode, X } from "@phosphor-icons/react";
import { api } from "./api";

export type WhatsAppLinkStatus = {
  status: "disconnected" | "connecting" | "qr" | "connected";
  qrDataUrl: string | null;
  phone: string | null;
  name: string | null;
  lastError: string | null;
};

export function useWhatsAppStatus(active = true) {
  const [waStatus, setWaStatus] = useState<WhatsAppLinkStatus>({
    status: "disconnected",
    qrDataUrl: null,
    phone: null,
    name: null,
    lastError: null,
  });

  const refresh = useCallback(async () => {
    try {
      const next = await api("/whatsapp/status");
      if (next && typeof next.status === "string") setWaStatus(next);
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void refresh();
  }, [active, refresh]);

  return { waStatus, setWaStatus, refresh };
}

export function WhatsAppLinkModal({
  open,
  onClose,
  onStatusChange,
}: {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: WhatsAppLinkStatus) => void;
}) {
  const [state, setState] = useState<WhatsAppLinkStatus>({
    status: "disconnected",
    qrDataUrl: null,
    phone: null,
    name: null,
    lastError: null,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const syncStatus = useCallback(
    (next: WhatsAppLinkStatus) => {
      setState(next);
      onStatusChange?.(next);
    },
    [onStatusChange],
  );

  const pollStatus = useCallback(async () => {
    try {
      const next = await api("/whatsapp/status");
      if (next && typeof next.status === "string") syncStatus(next);
    } catch {
      // ignore poll failure
    }
  }, [syncStatus]);

  useEffect(() => {
    if (!open) return;
    void pollStatus();
    const timer = window.setInterval(() => {
      void pollStatus();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [open, pollStatus]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  async function startConnect(force = false) {
    setBusy(true);
    setError("");
    try {
      const next = await api("/whatsapp/connect", "POST", { force });
      syncStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not generate WhatsApp QR code.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setError("");
    try {
      const next = await api("/whatsapp/disconnect", "POST");
      syncStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect WhatsApp.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  const content = (
    <div
      className="modal-backdrop"
      style={{ zIndex: 130 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="whatsapp-link-modal-title"
        style={{ width: "min(460px, 95vw)", height: "auto", maxHeight: "90dvh", margin: "auto", borderRadius: "var(--ui-corner-radius, 16px)", padding: "24px", zIndex: 131 }}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-header" style={{ padding: 0, marginBottom: "16px" }}>
          <div>
            <h2 id="whatsapp-link-modal-title" style={{ margin: 0 }}>WhatsApp Linked Device</h2>
            <p className="muted" style={{ margin: "4px 0 0" }}>
              Scan with WhatsApp on your phone to send and receive messages directly from Talentor.
            </p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Close WhatsApp settings"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div style={{ display: "grid", gap: "16px" }}>
          {error && <p className="error" role="alert">{error}</p>}
          {state.lastError && !error && <p className="muted" role="status">{state.lastError}</p>}

          {state.status === "connected" ? (
            <div style={{ display: "grid", gap: "12px", padding: "16px", border: "1px solid var(--line)", borderRadius: "12px", background: "var(--wash, rgba(16, 185, 129, 0.06))" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <CheckCircle size={22} weight="fill" style={{ color: "#16a34a" }} aria-hidden="true" />
                <div>
                  <strong>Connected{state.name ? ` · ${state.name}` : ""}</strong>
                  <div className="muted" style={{ fontSize: "13px" }}>
                    From number: {state.phone || "Linked WhatsApp account"}
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
                <button type="button" className="secondary" disabled={busy} onClick={() => void handleDisconnect()}>
                  <LinkBreak size={16} aria-hidden="true" />
                  {busy ? "Disconnecting…" : "Disconnect"}
                </button>
              </div>
            </div>
          ) : state.status === "qr" && state.qrDataUrl ? (
            <div style={{ display: "grid", gap: "12px", justifyItems: "center", textAlign: "center", padding: "16px", border: "1px solid var(--line)", borderRadius: "12px" }}>
              <img
                src={state.qrDataUrl}
                alt="WhatsApp Linked Device QR Code"
                style={{ width: "220px", height: "220px", borderRadius: "8px", background: "#fff", padding: "8px" }}
              />
              <p className="muted" style={{ margin: 0, fontSize: "13px" }}>
                Open WhatsApp → <strong>Linked Devices</strong> → <strong>Link a Device</strong> and scan this QR code.
              </p>
              <button type="button" className="secondary" disabled={busy} onClick={() => void startConnect(true)}>
                <ArrowsClockwise size={15} aria-hidden="true" />
                Refresh QR
              </button>
            </div>
          ) : (
            <div style={{ display: "grid", gap: "12px", justifyItems: "start", padding: "16px", border: "1px solid var(--line)", borderRadius: "12px" }}>
              <p className="muted" style={{ margin: 0, fontSize: "14px" }}>
                {state.status === "connecting"
                  ? "Starting WhatsApp Web session and generating QR code…"
                  : "No WhatsApp account is linked yet."}
              </p>
              <button type="button" className="primary" disabled={busy} onClick={() => void startConnect(true)}>
                <QrCode size={17} aria-hidden="true" />
                {busy || state.status === "connecting" ? "Generating QR…" : "Link WhatsApp (Show QR)"}
              </button>
            </div>
          )}
        </div>

        <footer style={{ display: "flex", justifyContent: "flex-end", marginTop: "20px" }}>
          <button type="button" className="secondary" onClick={onClose}>Done</button>
        </footer>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
