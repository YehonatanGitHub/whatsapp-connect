# whatsapp-connect

A WhatsApp bot that logs messages to a local SQLite database and replies in a designated group chat using Claude as the AI backend. It also generates daily conversation summaries.

## How It Works

The app connects to WhatsApp via the Baileys library (no official API needed — it links as a companion device by scanning a QR code). Incoming messages (DMs and groups) are stored in a local SQLite database. In a configured group, the bot replies to messages using Claude (via the Anthropic API) with an agentic tool-use loop that can look up conversation history, contacts, and groups. A daily summary report is generated automatically, and can also be run on demand.

## Setup

1. **Install dependencies**

   ```sh
   npm install
   ```

2. **Create a `.env` file** in the project root:

   ```
   ANTHROPIC_API_KEY=sk-ant-...
   SYSTEM_PROMPT="You are a helpful assistant."   # optional
   REPLY_GROUP="My Group Name"                    # optional — group name where the bot replies
   ```

## Running

**Start the bot:**

```sh
npm run dev
```

On first run, a QR code will appear in the terminal — scan it with WhatsApp to link the device. Messages will then be logged to `./data/messages.db`.

**Generate a summary report** (defaults to the last 1 day):

```sh
npm run report
# or for a custom range:
npm run report -- 7
```
