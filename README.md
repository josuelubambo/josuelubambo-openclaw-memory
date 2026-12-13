# OpenClaw Local Memory Service (`memory-bot2.mjs`)

A lightweight, **zero-dependency Node.js HTTP microservice** for persisting bounded conversational memory to the local filesystem (built exclusively with `node:fs`, `node:path`, and `node:http`).

---

## Features

- **Zero External Dependencies**: Uses Node.js standard modules only (no database server, no cloud SDKs).
- **Loopback-Only by Default**: Binds to `127.0.0.1:7872` (configurable via `MEMORY_HOST` / `MEMORY_PORT`).
- **Path-Traversal Protection**: Strict alphanumeric sanitization of `userId` before building file paths.
- **Reasoning / Chain-of-Thought Stripping**: Filters `<thought>` / `<thinking>` and reasoning blocks before storing assistant turns.
- **Bounded Storage & Disk Protection**: Caps stored conversation turns (`MEMORY_MAX_TURNS`), message length (`MEMORY_MAX_MSG_LEN`), maximum per-user JSON size (`500 KB` with automatic emergency truncation), and write cooldown (`60 s`).
- **Graceful Shutdown**: Handles `SIGTERM` and `SIGINT` cleanly.

---

## Quick Start

### Requirements
- Node.js 18+

### Run Locally

```bash
cp .env.example .env
MEMORY_DIR=./memory node memory-bot2.mjs
```

---

## HTTP API

| Method & Endpoint | Description |
| --- | --- |
| `GET /memory/health` | Service health check and active storage directory |
| `GET /memory/stats` | List tracked users, turn counts, and last update timestamps |
| `GET /memory/context/:userId` | Retrieve formatted recent conversation context (last 10 turns) |
| `POST /memory/add` | Append a turn (`{"userId": "...", "userMsg": "...", "botMsg": "..."}`) |

### Example

```bash
# Append a conversation turn
curl -X POST http://127.0.0.1:7872/memory/add \
  -H "Content-Type: application/json" \
  -d '{"userId":"demo-user","userMsg":"Hello","botMsg":"Hi! How can I help?"}'

# Fetch recent context
curl http://127.0.0.1:7872/memory/context/demo-user
```

---

## License

MIT
