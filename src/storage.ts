import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";

mkdirSync("./data", { recursive: true });

const db = new DatabaseSync("./data/messages.db");

db.exec(`
  CREATE TABLE IF NOT EXISTS contacts (
    jid TEXT PRIMARY KEY,
    name TEXT,
    message_count INTEGER DEFAULT 0,
    last_seen INTEGER
  );

  CREATE TABLE IF NOT EXISTS groups (
    jid TEXT PRIMARY KEY,
    name TEXT,
    message_count INTEGER DEFAULT 0,
    last_active INTEGER
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_jid TEXT NOT NULL,
    sender_jid TEXT,
    sender_name TEXT,
    text TEXT NOT NULL,
    is_from_me INTEGER NOT NULL DEFAULT 0,
    is_group INTEGER NOT NULL DEFAULT 0,
    timestamp INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_jid);
  CREATE INDEX IF NOT EXISTS idx_messages_timestamp ON messages(timestamp);
`);

export interface MessageRow {
  conversation_jid: string;
  sender_jid: string | null;
  sender_name: string | null;
  text: string;
  is_from_me: 0 | 1;
  is_group: 0 | 1;
  timestamp: number;
}

export function saveMessage(msg: MessageRow): void {
  db.prepare(
    `INSERT INTO messages (conversation_jid, sender_jid, sender_name, text, is_from_me, is_group, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.conversation_jid,
    msg.sender_jid,
    msg.sender_name,
    msg.text,
    msg.is_from_me,
    msg.is_group,
    msg.timestamp
  );
}

export function upsertContact(jid: string, name: string | null): void {
  db.prepare(
    `INSERT INTO contacts (jid, name, message_count, last_seen)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(jid) DO UPDATE SET
       name = COALESCE(excluded.name, contacts.name),
       message_count = contacts.message_count + 1,
       last_seen = excluded.last_seen`
  ).run(jid, name, Date.now());
}

export function upsertGroup(jid: string, name: string | null): void {
  db.prepare(
    `INSERT INTO groups (jid, name, message_count, last_active)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(jid) DO UPDATE SET
       name = COALESCE(excluded.name, groups.name),
       message_count = groups.message_count + 1,
       last_active = excluded.last_active`
  ).run(jid, name, Date.now());
}

export function getRecentMessages(conversationJid: string, sinceMs: number): MessageRow[] {
  return db.prepare(
    `SELECT * FROM messages
     WHERE conversation_jid = ? AND timestamp >= ?
     ORDER BY timestamp ASC`
  ).all(conversationJid, sinceMs) as unknown as MessageRow[];
}

export function getActiveConversations(sinceMs: number): { jid: string; is_group: number; count: number }[] {
  return db.prepare(
    `SELECT conversation_jid AS jid, is_group, COUNT(*) AS count
     FROM messages
     WHERE timestamp >= ?
     GROUP BY conversation_jid
     ORDER BY count DESC`
  ).all(sinceMs) as unknown as { jid: string; is_group: number; count: number }[];
}

export function getAllContacts(): { jid: string; name: string | null; message_count: number; last_seen: number }[] {
  return db.prepare(
    `SELECT * FROM contacts ORDER BY message_count DESC`
  ).all() as unknown as { jid: string; name: string | null; message_count: number; last_seen: number }[];
}

export function getAllGroups(): { jid: string; name: string | null; message_count: number; last_active: number }[] {
  return db.prepare(
    `SELECT * FROM groups ORDER BY message_count DESC`
  ).all() as unknown as { jid: string; name: string | null; message_count: number; last_active: number }[];
}

export function getContactName(jid: string): string | null {
  const row = db.prepare(
    `SELECT name FROM contacts WHERE jid = ?`
  ).get(jid) as { name: string | null } | undefined;
  return row?.name ?? null;
}

export function getGroupName(jid: string): string | null {
  const row = db.prepare(
    `SELECT name FROM groups WHERE jid = ?`
  ).get(jid) as { name: string | null } | undefined;
  return row?.name ?? null;
}
