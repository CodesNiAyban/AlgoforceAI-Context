# Redis Watchdog: TTS Fullscreen Alert (Simple Layout)

## Run
```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

## Structure
- `main.py` – entrypoint
- `app/webapp.py` – FastAPI wiring and tasks
- `app/status_ws.py` – WebSocket + error aggregator + TTS + UI window
- `app/monitors.py` – Redis + Internet + AWS checks
- `app/binance_watch.py` – Binance vs Redis comparison (WS stream)
- `app/binance_client.py` – REST client
- `app/positions.py` – Redis position views
- `app/redis_io.py` – pooled Redis client
- `app/errors.py` – error utilities / store
- `app/tts.py` – audio/TTS
- `app/ui_window.py` – fullscreen Chrome
- `app/config.py` – settings
- `app/logging.py` – logging setup
