# Algoforce AI Assistant🚀

**Algoforce** is a modular, real-time AI-powered assistant and monitoring platform designed for high-performance algorithmic trading. Featuring a Next.js frontend, FastAPI backend, WebSocket-based communication, and advanced trading integrations (Binance, Redis), Algoforce continuously monitors your system, automates discrepancy fixes, identifies and auto-fixes discrepancies, and enables seamless interaction via both UI and voice commands.

---

## Table of Contents

* [Features](#features)
* [Tech Stack](#tech-stack)
* [Architecture](#architecture)
* [Project Structure](#project-structure)
* [Screenshots](#screenshots)
* [Prerequisites](#prerequisites)
* [Installation & Setup](#installation--setup)
* [Deployment Guide](#deployment-guide)
* [Usage](#usage)
* [Configuration](#configuration)
* [Contributing](#contributing)
* [License](#license)

---

## Features

* **Real‑Time Monitoring:** Active monitoring of Redis and internet connectivity, with instant status updates.
* **Automated Trading Actions:** Deep Binance integration for both manual and automated trade management.
* **Discrepancy Detection & Autofix:** AI‑driven detection and one‑click resolution of mismatches between Redis and Binance data.
* **Voice Interaction:** Hands‑free control via a voice‑activated assistant—just say “Hey Homer” to issue commands, with full speech synthesis and recognition.
* **WebSocket Alerts:** Immediate, AI‑powered notifications and actionable instructions delivered to your UI upon error or state change.
* **Comprehensive AI Assistant:** Engage in natural language queries for trading insights, error handling, or general questions—backed by OpenAI.

---

## Tech Stack

* **Frontend:** Next.js, Shadcn, TailwindCSS, Clerk (authentication)
* **Backend:** FastAPI, Prisma ORM, MongoDB
* **AI & Vector DB:** OpenAI (GPT/embeddings), Pinecone
* **Real‑Time Communication:** WebSocket
* **Trading Integration:** Binance API, Redis

---

## Architecture

```plaintext
Algoforce/
├── AI_Assistant_Main     # Next.js frontend: UI, voice, trading
├── AI_Assistant_Python   # FastAPI backend: logic, health checks, automation
├── prisma/               # Prisma schema and migrations (MongoDB)
├── experimental-apps/    # Prototypes and POCs
└── README.md
```

---

## Project Structure

```plaintext
Algoforce/
├── README.md                  # Project documentation
├── LICENSE                    # Project license (MIT/Apache recommended)
├── .gitignore                 # Git ignore rules

├── AI_Assistant_Main/         # Next.js frontend
│   ├── app/                   # Route handlers, main pages (Next.js routing)
│   │   ├── page.tsx               # Main dashboard and UI shell
│   │   ├── layout.tsx             # Shared layout/navigation/wrappers
│   │   ├── api/                   # API routes (trading, history, autofix)
│   │   ├── voice/                 # Voice assistant routes/UI (if enabled)
│   │   └── error.tsx/not-found.tsx# Custom error pages
│   ├── components/            # Reusable React UI components
│   │   ├── TradeTable.tsx         # Displays live trades, open/close actions
│   │   ├── NotificationBell.tsx   # Error/alert notification UI
│   │   ├── VoiceButton.tsx        # Mic/assistant status and control
│   │   ├── ErrorList.tsx          # Error and status history
│   │   ├── AccountSelector.tsx    # Multi‑account UI
│   │   ├── LogPanel.tsx           # Real‑time log streaming
│   │   ├── SoundEffect.tsx        # Notification sound triggers
│   │   └── ThemeToggle.tsx        # Dark/light mode toggle
│   ├── lib/                   # Client‑side libraries/helpers
│   │   ├── apiClient.ts           # Shared fetch/API logic
│   │   ├── useWebSocket.ts        # Custom hook for WS connection
│   │   ├── useAuth.ts             # Clerk/auth utilities
│   │   ├── voiceUtils.ts          # Browser speech helpers
│   │   └── formatters.ts          # Formatting utilities
│   ├── scripts/               # Node/TS utilities for dev/ops
│   │   ├── ingest-vectors.ts      # CSV → Pinecone CLI pipeline
│   │   ├── generate-test-data.ts  # Populate test DB with fake data
│   │   └── reset-db.ts            # **Danger:** Reset DB for dev/test
│   ├── prisma/                 # Prisma client setup for frontend API
│   │   └── client.ts               # Exposes Prisma client instance
│   ├── public/                 # Static assets
│   │   ├── favicon.ico / logo.png  # Branding/icons
│   │   ├── manifest.json          # PWA config
│   │   └── audio/                 # Alert and TTS sound files
│   ├── styles/                 # Tailwind/global CSS
│   │   ├── globals.css             # Global CSS
│   │   └── tailwind.config.js      # Tailwind config
│   ├── .env.local.example      # Frontend environment variable template
│   ├── package.json            # Frontend dependencies & scripts
│   └── tsconfig.json           # TypeScript config

├── AI_Assistant_Python/        # FastAPI backend
│   ├── main.py                 # FastAPI entrypoint, API & WS server
│   ├── status_ws.py            # WebSocket push alerts/notifications
│   ├── trade_logic.py          # Trading & reconciliation (Binance/Redis)
│   ├── tts.py                  # Voice notification routines (TTS)
│   ├── config.py               # Centralized environment/config loader
│   ├── utils/                  # Backend helpers (logging, errors, ws)
│   │   ├── logger.py               # Structured logging
│   │   ├── errors.py               # Error formatting & deduplication
│   │   └── ws_helpers.py           # WebSocket connection helpers
│   ├── requirements.txt        # Python dependencies (pinned)
│   └── .env.example            # Backend environment variable template

├── prisma/                     # Prisma ORM/migrations for MongoDB
│   ├── schema.prisma           # DB schema (users, trades, logs, etc)
│   └── migrations/             # Migration history (auto-generated)

├── experimental-apps/          # Prototypes, test scripts, notebooks
│   └── ...                     # Voice, data tools, POC features
```

## Screenshots

> **Note:** For full credibility, always update screenshots as the UI evolves.

### Dashboard Overview

![Dashboard Screenshot](https://user-images.githubusercontent.com/yourusername/yourdashboard.png)

### Error Notification & Voice Assistant

![Voice & Error](https://user-images.githubusercontent.com/yourusername/voice_error.png)

*Replace URLs with actual screenshots/GIFs from your project for best results.*

---

## Prerequisites

* **Node.js** ≥ 18.x
* **Python** ≥ 3.10
* **Redis** (`localhost:6381` default)
* **MongoDB**
* **Binance API keys**
* *Optional:* Chrome/Chromium for voice alerts

---

## Installation & Setup

**Clone the repository:**

```bash
git clone https://github.com/247TeamAlgo/Algoforce.git
cd Algoforce
```

### Backend

```bash
cd AI_Assistant_Python
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

### Frontend

```bash
cd ../AI_Assistant_Main
npm install
npx prisma generate
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000) in your browser.

---

## Deployment Guide

**Production Deployment Steps:**

1. **Build the frontend:**

   ```bash
   cd AI_Assistant_Main
   npm run build
   npm start
   ```

2. **Run the backend with a production server** (e.g., gunicorn + uvicorn worker):

   ```bash
   cd AI_Assistant_Python
   pip install gunicorn
   gunicorn -w 4 -k uvicorn.workers.UvicornWorker main:app
   ```

3. **Environment variables:**

   * Set all required `.env` files for backend and frontend.
   * Use secrets management or a vault for API keys in production.

4. **Reverse Proxy (Recommended):**

   * Deploy behind Nginx or Caddy for SSL, domain routing, and WebSocket upgrades.

5. **Monitoring and Logs:**

   * Use `pm2`, Docker, or systemd for process management.
   * Route logs to a centralized solution (ELK, CloudWatch, etc.) for audit and error visibility.

6. **Database Migrations:**

   ```bash
   cd prisma
   npx prisma migrate deploy
   ```

7. **Optional Dockerization:**

   * Use a multi-stage Dockerfile for both frontend and backend for reproducible builds.

*Contact your infrastructure/devops for organization-specific requirements.*

---

## Usage

* **Voice Assistant:** Say "Hey Homer" to activate voice commands and interact hands-free.
* **Manual Trading:** Place and manage trades directly through the UI, or trigger auto-fixes on discrepancies.
* **AI Queries:** Ask trading, system, or general questions via chat or voice—the AI assistant responds contextually.
* **Real-Time Monitoring:** All critical events, errors, and state changes are surfaced instantly in the UI and via notifications.

---

## Configuration

* Configure environment variables and API keys in `.env` files for both backend and frontend.

  * Backend: `REDIS_URL`, `BINANCE_API_KEY`, `BINANCE_API_SECRET`, etc.
  * Frontend: `NEXT_PUBLIC_OPENAI_KEY`, Clerk, Pinecone, etc.

---

## Contributing

* **Fork** the repository and create a feature branch.
* **Commit** clearly and open a pull request against `main`.
* Ensure all code passes linting and (where applicable) automated tests.

---

## License

Algoforce is currently unlicensed.
**Recommendation:** Add a suitable license (MIT, Apache 2.0, etc.) before organizational or production use.

---

**Ready to automate, monitor, and take control of your trading? Star this repo and get started.**

```
```
