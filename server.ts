import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, HarmBlockThreshold, HarmCategory, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

function createAiClient(customApiKey?: string): GoogleGenAI {
  const apiKey = (customApiKey && customApiKey.trim()) || process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('NO_API_KEY');
  }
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
    msg.includes('no_api_key')
  );
}

async function generateWithModelFallback(
  ai: GoogleGenAI,
  _requestedModel: string,
  contents: any,
  config?: any
) {
  const candidates = [
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-3.1-flash-lite-preview',
  ];

  let lastError: any = null;
  for (const model of candidates) {
    try {
      return await ai.models.generateContent({
        model,
        contents,
        ...(config ? { config } : {}),
      });
    } catch (err: any) {
      lastError = err;
      if (isInvalidApiKeyError(err)) {
        throw err;
      }
      const msg = String(err?.message || err || '').toLowerCase();
      if (config && (msg.includes('schema') || msg.includes('safety') || msg.includes('invalid_argument') || msg.includes('400'))) {
        try {
          const { responseSchema: _ignoredSchema, safetySettings: _ignoredSafety, ...restConfig } = config;
          return await ai.models.generateContent({
            model,
            contents,
            ...(Object.keys(restConfig).length > 0 ? { config: restConfig } : {}),
          });
        } catch (retryErr: any) {
          lastError = retryErr;
          if (isInvalidApiKeyError(retryErr)) {
            throw retryErr;
          }
        }
      }
      console.warn(`Model "${model}" failed, trying next fallback:`, err?.message || err);
    }
  }
  throw lastError;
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
        model = 'gemini-3.5-flash-lite',
        includeOriginalText = false,
        apiKey,
      } = req.body || {};

      if (!imageBase64 || !prompt) {
        res.status(400).json({ error: 'Missing imageBase64 or prompt' });
        return;
      }

      const ai = createAiClient(apiKey);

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

      const response = await generateWithModelFallback(
        ai,
        model,
        [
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
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties,
              required: ['x', 'y', 'width', 'height'],
            },
          },
        }
      );

      res.json({ text: response.text || '[]' });
    } catch (error: any) {
      console.error('Error in /api/gemini/detect-bubbles:', error);
      const status = error?.message === 'NO_API_KEY' ? 401 : 500;
      res.status(status).json({ error: error?.message || 'Failed to detect bubbles' });
    }
  });

  // 2. OCR Chapter Batch
  app.post('/api/gemini/ocr-batch', async (req, res) => {
    try {
      const {
        promptText,
        imageParts = [],
        model = 'gemini-3.5-flash-lite',
        apiKey,
      } = req.body || {};

      if (!promptText || !Array.isArray(imageParts) || imageParts.length === 0) {
        res.status(400).json({ error: 'Missing promptText or imageParts' });
        return;
      }

      const ai = createAiClient(apiKey);

      const response = await generateWithModelFallback(ai, model, [
        {
          role: 'user',
          parts: [{ text: promptText }, ...imageParts],
        },
      ]);

      res.json({ text: response.text || '' });
    } catch (error: any) {
      console.error('Error in /api/gemini/ocr-batch:', error);
      const status = error?.message === 'NO_API_KEY' ? 401 : 500;
      res.status(status).json({ error: error?.message || 'Failed to process OCR batch' });
    }
  });

  // 3. Translate Dialogue Text
  app.post('/api/gemini/translate-text', async (req, res) => {
    try {
      const {
        prompt,
        model = 'gemini-3.5-flash-lite',
        apiKey,
      } = req.body || {};

      if (!prompt) {
        res.status(400).json({ error: 'Missing prompt' });
        return;
      }

      const ai = createAiClient(apiKey);

      const response = await generateWithModelFallback(ai, model, [
        {
          role: 'user',
          parts: [{ text: prompt }],
        },
      ]);

      res.json({ text: response.text || '' });
    } catch (error: any) {
      console.error('Error in /api/gemini/translate-text:', error);
      const status = error?.message === 'NO_API_KEY' ? 401 : 500;
      res.status(status).json({ error: error?.message || 'Failed to translate text' });
    }
  });

  // 4. Scan & Clean Chapter Dialogue Script (Purge SFX, Moans, and Non-Story Noise)
  app.post('/api/gemini/clean-script', async (req, res) => {
    try {
      const {
        scriptLines = [],
        model = 'gemini-3.5-flash-lite',
        apiKey,
        chapterName = '',
      } = req.body || {};

      if (!Array.isArray(scriptLines) || scriptLines.length === 0) {
        res.json({ cleanedLines: [], removedCount: 0 });
        return;
      }

      const ai = createAiClient(apiKey);

      const promptText = `You are an elite Manga and Webtoon dialogue editor and localization purifier.
Analyze the following dialogue script for ${chapterName ? `chapter "${chapterName}"` : 'this entire chapter'}.

PURPOSE:
Purge all non-story noise, sound effects (SFX), moans, groans, breath vocalizations, and watermarks, keeping ONLY the essential character dialogues, thoughts, and story narration needed for the plot.

STRICT REMOVAL RULES (REMOVE THESE):
1. ALL Sound Effects (SFX): e.g. *boom*, *clash*, *whoosh*, *bang*, *thud*, *gasp*, *pant*, *sigh*, *chuckle*, *footsteps*, *creak*, *slam*, *rustle*, *snicker*, *shiver*, *rumble*, *step*, *drop*, etc.
2. ALL Moans, Groans & Sexual/Breath Fillers: e.g. "Ah...", "Ngh...", "Ugh...", "Mmm...", "Mmph...", "Haa...", "Ahn...", "Haah...", "Fuu...", "Khh...", "Kyaa..." (Note: Keep words like "Ah" only if it's an introduction to a full sentence like "Ah, that makes sense now!").
3. ALL Watermarks, Scanlator Credits, and Notes: e.g. "Translated by...", "Discord...", "Read on...", "TL Note:", "Edited by:".
4. Screams/vocal noises with no dialogue content: e.g. "Aaaaargh!", "Uwaaaah!", "Kyaaaa!".
5. Empty strings, pure punctuation, or non-dialogue garbage.

STRICT RETENTION RULES (KEEP THESE):
1. Character conversations and spoken dialogues.
2. Narrative exposition and story boxes.
3. Character thoughts and internal monologues.
4. Keep the exact text and lText untouched (do not rewrite, summarize, rephrase, or change words).
5. Maintain original chronological order.

INPUT SCRIPT LINES:
${JSON.stringify(scriptLines.map((l: any, idx: number) => ({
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

      const response = await generateWithModelFallback(
        ai,
        model,
        [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        {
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
        }
      );

      const rawJson = (response.text || '[]').trim();
      let parsed: any[] = [];
      try {
        parsed = JSON.parse(rawJson);
      } catch (err) {
        console.warn('Failed to parse AI clean-script JSON response:', err);
      }

      if (!Array.isArray(parsed) || parsed.length === 0) {
        // Fallback: If AI returned empty array when original had items, do not wipe script
        res.json({ cleanedLines: scriptLines, removedCount: 0 });
        return;
      }

      const cleanedLines = parsed.map((item, index) => ({
        index: (index + 1).toString(),
        text: String(item.text || '').trim(),
        ...(item.lText ? { lText: String(item.lText).trim() } : {}),
      })).filter(l => Boolean(l.text));

      const removedCount = Math.max(0, scriptLines.length - cleanedLines.length);

      res.json({
        cleanedLines,
        removedCount,
        originalCount: scriptLines.length,
      });
    } catch (error: any) {
      console.error('Error in /api/gemini/clean-script:', error);
      const status = error?.message === 'NO_API_KEY' ? 401 : 500;
      res.status(status).json({ error: error?.message || 'Failed to scan and clean script' });
    }
  });

  // 5. Match PP-OCR Detected Dialogues against Chapter Script (for Auto-Mark filtering & script-position numbering)
  app.post('/api/gemini/match-ocr-script', async (req, res) => {
    try {
      const {
        ocrDialogues = [],
        scriptLines = [],
        model = 'gemini-3.5-flash-lite',
        apiKey,
        isSinglePage = false,
        pageOrderHint = 0.5,
      } = req.body || {};

      if (!apiKey || !String(apiKey).trim()) {
        res.status(401).json({ error: 'NO_API_KEY' });
        return;
      }

      if (!Array.isArray(ocrDialogues) || ocrDialogues.length === 0 || !Array.isArray(scriptLines) || scriptLines.length === 0) {
        res.json({ matches: [] });
        return;
      }

      const ai = createAiClient(String(apiKey).trim());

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

      const response = await generateWithModelFallback(
        ai,
        model,
        [
          {
            role: 'user',
            parts: [{ text: promptText }],
          },
        ],
        {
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
        }
      );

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

      res.json({ matches: validMatches, modelRequested: model });
    } catch (error: any) {
      console.error('Error in /api/gemini/match-ocr-script:', error);
      const status = isInvalidApiKeyError(error) ? 401 : 500;
      res.status(status).json({ error: error?.message || 'Failed to match OCR dialogues with script' });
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
