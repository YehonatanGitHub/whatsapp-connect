import fs from "fs";
import path from "path";
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import qrcode from "qrcode-terminal";
import {
  saveMessage,
  upsertContact,
  upsertGroup,
} from "./storage.js";
import { runReport } from "./report.js";
import { chat } from "./agent.js";
import { REPLY_GROUP } from "./config.js";

const logger = pino({ level: "silent" });

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Returns { shouldReconnect, wasConnected } */
async function connect(): Promise<{ shouldReconnect: boolean; wasConnected: boolean }> {
  const { state, saveCreds } = await useMultiFileAuthState("./auth_state");
  const { version } = await fetchLatestBaileysVersion();

  const sock = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    printQRInTerminal: false,
    // Retry decryption failures — handles "Bad MAC" by requesting re-send
    retryRequestDelayMs: 250,
    getMessage: async () => undefined,
  });

  sock.ev.on("creds.update", saveCreds);

  // Track groups we've already fetched metadata for
  const seenGroups = new Set<string>();

  let dailyTimer: ReturnType<typeof setInterval> | null = null;

  return new Promise((resolve) => {
    let wasConnected = false;

    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        console.log("\nScan this QR code with WhatsApp on your phone:\n");
        qrcode.generate(qr, { small: true });
      }

      if (connection === "open") {
        wasConnected = true;
        console.log("WhatsApp connection opened. Waiting for messages...");

        dailyTimer = setInterval(async () => {
          console.log("\n[Auto Daily Summary]");
          try {
            await runReport(1);
          } catch (err) {
            console.error("Daily summary error:", err);
          }
        }, DAILY_INTERVAL_MS);
      }

      if (connection === "close") {
        if (dailyTimer) {
          clearInterval(dailyTimer);
          dailyTimer = null;
        }

        const error = lastDisconnect?.error as Boom | undefined;
        const statusCode = error?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;

        if (statusCode === DisconnectReason.loggedOut) {
          console.log("Logged out — delete ./auth_state and re-scan QR.");
        } else if (statusCode === DisconnectReason.restartRequired) {
          console.log("Restart required. Reconnecting...");
        } else if (statusCode === DisconnectReason.badSession) {
          console.log("Bad session detected — clearing session data and reconnecting...");
          // Remove per-device session files but keep creds (avoids re-scanning QR)
          const authDir = "./auth_state";
          try {
            const files = fs.readdirSync(authDir);
            for (const file of files) {
              // Keep creds.json (account identity) — delete session-*.json (per-device encryption keys)
              if (file.startsWith("session-") || file.startsWith("pre-key-") || file.startsWith("sender-key-")) {
                fs.unlinkSync(path.join(authDir, file));
              }
            }
            console.log("Cleared stale session keys. Fresh sessions will be negotiated on reconnect.");
          } catch (err) {
            console.error("Failed to clear session files:", err);
          }
        } else {
          console.log(`Connection closed (status ${statusCode}). Reconnecting in 5s...`);
        }

        resolve({ shouldReconnect, wasConnected });
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify" && type !== "append") return;

      for (const msg of messages) {
        // For "append" (historical sync), skip messages older than 2 minutes
        if (type === "append") {
          const ts = typeof msg.messageTimestamp === "number"
            ? msg.messageTimestamp * 1000
            : 0;
          if (Date.now() - ts > 2 * 60 * 1000) continue;
        }
        const remoteJid = msg.key.remoteJid ?? "";
        if (!remoteJid) continue;

        const text =
          msg.message?.conversation ??
          msg.message?.extendedTextMessage?.text ??
          "";

        if (!text) continue;

        const isGroup = remoteJid.endsWith("@g.us");
        const isFromMe = msg.key.fromMe === true;
        const timestamp = typeof msg.messageTimestamp === "number"
          ? msg.messageTimestamp * 1000
          : Date.now();

        let senderJid: string | null;
        let senderName: string | null = msg.pushName ?? null;

        if (isFromMe) {
          senderJid = null;
        } else if (isGroup) {
          senderJid = msg.key.participant ?? null;
        } else {
          senderJid = remoteJid;
        }

        saveMessage({
          conversation_jid: remoteJid,
          sender_jid: senderJid,
          sender_name: senderName,
          text,
          is_from_me: isFromMe ? 1 : 0,
          is_group: isGroup ? 1 : 0,
          timestamp,
        });

        if (isGroup) {
          let groupName: string | null = null;

          if (!seenGroups.has(remoteJid)) {
            seenGroups.add(remoteJid);
            try {
              const meta = await sock.groupMetadata(remoteJid);
              groupName = meta.subject ?? null;
            } catch {
              // metadata unavailable — name stays null
            }
          }

          upsertGroup(remoteJid, groupName);

          const label = groupName ?? remoteJid;
          const speaker = senderName ?? senderJid ?? "Unknown";
          console.log(`[Group][${label}] ${speaker}: ${text}`);

          // Reply only in the configured group, and only to others (not self)
          if (
            !isFromMe &&
            REPLY_GROUP &&
            label.toLowerCase() === REPLY_GROUP.toLowerCase() &&
            senderJid
          ) {
            try {
              const reply = await chat(senderJid, text);
              await sock.sendMessage(remoteJid, { text: reply });
              console.log(`[Group][${label}] Me (AI): ${reply}`);
            } catch (err: unknown) {
              console.error(`[Group][${label}] Failed to reply:`, err);
              let userMsg = "Sorry, something went wrong. Please try again.";
              if (err instanceof Error) {
                if (err.message.includes("credit balance is too low")) {
                  userMsg = "Out of API credits. Top up at console.anthropic.com.";
                } else if (err.message.includes("invalid x-api-key") || err.message.includes("authentication")) {
                  userMsg = "Invalid API key — check ANTHROPIC_API_KEY in .env.";
                } else if (err.message.includes("rate_limit") || err.message.includes("429")) {
                  userMsg = "Rate limit hit — please wait a moment and try again.";
                }
              }
              await sock.sendMessage(remoteJid, { text: userMsg }).catch(() => {});
            }
          }
        } else {
          if (!isFromMe && senderJid) {
            upsertContact(senderJid, senderName);
          }

          const label = senderName ?? remoteJid;
          const prefix = isFromMe ? "Me" : label;
          console.log(`[DM][${remoteJid}] ${prefix}: ${text}`);
        }
      }
    });
  });
}

export async function startWhatsApp(): Promise<void> {
  let retries = 0;
  while (true) {
    const { shouldReconnect, wasConnected } = await connect();
    if (!shouldReconnect) break;
    // Reset backoff if we had a successful connection (not a startup failure)
    if (wasConnected) retries = 0;
    // Exponential backoff: 2s, 4s, 8s, 16s, max 60s
    const delay = Math.min(2000 * 2 ** retries, 60_000);
    console.log(`Reconnecting in ${(delay / 1000).toFixed(0)}s...`);
    await new Promise((r) => setTimeout(r, delay));
    retries++;
  }
}
