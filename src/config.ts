import "dotenv/config";

export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY ?? "";
export const SYSTEM_PROMPT =
  process.env.SYSTEM_PROMPT ?? "You are a helpful assistant.";
export const REPLY_GROUP = process.env.REPLY_GROUP ?? "";

if (!ANTHROPIC_API_KEY) {
  console.error("Error: ANTHROPIC_API_KEY is not set in .env");
  process.exit(1);
}
