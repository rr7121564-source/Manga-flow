import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';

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

async function generateWithModelFallback(
  ai: GoogleGenAI,
  requestedModel: string,
  contents: any,
  config?: any
) {
  const candidates = Array.from(
    new Set([
      requestedModel,
      requestedModel.endsWith('-preview') ? requestedModel : `${requestedModel}-preview`,
      'gemini-3-flash-preview',
      'gemini-2.5-flash',
    ].filter(Boolean))
  );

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
      const msg = String(err?.message || err || '').toLowerCase();
      const isModelNotFound =
        msg.includes('not found') ||
        msg.includes('404') ||
        msg.includes('not supported') ||
        msg.includes('invalid model');
      if (!isModelNotFound) {
        throw err;
      }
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
        model = 'gemini-3-flash-preview',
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
        model = 'gemini-3.1-flash-lite-preview',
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
        model = 'gemini-3-flash-preview',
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
        model = 'gemini-3.8-flash',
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

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
