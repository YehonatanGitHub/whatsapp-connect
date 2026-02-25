import Anthropic from "@anthropic-ai/sdk";
import type { MessageParam, Tool, ToolResultBlockParam } from "@anthropic-ai/sdk/resources/messages.js";
import { ANTHROPIC_API_KEY, SYSTEM_PROMPT } from "./config.js";
import {
  getActiveConversations,
  getRecentMessages,
  getAllContacts,
  getAllGroups,
  getContactName,
  getGroupName,
} from "./storage.js";

const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

// Per-sender conversation history
const histories = new Map<string, MessageParam[]>();

const tools: Tool[] = [
  {
    name: "list_conversations",
    description:
      "List recent WhatsApp conversations with message counts. Use this to see who has been active recently.",
    input_schema: {
      type: "object" as const,
      properties: {
        days: {
          type: "number",
          description: "How many days back to look (default: 1)",
        },
      },
      required: [],
    },
  },
  {
    name: "get_messages",
    description:
      "Get the actual messages from a specific conversation. Use the jid returned by list_conversations.",
    input_schema: {
      type: "object" as const,
      properties: {
        jid: {
          type: "string",
          description: "The conversation JID from list_conversations",
        },
        days: {
          type: "number",
          description: "How many days back to look (default: 1)",
        },
      },
      required: ["jid"],
    },
  },
  {
    name: "list_contacts",
    description: "List all known contacts sorted by how many messages they have sent.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "list_groups",
    description: "List all known WhatsApp groups sorted by activity.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
];

type ToolInput = { days?: number; jid?: string };

function executeTool(name: string, input: ToolInput): string {
  const days = input.days ?? 1;
  const sinceMs = Date.now() - days * 24 * 60 * 60 * 1000;

  if (name === "list_conversations") {
    const convs = getActiveConversations(sinceMs);
    if (convs.length === 0) return "No conversations found in this period.";
    return convs
      .map((c) => {
        const label = c.is_group
          ? (getGroupName(c.jid) ?? c.jid)
          : (getContactName(c.jid) ?? c.jid);
        const type = c.is_group ? "Group" : "DM";
        return `[${type}] ${label} (jid: ${c.jid}) — ${c.count} messages`;
      })
      .join("\n");
  }

  if (name === "get_messages") {
    if (!input.jid) return "Error: jid is required";
    const msgs = getRecentMessages(input.jid, sinceMs);
    if (msgs.length === 0) return "No messages found.";
    return msgs
      .map((m) => {
        const speaker = m.is_from_me
          ? "Me"
          : (m.sender_name ?? m.sender_jid ?? "Unknown");
        const time = new Date(m.timestamp).toLocaleString();
        return `[${time}] ${speaker}: ${m.text}`;
      })
      .join("\n");
  }

  if (name === "list_contacts") {
    const contacts = getAllContacts();
    if (contacts.length === 0) return "No contacts yet.";
    return contacts
      .map((c) => `${c.name ?? c.jid} — ${c.message_count} messages (jid: ${c.jid})`)
      .join("\n");
  }

  if (name === "list_groups") {
    const groups = getAllGroups();
    if (groups.length === 0) return "No groups yet.";
    return groups
      .map((g) => `${g.name ?? g.jid} — ${g.message_count} messages (jid: ${g.jid})`)
      .join("\n");
  }

  return "Unknown tool.";
}

export async function chat(senderId: string, userMessage: string): Promise<string> {
  const history = histories.get(senderId) ?? [];
  history.push({ role: "user", content: userMessage });

  // Agentic loop — keeps going until Claude stops calling tools
  while (true) {
    const response = await client.messages.create({
      model: "claude-sonnet-4-6",
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      tools,
      messages: history,
    });

    if (response.stop_reason === "tool_use") {
      // Add Claude's response (including tool calls) to history
      history.push({ role: "assistant", content: response.content });

      // Execute each tool and collect results
      const toolResults: ToolResultBlockParam[] = response.content
        .filter((b) => b.type === "tool_use")
        .map((b) => {
          if (b.type !== "tool_use") throw new Error("unexpected block type");
          const result = executeTool(b.name, b.input as ToolInput);
          return {
            type: "tool_result" as const,
            tool_use_id: b.id,
            content: result,
          };
        });

      history.push({ role: "user", content: toolResults });
      continue;
    }

    // Final text reply
    const replyText =
      response.content.find((b) => b.type === "text")?.text ?? "";

    history.push({ role: "assistant", content: replyText });
    histories.set(senderId, history);
    return replyText;
  }
}
