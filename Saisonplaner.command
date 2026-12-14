#!/bin/zsh
# Startet den Saisonplaner (falls nötig) und öffnet ihn im Browser.
# Der Server beendet sich von selbst, wenn das Browserfenster geschlossen wird.
cd "$(dirname "$0")"
PORT=4827
URL="http://127.0.0.1:$PORT"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! curl -s --max-time 1 "$URL/api/health" | grep -q saisonplaner; then
  mkdir -p data
  nohup node server.js >> data/server.log 2>&1 &
  for i in {1..40}; do
    curl -s --max-time 1 "$URL/api/health" | grep -q saisonplaner && break
    sleep 0.25
  done
fi
open "$URL"
