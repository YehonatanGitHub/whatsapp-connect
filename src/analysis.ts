import Anthropic from "@anthropic-ai/sdk";
import { ANTHROPIC_API_KEY } from "./config.js";
import type { MessageRow } from "./storage.js";

const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

export interface ConversationSummary {
  summary: string;
  important: string[];
}

export async function summarizeConversation(
  name: string,
  messages: MessageRow[]
): Promise<ConversationSummary> {
  if (messages.length === 0) {
    return { summary: "No messages.", important: [] };
  }

  const transcript = messages
    .map((m) => {
      const speaker = m.is_from_me ? "Me" : (m.sender_name ?? m.sender_jid ?? "Unknown");
      return `${speaker}: ${m.text}`;
    })
    .join("\n");

  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 512,
    messages: [
      {
        role: "user",
        content: `Analyze this WhatsApp conversation with "${name}" and return ONLY valid JSON (no markdown, no explanation) in this exact format:
{"summary":"one or two sentence summary","important":["action item or urgent matter","another item"]}

If there are no important items, return an empty array for "important".
Flag: action items, deadlines, unanswered questions, urgent matters.

Conversation:
${transcript}`,
      },
    ],
  });

  const raw = response.content[0].type === "text" ? response.content[0].text.trim() : "{}";

  try {
    const parsed = JSON.parse(raw) as ConversationSummary;
    return {
      summary: parsed.summary ?? "No summary available.",
      important: Array.isArray(parsed.important) ? parsed.important : [],
    };
  } catch {
    return { summary: raw, important: [] };
  }
}

export interface ConversationInput {
  name: string;
  jid: string;
  isGroup: boolean;
  messageCount: number;
  summary: string;
  important: string[];
}

export async function findCrossConversationImportant(
  convs: ConversationInput[]
): Promise<string[]> {
  const withItems = convs.filter((c) => c.important.length > 0);
  if (withItems.length === 0) return [];

  const lines = withItems
    .map((c) => {
      const label = c.isGroup ? `[Group] ${c.name}` : `[DM] ${c.name}`;
      return `${label}:\n${c.important.map((i) => `  - ${i}`).join("\n")}`;
    })
    .join("\n\n");

  const response = await client.messages.create({
    model: "claude-sonnet-4-6",
    max_tokens: 512,
    messages: [
      {
        role: "user",
        content: `Below are important items from multiple WhatsApp conversations. Return ONLY a JSON array of strings listing the top priority items (include source in parentheses). No markdown, no explanation.

Example: ["Budget approval needed by Friday (from [DM] Alice)","Call back David re: contract (from [DM] David)"]

Items:
${lines}`,
      },
    ],
  });

  const raw = response.content[0].type === "text" ? response.content[0].text.trim() : "[]";

  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}
