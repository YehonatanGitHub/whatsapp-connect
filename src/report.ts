import "./config.js";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import {
  getActiveConversations,
  getRecentMessages,
  getAllContacts,
  getAllGroups,
  getContactName,
  getGroupName,
} from "./storage.js";
import {
  summarizeConversation,
  findCrossConversationImportant,
  type ConversationInput,
} from "./analysis.js";

export async function runReport(days = 1): Promise<void> {
  const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const activeConvs = getActiveConversations(sinceMs);
  const contacts = getAllContacts();
  const groups = getAllGroups();

  const divider = "─".repeat(60);

  console.log(`\nWhatsApp Report — Last ${days} day${days !== 1 ? "s" : ""}`);
  console.log(divider);
  console.log(
    `Active conversations: ${activeConvs.length} | Contacts: ${contacts.length} | Groups: ${groups.length}`
  );
  console.log();

  if (activeConvs.length === 0) {
    console.log("No messages found in the selected time period.");
    return;
  }

  const summaries: ConversationInput[] = [];

  for (const conv of activeConvs) {
    const isGroup = conv.is_group === 1;
    const name =
      (isGroup ? getGroupName(conv.jid) : getContactName(conv.jid)) ??
      conv.jid;
    const label = isGroup ? `[Group] ${name}` : `[DM] ${name}`;

    const messages = getRecentMessages(conv.jid, sinceMs);
    const { summary, important } = await summarizeConversation(name, messages);

    console.log(`${label} — ${conv.count} message${conv.count !== 1 ? "s" : ""}`);
    console.log(`Summary: ${summary}`);

    if (important.length > 0) {
      console.log("⚠  Important:");
      for (const item of important) {
        console.log(`   • ${item}`);
      }
    }

    console.log();

    summaries.push({ name, jid: conv.jid, isGroup, messageCount: conv.count, summary, important });
  }

  const topItems = await findCrossConversationImportant(summaries);

  if (topItems.length > 0) {
    console.log(divider);
    console.log("🔔 Top Priority Items Across All Conversations:");
    for (const item of topItems) {
      console.log(`  • ${item}`);
    }
    console.log();
  }
}

// Only auto-execute when run directly, not when imported by whatsapp.ts
const isDirectRun =
  resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const days = parseInt(process.argv[2] ?? "1", 10);
  runReport(isNaN(days) ? 1 : days).catch((err) => {
    console.error("Report failed:", err);
    process.exit(1);
  });
}
