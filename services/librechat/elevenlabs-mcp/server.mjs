import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 3090);
const ELEVENLABS_API_KEY = (process.env.ELEVENLABS_API_KEY || "").trim();
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "https://chat.orfel.de").replace(/\/+$/, "");
const AUDIO_DIR = process.env.AUDIO_DIR || "/data/tts";
const TTL_HOURS = Number(process.env.TTL_HOURS || 24);
const TTL_MS = TTL_HOURS * 60 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 30 * 60 * 1000;

const DEFAULT_VOICE_NAME = "George";
const DEFAULT_MODEL_ID = "eleven_multilingual_v2";
const UUID_MP3_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.mp3$/i;
const CUSTOM_VOICE_ID_RE = /^[A-Za-z0-9_-]{10,64}$/;

const VOICES = [
  { name: "George", id: "JBFqnCBsd6RMkjVDRZzb", gender: "Männlich", style: "warm, ruhig, Erzähler (Standard)" },
  { name: "Aria", id: "9BWtsMINqrJLrRacOk9x", gender: "Weiblich", style: "ausdrucksstark, modern" },
  { name: "Roger", id: "CwhRBWXzGAHq8TQ4Fs17", gender: "Männlich", style: "entspannt, selbstbewusst" },
  { name: "Sarah", id: "EXAVITQu4vr4xnSDxMaL", gender: "Weiblich", style: "sanft, klar, professionell" },
  { name: "Charlie", id: "IKne3meq5aSn9XLyUdCD", gender: "Männlich", style: "locker, natürlich" },
  { name: "Daniel", id: "onwK4e9ZLuTAKqWW03F9", gender: "Männlich", style: "tief, seriös, Nachrichtensprecher" },
  { name: "Lily", id: "pFZP5JQG7iQjIQuC4Bku", gender: "Weiblich", style: "warm, erzählerisch" },
  { name: "Laura", id: "FGY2WhTYpPnrIDTdsKH5", gender: "Weiblich", style: "freundlich, lebhaft" },
  { name: "Liam", id: "TX3LPaxmHKxFdv7VOQHJ", gender: "Männlich", style: "jung, klar, artikuliert" },
  { name: "Alice", id: "Xb7hH8MSUJpSbSDYk0k2", gender: "Weiblich", style: "souverän, informativ" },
  { name: "Matilda", id: "XrExE9yKIg1WjnnlVkGX", gender: "Weiblich", style: "freundlich, angenehm" },
  { name: "Will", id: "bIHbv24MWmeRgasZH58o", gender: "Männlich", style: "freundlich, jung" },
  { name: "Jessica", id: "cgSgspJ2msm6clMCkdW9", gender: "Weiblich", style: "ausdrucksstark, locker" },
  { name: "Eric", id: "cjVigY5qzO86Huf0OWal", gender: "Männlich", style: "freundlich, vertrauenswürdig" },
  { name: "Chris", id: "iP95p4xoKVk53GoZ742B", gender: "Männlich", style: "lässig, alltäglich" },
  { name: "Brian", id: "nPczCjzI2devNBz1zQrb", gender: "Männlich", style: "tief, ruhig, Erzähler" },
  { name: "Bill", id: "pqHfZKP75CvOlQylNhV4", gender: "Männlich", style: "reif, dokumentarisch" },
  { name: "Callum", id: "N2lVS1w4EtoT3dr4eOWO", gender: "Männlich", style: "markant, intensiv" },
  { name: "River", id: "SAz9YHcvj6GT2YYXdXww", gender: "Neutral", style: "ruhig, modern" },
  { name: "Rachel", id: "21m00Tcm4TlvDq8ikWAM", gender: "Weiblich", style: "klassisch, ruhig" },
  { name: "Adam", id: "pNInz6obpgDQGcFmaJgB", gender: "Männlich", style: "tief, kräftig" },
];

const MODELS = [
  { id: "eleven_multilingual_v2", description: "Sehr natürlich, 29 Sprachen inkl. Deutsch (Standard)", maxChars: 10000 },
  { id: "eleven_v3", description: "Ausdrucksstark, 70+ Sprachen, emotionale Betonung", maxChars: 5000 },
  { id: "eleven_flash_v2_5", description: "Sehr schnell & günstig, 32 Sprachen", maxChars: 40000 },
  { id: "eleven_turbo_v2_5", description: "Schnell (Legacy-Alternative zu Flash v2.5)", maxChars: 40000 },
];

const ALLOWED_MODEL_IDS = [
  "eleven_multilingual_v2",
  "eleven_v3",
  "eleven_flash_v2_5",
  "eleven_turbo_v2_5",
];

fs.mkdirSync(AUDIO_DIR, { recursive: true });

function cleanupExpiredFiles() {
  const now = Date.now();
  let removed = 0;
  try {
    for (const entry of fs.readdirSync(AUDIO_DIR)) {
      const fullPath = path.join(AUDIO_DIR, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (stat.isFile() && now - stat.mtimeMs > TTL_MS) {
          fs.unlinkSync(fullPath);
          removed += 1;
        }
      } catch {
        // Ignore race conditions on individual files
      }
    }
    if (removed > 0) {
      console.log(`[cleanup] Removed ${removed} expired file(s) from ${AUDIO_DIR}`);
    }
  } catch (err) {
    console.error("[cleanup] Failed:", err?.message || err);
  }
}

cleanupExpiredFiles();
const cleanupTimer = setInterval(cleanupExpiredFiles, CLEANUP_INTERVAL_MS);
cleanupTimer.unref?.();

function resolveVoice(input) {
  const trimmed = (input || "").trim();
  if (!trimmed) {
    return VOICES[0];
  }
  const lower = trimmed.toLowerCase();
  const byName = VOICES.find((v) => v.name.toLowerCase() === lower);
  if (byName) return byName;

  const byId = VOICES.find((v) => v.id === trimmed);
  if (byId) return byId;

  if (CUSTOM_VOICE_ID_RE.test(trimmed)) {
    return { name: `Custom (${trimmed})`, id: trimmed, gender: "Unbekannt", style: "benutzerdefinierte Voice-ID" };
  }

  return null;
}

function sanitizeFilename(raw) {
  if (!raw || typeof raw !== "string") {
    return "elevenlabs-audio.mp3";
  }
  let cleaned = raw
    .trim()
    .replace(/[/\\]+/g, "-")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^\.+/, "")
    .replace(/^-+|-+$/g, "");

  if (!cleaned) {
    return "elevenlabs-audio.mp3";
  }

  if (cleaned.toLowerCase().endsWith(".mp3")) {
    cleaned = cleaned.slice(0, -4).replace(/\.+$/, "");
  }

  cleaned = cleaned.slice(0, 76).replace(/[-.]+$/, "");
  return cleaned ? `${cleaned}.mp3` : "elevenlabs-audio.mp3";
}

function roundV3Stability(value) {
  const allowed = [0.0, 0.5, 1.0];
  let best = allowed[0];
  for (const candidate of allowed) {
    if (Math.abs(candidate - value) < Math.abs(best - value)) {
      best = candidate;
    }
  }
  return best;
}

function extractElevenLabsError(status, rawText) {
  try {
    const parsed = JSON.parse(rawText);
    if (parsed?.detail?.message) return `ElevenLabs API Fehler (${status}): ${parsed.detail.message}`;
    if (typeof parsed?.detail === "string") return `ElevenLabs API Fehler (${status}): ${parsed.detail}`;
    if (parsed?.message) return `ElevenLabs API Fehler (${status}): ${parsed.message}`;
  } catch {
    // Non-JSON response body
  }
  const snippet = (rawText || "").trim().slice(0, 300);
  return snippet ? `ElevenLabs API Fehler (${status}): ${snippet}` : `ElevenLabs API Fehler (${status})`;
}

function createMcpServer() {
  const server = new McpServer({
    name: "librechat-elevenlabs-mcp",
    version: "1.0.0",
  });

  server.tool(
    "list_elevenlabs_voices",
    "Listet alle 21 live verifizierten ElevenLabs-Stimmen und 4 TTS-Modelle auf.",
    {},
    async () => {
      const voiceLines = VOICES.map(
        (v) => `- **${v.name}** (\`${v.id}\`) – ${v.gender}, ${v.style}`
      ).join("\n");

      const modelLines = MODELS.map(
        (m) => `- **\`${m.id}\`** – ${m.description} (max. ${m.maxChars.toLocaleString("de-DE")} Zeichen)`
      ).join("\n");

      const text = [
        "### Verifizierte ElevenLabs-Stimmen",
        voiceLines,
        "",
        "### Verifizierte TTS-Modelle",
        modelLines,
        "",
        "Hinweis: Es kann zusätzlich jede eigene ElevenLabs Voice-ID direkt im Parameter `voice` übergeben werden.",
      ].join("\n");

      return {
        content: [{ type: "text", text }],
      };
    }
  );

  server.tool(
    "text_to_speech",
    "Wandelt Text über ElevenLabs in eine MP3-Datei um und liefert direkte Download- und Abspiel-Links zurück.",
    {
      text: z.string().min(1).max(40000).describe("Der Text, der als MP3 eingesprochen werden soll."),
      voice: z
        .string()
        .optional()
        .describe(
          "Name einer verifizierten Stimme (z. B. George, Sarah, Aria, Daniel, Laura, Lily, Rachel, Adam) oder eine eigene ElevenLabs Voice-ID. Standard: George."
        ),
      model_id: z
        .enum(ALLOWED_MODEL_IDS)
        .optional()
        .describe("ElevenLabs TTS-Modell. Standard: eleven_multilingual_v2."),
      filename: z
        .string()
        .optional()
        .describe("Optionaler gewünschter Dateiname für den MP3-Download (z. B. 'willkommen.mp3')."),
      stability: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Stimmstabilität 0.0–1.0 (bei eleven_v3 nur 0.0, 0.5 oder 1.0)."),
      similarity_boost: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Ähnlichkeit zur Originalstimme 0.0–1.0 (nur bei v2/v2.5)."),
      speed: z
        .number()
        .min(0.7)
        .max(1.2)
        .optional()
        .describe("Sprechgeschwindigkeit 0.7–1.2 (Standard: 1.0)."),
    },
    async ({ text, voice, model_id, filename, stability, similarity_boost, speed }) => {
      if (!ELEVENLABS_API_KEY) {
        return {
          isError: true,
          content: [{ type: "text", text: "Fehler: ELEVENLABS_API_KEY ist auf dem Server nicht konfiguriert." }],
        };
      }

      const resolvedVoice = resolveVoice(voice);
      if (!resolvedVoice) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Ungültige Stimme "${voice}". Bitte nutze einen Namen aus list_elevenlabs_voices oder eine gültige ElevenLabs Voice-ID (10–64 alphanumerische Zeichen).`,
            },
          ],
        };
      }

      const selectedModel = model_id || DEFAULT_MODEL_ID;
      const modelInfo = MODELS.find((m) => m.id === selectedModel);
      if (modelInfo && text.length > modelInfo.maxChars) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Der Text hat ${text.length.toLocaleString("de-DE")} Zeichen und überschreitet das Limit von ${modelInfo.maxChars.toLocaleString("de-DE")} Zeichen für ${selectedModel}.`,
            },
          ],
        };
      }

      const payload = {
        text,
        model_id: selectedModel,
      };

      if (selectedModel === "eleven_v3") {
        if (stability !== undefined) {
          payload.voice_settings = {
            stability: roundV3Stability(stability),
          };
        }
      } else {
        const settings = {
          stability: stability !== undefined ? stability : 0.5,
          similarity_boost: similarity_boost !== undefined ? similarity_boost : 0.75,
        };
        if (speed !== undefined) {
          settings.speed = speed;
        }
        payload.voice_settings = settings;
      }

      let resp;
      try {
        resp = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(resolvedVoice.id)}?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: {
              "xi-api-key": ELEVENLABS_API_KEY,
              "Content-Type": "application/json",
              Accept: "audio/mpeg",
            },
            body: JSON.stringify(payload),
          }
        );
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Verbindungsfehler zur ElevenLabs API: ${err?.message || err}`,
            },
          ],
        };
      }

      if (!resp.ok) {
        const errBody = await resp.text().catch(() => "");
        return {
          isError: true,
          content: [{ type: "text", text: extractElevenLabsError(resp.status, errBody) }],
        };
      }

      const audioBuffer = Buffer.from(await resp.arrayBuffer());
      const safeFilename = sanitizeFilename(filename);
      const id = crypto.randomUUID();
      const mp3Path = path.join(AUDIO_DIR, `${id}.mp3`);
      const metaPath = path.join(AUDIO_DIR, `${id}.json`);

      fs.writeFileSync(mp3Path, audioBuffer);
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          {
            filename: safeFilename,
            voice: resolvedVoice.name,
            voice_id: resolvedVoice.id,
            model_id: selectedModel,
            bytes: audioBuffer.length,
            createdAt: new Date().toISOString(),
          },
          null,
          2
        )
      );

      const downloadUrl = `${PUBLIC_BASE_URL}/tts/${id}.mp3`;
      const inlineUrl = `${PUBLIC_BASE_URL}/tts/${id}.mp3?inline=1`;
      const sizeKb = (audioBuffer.length / 1024).toFixed(1);

      const markdown = [
        `✅ MP3 erfolgreich erstellt!`,
        ``,
        `- **Download:** [${safeFilename} herunterladen](${downloadUrl})`,
        `- **Vorschau:** [Im Browser anhören](${inlineUrl})`,
        `- **Stimme:** ${resolvedVoice.name} (\`${resolvedVoice.id}\`)`,
        `- **Modell:** \`${selectedModel}\``,
        `- **Dateigröße:** ${sizeKb} KB`,
        `- **Gültigkeit:** ${TTL_HOURS} Stunden (danach automatische Löschung)`,
      ].join("\n");

      return {
        content: [{ type: "text", text: markdown }],
      };
    }
  );

  return server;
}

const app = express();
app.use(express.json({ limit: "2mb" }));

app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    defaultVoice: DEFAULT_VOICE_NAME,
    defaultModel: DEFAULT_MODEL_ID,
    ttlHours: TTL_HOURS,
    apiKeyConfigured: Boolean(ELEVENLABS_API_KEY),
  });
});

app.get("/tts/:file", (req, res) => {
  const file = req.params.file || "";
  if (!UUID_MP3_RE.test(file)) {
    res.status(404).json({ error: "Audio file not found" });
    return;
  }

  const mp3Path = path.join(AUDIO_DIR, file);
  const resolvedPath = path.resolve(mp3Path);
  const resolvedBase = path.resolve(AUDIO_DIR);
  if (!resolvedPath.startsWith(resolvedBase + path.sep)) {
    res.status(404).json({ error: "Audio file not found" });
    return;
  }

  if (!fs.existsSync(resolvedPath)) {
    res.status(404).json({ error: "Audio file not found or expired" });
    return;
  }

  let downloadName = "elevenlabs-audio.mp3";
  const metaPath = resolvedPath.replace(/\.mp3$/i, ".json");
  try {
    if (fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
      if (meta?.filename) {
        downloadName = sanitizeFilename(meta.filename);
      }
    }
  } catch {
    // Fallback to default filename
  }

  const isInline = req.query.inline === "1";
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "private, max-age=3600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader(
    "Content-Disposition",
    `${isInline ? "inline" : "attachment"}; filename="${downloadName}"`
  );

  const stream = fs.createReadStream(resolvedPath);
  stream.on("error", () => {
    if (!res.headersSent) {
      res.status(500).json({ error: "Failed to read audio file" });
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
});

app.post("/mcp", async (req, res) => {
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  res.on("close", () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] Request error:", err?.message || err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

const methodNotAllowedHandler = (_req, res) => {
  res.status(405).json({
    jsonrpc: "2.0",
    error: { code: -32000, message: "Method not allowed." },
    id: null,
  });
};

app.get("/mcp", methodNotAllowedHandler);
app.delete("/mcp", methodNotAllowedHandler);

app.listen(PORT, "0.0.0.0", () => {
  console.log(
    `[librechat-elevenlabs-mcp] listening on :${PORT} (public=${PUBLIC_BASE_URL}, ttl=${TTL_HOURS}h, keyConfigured=${Boolean(ELEVENLABS_API_KEY)})`
  );
});
