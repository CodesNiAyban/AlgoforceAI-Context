# Algoforce source guide

This independent snapshot follows the working tree based on fa555c30. It excludes Git history, private environment files, CSV exports, logs, backup tests and notebooks. The frontend lockfile was already absent locally. Deployment addresses in next.config.ts and ssh_kill.py use documentation placeholders. Treat this as a reading copy. Do not run live trading or SSH operations to explore it.

## Where to start

- In AI_Assistant_Main/src/app, follow (playground)/components/chat/ChatClient.tsx to api/chat/route.ts. Inspect api/chat/tools/index.ts and the individual tools for account lookup, position comparison, Redis and Binance actions and autofix. Trace tool results back to ToolResultRenderer.tsx.
- For persisted state, see AI_Assistant_Main/prisma/schema.prisma. Prisma uses MongoDB. Follow Conversation and Message for chat, Account, Pairs and TradingOrder for trading, and SystemFeedEvent, ErrorLog and WatchdogError for monitoring. Inspect api/accounts, api/orders and api/watchdog for the corresponding handlers.
- Start the Python review at AI_Assistant_Python/main.py and app/webapp.py. Check app/config.py and .env.example for settings. Follow app/util/accounts.py for account selection, redis_io.py for Redis access and binance_client.py and binance_websocket.py for exchange data.
- For discrepancies, compare app/compare_positions.py, redis_binance_cache.py and redis_binance_watch.py with the Next.js compare-positions-fn.ts and autofix-fn.ts tools. Distinguish detection from actions that can change positions.
- For alerts and status updates inspect app/monitors.py, alerts.py, sound.py, status_ws.py and next_health_bridge.py alongside the Next.js api/health/stream route.

## Suggested first review

Trace one position mismatch from its data sources through detection, UI display and any corrective action. Cite paths and function names. Identify required configuration, authorization checks and missing evidence. Use static analysis only.
