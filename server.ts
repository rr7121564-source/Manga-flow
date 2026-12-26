import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

let serverKeyCursor = 0;
const serverKeyCooldownUntil = new Map<string, number>();

function collectCandidateApiKeys(apiKey?: string, apiKeys?: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const pushKey = (raw: unknown) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  if (Array.isArray(apiKeys)) {
    for (const k of apiKeys) pushKey(k);
  }
  pushKey(apiKey);
  pushKey(process.env.GEMINI_API_KEY);
  return out;
}

function getOrderedServerKeys(keys: string[]): string[] {
  if (keys.length <= 1) return keys;
  const now = Date.now();
  const start = serverKeyCursor % keys.length;
  serverKeyCursor = (serverKeyCursor + 1) % keys.length;

  const rotated: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    rotated.push(keys[(start + i) % keys.length]);
  }
  const healthy = rotated.filter((k) => (serverKeyCooldownUntil.get(k) || 0) <= now);
  const cooling = rotated.filter((k) => (serverKeyCooldownUntil.get(k) || 0) > now);
  return [...healthy, ...cooling];
}

function createAiClientForKey(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isInvalidApiKeyError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  if (status === 401) return true;
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('invalid api key') ||
    msg.includes('no_api_key') ||
    (status === 403 && msg.includes('api key'))
  );
}

function isRateLimitOrQuotaError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  return (
    status === 429 ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('limit exceeded')
  );
}

function isHighDemandOrModelFallbackError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  return (
    status === 503 ||
    status === 504 ||
    status === 500 ||
    status === 404 ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('service unavailable') ||
    msg.includes('capacity') ||
    msg.includes('try again later') ||
    msg.includes('temporarily') ||
    msg.includes('not found') ||
    msg.includes('model is currently') ||
    msg.includes('deadline exceeded') ||
    msg.includes('timeout')
  );
}

function getCandidateModels(requestedModel?: string): string[] {
  const list = [requestedModel || PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL]
    .map((m) => String(m || '').trim())
    .filter(Boolean);
  return Array.from(new Set(list));
}

async function runWithKeyAndModelFallback({
  apiKey,
  apiKeys,
  requestedModel,
  contents,
  config,
}: {
  apiKey?: string;
  apiKeys?: unknown;
  requestedModel?: string;
  contents: any;
  config?: any;
}): Promise<{ response: any; modelUsed: string; keyIndexUsed: number; totalKeys: number }> {
  const rawKeys = collectCandidateApiKeys(apiKey, apiKeys);
  if (rawKeys.length === 0) {
    throw new Error('NO_API_KEY');
  }

  const orderedKeys = getOrderedServerKeys(rawKeys);
  const models = getCandidateModels(requestedModel);
  let lastError: any = null;

  for (let ki = 0; ki < orderedKeys.length; ki++) {
    const activeKey = orderedKeys[ki];
    const hasMoreKeys = ki < orderedKeys.length - 1;
    const originalIdx = rawKeys.indexOf(activeKey);
    const ai = createAiClientForKey(activeKey);

    for (let mi = 0; mi < models.length; mi++) {
      const model = models[mi];
      try {
        const response = await ai.models.generateContent({
          model,
          contents,
          ...(config ? { config } : {}),
        });
        serverKeyCooldownUntil.delete(activeKey);
        return { response, modelUsed: model, keyIndexUsed: originalIdx, totalKeys: rawKeys.length };
      } catch (err: any) {
        lastError = err;

        if (isInvalidApiKeyError(err)) {
          serverKeyCooldownUntil.set(activeKey, Date.now() + 5 * 60_000);
          console.warn(`Key #${originalIdx + 1} invalid, rotating to next key...`);
          break;
        }

        if (isRateLimitOrQuotaError(err)) {
          serverKeyCooldownUntil.set(activeKey, Date.now() + 60_000);
          if (hasMoreKeys) {
            console.warn(`Key #${originalIdx + 1} hit rate/quota limit on "${model}", rotating to next key...`);
            break;
          }
          console.warn(`Key #${originalIdx + 1} hit rate/quota limit on "${model}", trying fallback model...`);
          continue;
        }

        const msg = String(err?.message || err || '').toLowerCase();
        if (config && (msg.includes('schema') || msg.includes('safety') || msg.includes('invalid_argument') || msg.includes('400'))) {
          try {
            const { responseSchema: _ignoredSchema, safetySettings: _ignoredSafety, ...restConfig } = config;
            const response = await ai.models.generateContent({
              model,
              contents,
              ...(Object.keys(restConfig).length > 0 ? { config: restConfig } : {}),
            });
            serverKeyCooldownUntil.delete(activeKey);
            return { response, modelUsed: model, keyIndexUsed: originalIdx, totalKeys: rawKeys.length };
          } catch (retryErr: any) {
            lastError = retryErr;
            if (isInvalidApiKeyError(retryErr)) {
              serverKeyCooldownUntil.set(activeKey, Date.now() + 5 * 60_000);
              break;
            }
            if (isRateLimitOrQuotaError(retryErr) && hasMoreKeys) {
              serverKeyCooldownUntil.set(activeKey, Date.now() + 60_000);
              break;
            }
          }
        }

        if (isHighDemandOrModelFallbackError(lastError) && mi < models.length - 1) {
          console.warn(`Model "${model}" unavailable/high-demand on Key #${originalIdx + 1}, falling back to "${models[mi + 1]}"...`);
          continue;
        }

        console.warn(`Model "${model}" failed on Key #${originalIdx + 1}:`, lastError?.message || lastError);
        if (mi < models.length - 1) continue;
        serverKeyCooldownUntil.set(activeKey, Date.now() + 20_000);
      }
    }
  }

  throw lastError || new Error('All Gemini API keys and fallback models failed');
}

function getHttpErrorStatus(error: any): number {
  if (error?.message === 'NO_API_KEY' || isInvalidApiKeyError(error)) return 401;
  if (isRateLimitOrQuotaError(error)) return 429;
  if (isHighDemandOrModelFallbackError(error)) return 503;
  return 500;
}

async function startServer() {
  const app = express();

  // Increase payload limit for base64 manga/webtoon page slices and OCR batches
  app.use(express.json({ limit: '50mb' }));

  // 1. Detect Speech Bubbles (Single Page or Slice)
  app.post('/api/gemini/detect-bubbles', async (req, res) => {
    try {
      const {
        imageBase64,
        mimeType = 'image/jpeg',
        prompt,
        model = PRIMARY_MODEL,
        includeOriginalText = false,
        apiKey,
        apiKeys,
      } = req.body || {};

      if (!imageBase64 || !prompt) {
        res.status(400).json({ error: 'Missing imageBase64 or prompt' });
        return;
      }

      const properties: Record<string, any> = {
        x: { type: Type.NUMBER, description: 'Center X percentage (0-100)' },
        y: { type: Type.NUMBER, description: 'Center Y percentage (0-100)' },
        width: { type: Type.NUMBER, description: 'Bubble width percentage (1-100)' },
        height: { type: Type.NUMBER, description: 'Bubble height percentage (1-100)' },
      };

      if (includeOriginalText) {
        properties.originalText = {
          type: Type.STRING,
          description: 'Original text in bubble',
        };
      }

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              {
                inlineData: {
                  mimeType,
                  data: imageBase64,
                },
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties,
              required: ['x', 'y', 'width', 'height'],
            },
          },
        },
      });

      res.json({ text: response.text || '[]', modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/detect-bubbles:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to detect bubbles' });
    }
  });

  // 2. OCR Chapter Batch
  app.post('/api/gemini/ocr-batch', async (req, res) => {
    try {
      const {
        promptText,
        imageParts = [],
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
      } = req.body || {};

      if (!promptText || !Array.isArray(imageParts) || imageParts.length === 0) {
        res.status(400).json({ error: 'Missing promptText or imageParts' });
        return;
      }

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }, ...imageParts],
          },
        ],
      });

      res.json({ text: response.text || '', modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/ocr-batch:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to process OCR batch' });
    }
  });

  // 3. Translate Dialogue Text
  app.post('/api/gemini/translate-text', async (req, res) => {
    try {
      const {
        prompt,
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
      } = req.body || {};

      if (!prompt) {
        res.status(400).json({ error: 'Missing prompt' });
        return;
      }

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [{ text: prompt }],
          },
        ],
      });

      res.json({ text: response.text || '', modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/translate-text:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to translate text' });
    }
  });

  // 4. Scan & Clean Chapter Dialogue Script (Purge SFX, Moans, and Non-Story Noise)
  app.post('/api/gemini/clean-script', async (req, res) => {
    try {
      const {
        scriptLines = [],
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
        chapterName = '',
      } = req.body || {};

      if (!Array.isArray(scriptLines) || scriptLines.length === 0) {
        res.json({ cleanedLines: [], removedCount: 0 });
        return;
      }

      const NOISE_ONLY_TOKEN_RE = /^(?:no\s+dialogues?|n\/a|none|sfx|thump|boom|bang|clash|whoosh|thud|creak|slam|rustle|footsteps|step|drop|h+u+f+|h+a+h*|a+h+|a+h+n+|h+n+g+h+|h+r+g+h+|n+g+h+|g+a+h+|m+p+h+|m+m+p*h*|e+k+|u+g+h+|o+h+|o+h+h+|k+y+a{2,}|k+h+|f+u+|h+e+h+|h+e+h+e+|h+u+h+u+|h+e+u+h+|h+u+h|s+i+g+h+|p+a+n+t+|g+a+s+p+|a+r+g+h+|u+w+a+h+)$/i;
      const META_NOTE_RE = /^\(\s*(?:continues?\s+on\s+next\s+page|agle\s+page\s+par\s+j[ae]a?ri|to\s+be\s+continued|tbc|tl\s*note[^)]*)\s*\)$/i;
      const SFX_TAG_RE = /^\[?\s*sfx\s*[:\-].*\]?$/i;

      const isDeterministicNoiseLine = (line: any): boolean => {
        const text = String(line?.text || '').trim();
        const lText = String(line?.lText || '').trim();
        const candidates = [text, lText].filter(Boolean);
        if (candidates.length === 0) return true;

        const isSingleNoise = (raw: string): boolean => {
          const s = raw.trim();
          if (!s) return true;
          if (SFX_TAG_RE.test(s) || META_NOTE_RE.test(s)) return true;
          // Pure punctuation / symbols only (?, !, ?!, !!, ..., —)
          if (!/[a-zA-Z0-9\u0900-\u097F]/.test(s)) return true;
          // Strip surrounding quotes/brackets/punctuation for token check
          const stripped = s.replace(/^[\s"'`“”‘’()[\]{}*~….,!?;:—–-]+|[\s"'`“”‘’()[\]{}*~….,!?;:—–-]+$/g, '');
          if (!stripped) return true;
          if (/^no\s+dialogues?$/i.test(stripped)) return true;
          // Keep "HUH?!" / "OH GOD" when expressive punctuation or extra words exist
          if (/^huh$/i.test(stripped) && /\?/.test(s)) return false;
          // Split repeated breath/moan words (e.g. "HAA HAA", "HUFF HUFF", "AH AH")
          const tokens = stripped.split(/\s+/).filter(Boolean);
          if (tokens.length >= 1 && tokens.length <= 4 && tokens.every((tok) => NOISE_ONLY_TOKEN_RE.test(tok.replace(/[.!?,~…'"*()-]/g, '')))) {
            return true;
          }
          return false;
        };

        // Drop if text is noise (and lText is either absent or also noise)
        if (isSingleNoise(text) && (!lText || isSingleNoise(lText))) {
          return true;
        }
        // Drop if explicit [SFX: ...] tag exists in either field
        if (SFX_TAG_RE.test(text) || SFX_TAG_RE.test(lText)) {
          return true;
        }
        // Drop if exact placeholder "NO DIALOGUE" or "(continues on next page)" in either field
        if (/^no\s+dialogues?$/i.test(text) || /^no\s+dialogues?$/i.test(lText)) {
          return true;
        }
        if (META_NOTE_RE.test(text) || META_NOTE_RE.test(lText)) {
          return true;
        }
        return false;
      };

      const preFilteredLines = scriptLines.filter((l: any) => !isDeterministicNoiseLine(l));
      if (preFilteredLines.length === 0) {
        res.json({ cleanedLines: [], removedCount: scriptLines.length, originalCount: scriptLines.length });
        return;
      }

      const promptText = `You are an elite Manga and Webtoon dialogue editor and localization purifier.
Analyze the following dialogue script for ${chapterName ? `chapter "${chapterName}"` : 'this entire chapter'}.

PURPOSE:
Purge all non-story noise, sound effects (SFX), moans, groans, breath vocalizations, laughter-only fillers, empty placeholders, meta notes, pure punctuation, and watermarks, keeping ONLY the essential character dialogues, thoughts, and story narration needed for the plot.

STRICT REMOVAL RULES (REMOVE THESE):
1. ALL Sound Effects (SFX): e.g. *boom*, *clash*, *whoosh*, *bang*, *thud*, "[SFX: DHADD]", THUMP, *gasp*, *pant*, *sigh*, *chuckle*, *footsteps*, *creak*, *slam*, *rustle*, *snicker*, *shiver*, *rumble*, etc.
2. ALL Moans, Groans, Laughs & Breath Fillers (standalone or repeated): e.g. "AH", "AHH", "HAA", "HAA HAA", "HUFF", "HNGH", "HNNGHH", "HRGH", "GAH", "MMPH", "EEEK", "OH", "UGH", "HEH", "HEHE", "HUHU", "HEUH", "HUH" (without meaningful dialogue). (Keep words like "OH" / "HEHE" ONLY when attached to a real sentence like "OH GOD" or "HEHE THAT'S NOT THE REAL REASON IS IT?").
3. ALL Placeholders, Meta Notes, Watermarks & Scanlator Credits: e.g. "NO DIALOGUE", "(continues on next page)", "(agle page par jari)", "Translated by...", "Discord...", "Read on...", "TL Note:", "Edited by:".
4. Pure punctuation or empty strings: e.g. "?", "!", "?!", "!!", "...".

STRICT RETENTION RULES (KEEP THESE):
1. Character conversations and spoken dialogues (including adult/NSFW dialogue — do NOT censor or refuse!).
2. Narrative exposition and story boxes.
3. Character thoughts and internal monologues.
4. Keep the exact text and lText untouched (do not rewrite, summarize, rephrase, or change words).
5. Maintain original chronological order.

INPUT SCRIPT LINES:
${JSON.stringify(preFilteredLines.map((l: any, idx: number) => ({
  id: idx + 1,
  text: String(l.text || '').trim(),
  ...(l.lText ? { lText: String(l.lText).trim() } : {})
})))}

OUTPUT FORMAT:
Return a valid JSON array of objects for ONLY the retained story lines in chronological order:
[
  { "id": 1, "text": "...", "lText": "..." }
]
Do NOT include markdown backticks or extra text outside JSON.`;

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.INTEGER, description: 'Original line id' },
                text: { type: Type.STRING, description: 'Kept dialogue text' },
                lText: { type: Type.STRING, description: 'Optional kept literal/source text' },
              },
              required: ['text'],
            },
          },
          safetySettings: [
            { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
          ],
        },
      });

      const rawJson = (response.text || '[]').trim();
      let parsed: any[] = [];
      try {
        parsed = JSON.parse(rawJson);
      } catch (err) {
        console.warn('Failed to parse AI clean-script JSON response:', err);
      }

      if (!Array.isArray(parsed) || parsed.length === 0) {
        // Return deterministically pre-filtered lines instead of uncleaned raw noise
        const fallbackCleaned = preFilteredLines.map((item: any, index: number) => ({
          index: (index + 1).toString(),
          text: String(item.text || '').trim(),
          ...(item.lText ? { lText: String(item.lText).trim() } : {}),
        }));
        const fallbackRemoved = Math.max(0, scriptLines.length - fallbackCleaned.length);
        res.json({ cleanedLines: fallbackCleaned, removedCount: fallbackRemoved, originalCount: scriptLines.length, modelUsed, keyIndexUsed, totalKeys });
        return;
      }

      const cleanedLines = parsed
        .filter((item) => !isDeterministicNoiseLine(item))
        .map((item, index) => ({
          index: (index + 1).toString(),
          text: String(item.text || '').trim(),
          ...(item.lText ? { lText: String(item.lText).trim() } : {}),
        }))
        .filter((l) => Boolean(l.text));

      const removedCount = Math.max(0, scriptLines.length - cleanedLines.length);

      res.json({
        cleanedLines,
        removedCount,
        originalCount: scriptLines.length,
        modelUsed,
        keyIndexUsed,
        totalKeys,
      });
    } catch (error: any) {
      console.error('Error in /api/gemini/clean-script:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to scan and clean script' });
    }
  });

  // 5. Match PP-OCR Detected Dialogues against Chapter Script (for Auto-Mark filtering & script-position numbering)
  app.post('/api/gemini/match-ocr-script', async (req, res) => {
    try {
      const {
        ocrDialogues = [],
        scriptLines = [],
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
        isSinglePage = false,
        pageOrderHint = 0.5,
      } = req.body || {};

      if (!Array.isArray(ocrDialogues) || ocrDialogues.length === 0 || !Array.isArray(scriptLines) || scriptLines.length === 0) {
        res.json({ matches: [] });
        return;
      }

      const orderGuidance = isSinglePage
        ? `Note: The OCR dialogues come from ONE page located around ${Math.round((Number(pageOrderHint) || 0.5) * 100)}% through the chapter, so their matched "scriptPos" values should mostly lie near that region and follow reading order.`
        : `Note: The OCR dialogues cover the full chapter in reading order, so matched "scriptPos" values should progress mostly chronologically (e.g. 1, 2, 3...) across the chapter.`;

      const promptText = `You are an expert Manga/Manhwa Script & OCR Alignment AI.

GOAL:
Match each OCR-detected comic bubble text ("ocrDialogues") to its EXACT corresponding dialogue line ("scriptPos" = "pos") in the chapter's script ("scriptLines").

IMPORTANT MATCHING RULES:
1. Match STRICTLY against the English "L" dialogue ("en") in "scriptLines" (never match against translated TL/Hinglish text).
2. TOLERATE OCR ERRORS: Raw OCR often has typos, uppercase/lowercase differences, missing/broken spaces ("WHATARE YOU" vs "What are you"), character confusions (0/O, 1/I/l, rn/m, cl/d, 5/S, 8/B), garbled or missing punctuation, line-break hyphens, or slightly clipped words. If an OCR line clearly represents the SAME dialogue despite OCR mistakes, MATCH IT!
3. EXACT MEANING & ACCURACY FIRST — NEVER GUESS OR SWAP: Do NOT assign a dialogue from a different sentence or shift indices by ±1 just to fill slots. Verify that the core words/meaning of the OCR text genuinely match the chosen "en" line! If an OCR item is a tiny floating note, stray above-bubble label, unscripted SFX, watermark, scanlator credit, page number, signboard, or gibberish, OMIT it. It is far better to omit an uncertain line than to paste the wrong dialogue into a bubble!
4. ONE-TO-ONE BEST MATCH: Each "ocrId" can match at most ONE "scriptPos", and each "scriptPos" can match at most ONE "ocrId" (never force false matches if an OCR bubble is unmatched or if a script line was missed by OCR).
5. STRICT CHRONOLOGICAL TIE-BREAKER: If short common lines like "What?", "Wait!", "Yeah.", "Huh?", "AH", "HAA" appear multiple times in "scriptLines", use ONLY the immediately surrounding high-confidence matched anchors (strictly monotonic order!) to pick the exact "scriptPos". If no anchor disambiguates a short ambiguous word, OMIT it!
${orderGuidance}

OCR DIALOGUES (ordered by reading position):
${JSON.stringify(ocrDialogues)}

CHAPTER SCRIPT LINES (1-based "pos"):
${JSON.stringify(scriptLines)}

OUTPUT FORMAT:
Return ONLY a JSON array of matched objects: [{"ocrId": number, "scriptPos": number}]
Omit all unmatched or uncertain OCR items. No markdown, no explanation.`;

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ocrId: { type: Type.INTEGER, description: '0-based index from ocrDialogues' },
                scriptPos: { type: Type.INTEGER, description: '1-based pos from scriptLines' },
              },
              required: ['ocrId', 'scriptPos'],
            },
          },
          safetySettings: [
            { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
          ],
        },
      });

      let rawText = '';
      try {
        rawText = (response.text || '[]').trim();
      } catch {
        rawText = '[]';
      }
      const cleanedJson = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      let parsed: any[] = [];
      try {
        parsed = JSON.parse(cleanedJson || '[]');
      } catch {
        const arrMatch = cleanedJson.match(/\[[\s\S]*\]/);
        if (arrMatch) {
          try {
            parsed = JSON.parse(arrMatch[0]);
          } catch (err) {
            console.warn('Failed to parse AI match-ocr-script JSON:', err);
          }
        }
      }

      const validMatches = Array.isArray(parsed)
        ? parsed
            .filter(
              (m) =>
                m &&
                typeof m.ocrId === 'number' &&
                typeof m.scriptPos === 'number' &&
                Number.isInteger(m.ocrId) &&
                Number.isInteger(m.scriptPos) &&
                m.scriptPos >= 1
            )
            .map((m) => ({ ocrId: m.ocrId, scriptPos: m.scriptPos }))
        : [];

      res.json({ matches: validMatches, modelRequested: model, modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/match-ocr-script:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to match OCR dialogues with script' });
    }
  });

  // 5b. Split mistakenly merged script translations across 2+ separately marked connected bubbles
  app.post('/api/gemini/split-merged-dialogues', async (req, res) => {
    try {
      const {
        groups = [],
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
      } = req.body || {};

      if (!Array.isArray(groups) || groups.length === 0) {
        res.json({ results: [] });
        return;
      }

      const sanitizedGroups = groups
        .slice(0, 20)
        .filter(
          (g: any) =>
            g &&
            typeof g.scriptPos === 'number' &&
            Number.isInteger(g.scriptPos) &&
            g.scriptPos >= 1 &&
            typeof g.en === 'string' &&
            g.en.trim().length > 0 &&
            typeof g.tl === 'string' &&
            g.tl.trim().length > 0 &&
            Array.isArray(g.bubbles) &&
            g.bubbles.length >= 2
        )
        .map((g: any) => ({
          scriptPos: g.scriptPos,
          en: String(g.en).trim().slice(0, 1200),
          tl: String(g.tl).trim().slice(0, 1200),
          bubbles: g.bubbles
            .slice(0, 6)
            .filter((b: any) => b && typeof b.ocrId === 'number' && Number.isInteger(b.ocrId) && typeof b.text === 'string' && b.text.trim().length > 0)
            .map((b: any) => ({
              ocrId: b.ocrId,
              text: String(b.text).trim().slice(0, 500),
            })),
        }))
        .filter((g: any) => g.bubbles.length >= 2);

      if (sanitizedGroups.length === 0) {
        res.json({ results: [] });
        return;
      }

      const promptText = `You are an expert Manga/Manhwa Scanlation Script Un-Merger.

PROBLEM:
Two or more connected speech bubbles contain SEPARATE dialogues ("bubbles"), but the translation script mistakenly MERGED them into ONE single line ("en" = original English, "tl" = translated dialogue).

TASK:
For each group in "groups":
1. Align every bubble's OCR "text" to its exact corresponding portion of "en" (OCR may contain minor typos or broken spaces).
2. Split "tl" (the translated dialogue) into exact, clean, non-overlapping natural segments — ONE "translatedText" for EACH bubble's "ocrId".
3. CRITICAL RULES:
   - Keep the EXACT wording, tone, and language of "tl" (do NOT invent a new translation when "tl" already contains the translation for that part).
   - Never duplicate a sentence or phrase across two bubbles.
   - Do NOT drop any words from "tl" — every part of "tl" should belong to its matching bubble.
   - Preserve natural punctuation ("...", "?", "!", etc.) on each split segment.
   - Output must include every "ocrId" from that group.

INPUT GROUPS:
${JSON.stringify(sanitizedGroups)}

OUTPUT FORMAT:
Return ONLY a JSON array:
[
  {
    "scriptPos": number,
    "splits": [
      { "ocrId": number, "translatedText": string }
    ]
  }
]
No markdown, no explanation.`;

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                scriptPos: { type: Type.INTEGER },
                splits: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      ocrId: { type: Type.INTEGER },
                      translatedText: { type: Type.STRING },
                    },
                    required: ['ocrId', 'translatedText'],
                  },
                },
              },
              required: ['scriptPos', 'splits'],
            },
          },
          safetySettings: [
            { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
            { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
          ],
        },
      });

      let rawText = '';
      try {
        rawText = (response.text || '[]').trim();
      } catch {
        rawText = '[]';
      }
      const cleanedJson = rawText
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();

      let parsed: any[] = [];
      try {
        parsed = JSON.parse(cleanedJson || '[]');
      } catch {
        const arrMatch = cleanedJson.match(/\[[\s\S]*\]/);
        if (arrMatch) {
          try {
            parsed = JSON.parse(arrMatch[0]);
          } catch (err) {
            console.warn('Failed to parse AI split-merged-dialogues JSON:', err);
          }
        }
      }

      const validResults = Array.isArray(parsed)
        ? parsed
            .filter((item) => item && typeof item.scriptPos === 'number' && Number.isInteger(item.scriptPos) && Array.isArray(item.splits))
            .map((item) => ({
              scriptPos: item.scriptPos,
              splits: item.splits
                .filter((s: any) => s && typeof s.ocrId === 'number' && Number.isInteger(s.ocrId) && typeof s.translatedText === 'string' && s.translatedText.trim().length > 0)
                .map((s: any) => ({
                  ocrId: s.ocrId,
                  translatedText: s.translatedText.trim(),
                })),
            }))
            .filter((item) => item.splits.length >= 2)
        : [];

      res.json({ results: validResults, modelRequested: model, modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/split-merged-dialogues:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to split merged dialogues' });
    }
  });

  // 6. Smart Translation Typeset Dialogue Matcher (with key rotation & model fallback)
  app.post('/api/gemini/match-dialogues', async (req, res) => {
    try {
      const {
        ocrItems = [],
        scriptLines = [],
        model = PRIMARY_MODEL,
        apiKey,
        apiKeys,
      } = req.body || {};

      if (!Array.isArray(ocrItems) || ocrItems.length === 0 || !Array.isArray(scriptLines) || scriptLines.length === 0) {
        res.json({ text: '[]' });
        return;
      }

      const prompt = `You are an elite Manga Scanlation AI Dialogue Matcher and Alignment Engine.
Match OCR-detected dialogue bubbles from comic pages to the user's translation script.

INSTRUCTIONS:
1. SCRIPT UNMERGING: If 2 or more OCR bubbles belong to 1 merged line in script, cleanly unmerge/split translation.
2. FUZZY MATCHING: Match OCR text with script using semantics and meaning.

INPUT OCR ITEMS:
${JSON.stringify(ocrItems.map((item: any) => ({
  id: item.id,
  pageName: item.pageName,
  ocrText: item.text,
  y: item.y,
})))}

INPUT SCRIPT LINES:
${JSON.stringify(scriptLines.map((line: any, idx: number) => ({
  index: idx,
  text: line.text,
  lText: line.lText,
})))}

Return ONLY a valid JSON array of objects:
[
  {
    "id": "<id of matching ocrItem>",
    "translatedText": "<exact translation for this bubble>",
    "scriptIndex": <script index>,
    "confidence": 1.0
  }
]`;

      const { response, modelUsed, keyIndexUsed, totalKeys } = await runWithKeyAndModelFallback({
        apiKey,
        apiKeys,
        requestedModel: model,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { responseMimeType: 'application/json' },
      });

      res.json({ text: response.text || '[]', modelUsed, keyIndexUsed, totalKeys });
    } catch (error: any) {
      console.error('Error in /api/gemini/match-dialogues:', error?.message || error);
      res.status(getHttpErrorStatus(error)).json({ error: error?.message || 'Failed to match dialogues' });
    }
  });

  // Ensure ONNX model files always carry application/octet-stream before Vite static middleware
  app.use('/models', (req, res, next) => {
    if (req.path.endsWith('.onnx')) {
      res.setHeader('Content-Type', 'application/octet-stream');
    }
    next();
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
