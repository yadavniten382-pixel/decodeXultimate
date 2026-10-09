# What Did I Miss

What Did I Miss analyzes WhatsApp chat exports locally so you can review important messages, tasks, dates, meetings, questions, and possible promotions. Findings retain evidence links to imported messages. Optional Gemini summaries are off by default and require per-request consent.

## Start the app

Requirements: Node.js 20+ and npm.

```powershell
npm install
npm run dev
```

Open the Vite URL it prints (normally `http://localhost:5173`). This command starts the React app and its local-only Node summary service. Local parsing, search, reports, tasks, and reminders work without an API key.

## Import WhatsApp exports

- Use **Import .txt / .zip** or **Imported Conversations** to select or drag in multiple TXT or ZIP exports.
- ZIP files are inspected in the browser; nested folders are searched for TXT conversation candidates. Media files are ignored and never summarized.
- If a ZIP includes several plausible chats, review the candidate list and select the conversations to import.
- The app displays extraction progress, parsed message counts, parser warnings, and file-specific errors. Re-imports are incremental; matching sender, timestamp, and normalized text are skipped as duplicates.
- Files larger than 25 MB, ZIP archives with over 2,000 entries, expanded TXT data over 100 MB, or an individual conversation TXT over 10 MB are rejected. Encrypted, corrupt, unsupported, or empty archives receive an error instead of a successful-looking import.
- Common Android and iPhone timestamps, 12/24-hour times, system messages, multiline text, Unicode, emojis, and `<Media omitted>` placeholders are supported. Lines that resemble but do not match a timestamp format are reported rather than merged into another message.

## Optional Gemini summaries

### Configure the server-side key

1. Open **`.env.local` in the project root**.
2. Paste your private Google AI Studio key after `GEMINI_API_KEY=` on the first line, for example:

   ```dotenv
   GEMINI_API_KEY=your_actual_key_here
   ```

   Replace the example text; do not add quotes. Never paste the key into a React file, `VITE_*` variable, chat, or browser console.
3. Save the file. Stop the existing terminal with **Ctrl+C**, then restart with:

   ```powershell
   npm run dev
   ```

The local service reads `.env.local`; `.env.local` is ignored by Git. `.env.example` contains placeholders only and is intentionally trackable. The model can be changed server-side with `GEMINI_MODEL`; the default is `gemini-3.1-flash-lite`, verified against the configured key with a real structured-summary request. No key is included in browser code, API responses, application logs, or the Vite production bundle.

The former `gemini-2.5-flash` setting can return HTTP 404 because the model is no longer available to new users, even if it appears in the model-list response. If a consented request returns HTTP 404, check that `GEMINI_MODEL` names a currently usable model for the configured key and that the key has access to the Gemini API. The status endpoint only confirms that a key is configured; it does not test the provider.

Check whether the local server loaded configuration without revealing the key:

```powershell
Invoke-RestMethod http://localhost:3001/api/status
```

The response reports only `geminiEnabled` and the model name. A missing key disables remote summaries; all local features remain usable.

### Consent and privacy

- The **Conversation summary** panel is local-only by default. It sends no chat content unless you turn off local-only mode, choose a conversation, open the review step, check the explicit consent box, and press **Send selected messages to Gemini**.
- The review names the conversation and message count. Only that selected conversation's message IDs, text, senders, timestamps, and source labels are sent to the local server and then Google's Gemini service.
- Cancel before sending, or cancel an in-progress request. Each generation/retry requires a new explicit confirmation. Concise and detailed modes can be regenerated separately.
- Imported chats and local analysis stay in this browser's `localStorage`; the server does not persist or log chat text. Google processes content for a request after consent. Do not send content you are not comfortable sharing with Google.
- Server request limits: 1 MB JSON body; at most 1,200 messages and 180,000 total characters; at most 10 chronological chunks of about 18,000 characters each. Larger requests are rejected rather than silently truncated. The service allows five summary requests per minute from an address. Chunk failures and cross-chunk synthesis failures are labeled partial.
- Provider errors, invalid keys, quota/rate limits, timeouts, or invalid model JSON do not replace or fabricate local output. Errors are shown, invalid/nonexistent source IDs are removed, and unsupported assignees or dates are cleared or marked uncertain. Every displayed Gemini finding includes source-message links for manual verification.

Google may change model availability; see the [Gemini API models guide](https://ai.google.dev/gemini-api/docs/models). The project uses the official [`@google/genai`](https://github.com/googleapis/js-genai) SDK.

## Local data and demo

Imported messages, file metadata, tasks, feedback rules, and reminders are stored in this browser. **Settings → Delete all local data** removes the stored data. Fictional demo data is labelled and isolated from real imports. Local feedback adjusts saved matching rules; it does not train a large AI model.

Browser notifications require permission and the app to remain open. The app does not connect to WhatsApp or an external calendar.

## Development checks

```powershell
npm run test
npm run lint
npm run build
```

`npm run build` creates the browser assets. To serve the built app and API locally, run `npm run start` after the build. Set `HOST=0.0.0.0` only when intentionally making the Node server reachable beyond localhost.
