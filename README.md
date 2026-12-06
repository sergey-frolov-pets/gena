# Gena

[![License: Prosperity 3.0.0](https://img.shields.io/badge/license-Prosperity%203.0.0-blue.svg)](LICENSE)
[![Deploy](https://github.com/sergey-frolov-pets/gena/actions/workflows/deploy.yml/badge.svg)](https://github.com/sergey-frolov-pets/gena/actions/workflows/deploy.yml)
[![CI](https://github.com/sergey-frolov-pets/gena/actions/workflows/ci.yml/badge.svg)](https://github.com/sergey-frolov-pets/gena/actions/workflows/ci.yml)

**English** · [Русский](README.ru.md)

Browser messenger for your AI agents and LLMs. Static Vue SPA on GitHub Pages — no Gena account, messages and encrypted keys stay on the device. Optional `gena-server` adds shared dialogs across phones and laptops.

**Live:** https://gena-ai.space/  
**Discussions:** https://github.com/sergey-frolov-pets/gena/discussions  
**Companion agent:** [GenaClaw](https://github.com/sergey-frolov-pets/GenaClaw) — Pico gateway fork tuned for Gena (`gena-ui`, turn resume, durable sessions)

## Features

- **Connections** — your own agents and LLMs. Protocols: HTTP JSON (`POST` → `{reply}`), OpenAI-compatible chat (`/v1`), and Pico (WebSocket). Address, Bearer key, model, context size, optional system prompt, and a daily call limit.
- **Bring your own key** — Gena does not sell model access. The key stays encrypted on this device (device seed → HKDF-SHA256 → AES-GCM-256, envelope `enc:v1:`, bound to `agentId`). Backups never include keys.
- **Chat** — several dialogs at once, search, pin, rename, duplicate, delete, tags. Attach images and text files. Dictate a message; after three seconds of silence it is sent unless you tap the input. Replies can be read aloud. Stop a running reply or queue the next one. Empty dialogs offer starter prompts.
- **Protected mode (masks)** — a token dictionary replaces sensitive values before they go to the agent; the agent sees only `⟦name⟧`. Autohide creates real masks with stored values. Russian morphology declines mask forms in context. Send is blocked until the dictionary is ready.
- **`gena-ui` widgets** — fenced UI blocks from the agent are stripped from chat text and rendered as structured widgets (actions, lists, badges).
- **Projects** — group sessions with a shared summary and backlog; server-backed projects sync name, members, and backlog across devices.
- **Artifacts** — project files on the device or on `gena-server` (shared for everyone with access); view markdown as in chat, download as a zip.
- **Gena server** — optional Go service in `server/`: cross-device sessions, access codes for guests, Web Push (event type and dialog name only — never message text), SSE, projects and artifacts API.
- **Pico reconnect** — WebSocket recovery with backoff and `turn.resume`, so a dropped link continues the turn instead of restarting it. Best with [GenaClaw](https://github.com/sergey-frolov-pets/GenaClaw).
- **Quick phrases** — per agent, one phrase per line, shown as buttons in the chat.
- **Daily call limit** — per-agent counter in IndexedDB (`usage`, UTC day). Send is blocked when it is exhausted. The chat shows “N / M calls today”.
- **Readable errors** — 401/403/404/429/5xx, CORS, non-JSON, and private mode become a sentence instead of a status code.
- **9 UI languages** — English, Russian, Spanish, Chinese, Japanese, Hindi, Portuguese, German, Arabic (RTL). Light and dark theme. Install to the home screen.
- **History backup** — export and import JSON without keys. Import merges; existing agents keep their keys.
- **Cleanup** — delete every session, or everything except the ones you keep. Agents stay.

## Companion: GenaClaw

[GenaClaw](https://github.com/sergey-frolov-pets/GenaClaw) is the recommended Pico gateway for Gena — a personal fork of [PicoClaw](https://github.com/sipeed/picoclaw) with turn memory, `gena-ui` delivery, cancel / `turn.resume`, tool-result truncation, and longer honest sessions. In Connections choose **Pico (WebSocket)**, point at the gateway, and put the pico token in Key. Upstream PicoClaw still works; Gena-specific protocol polish lands in GenaClaw first.

## Stack

Vue 3 + Vite + TypeScript, `idb` for IndexedDB, WebCrypto for encryption. Optional server: Go (`server/`).

## Development

```bash
npm install
npm run dev        # dev server
npm run typecheck  # vue-tsc
npm test           # vitest
npm run build      # production build into dist/
```

## Deploy to GitHub Pages

Workflow `.github/workflows/deploy.yml` builds and publishes `dist/` on push to `main`.
`base` in `vite.config.ts` is derived from `GITHUB_REPOSITORY` (or set `VITE_BASE`).
SPA routing: `dist/404.html` is copied from `index.html`. Custom domain: `https://gena-ai.space/`.

## Data model (IndexedDB `gena`, v11)

| Store | Key | Contents |
|---|---|---|
| `agents` | `id` | name, address, sealed key, settings (contextSize, callLimit, llmModel) |
| `sessions` | `id` | agentId, title, messageCount, projectId, serverRef, createdAt, updatedAt |
| `messages` | `id` | sessionId, role, content, createdAt |
| `usage` | `agentId` | date (UTC day), count |
| `queue` | `id` | pending outgoing turns |
| `tokens` | `id` | privacy masks (encrypted values) |
| `morph` | `id` | morphology cache |
| `audit` | `id` | privacy / send audit |
| `servers` | `id` | gena-server connections |
| `projects` | `id` | local and server-backed projects |
| `occurrences` | `id` | mask occurrence index |
| `artifacts` / `artifactBlobs` | `id` | project files and their bodies |

## Internationalization

Translations live in `src/i18n/<locale>/` (one file per UI area: `app`, `chat`, `connections`, `sessions`, `errors`).
English (`src/i18n/en/`) is the source of truth: every other locale must cover all its keys.
`src/lib/errors.ts` returns keys, the UI translates them with the `t()` function from `useLocale()`.

## Agent contract

Request:

```json
{
  "message": "string",
  "sessionId": "string",
  "settings": { "contextSize": 20, "callLimit": 0, "llmModel": "gpt-4o-mini" },
  "history": [{ "role": "user", "content": "..." }]
}
```

Response:

```json
{ "reply": "string" }
```

The agent must allow CORS for the site origin (`https://gena-ai.space` in production).

## Server sessions

A dialogue can live both on the device and on the server, so it opens from
another device. The local copy in IndexedDB stays the working one; the
server keeps the same conversation. See [`server/README.md`](server/README.md).

- Opening a server dialogue pulls missing messages by `remoteId`; own
  messages are never touched, so a repeated open adds nothing.
- Sync is a full import (`POST /api/sessions/{id}/import`) debounced by
  400 ms: the server replaces the message list, so sending twice is safe.
- Which connection holds the dialogue is remembered in `serverRef`; records
  created earlier fall back to trying connections until `GET` succeeds.
- A dialogue created here is marked `serverOwned`. Only that client removes
  it from the server (`DELETE /api/sessions/{id}`); a dialogue opened from
  the server is deleted locally, the original stays for everyone else.
- Access codes let guests read (and optionally continue) dialogs without the master token.
- A local title newer than the server one is not overwritten on open.

## Security

- The agent key is stored **only encrypted**; it never appears in a backup.
- Masks: the agent and model see only `⟦name⟧`. Outgoing text is prepared in `src/lib/tokens/outgoing.ts` (`forAgent`, `historyForAgent`).
- If `localStorage` is unavailable (private mode), the key is not saved (`missing_seed`) — so the secret is never written in plain text.
- AES-GCM provides integrity: tampering with the ciphertext or using a foreign `agentId` fails decryption.
- Web Push never carries message text — only event type and dialog/project name.

## License

Prosperity Public License 3.0.0 — free for non-commercial use, commercial use has a 30-day trial. Full text in [LICENSE](LICENSE).
