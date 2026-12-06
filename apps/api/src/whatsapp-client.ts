import fs from "node:fs";
import path from "node:path";
import type { Express } from "express";
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type WAMessage,
  type WASocket,
} from "@whiskeysockets/baileys";
import QRCode from "qrcode";

export type WhatsAppConnectionStatus = "disconnected" | "connecting" | "qr" | "connected";

export type WhatsAppChatMessage = {
  id: string;
  direction: "sent" | "received";
  text: string;
  sentAt: number;
};

type WhatsAppState = {
  status: WhatsAppConnectionStatus;
  qrDataUrl: string | null;
  phone: string | null;
  name: string | null;
  lastError: string | null;
};

const AUTH_DIR = path.resolve(process.cwd(), ".whatsapp-auth");
const MAX_MESSAGES_PER_CHAT = 200;

let sock: WASocket | null = null;
let connectingPromise: Promise<void> | null = null;
let manualDisconnect = false;

const state: WhatsAppState = {
  status: "disconnected",
  qrDataUrl: null,
  phone: null,
  name: null,
  lastError: null,
};

const chatHistory = new Map<string, WhatsAppChatMessage[]>();

export function normalizeWhatsAppDigits(raw: string): string {
  return raw.replace(/\D/g, "");
}

function jidToDigits(jid: string | null | undefined): string {
  if (!jid) return "";
  const userPart = jid.split("@")[0] ?? "";
  const phonePart = userPart.split(":")[0] ?? "";
  return normalizeWhatsAppDigits(phonePart);
}

function formatDisplayPhone(jid: string | null | undefined): string | null {
  const digits = jidToDigits(jid);
  return digits ? `+${digits}` : null;
}

function extractMessageText(msg: WAMessage): string {
  const m = msg.message;
  if (!m) return "";
  if (typeof m.conversation === "string") return m.conversation;
  if (typeof m.extendedTextMessage?.text === "string") return m.extendedTextMessage.text;
  if (typeof m.imageMessage?.caption === "string") return m.imageMessage.caption;
  if (typeof m.videoMessage?.caption === "string") return m.videoMessage.caption;
  if (typeof m.documentMessage?.caption === "string") return m.documentMessage.caption;
  return "";
}

function recordChatMessage(digits: string, message: WhatsAppChatMessage) {
  if (!digits || !message.text) return;
  const existing = chatHistory.get(digits) ?? [];
  if (existing.some((item) => item.id === message.id)) return;
  const next = [...existing, message].sort((a, b) => a.sentAt - b.sentAt).slice(-MAX_MESSAGES_PER_CHAT);
  chatHistory.set(digits, next);
}

function ingestMessages(messages: WAMessage[]) {
  for (const msg of messages) {
    const remoteJid = msg.key.remoteJid;
    if (!remoteJid || remoteJid.endsWith("@g.us") || remoteJid === "status@broadcast") continue;
    const digits = jidToDigits(remoteJid);
    const text = extractMessageText(msg).trim();
    if (!digits || !text) continue;
    const tsRaw = Number(msg.messageTimestamp ?? 0);
    const sentAt = tsRaw > 0 ? (tsRaw < 1e12 ? tsRaw * 1000 : tsRaw) : Date.now();
    recordChatMessage(digits, {
      id: msg.key.id || `${msg.key.fromMe ? "sent" : "recv"}-${sentAt}`,
      direction: msg.key.fromMe ? "sent" : "received",
      text,
      sentAt,
    });
  }
}

export function getWhatsAppStatus(): WhatsAppState {
  return { ...state };
}

export function getWhatsAppMessages(phone: string): WhatsAppChatMessage[] {
  const digits = normalizeWhatsAppDigits(phone);
  if (!digits) return [];
  return [...(chatHistory.get(digits) ?? [])];
}

export async function connectWhatsApp(forceFresh = false): Promise<WhatsAppState> {
  if (connectingPromise && !forceFresh) {
    await connectingPromise;
    return getWhatsAppStatus();
  }
  if (sock && !forceFresh && (state.status === "connected" || state.status === "qr")) {
    return getWhatsAppStatus();
  }

  manualDisconnect = false;
  if (forceFresh && sock) {
    try {
      sock.end(undefined);
    } catch {
      // ignore socket close error
    }
    sock = null;
  }

  connectingPromise = (async () => {
    state.status = "connecting";
    state.lastError = null;
    if (forceFresh) state.qrDataUrl = null;

    fs.mkdirSync(AUTH_DIR, { recursive: true });
    const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }));

    const silentLogger = {
      level: "silent",
      trace: () => {},
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      fatal: () => {},
      child: () => silentLogger,
    };

    const instance = makeWASocket({
      auth: authState,
      ...(version ? { version } : {}),
      printQRInTerminal: false,
      logger: silentLogger as never,
      browser: ["Talentor", "Chrome", "1.0.0"],
      syncFullHistory: false,
    });
    sock = instance;

    instance.ev.on("creds.update", saveCreds);

    instance.ev.on("messages.upsert", ({ messages }) => {
      ingestMessages(messages);
    });

    instance.ev.on("messaging-history.set", ({ messages }) => {
      ingestMessages(messages);
    });

    instance.ev.on("connection.update", async (update) => {
      if (sock !== instance) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          state.qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
          state.status = "qr";
          state.lastError = null;
        } catch (err) {
          state.lastError = err instanceof Error ? err.message : "Could not generate QR code.";
        }
      }

      if (connection === "open") {
        state.status = "connected";
        state.qrDataUrl = null;
        state.phone = formatDisplayPhone(instance.user?.id);
        state.name = instance.user?.name ?? null;
        state.lastError = null;
      } else if (connection === "close") {
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;
        sock = null;
        if (loggedOut || manualDisconnect) {
          state.status = "disconnected";
          state.qrDataUrl = null;
          state.phone = null;
          state.name = null;
          if (loggedOut) {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          }
        } else {
          state.status = "connecting";
          state.lastError = "Reconnecting WhatsApp session…";
          setTimeout(() => {
            if (!manualDisconnect) void connectWhatsApp(false);
          }, 1500);
        }
      }
    });
  })().finally(() => {
    connectingPromise = null;
  });

  await connectingPromise;
  return getWhatsAppStatus();
}

export async function disconnectWhatsApp(): Promise<WhatsAppState> {
  manualDisconnect = true;
  if (sock) {
    try {
      await sock.logout();
    } catch {
      try {
        sock.end(undefined);
      } catch {
        // ignore
      }
    }
    sock = null;
  }
  fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  state.status = "disconnected";
  state.qrDataUrl = null;
  state.phone = null;
  state.name = null;
  state.lastError = null;
  return getWhatsAppStatus();
}

export async function sendWhatsAppMessage(phone: string, text: string): Promise<WhatsAppChatMessage> {
  const digits = normalizeWhatsAppDigits(phone);
  const trimmed = text.trim();
  if (!digits) throw new Error("Recipient phone number is required.");
  if (!trimmed) throw new Error("Message text is required.");
  if (!sock || state.status !== "connected") {
    throw new Error("WhatsApp is not linked. Open Settings and scan the QR code first.");
  }
  const jid = `${digits}@s.whatsapp.net`;
  const sent = await sock.sendMessage(jid, { text: trimmed });
  const message: WhatsAppChatMessage = {
    id: sent?.key?.id || `sent-${Date.now()}`,
    direction: "sent",
    text: trimmed,
    sentAt: Date.now(),
  };
  recordChatMessage(digits, message);
  return message;
}

function hasSavedAuth(): boolean {
  return fs.existsSync(path.join(AUTH_DIR, "creds.json"));
}

export function whatsappRoutes(app: Express) {
  app.get("/api/whatsapp/status", async (_req, res) => {
    if (state.status === "disconnected" && hasSavedAuth() && !manualDisconnect) {
      void connectWhatsApp(false).catch(() => {});
    }
    res.json(getWhatsAppStatus());
  });

  app.post("/api/whatsapp/connect", async (req, res) => {
    try {
      const force = Boolean((req.body as { force?: boolean } | undefined)?.force);
      const status = await connectWhatsApp(force);
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not start WhatsApp link." });
    }
  });

  app.post("/api/whatsapp/disconnect", async (_req, res) => {
    try {
      const status = await disconnectWhatsApp();
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Could not disconnect WhatsApp." });
    }
  });

  app.get("/api/whatsapp/messages", (req, res) => {
    if (state.status === "disconnected" && hasSavedAuth() && !manualDisconnect) {
      void connectWhatsApp(false).catch(() => {});
    }
    const phone = typeof req.query.phone === "string" ? req.query.phone : "";
    res.json({
      ...getWhatsAppStatus(),
      messages: getWhatsAppMessages(phone),
    });
  });

  app.post("/api/whatsapp/send", async (req, res) => {
    try {
      const body = (req.body ?? {}) as { phone?: unknown; text?: unknown };
      const phone = typeof body.phone === "string" ? body.phone : "";
      const text = typeof body.text === "string" ? body.text : "";
      const message = await sendWhatsAppMessage(phone, text);
      res.json({ ok: true, message, status: getWhatsAppStatus() });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send WhatsApp message.";
      const statusCode = /not linked|required/i.test(message) ? 400 : 500;
      res.status(statusCode).json({ error: message });
    }
  });
}
