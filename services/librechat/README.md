# LibreChat — AI Chat Interface

## Subdomain
`chat.orfel.de`

## Port Mapping
`2428:3080`

## Dependencies
- PostgreSQL (DB: `librechat_db`)
- Redis
- LiteLLM (internal: `http://litellm:4000`)

## Setup
1. Deploy LiteLLM first and create a Virtual API Key in its admin UI (`https://llm.orfel.de`)
2. Run `bash generate-env.sh`
3. Edit `.env` and replace `LITELLM_API_KEY=PLACEHOLDER` with the key from step 1
4. Re-encrypt: `age -r "$(cat ../../keys/age-public-key.txt)" -o .env.age .env`
5. Commit `.env.age` and redeploy — LibreChat will auto-configure the LiteLLM endpoint

## Config
`librechat.yaml` is committed to the repo and mounted read-only into the container.
The `${LITELLM_API_KEY}` placeholder is interpolated at runtime from the container environment.
To add more models, edit `librechat.yaml` and redeploy.

## Persistent Data
- `/mnt/Jannik-Cloud-Volume-01/librechat/images`
- `/mnt/Jannik-Cloud-Volume-01/librechat/logs`
- `/mnt/Jannik-Cloud-Volume-01/librechat/tts` (temporäre MP3-Dateien von `librechat-elevenlabs-mcp`, automatische Löschung nach 24h)

## ElevenLabs TTS MCP-Server (`librechat-elevenlabs-mcp`)
- Eigenständiger Container (`git.orfel.de/jannik/librechat-elevenlabs-mcp:latest`) im internen Netzwerk (`http://librechat-elevenlabs-mcp:3090/mcp`).
- Nutzt `ELEVENLABS_API_KEY` aus `.env` / `.env.age`.
- Bietet zwei MCP-Tools in LibreChat: `list_elevenlabs_voices` (21 verifizierte Stimmen & 4 Modelle) und `text_to_speech` (erstellt MP3-Dateien und liefert Download-/Vorschau-Links).
- Öffentliche Download-Route über Caddy: `https://chat.orfel.de/tts/<uuid>.mp3` (`?inline=1` zum direkten Anhören im Browser).
- Generierte MP3-Dateien werden nach `TTL_HOURS` (Standard: `24` Stunden) automatisch gelöscht.

## MiniMax 5h-Limit Sidebar-Meter
- In `librechat.yaml` ist `balance` mit `display: "percent"` sowie hohem `startBalance` (`1000000000`) und täglichem `reset` aktiviert, sodass die interne MongoDB-Balance-Prüfung keinen Chat blockiert (alle Modelle sind mit `prompt: 0` / `completion: 0` konfiguriert).
- `librechat.caddy` leitet `GET /api/balance` per Rewrite auf `tokenwatch:3000/api/librechat/balance` um.
- `TokenWatch` liefert dort die gecachten (15 s) MiniMax-5h-Verbrauchsdaten inkl. Reset-Zeitpunkt im `TBalanceResponse`-Format, sodass das native LibreChat-Sidebar-Meter (bzw. das Ring-Gauge-Icon bei eingeklappter Sidebar) nach jeder Nachricht live aktualisiert wird.
- `patch-minimax-label.mjs` wird beim Container-Start ausgeführt, setzt die Balance-Labels (`com_ui_current_usage` / `com_ui_usage`) in den gebauten Frontend-Assets (inkl. `.gz`/`.br` und `sw.js`-Revision) auf `MiniMax (5h)` und aktiviert ein 60-Sekunden-`refetchInterval` für `/api/balance`, damit der Verbrauch auch während langer Agent-Läufe mitläuft.
- Zusätzlich ergänzt `patch-minimax-label.mjs` eine zweite Sidebar-Karte **`Poe (Tag)`** direkt unter `MiniMax (5h)` über `GET /api/poe-balance` (Caddy-Rewrite auf `tokenwatch:3000/api/librechat/poe-balance`), die ausschließlich das tägliche **75.000-Punkte-Budget** (`0–100 %`, gedeckelt) anzeigt — bei 100 % voll/rot, ohne Poe zu blockieren.

## Outline Wiki MCP-Server (`outline`)
- Nutzt den eingebauten, offiziellen MCP-Server von Outline unter `https://outline.orfel.de/mcp` (`streamable-http`).
- Authentifizierung erfolgt per OAuth 2.1 mit PKCE (`S256`) und Dynamic Client Registration (`/oauth/register`) — kein zusätzlicher Container und kein API-Key in `.env` nötig.
- In `librechat.yaml` mit `requiresOAuth: true` und `startup: false` konfiguriert, damit die OAuth-Erkennung beim Deploy während des Caddy-Wartungsmodus nicht fehlschlägt und erst bei Bedarf stattfindet.

## Baserow MCP-Server (`baserow`)
- Nutzt den eingebauten, offiziellen MCP-Server von Baserow unter `https://br.orfel.de/mcp` (`streamable-http`).
- Authentifizierung erfolgt per OAuth 2.1 mit PKCE (`S256`) und Dynamic Client Registration (`/oauth/register/`) — kein zusätzlicher Container und kein API-Key in `.env` nötig.
- In `librechat.yaml` mit `requiresOAuth: true` und `startup: false` konfiguriert, damit die OAuth-Erkennung beim Deploy während des Caddy-Wartungsmodus nicht fehlschlägt und erst bei Bedarf stattfindet.

## Gitea MCP-Server (`gitea` / `librechat-gitea-mcp`)
- Nutzt das offizielle Image `docker.gitea.com/gitea-mcp-server:latest` als internen Sidecar (`http://librechat-gitea-mcp:8080/mcp`) gegen `http://gitea:3000`.
- Kein zentraler Token in `.env`: Jeder Nutzer hinterlegt sein eigenes Personal Access Token (`https://git.orfel.de/user/settings/applications`) über `customUserVars` (`GITEA_PAT`).
- In `librechat.yaml` mit `startup: false` konfiguriert und über `mcpSettings.allowedAddresses` freigegeben.

## ntfy Push-Benachrichtigungen (`ntfy`)
- Läuft per `stdio` (`npx -y ntfy-me-mcp`) gegen das interne `http://ntfy:80` (`ntfy.orfel.de`).
- Jeder Nutzer hinterlegt sein persönliches Standard-Topic über `customUserVars` (`NTFY_TOPIC`); mit `NTFY_ALLOW_TOPIC_OVERRIDE=true` können bei Bedarf auch andere Topics adressiert werden.

## Web Fetch (`web-fetch`) & Context7 (`context7`)
- `web-fetch` läuft per `stdio` (`npx -y mcp-fetch-server`) und liest Webseiten als Markdown, Readability-Artikel, Text, HTML, JSON sowie YouTube-Transkripte aus (mit integriertem SSRF-Schutz).
- `context7` nutzt den offiziellen Remote-Endpunkt `https://mcp.context7.com/mcp` (`streamable-http`, anonym ohne API-Key nutzbar) für aktuelle Library- und Framework-Dokumentationen.
