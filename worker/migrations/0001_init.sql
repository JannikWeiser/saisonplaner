-- Events und Blocker als JSON (Validierung passiert in core.js)
CREATE TABLE IF NOT EXISTS items (
  kind TEXT NOT NULL,          -- 'event' | 'blocker'
  id   TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (kind, id)
);
-- Einstellungen ('settings') und Google-Verbindung ('google')
CREATE TABLE IF NOT EXISTS kv (
  k TEXT PRIMARY KEY,
  v TEXT NOT NULL
);
