import { MangaChapter, ScriptLine } from '../types';
import { getZipFileNames, getZipImageBase64 } from './zipService';
import { sortPageNames, parseScriptContent, normalizeText } from '../utils';

export const PRIMARY_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const FALLBACK_GEMINI_MODEL = 'gemini-3.1-flash-lite';

export interface DetectedBubble {
  x: number;
  y: number;
  width: number;
  height: number;
  originalText?: string;
}

// Shared global key rotation cursor & per-key cooldown map across ALL Gemini tasks
let globalKeyCursor = 0;
const keyCooldownUntilMap = new Map<string, number>();

export const parseMultipleApiKeysInput = (raw: string): string[] => {
  if (!raw) return [];
  const parts = raw
    .split(/[\r\n,;\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  return Array.from(new Set(parts));
};

export const maskApiKey = (key: string): string => {
  const clean = (key || '').trim();
  if (!clean) return '(server key)';
  if (clean.length <= 12) {
    return `${clean.slice(0, 4)}...${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 8)}...${clean.slice(-4)}`;
};

export const isInvalidKeyError = (err: any): boolean => {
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
};

export const isRateLimitError = (err: any): boolean => {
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
};

export const isHighDemandOrOverloadError = (err: any): boolean => {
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
};

export const getConfiguredApiKeys = (explicitKey?: string): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (k?: string) => {
    const trimmed = (k || '').trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };
  push(explicitKey);
  const stored = getAiSettings().apiKeys || [];
  for (const k of stored) push(k);
  return out;
};

export const getRotatedApiKeys = (
  preferredKeyIndex?: number,
  explicitKey?: string
): string[] => {
  const keys = getConfiguredApiKeys(explicitKey);
  if (keys.length === 0) return [''];
  if (keys.length === 1) return keys;

  const now = Date.now();
  const start =
    typeof preferredKeyIndex === 'number' && preferredKeyIndex >= 0
      ? (globalKeyCursor + preferredKeyIndex) % keys.length
      : globalKeyCursor % keys.length;
  globalKeyCursor = (globalKeyCursor + 1) % keys.length;

  const rotated: string[] = [];
  for (let i = 0; i < keys.length; i++) {
    rotated.push(keys[(start + i) % keys.length]);
  }
  const healthy = rotated.filter((k) => (keyCooldownUntilMap.get(k) || 0) <= now);
  const cooling = rotated.filter((k) => (keyCooldownUntilMap.get(k) || 0) > now);
  return [...healthy, ...cooling];
};

export const markApiKeyFailure = (apiKey: string, err: any): void => {
  if (!apiKey) return;
  const now = Date.now();
  if (isInvalidKeyError(err)) {
    keyCooldownUntilMap.set(apiKey, now + 5 * 60_000);
  } else if (isRateLimitError(err)) {
    keyCooldownUntilMap.set(apiKey, now + 60_000);
  } else {
    keyCooldownUntilMap.set(apiKey, now + 20_000);
  }
  const all = getConfiguredApiKeys();
  if (all.length > 1) {
    const idx = all.indexOf(apiKey);
    if (idx !== -1) {
      globalKeyCursor = (idx + 1) % all.length;
    }
  }
};

export const markApiKeySuccess = (apiKey: string): void => {
  if (!apiKey) return;
  keyCooldownUntilMap.delete(apiKey);
};

export const detectSpeechBubblesWithGemini = async (
  imageBase64: string,
  mimeType: string = 'image/png',
  readingMode: 'manga' | 'webtoon' = 'manga',
  apiKey?: string
): Promise<DetectedBubble[]> => {
  const orderedKeys = getRotatedApiKeys(0, apiKey);
  const nonEmptyKeys = orderedKeys.filter(Boolean);
  const modelName = PRIMARY_GEMINI_MODEL;

  const prompt = `You are an ultra-high precision Manga and Webtoon AI Speech Bubble Detector.
Reading Mode: ${readingMode === 'webtoon' ? 'Vertical Webtoon / Manhwa (Strict Top-to-Bottom vertical flow)' : 'Manga (Right-to-Left, Top-to-Bottom)'}.

Analyze this comic/manga/webtoon page image and detect ALL speech bubbles, dialogue boxes, thought bubbles, and narration panels.
For each detected bubble, calculate its bounding center and dimensions as percentages (0 to 100) relative to the total image width and height:
- x: Center X coordinate in percentage of image width (0 to 100)
- y: Center Y coordinate in percentage of image height (0 to 100)
- width: Width percentage of the bubble (1 to 100)
- height: Height percentage of the bubble (1 to 100)
- originalText: Text inside the bubble if visible

ORDER OF DETECTED BUBBLES:
${readingMode === 'webtoon' ? '- Sort bubbles strictly from TOP to BOTTOM down the vertical webtoon scroll.' : '- Sort bubbles strictly in Manga reading order: TOP to BOTTOM, and RIGHT to LEFT for bubbles at the same height.'}

OUTPUT FORMAT:
Return ONLY a valid JSON array of objects with keys: x, y, width, height, originalText.
Do NOT include markdown formatting or commentary.`;

  let lastError: any = null;
  for (let i = 0; i < orderedKeys.length; i++) {
    const keyToUse = orderedKeys[i];
    try {
      const res = await fetch('/api/gemini/detect-bubbles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64,
          mimeType,
          prompt,
          model: modelName,
          includeOriginalText: true,
          apiKey: keyToUse || undefined,
          apiKeys: nonEmptyKeys.length > 0 ? nonEmptyKeys : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data?.error || 'Failed to detect speech bubbles');
        (err as any).status = res.status;
        throw err;
      }

      markApiKeySuccess(keyToUse);
      const text = data.text || '[]';
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          return parsed.map(b => ({
            x: Math.max(0, Math.min(100, Number(b.x) || 0)),
            y: Math.max(0, Math.min(100, Number(b.y) || 0)),
            width: Math.max(2, Math.min(100, Number(b.width) || 15)),
            height: Math.max(2, Math.min(100, Number(b.height) || 10)),
            originalText: b.originalText || ''
          }));
        }
      } catch (err) {
        console.error('Failed to parse AI detected bubbles JSON', err);
      }
      return [];
    } catch (err) {
      lastError = err;
      markApiKeyFailure(keyToUse, err);
      if (i < orderedKeys.length - 1) {
        await new Promise(r => setTimeout(r, 400));
      }
    }
  }
  throw lastError || new Error('Failed to detect speech bubbles');
};

/**
 * High-Precision Gemini AI Bubble Detector for both standard Manga pages and Long Webtoon strips.
 * Automatically uses the server Gemini API (with optional key rotation from getAiSettings())
 * and slices tall Webtoon images into overlapping slices so Gemini Vision never squishes coordinates.
 */
export const detectPageSpeechBubblesWithGemini = async (
  imageUrl: string,
  readingMode: 'manga' | 'webtoon' = 'webtoon',
  preferredKeyIndex: number = 0
): Promise<DetectedBubble[]> => {
  const validKeys = getRotatedApiKeys(preferredKeyIndex);
  const nonEmptyKeys = validKeys.filter(Boolean);
  const selectedModel = PRIMARY_GEMINI_MODEL;

  // Load image into HTMLImageElement to inspect dimensions and slice if tall
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
      el.crossOrigin = 'Anonymous';
    }
    el.onload = () => resolve(el);
    el.onerror = (e) => reject(e);
    el.src = imageUrl;
  });

  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) return [];

  // Target width max 900px for crisp text visibility and fast upload
  const scale = Math.min(1, 900 / natW);
  const targetW = Math.max(1, Math.round(natW * scale));
  const targetH = Math.max(1, Math.round(natH * scale));

  // If tall webtoon strip (height > 2.2x width), slice into chunks of ~1600px height with 240px overlap
  const maxSliceH = Math.round(targetW * 2.0);
  const overlapH = Math.round(targetW * 0.28);

  interface ImageSlice {
    topPx: number;
    heightPx: number;
    base64: string;
  }

  const slices: ImageSlice[] = [];
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  if (targetH <= maxSliceH * 1.15) {
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.drawImage(img, 0, 0, targetW, targetH);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
    slices.push({
      topPx: 0,
      heightPx: targetH,
      base64: dataUrl.split(',')[1] || ''
    });
  } else {
    for (let y = 0; y < targetH; y += (maxSliceH - overlapH)) {
      const sliceH = Math.min(maxSliceH, targetH - y);
      if (sliceH < 80) break;
      canvas.width = targetW;
      canvas.height = sliceH;
      ctx.clearRect(0, 0, targetW, sliceH);
      ctx.drawImage(
        img,
        0,
        Math.round(y / scale),
        natW,
        Math.round(sliceH / scale),
        0,
        0,
        targetW,
        sliceH
      );
      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      slices.push({
        topPx: y,
        heightPx: sliceH,
        base64: dataUrl.split(',')[1] || ''
      });
      if (y + sliceH >= targetH) break;
    }
  }

  const allRawBubbles: DetectedBubble[] = [];

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const slice = slices[sIdx];
    const sliceKeys = getRotatedApiKeys(preferredKeyIndex + sIdx);
    let keyIdx = 0;
    let attempts = 0;
    const maxAttempts = Math.max(sliceKeys.length, 2);
    let sliceBubbles: DetectedBubble[] = [];

    while (attempts < maxAttempts) {
      const apiKey = sliceKeys[keyIdx % sliceKeys.length];
      try {
        const prompt = `You are an expert Manga/Webtoon Typesetter AI.
Detect every speech bubble, narration box, and thought bubble containing dialogue text in this image.
IGNORE background sound effects (SFX) drawn directly on artwork, watermarks, or empty artwork areas.
For each speech bubble/dialogue box, return the EXACT visual center of the text area inside the bubble:
- x: Center X coordinate as a percentage of image width (0 to 100)
- y: Center Y coordinate as a percentage of THIS image slice's height (0 to 100)
- width: Width of the bubble as a percentage of image width (5 to 90)
- height: Height of the bubble as a percentage of THIS image slice's height (2 to 90)

Return ONLY a JSON array of objects.`;

        const res = await fetch('/api/gemini/detect-bubbles', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: slice.base64,
            mimeType: 'image/jpeg',
            prompt,
            model: selectedModel,
            includeOriginalText: false,
            apiKey: apiKey || undefined,
            apiKeys: nonEmptyKeys.length > 0 ? nonEmptyKeys : undefined,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          const err = new Error(data?.error || 'Failed to detect bubbles');
          (err as any).status = res.status;
          throw err;
        }

        markApiKeySuccess(apiKey);
        const rawJson = data.text || '[]';
        const parsed = JSON.parse(rawJson);
        if (Array.isArray(parsed)) {
          sliceBubbles = parsed.map(b => {
            const localX = Math.max(2, Math.min(98, Number(b.x) || 50));
            const localY = Math.max(1, Math.min(99, Number(b.y) || 50));
            const localW = Math.max(6, Math.min(90, Number(b.width) || 20));
            const localH = Math.max(2, Math.min(90, Number(b.height) || 10));

            // Convert slice-local Y% and Height% to full-page global Y% and Height%
            const globalYPx = slice.topPx + (localY / 100) * slice.heightPx;
            const globalYPercent = (globalYPx / targetH) * 100;
            const globalHPercent = ((localH / 100) * slice.heightPx / targetH) * 100;

            return {
              x: localX,
              y: Math.max(0.5, Math.min(99.5, globalYPercent)),
              width: localW,
              height: Math.max(1.5, Math.min(95, globalHPercent))
            };
          });
        }
        break; // Success
      } catch (err) {
        markApiKeyFailure(apiKey, err);
        console.warn(`AI bubble detect slice ${sIdx + 1} failed on rotated key #${(keyIdx % sliceKeys.length) + 1}:`, err);
        attempts++;
        keyIdx = (keyIdx + 1) % sliceKeys.length;
        if (attempts < maxAttempts) {
          await new Promise(r => setTimeout(r, 800 * attempts));
        } else {
          throw err;
        }
      }
    }

    allRawBubbles.push(...sliceBubbles);
  }

  // Deduplicate bubbles detected in overlapping regions between slices
  const aspectHOverW = targetH / targetW;
  const deduplicated: DetectedBubble[] = [];

  for (const cand of allRawBubbles) {
    const isDuplicate = deduplicated.some(existing => {
      const dx = Math.abs(existing.x - cand.x);
      const dyNormalized = Math.abs(existing.y - cand.y) * aspectHOverW;
      return dx < Math.max(7, (existing.width + cand.width) * 0.32) &&
             dyNormalized < Math.max(7, ((existing.height + cand.height) * aspectHOverW) * 0.35);
    });
    if (!isDuplicate) {
      deduplicated.push(cand);
    }
  }

  // Sort in reading order
  deduplicated.sort((a, b) => {
    const dyNormalized = (a.y - b.y) * aspectHOverW;
    if (Math.abs(dyNormalized) > 8) {
      return a.y - b.y;
    }
    return readingMode === 'manga' ? (b.x - a.x) : (a.x - b.x);
  });

  return deduplicated;
};

export interface AiSettings {
  apiKeys: string[];
  ocrModel: string;
  translateModel: string;
  sourceLanguage: string;
  targetLanguage: string;
  systemInstruction: string;
  batchSize: number;
  isUnlimitedBatch: boolean;
  readingMode: 'manga' | 'manhwa';
}

export const OCR_MODELS = [
  'gemini-3.5-flash-lite',
];

export const TRANSLATE_MODELS = [
  'gemini-3.5-flash-lite',
];

export const SOURCE_LANGUAGES = [
  'Auto Detect',
  'Japanese (日本語)',
  'Korean (한국어)',
  'Chinese - Simplified (简体中文)',
  'Chinese - Traditional (繁體中文)',
  'English',
  'Hindi (हिन्दी)',
  'Spanish (Español)',
  'French (Français)',
  'German (Deutsch)',
  'Portuguese (Português)',
  'Russian (Русский)',
  'Italian (Italiano)',
  'Indonesian (Bahasa Indonesia)',
  'Vietnamese (Tiếng Việt)',
  'Thai (ไทย)',
  'Arabic (العربية)',
  'Turkish (Türkçe)',
  'Polish (Polski)',
  'Tagalog (Filipino)',
  'Bengali (বাংলা)',
  'Urdu (اردو)',
];

export const TARGET_LANGUAGES = [
  'Hinglish (Hindi in Roman script)',
  'English',
  'Hindi (हिन्दी)',
  'Japanese (日本語)',
  'Korean (한국어)',
  'Chinese - Simplified (简体中文)',
  'Chinese - Traditional (繁體中文)',
  'Spanish (Español)',
  'French (Français)',
  'German (Deutsch)',
  'Portuguese (Português)',
  'Russian (Русский)',
  'Italian (Italiano)',
  'Indonesian (Bahasa Indonesia)',
  'Vietnamese (Tiếng Việt)',
  'Thai (ไทย)',
  'Arabic (العربية)',
  'Turkish (Türkçe)',
  'Polish (Polski)',
  'Tagalog (Filipino)',
  'Bengali (বাংলা)',
  'Urdu (اردو)',
  'Tamil (தமிழ்)',
  'Telugu (తెలుగు)',
  'Marathi (मराठी)',
  'Gujarati (ગુજરાતી)',
];

export const DEFAULT_AI_SETTINGS: AiSettings = {
  apiKeys: [],
  ocrModel: 'gemini-3.5-flash-lite',
  translateModel: 'gemini-3.5-flash-lite',
  sourceLanguage: 'Auto Detect',
  targetLanguage: 'Hinglish (Hindi in Roman script)',
  systemInstruction: 'You are an expert manga and manhwa localization specialist. Translate all dialogues accurately, capturing the emotional depth, character voice, tone, and humor naturally. Adhere strictly to the requested output format.',
  batchSize: 4,
  isUnlimitedBatch: false,
  readingMode: 'manga',
};

const STORAGE_KEY_AI_SETTINGS = 'mangaFlow_aiSettings';
const STORAGE_KEY_API_KEY = 'mangaFlow_geminiApiKey';

export const getAiSettings = (): AiSettings => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AI_SETTINGS);
    const standaloneKey = localStorage.getItem(STORAGE_KEY_API_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    let keys: string[] = Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [];
    
    // Ensure standalone stored key is retained across sessions
    if (standaloneKey && standaloneKey.trim()) {
      const cleanKey = standaloneKey.trim();
      if (!keys.includes(cleanKey)) {
        keys = [cleanKey, ...keys];
      }
    }

    return {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
      ocrModel: 'gemini-3.5-flash-lite',
      translateModel: 'gemini-3.5-flash-lite',
      apiKeys: keys
    };
  } catch (err) {
    console.error('Failed to parse AI settings, using default', err);
    return DEFAULT_AI_SETTINGS;
  }
};

export const saveAiSettings = (settings: AiSettings): void => {
  try {
    const cleanedKeys = Array.from(
      new Set((settings.apiKeys || []).map((k) => String(k || '').trim()).filter(Boolean))
    );
    const normalized: AiSettings = {
      ...settings,
      apiKeys: cleanedKeys,
      ocrModel: PRIMARY_GEMINI_MODEL,
      translateModel: PRIMARY_GEMINI_MODEL,
    };
    localStorage.setItem(STORAGE_KEY_AI_SETTINGS, JSON.stringify(normalized));
    if (cleanedKeys.length > 0) {
      localStorage.setItem(STORAGE_KEY_API_KEY, cleanedKeys[0]);
    } else {
      localStorage.removeItem(STORAGE_KEY_API_KEY);
    }
  } catch (err) {
    console.error('Failed to save AI settings', err);
  }
};

export interface TranslationProgress {
  phase: 'ocr' | 'translating' | 'done' | 'error';
  currentBatch: number;
  totalBatches: number;
  processedPages: number;
  totalPages: number;
  activeKeyIndex?: number;
  totalKeys: number;
  message: string;
  percent: number;
  ocrModel?: string;
  translateModel?: string;
}

export interface TranslationResult {
  scriptLines: ScriptLine[];
  rawText: string;
  ocrRawText: string;
  srtContent: string;
  srtFileName: string;
  dialogueCount: number;
}

// Key usage tracker for rate-limit protection
const keyLastUsedMap = new Map<string, number>();

const waitForKeyDelay = async (apiKey: string, minIntervalMs: number = 2500): Promise<void> => {
  const lastUsed = keyLastUsedMap.get(apiKey) || 0;
  const now = Date.now();
  const elapsed = now - lastUsed;
  if (elapsed < minIntervalMs) {
    await new Promise(res => setTimeout(res, minIntervalMs - elapsed));
  }
  keyLastUsedMap.set(apiKey, Date.now());
};

export const translateChapterWithGemini = async (
  chapter: MangaChapter,
  settings: AiSettings,
  onProgress: (progress: TranslationProgress) => void,
  abortSignal?: AbortSignal
): Promise<TranslationResult> => {
  const nonEmptySettingsKeys = Array.from(
    new Set((settings.apiKeys || []).map(k => k.trim()).filter(Boolean))
  );
  const validKeys = nonEmptySettingsKeys.length > 0 ? getRotatedApiKeys(0) : [''];
  const allNonEmptyKeys = nonEmptySettingsKeys.length > 0 ? nonEmptySettingsKeys : validKeys.filter(Boolean);

  if (!chapter.file) {
    throw new Error('Chapter ZIP file is not loaded. Please re-import this chapter.');
  }

  // 1. Get and sort all page names
  const allPageFiles = await getZipFileNames(chapter.file);
  const sortedPageNames = sortPageNames(allPageFiles);

  if (sortedPageNames.length === 0) {
    throw new Error('No valid manga/manhwa page images found in the chapter file.');
  }

  const totalPages = sortedPageNames.length;
  const batchSize = settings.isUnlimitedBatch || settings.batchSize <= 0 ? totalPages : settings.batchSize;
  
  // Create batch slices
  const batches: { batchIndex: number; pageNames: string[]; startPageNum: number }[] = [];
  for (let i = 0; i < totalPages; i += batchSize) {
    batches.push({
      batchIndex: batches.length,
      pageNames: sortedPageNames.slice(i, i + batchSize),
      startPageNum: i + 1,
    });
  }

  const totalBatches = batches.length;
  const totalKeys = validKeys.length;

  onProgress({
    phase: 'ocr',
    currentBatch: 0,
    totalBatches,
    processedPages: 0,
    totalPages,
    totalKeys,
    message: `Starting OCR with ${totalKeys} API key(s) across ${totalBatches} batch(es)...`,
    percent: 0,
  });

  // Array to hold OCR text for each page (1-indexed)
  const ocrResultsByPage: Record<number, string[]> = {};

  let completedBatchesCount = 0;
  let processedPagesCount = 0;

  // Process a single batch with a specific API key
  const processBatch = async (
    batch: { batchIndex: number; pageNames: string[]; startPageNum: number },
    assignedKeyIndex: number
  ): Promise<void> => {
    if (abortSignal?.aborted) throw new Error('Translation cancelled by user.');

    let activeKeyIdx = assignedKeyIndex % validKeys.length;
    let attempts = 0;
    const maxAttempts = Math.max(validKeys.length, 3);

    while (attempts < maxAttempts) {
      if (abortSignal?.aborted) throw new Error('Translation cancelled by user.');
      const apiKey = validKeys[activeKeyIdx];

      try {
        await waitForKeyDelay(apiKey, 2000);

        // Load images as base64 for each page in batch
        const imageParts: any[] = [];
        for (let idx = 0; idx < batch.pageNames.length; idx++) {
          const pageName = batch.pageNames[idx];
          const pageNum = batch.startPageNum + idx;
          const imgData = await getZipImageBase64(chapter.file!, pageName);
          if (imgData) {
            imageParts.push({
              text: `--- PAGE ${pageNum} (${pageName}) ---`
            });
            imageParts.push({
              inlineData: {
                mimeType: imgData.mimeType,
                data: imgData.base64
              }
            });
          }
        }

        if (imageParts.length === 0) {
          return;
        }

        const readingOrderDesc = settings.readingMode === 'manga'
          ? 'Manga (Read strictly Right-to-Left, Top-to-Bottom for speech bubbles within each page)'
          : 'Manhwa / Webtoon (Read strictly Top-to-Bottom vertically for speech bubbles)';

        const promptText = `You are a high-precision manga and comic OCR engine.
Reading Direction: ${readingOrderDesc}.
${settings.sourceLanguage !== 'Auto Detect' ? `Original language of text: ${settings.sourceLanguage}.` : 'Auto-detect source language.'}

Analyze every page image in this batch carefully. Extract all speech bubbles, narration boxes, internal thoughts, and character dialogues in their natural reading order.

STRICT OUTPUT FORMAT RULES:
For each page, output:
Page : <pageNumber>
Dialogue 1: <first dialogue text>
Dialogue 2: <second dialogue text>

If a page has no text or is purely scenic, output:
Page : <pageNumber>
(No dialogue)

Do NOT include markdown commentary, conversational intros, or explanations.`;

        const ocrSelectedModel = PRIMARY_GEMINI_MODEL;
        const res = await fetch('/api/gemini/ocr-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            promptText,
            imageParts,
            model: ocrSelectedModel,
            apiKey: apiKey || undefined,
            apiKeys: allNonEmptyKeys.length > 0 ? allNonEmptyKeys : undefined,
          }),
          signal: abortSignal,
        });

        const data = await res.json();
        if (!res.ok) {
          const err = new Error(data?.error || 'OCR request failed on server');
          (err as any).status = res.status;
          throw err;
        }

        markApiKeySuccess(apiKey);
        const usedModel = data?.modelUsed || ocrSelectedModel;
        const reportedKeyIdx = typeof data?.keyIndexUsed === 'number' ? data.keyIndexUsed : activeKeyIdx;
        const outputText = data.text || '';
        parseOcrBatchOutput(outputText, batch.startPageNum, batch.pageNames.length, ocrResultsByPage);

        completedBatchesCount++;
        processedPagesCount = Math.min(totalPages, processedPagesCount + batch.pageNames.length);

        const percent = Math.round((processedPagesCount / totalPages) * 100);
        onProgress({
          phase: 'ocr',
          currentBatch: completedBatchesCount,
          totalBatches,
          processedPages: processedPagesCount,
          totalPages,
          activeKeyIndex: reportedKeyIdx,
          totalKeys: typeof data?.totalKeys === 'number' ? Math.max(data.totalKeys, totalKeys) : totalKeys,
          ocrModel: usedModel,
          message: `OCR (${usedModel}): Batch ${completedBatchesCount}/${totalBatches} (${processedPagesCount}/${totalPages} pages) via Key #${reportedKeyIdx + 1}...`,
          percent,
        });

        return; // Batch successfully processed
      } catch (err: any) {
        markApiKeyFailure(apiKey, err);
        console.warn(`OCR Batch ${batch.batchIndex + 1} attempt failed on Key #${activeKeyIdx + 1}:`, err);
        attempts++;
        // Switch to next API key if available
        activeKeyIdx = (activeKeyIdx + 1) % validKeys.length;
        if (attempts < maxAttempts) {
          await new Promise(r => setTimeout(r, 1500 * attempts));
        } else {
          throw new Error(`OCR failed for pages ${batch.startPageNum}-${batch.startPageNum + batch.pageNames.length - 1}: ${err?.message || err}`);
        }
      }
    }
  };

  // Run batches with concurrency governed by number of keys
  const concurrency = Math.min(validKeys.length, 3);
  let batchQueueIndex = 0;

  const runWorker = async (workerId: number): Promise<void> => {
    while (batchQueueIndex < batches.length) {
      if (abortSignal?.aborted) throw new Error('OCR cancelled by user.');
      const currentBatchIdx = batchQueueIndex++;
      const batch = batches[currentBatchIdx];
      await processBatch(batch, workerId);
    }
  };

  const workers: Promise<void>[] = [];
  for (let w = 0; w < concurrency; w++) {
    workers.push(runWorker(w));
  }
  await Promise.all(workers);

  if (abortSignal?.aborted) throw new Error('OCR cancelled by user.');

  // 2. Aggregate all OCR results into complete chapter dialogues for SRT generation
  let chapterNumberStr = '1';
  if (chapter.chapterNumber && chapter.chapterNumber < 9999) {
    chapterNumberStr = chapter.chapterNumber.toString();
  } else if (chapter.displayName) {
    const numMatch = chapter.displayName.match(/\d+(\.\d+)?/);
    if (numMatch) {
      chapterNumberStr = numMatch[0];
    } else {
      chapterNumberStr = chapter.displayName;
    }
  }

  const allOcrDialogues: string[] = [];
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    const dialogs = ocrResultsByPage[pageNum] || [];
    dialogs.forEach((d) => {
      const clean = d.trim();
      if (clean && !clean.startsWith('(No dialogue)') && !clean.toLowerCase().startsWith('no dialogue')) {
        allOcrDialogues.push(clean);
      }
    });
  }

  // Generate SRT output matching user specification
  const srtContent = generateChapterSrt(allOcrDialogues, chapterNumberStr);
  const srtFileName = `Chapter ${chapterNumberStr}.srt`;

  // Parse directly into script lines
  const parsed = parseScriptContent(srtContent);
  let finalScriptLines: ScriptLine[] = parsed.scriptLines;

  // Fallback if needed
  if (!finalScriptLines || finalScriptLines.length === 0) {
    finalScriptLines = allOcrDialogues.map((d, idx) => ({
      index: (idx + 1).toString(),
      text: d
    }));
  }

  const ocrSelectedModel = 'gemini-3.5-flash-lite';

  onProgress({
    phase: 'done',
    currentBatch: totalBatches,
    totalBatches,
    processedPages: totalPages,
    totalPages,
    totalKeys,
    ocrModel: ocrSelectedModel,
    message: `OCR completed successfully! ${allOcrDialogues.length} dialogues extracted into ${srtFileName}.`,
    percent: 100,
  });

  return {
    scriptLines: finalScriptLines,
    srtContent,
    srtFileName,
    dialogueCount: allOcrDialogues.length,
    rawText: srtContent,
    ocrRawText: srtContent
  };
};

export const ocrChapterWithGemini = translateChapterWithGemini;

// Helper to format SRT timestamp: HH:MM:SS,mmm (e.g. 00:00:02,367)
export function formatSrtTime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, totalSeconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = Math.floor(safeSeconds % 60);
  const milliseconds = Math.floor((safeSeconds - Math.floor(safeSeconds)) * 1000);

  const hStr = hours.toString().padStart(2, '0');
  const mStr = minutes.toString().padStart(2, '0');
  const sStr = seconds.toString().padStart(2, '0');
  const msStr = milliseconds.toString().padStart(3, '0');

  return `${hStr}:${mStr}:${sStr},${msStr}`;
}

export function generateChapterSrt(
  dialogues: string[],
  chapterNumberStr: string
): string {
  const blocks: string[] = [];

  // 1. Chapter Title Block (e.g. Chapter : 11)
  blocks.push(`1\n00:00:02,367 --> 00:00:03,887\nChapter : ${chapterNumberStr}`);

  // Dialogues start from 00:00:06,620
  let nextStart = 6.620;

  dialogues.forEach((text, index) => {
    const srtIndex = index + 2;
    const clean = text.trim();
    const wordCount = clean.split(/\s+/).length;
    const duration = Math.min(6.8, Math.max(2.4, wordCount * 0.38 + 1.6));
    const startTime = nextStart;
    const endTime = startTime + duration;

    blocks.push(
      `${srtIndex}\n${formatSrtTime(startTime)} --> ${formatSrtTime(endTime)}\n${clean}`
    );

    const gap = Math.min(2.4, Math.max(0.7, 1.4 + ((index * 3) % 4) * 0.25));
    nextStart = endTime + gap;
  });

  return blocks.join('\n\n') + '\n';
}

// Helper to format ASS / Subtitle timestamp: 0:00:09.49
function formatAssTime(totalSeconds: number): string {
  const safeSeconds = Math.max(0, totalSeconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = Math.floor(safeSeconds % 60);
  const centiseconds = Math.floor((safeSeconds - Math.floor(safeSeconds)) * 100);

  const mStr = minutes.toString().padStart(2, '0');
  const sStr = seconds.toString().padStart(2, '0');
  const cStr = centiseconds.toString().padStart(2, '0');

  return `${hours}:${mStr}:${sStr}.${cStr}`;
}

function calculateDialogueDuration(text: string): number {
  if (!text) return 1.5;
  const wordCount = text.trim().split(/\s+/).length;
  // Dynamic duration estimate based on dialogue reading speed
  return Math.min(5.5, Math.max(1.2, wordCount * 0.35 + 0.6));
}

// Helper to parse OCR text into page dialogues
function parseOcrBatchOutput(
  text: string,
  startPage: number,
  pageCount: number,
  resultsMap: Record<number, string[]>
): void {
  const lines = text.split(/\r?\n/);
  let currentPage = startPage;

  const pageRegex = /^(?:\[?\s*Page\s*[:\-\s]\s*(\d+)\s*\]?)/i;
  const assRegex = /^(?:L\d+[.:]\s*)?Dialogue(?:\s*\d+)?\s*:\s*.*?,,\s*(.+)$/i;
  const dialogueRegex = /^(?:Dialogue\s*\d+\s*[:.\-]\s*|\d+\s*[:.\-]\s*)(.+)$/i;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const pageMatch = line.match(pageRegex);
    if (pageMatch) {
      const p = parseInt(pageMatch[1], 10);
      if (!isNaN(p) && p >= startPage && p < startPage + pageCount + 5) {
        currentPage = p;
        if (!resultsMap[currentPage]) {
          resultsMap[currentPage] = [];
        }
        continue;
      }
    }

    if (/^\(No dialogue\)$/i.test(line) || /^No dialogue/i.test(line)) {
      if (!resultsMap[currentPage]) {
        resultsMap[currentPage] = [];
      }
      continue;
    }

    const assMatch = line.match(assRegex);
    if (assMatch && assMatch[1]) {
      const dialogueText = assMatch[1].trim();
      if (dialogueText) {
        if (!resultsMap[currentPage]) {
          resultsMap[currentPage] = [];
        }
        resultsMap[currentPage].push(dialogueText);
        continue;
      }
    }

    const dMatch = line.match(dialogueRegex);
    if (dMatch && dMatch[1]) {
      const dialogueText = dMatch[1].trim();
      if (dialogueText) {
        if (!resultsMap[currentPage]) {
          resultsMap[currentPage] = [];
        }
        resultsMap[currentPage].push(dialogueText);
      }
    } else if (line.length > 1 && !line.startsWith('---') && !line.startsWith('[') && !line.toLowerCase().startsWith('page')) {
      // Line without prefix
      if (!resultsMap[currentPage]) {
        resultsMap[currentPage] = [];
      }
      resultsMap[currentPage].push(line);
    }
  }

  // Ensure every page in batch exists in resultsMap even if empty
  for (let p = startPage; p < startPage + pageCount; p++) {
    if (!resultsMap[p]) {
      resultsMap[p] = [];
    }
  }
}

function parseSimpleScriptLines(text: string): ScriptLine[] {
  const lines = text.split(/\r?\n/);
  const result: ScriptLine[] = [];
  let counter = 1;

  const assRegex = /^(?:L(\d+)[.:]\s*)?Dialogue(?:\s*\d+)?\s*:\s*.*?,,\s*(.+)$/i;
  const dialogueRegex = /^(?:Dialogue\s*\d+\s*[:.\-]\s*|\d+\s*[:.\-]\s*)(.+)$/i;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('[') || trimmed.toLowerCase().startsWith('page') || trimmed.startsWith('---')) continue;
    if (/^\(No dialogue\)$/i.test(trimmed) || /^No dialogue/i.test(trimmed)) continue;

    const assMatch = trimmed.match(assRegex);
    if (assMatch && assMatch[2]) {
      const idx = assMatch[1] || (counter++).toString();
      const content = assMatch[2].trim();
      if (content) {
        result.push({
          index: idx,
          text: normalizeText(content)
        });
      }
      continue;
    }

    const match = trimmed.match(dialogueRegex);
    const content = match ? match[1].trim() : trimmed;
    if (content) {
      result.push({
        index: (counter++).toString(),
        text: normalizeText(content)
      });
    }
  }

  return result;
}

/**
 * AI-powered script purifier: sends the full chapter dialogue script to Gemini
 * using the configured translation model (e.g. gemini-3.8-flash) to remove
 * all non-story noise, SFX, moans, groans, breath vocalizations, and watermarks.
 */
export const cleanScriptWithGemini = async (
  scriptLines: ScriptLine[],
  model?: string,
  apiKey?: string,
  chapterName?: string
): Promise<{ cleanedLines: ScriptLine[]; removedCount: number }> => {
  if (!scriptLines || scriptLines.length === 0) {
    return { cleanedLines: [], removedCount: 0 };
  }

  const selectedModel = PRIMARY_GEMINI_MODEL;
  const activeKeys = getRotatedApiKeys(0, apiKey);
  const nonEmptyKeys = activeKeys.filter(Boolean);

  let lastError: any = null;
  const maxAttempts = Math.max(activeKeys.length, 2);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const keyToUse = activeKeys[attempt % activeKeys.length];
    try {
      const res = await fetch('/api/gemini/clean-script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scriptLines,
          model: selectedModel,
          apiKey: keyToUse || undefined,
          apiKeys: nonEmptyKeys.length > 0 ? nonEmptyKeys : undefined,
          chapterName: chapterName || '',
        }),
      });

      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 404 || res.status === 405 || contentType.includes('text/html')) {
        throw new Error('SERVER_ENDPOINT_UNAVAILABLE');
      }

      const data = await res.json();
      if (!res.ok) {
        const err = new Error(data?.error || 'Failed to scan and clean script');
        (err as any).status = res.status;
        throw err;
      }

      markApiKeySuccess(keyToUse);
      const cleanedLines: ScriptLine[] = Array.isArray(data.cleanedLines) && data.cleanedLines.length > 0
        ? data.cleanedLines
        : scriptLines;
      const removedCount = typeof data.removedCount === 'number'
        ? data.removedCount
        : Math.max(0, scriptLines.length - cleanedLines.length);

      return { cleanedLines, removedCount };
    } catch (err: any) {
      // On static hosting (e.g. Vercel without Express server.ts), call Gemini REST API directly using user's API key
      const isMissingServer =
        err?.message === 'SERVER_ENDPOINT_UNAVAILABLE' ||
        err?.name === 'SyntaxError';
      if (isMissingServer && keyToUse) {
        const directModels = [selectedModel, FALLBACK_GEMINI_MODEL];
        const promptText = `You are an elite Manga and Webtoon dialogue editor.
Purge ALL non-story noise: SFX ([SFX: ...], THUMP, *boom*), standalone moans/breaths/groans/laughs (AH, AHH, HAA, HUFF, HNGH, HNNGHH, HRGH, GAH, MMPH, EEK, OH, UGH, HEH, HEHE, HUHU, HEUH, HUH), placeholders ("NO DIALOGUE"), meta notes ("(continues on next page)"), pure punctuation ("?", "!", "?!", "!!"), and watermarks.
Keep ALL real character dialogues (including adult/NSFW dialogues — do NOT censor!), narration, and thoughts untouched in exact order. Keep "HEHE"/"OH" ONLY when part of a full sentence like "OH GOD".
INPUT:
${JSON.stringify(scriptLines.map((l, idx) => ({ id: idx + 1, text: String(l.text || '').trim(), ...(l.lText ? { lText: String(l.lText).trim() } : {}) })))}
Return ONLY a valid JSON array: [{"id":1,"text":"...","lText":"..."}]`;

        for (const dm of directModels) {
          try {
            const directRes = await fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(dm)}:generateContent?key=${encodeURIComponent(keyToUse)}`,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  contents: [{ role: 'user', parts: [{ text: promptText }] }],
                  generationConfig: { temperature: 0, responseMimeType: 'application/json' },
                  safetySettings: [
                    { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
                    { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
                    { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
                    { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
                  ],
                }),
              }
            );
            if (!directRes.ok) continue;
            const directData = await directRes.json();
            const rawText = directData?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
            const cleanedJson = String(rawText).replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
            const parsed = JSON.parse(cleanedJson || '[]');
            if (Array.isArray(parsed) && parsed.length > 0) {
              markApiKeySuccess(keyToUse);
              const cleanedLines: ScriptLine[] = parsed
                .map((item: any, idx: number) => ({
                  index: (idx + 1).toString(),
                  text: String(item?.text || '').trim(),
                  ...(item?.lText ? { lText: String(item.lText).trim() } : {}),
                }))
                .filter((l: ScriptLine) => Boolean(l.text));
              return {
                cleanedLines,
                removedCount: Math.max(0, scriptLines.length - cleanedLines.length),
              };
            }
          } catch (directErr) {
            lastError = directErr;
          }
        }
      }

      markApiKeyFailure(keyToUse, err);
      console.warn(`cleanScriptWithGemini attempt ${attempt + 1} failed:`, err);
      lastError = err;
      if (attempt < maxAttempts - 1) {
        await new Promise(r => setTimeout(r, 800));
      }
    }
  }

  throw lastError || new Error('Failed to clean script with Gemini');
};

export interface OcrMatchInputItem {
  id: number;
  page: string;
  text: string;
}

export const hasTranslationApiKeyConfigured = (): boolean => {
  const settings = getAiSettings();
  return Boolean(settings.apiKeys && settings.apiKeys.some((k) => k.trim().length > 0));
};

function normalizeForOcrMatch(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/rn/g, 'm')
    .replace(/vv/g, 'w')
    .replace(/0/g, 'o')
    .replace(/[1|]/g, 'l')
    .replace(/5/g, 's')
    .replace(/8/g, 'b')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getCharNgrams(s: string, n: number): Map<string, number> {
  const map = new Map<string, number>();
  if (s.length < n) {
    if (s.length > 0) map.set(s, 1);
    return map;
  }
  for (let i = 0; i <= s.length - n; i++) {
    const gram = s.slice(i, i + n);
    map.set(gram, (map.get(gram) || 0) + 1);
  }
  return map;
}

function computeDiceSimilarity(a: string, b: string, n: number): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const gA = getCharNgrams(a, n);
  const gB = getCharNgrams(b, n);
  let totalA = 0;
  let totalB = 0;
  let inter = 0;
  gA.forEach((cnt, gram) => {
    totalA += cnt;
    const bCnt = gB.get(gram);
    if (bCnt) inter += Math.min(cnt, bCnt);
  });
  gB.forEach((cnt) => {
    totalB += cnt;
  });
  return totalA + totalB > 0 ? (2 * inter) / (totalA + totalB) : 0;
}

function computeContainment(shorter: string, longer: string, n: number): number {
  if (!shorter || !longer) return 0;
  if (longer.includes(shorter)) return 1;
  const gS = getCharNgrams(shorter, n);
  const gL = getCharNgrams(longer, n);
  let totalS = 0;
  let inter = 0;
  gS.forEach((cnt, gram) => {
    totalS += cnt;
    const lCnt = gL.get(gram);
    if (lCnt) inter += Math.min(cnt, lCnt);
  });
  return totalS > 0 ? inter / totalS : 0;
}

function computeOcrMatchMetrics(ocrText: string, scriptText: string): {
  simScore: number;
  containment: number;
  tokenOverlap: number;
  charDice: number;
  normOcrLen: number;
  normScriptLen: number;
  exactNorm: boolean;
} {
  const normA = normalizeForOcrMatch(ocrText);
  const normB = normalizeForOcrMatch(scriptText);
  const compactA = normA.replace(/\s+/g, '');
  const compactB = normB.replace(/\s+/g, '');

  if (!compactA || !compactB) {
    return {
      simScore: 0,
      containment: 0,
      tokenOverlap: 0,
      charDice: 0,
      normOcrLen: compactA.length,
      normScriptLen: compactB.length,
      exactNorm: false,
    };
  }

  const exactNorm = compactA === compactB;
  const wa = normA.split(' ').filter(Boolean);
  const wb = normB.split(' ').filter(Boolean);
  const setB = new Set(wb);
  let hits = 0;
  for (const w of wa) {
    if (setB.has(w)) hits++;
  }
  const tokenOverlap = hits / Math.max(1, Math.max(wa.length, wb.length));

  const minLen = Math.min(compactA.length, compactB.length);
  const n = minLen >= 6 ? 3 : 2;
  const charDice = computeDiceSimilarity(compactA, compactB, n);
  const shorter = compactA.length <= compactB.length ? compactA : compactB;
  const longer = compactA.length <= compactB.length ? compactB : compactA;
  const containment = shorter.length >= 4 ? computeContainment(shorter, longer, n) : (exactNorm ? 1 : 0);

  const simScore = exactNorm ? 1 : Math.max(tokenOverlap, charDice);
  return {
    simScore,
    containment,
    tokenOverlap,
    charDice,
    normOcrLen: compactA.length,
    normScriptLen: compactB.length,
    exactNorm,
  };
}

function computeTokenSimilarity(a: string, b: string): number {
  return computeOcrMatchMetrics(a, b).simScore;
}

function cleanEnglishLOnly(raw: string): string {
  if (!raw) return '';
  let s = raw.trim();
  // Strip any leading L / Original prefix if still present
  s = s.replace(
    /^(?:(?:L|O)\s*(?:_?\d+\s*[:._=-]?|[:._=-])|(?:RAW|ORIGINAL|ORIG|SRC|SOURCE|ENG|EN|LITERAL)\s*(?:_?\d*)?\s*[:._=-])\s*/i,
    ''
  );
  // Strip any concatenated or inline TL/Translation part (e.g. "...ABOUTTL1 : ..." or "... TL1 : ...")
  const concatTlIdx = s.search(/(?:TL|TR|TRANS|TRANSLATE|TRANSLATION)\s*[_]?\d+\s*[:=]/i);
  if (concatTlIdx > 0) {
    s = s.slice(0, concatTlIdx);
  } else {
    const wsTlIdx = s.search(
      /\s+(?:TL|TR|TRANS|TRANSLATE|TRANSLATION|TARGET|HINDI|HINGLISH)\s*(?:_?\d+\s*[:._=-]?|[:._=-])/i
    );
    if (wsTlIdx > 0) {
      s = s.slice(0, wsTlIdx);
    }
  }
  return s.trim();
}

function extractReadableAiError(rawErr: any): string {
  const msg = String(rawErr?.message || rawErr || 'Unknown AI error').trim();
  if (msg.startsWith('{')) {
    try {
      const parsed = JSON.parse(msg);
      if (parsed?.error?.message) return String(parsed.error.message);
      if (parsed?.message) return String(parsed.message);
    } catch {
      // ignore JSON parse failure
    }
  }
  return msg;
}

function buildDirectOcrMatchPrompt(
  ocrDialogues: Array<{ id: number; page: string; text: string }>,
  scriptLines: Array<{ pos: number; en: string }>,
  isSinglePage: boolean,
  pageOrderHint: number
): string {
  const orderGuidance = isSinglePage
    ? `Note: The OCR dialogues come from ONE page located around ${Math.round((Number(pageOrderHint) || 0.5) * 100)}% through the chapter, so their matched "scriptPos" values should mostly lie near that region and follow reading order.`
    : `Note: The OCR dialogues cover the full chapter in reading order, so matched "scriptPos" values should progress mostly chronologically (e.g. 1, 2, 3...) across the chapter.`;

  return `You are an expert Manga/Manhwa Script & OCR Alignment AI.

GOAL:
Match each OCR-detected comic bubble text ("ocrDialogues") to its EXACT corresponding dialogue line ("scriptPos" = "pos") in the chapter's script ("scriptLines").

IMPORTANT MATCHING RULES:
1. Match STRICTLY against the English "L" dialogue ("en") in "scriptLines" (never match against translated TL/Hinglish text).
2. TOLERATE OCR ERRORS: Raw OCR often has typos, uppercase/lowercase differences, missing/broken spaces, character confusions (0/O, 1/I/l, rn/m, cl/d, 5/S, 8/B), garbled or missing punctuation, line-break hyphens, or slightly clipped words. If an OCR line clearly represents the SAME dialogue despite OCR mistakes, MATCH IT!
3. EXACT MEANING & ACCURACY FIRST — NEVER GUESS OR SWAP: Do NOT assign a dialogue from a different sentence or shift indices by ±1 just to fill slots. Verify core words/meaning genuinely match the chosen "en" line! If an OCR item is a tiny floating note, stray above-bubble label, unscripted SFX, credits, noise, or gibberish, OMIT it. It is far better to omit an uncertain line than to paste the wrong dialogue into a bubble!
4. ONE-TO-ONE BEST MATCH: Each "ocrId" can match at most ONE "scriptPos", and each "scriptPos" can match at most ONE "ocrId".
5. STRICT CHRONOLOGICAL TIE-BREAKER: If short common lines (like "AH", "OH", "WHAT?", "WAIT!", "YEAH") appear multiple times in "scriptLines", use ONLY immediately surrounding high-confidence matched anchors (strictly monotonic order!) to pick the exact "scriptPos". If ambiguous, OMIT it!
${orderGuidance}

OCR DIALOGUES:
${JSON.stringify(ocrDialogues)}

CHAPTER SCRIPT LINES (1-based "pos"):
${JSON.stringify(scriptLines)}

OUTPUT FORMAT:
Return ONLY a JSON array of matched objects: [{"ocrId": number, "scriptPos": number}]
Omit all unmatched or uncertain OCR items. No markdown, no explanation.`;
}

function parseMatchesArrayFromText(rawText: string): Array<{ ocrId: number; scriptPos: number }> {
  const cleaned = (rawText || '[]')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: any[] = [];
  try {
    parsed = JSON.parse(cleaned || '[]');
  } catch {
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        parsed = JSON.parse(arrMatch[0]);
      } catch {
        parsed = [];
      }
    }
  }

  return Array.isArray(parsed)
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
}

async function callDirectGeminiMatchApi(
  apiKey: string,
  model: string,
  ocrDialogues: Array<{ id: number; page: string; text: string }>,
  scriptLines: Array<{ pos: number; en: string }>,
  isSinglePage: boolean,
  pageOrderHint: number
): Promise<Array<{ ocrId: number; scriptPos: number }>> {
  const prompt = buildDirectOcrMatchPrompt(ocrDialogues, scriptLines, isSinglePage, pageOrderHint);
  const candidateModels = Array.from(
    new Set([model || PRIMARY_GEMINI_MODEL, PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL])
  );

  const runDirectFetch = async (targetModel: string, withJsonConfig: boolean) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body: any = {
      contents: [{ parts: [{ text: prompt }] }],
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      ],
      ...(withJsonConfig
        ? { generationConfig: { responseMimeType: 'application/json', temperature: 0 } }
        : { generationConfig: { temperature: 0 } }),
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const rawText = await res.text();
    let json: any = {};
    try {
      json = rawText ? JSON.parse(rawText) : {};
    } catch {
      const err = new Error(rawText || `HTTP ${res.status}`);
      (err as any).status = res.status;
      throw err;
    }

    if (!res.ok || json?.error) {
      const err = new Error(json?.error?.message || `HTTP ${res.status}`);
      (err as any).status = res.status;
      throw err;
    }

    const outText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    return parseMatchesArrayFromText(outText);
  };

  let lastErr: any = null;
  for (let mi = 0; mi < candidateModels.length; mi++) {
    const candidateModel = candidateModels[mi];
    try {
      return await runDirectFetch(candidateModel, true);
    } catch (err: any) {
      lastErr = err;
      if (isInvalidKeyError(err) || isRateLimitError(err)) {
        throw err;
      }
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('invalid') || msg.includes('400') || msg.includes('mime') || msg.includes('safety')) {
        try {
          return await runDirectFetch(candidateModel, false);
        } catch (retryErr: any) {
          lastErr = retryErr;
          if (isInvalidKeyError(retryErr) || isRateLimitError(retryErr)) {
            throw retryErr;
          }
        }
      }
      if (mi < candidateModels.length - 1 || isHighDemandOrOverloadError(lastErr)) {
        console.warn(`Direct Gemini match failed on ${candidateModel}, trying fallback:`, lastErr?.message || lastErr);
      }
    }
  }
  throw lastErr;
}

/**
 * Matches PP-OCR detected bubble dialogues against the chapter script's English L dialogues
 * using the configured translation API key & gemini-3.5-flash-lite.
 * Strictly skips (returns null) if NO translation API key is configured or if inputs are empty.
 * Returns a Map<ocrId, scriptPos> (1-based script position) on success.
 */
export const matchOcrDialoguesWithScriptAI = async ({
  ocrDialogues,
  scriptLines,
  isSinglePage = false,
  pageOrderHint = 0.5,
  manualMode = false,
}: {
  ocrDialogues: OcrMatchInputItem[];
  scriptLines: ScriptLine[];
  isSinglePage?: boolean;
  pageOrderHint?: number;
  manualMode?: boolean;
}): Promise<Map<number, number> | null> => {
  const validKeys = getRotatedApiKeys(0);
  const nonEmptyKeys = validKeys.filter(Boolean);

  // Strict requirement: If user hasn't added a translation API key, do NOT perform AI matching
  if (nonEmptyKeys.length === 0) {
    return null;
  }

  if (!ocrDialogues || ocrDialogues.length === 0 || !scriptLines || scriptLines.length === 0) {
    return null;
  }

  const selectedModel = PRIMARY_GEMINI_MODEL;

  const hasAnyLText = scriptLines.some((line) => Boolean(line.lText && line.lText.trim()));
  const lStartRegex = /^(?:(?:L|O)\s*(?:_?\d+\s*[:._=-]?|[:._=-])|(?:RAW|ORIGINAL|ORIG|SRC|SOURCE|ENG|EN|LITERAL)\s*(?:_?\d*)?\s*[:._=-])/i;

  const scriptByPos = new Map<number, { pos: number; en: string }>();
  const formattedScript: Array<{ pos: number; en: string }> = [];

  scriptLines.forEach((line, idx) => {
    const pos = idx + 1;
    const rawL = line.lText ? line.lText.trim() : '';
    const rawMain = line.text ? line.text.trim() : '';

    let en = '';
    if (rawL) {
      // Strictly match using the L (English) line, never TL
      en = cleanEnglishLOnly(rawL);
    } else if (rawMain && lStartRegex.test(rawMain)) {
      en = cleanEnglishLOnly(rawMain);
    } else if (!hasAnyLText && rawMain) {
      // Monolingual English script without L/TL split
      en = cleanEnglishLOnly(rawMain);
    }

    if (en) {
      const item = { pos, en };
      scriptByPos.set(pos, item);
      formattedScript.push(item);
    }
  });

  if (formattedScript.length === 0) {
    return null;
  }

  const formattedOcr = ocrDialogues.map((item) => ({
    id: item.id,
    page: item.page,
    text: (item.text || '').trim(),
  }));

  let lastError: any = null;
  const maxAttempts = Math.max(validKeys.length, 2);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const keyToUse = validKeys[attempt % validKeys.length];
    try {
      await waitForKeyDelay(keyToUse, 800);

      let rawMatches: Array<{ ocrId: number; scriptPos: number }> = [];

      try {
        const res = await fetch('/api/gemini/match-ocr-script', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ocrDialogues: formattedOcr,
            scriptLines: formattedScript,
            model: selectedModel,
            apiKey: keyToUse,
            apiKeys: nonEmptyKeys,
            isSinglePage,
            pageOrderHint,
          }),
        });

        const rawResText = await res.text();
        let data: any = {};
        try {
          data = rawResText ? JSON.parse(rawResText) : {};
        } catch {
          const err = new Error(rawResText || `HTTP ${res.status}`);
          (err as any).status = res.status;
          throw err;
        }
        if (!res.ok) {
          const err = new Error(data?.error || `HTTP ${res.status}: Failed to match OCR dialogues with script`);
          (err as any).status = res.status;
          throw err;
        }

        markApiKeySuccess(keyToUse);
        rawMatches = Array.isArray(data.matches) ? data.matches : [];
      } catch (serverErr: any) {
        markApiKeyFailure(keyToUse, serverErr);
        console.warn('Backend /api/gemini/match-ocr-script failed, trying direct Gemini API fallback:', serverErr);
        rawMatches = await callDirectGeminiMatchApi(
          keyToUse,
          selectedModel,
          formattedOcr,
          formattedScript,
          isSinglePage,
          pageOrderHint
        );
        markApiKeySuccess(keyToUse);
      }

      const validOcrIds = new Set(formattedOcr.map((o) => o.id));
      const ocrById = new Map(formattedOcr.map((o) => [o.id, o]));

      // Step 1: Score every AI-proposed pair & strictly reject hallucinated / wrong-dialogue swaps
      interface ScoredMatch {
        ocrId: number;
        scriptPos: number;
        simScore: number;
        containment: number;
        exactNorm: boolean;
      }

      const scoredCandidates: ScoredMatch[] = [];
      for (const m of rawMatches) {
        if (!validOcrIds.has(m.ocrId)) continue;
        const scriptItem = scriptByPos.get(m.scriptPos);
        if (!scriptItem) continue;

        const ocrItem = ocrById.get(m.ocrId);
        const metrics = computeOcrMatchMetrics(ocrItem?.text || '', scriptItem.en);
        const maxLen = Math.max(metrics.normOcrLen, metrics.normScriptLen);
        const minLen = Math.min(metrics.normOcrLen, metrics.normScriptLen);

        let isValidMatch = false;
        if (metrics.exactNorm) {
          isValidMatch = true;
        } else if (maxLen >= 10) {
          // Allow partial cut-seam bubbles via strong containment, otherwise require clear text overlap
          isValidMatch =
            metrics.simScore >= (manualMode ? 0.30 : 0.36) ||
            (minLen >= (manualMode ? 5 : 7) &&
              metrics.containment >= (manualMode ? 0.56 : 0.64) &&
              metrics.tokenOverlap >= (manualMode ? 0.18 : 0.25));
        } else if (maxLen >= 5) {
          isValidMatch =
            metrics.simScore >= (manualMode ? 0.34 : 0.46) ||
            (minLen >= (manualMode ? 3 : 4) && metrics.containment >= (manualMode ? 0.54 : 0.78));
        } else {
          // Very short vocalizations ("AH", "OH", "NO", "WAIT", "WHAT") must match closely, with OCR-drop tolerance in manualMode
          isValidMatch =
            metrics.simScore >= (manualMode ? 0.46 : 0.66) ||
            (manualMode && minLen >= 2 && metrics.containment >= 0.65);
        }

        if (!isValidMatch) continue;
        scoredCandidates.push({
          ocrId: m.ocrId,
          scriptPos: m.scriptPos,
          simScore: metrics.simScore,
          containment: metrics.containment,
          exactNorm: metrics.exactNorm,
        });
      }

      // Step 2: Conflict-free 1-to-1 greedy allocation (highest similarity always wins both ocrId & scriptPos)
      scoredCandidates.sort((a, b) => {
        if (b.simScore !== a.simScore) return b.simScore - a.simScore;
        if (b.containment !== a.containment) return b.containment - a.containment;
        return a.ocrId - b.ocrId;
      });

      const usedOcr = new Set<number>();
      const usedScript = new Set<number>();
      const allocated: ScoredMatch[] = [];

      for (const cand of scoredCandidates) {
        if (usedOcr.has(cand.ocrId) || usedScript.has(cand.scriptPos)) continue;
        usedOcr.add(cand.ocrId);
        usedScript.add(cand.scriptPos);
        allocated.push(cand);
      }

      // Helper: detect if a short script line appears multiple times in the script (high swap risk!)
      const normScriptCounts = new Map<string, number>();
      for (const item of formattedScript) {
        const key = normalizeForOcrMatch(item.en).replace(/\s+/g, '');
        if (key) normScriptCounts.set(key, (normScriptCounts.get(key) || 0) + 1);
      }
      const isDuplicateShortLine = (scriptPos: number) => {
        const item = scriptByPos.get(scriptPos);
        if (!item) return false;
        const key = normalizeForOcrMatch(item.en).replace(/\s+/g, '');
        return key.length <= 12 && (normScriptCounts.get(key) || 0) >= 2;
      };

      // Step 3: Monotonic reading-order outlier rejection (drops stray cross-page/wrong-speaker jumps!)
      allocated.sort((a, b) => a.ocrId - b.ocrId);
      const isReliableAnchor = (m: ScoredMatch) =>
        (m.exactNorm || m.simScore >= 0.62) && !isDuplicateShortLine(m.scriptPos);

      const resultMap = new Map<number, number>();
      if (allocated.length >= 3) {
        // Compute longest increasing anchor sequence indices so a single bad high-score duplicate can't become an anchor
        const anchorIndices: number[] = [];
        for (let i = 0; i < allocated.length; i++) {
          if (isReliableAnchor(allocated[i])) anchorIndices.push(i);
        }

        // Keep anchors that form a strictly monotonic chain
        const keptAnchors = new Set<number>();
        if (anchorIndices.length >= 2) {
          const dp = new Int32Array(anchorIndices.length).fill(1);
          const prev = new Int32Array(anchorIndices.length).fill(-1);
          let bestEnd = 0;
          for (let i = 0; i < anchorIndices.length; i++) {
            const curPos = allocated[anchorIndices[i]].scriptPos;
            for (let j = 0; j < i; j++) {
              if (allocated[anchorIndices[j]].scriptPos < curPos && dp[j] + 1 > dp[i]) {
                dp[i] = dp[j] + 1;
                prev[i] = j;
              }
            }
            if (dp[i] > dp[bestEnd]) bestEnd = i;
          }
          let cur = bestEnd;
          while (cur !== -1) {
            keptAnchors.add(anchorIndices[cur]);
            cur = prev[cur];
          }
        } else if (anchorIndices.length === 1) {
          keptAnchors.add(anchorIndices[0]);
        }

        const anchorList = Array.from(keptAnchors).sort((a, b) => a - b);
        for (let i = 0; i < allocated.length; i++) {
          const m = allocated[i];
          const dupShort = isDuplicateShortLine(m.scriptPos);
          const strongKeepThreshold = manualMode ? 0.46 : 0.84;
          if (keptAnchors.has(i) || (!dupShort && m.simScore >= strongKeepThreshold)) {
            resultMap.set(m.ocrId, m.scriptPos);
            continue;
          }

          // In manualMode, keep local side-by-side swaps (e.g. RTL connected bubbles sorted LTR)
          const hasCloseLocalNeighbor =
            manualMode &&
            ((i > 0 && Math.abs(allocated[i - 1].scriptPos - m.scriptPos) <= 2 && Math.abs(allocated[i - 1].ocrId - m.ocrId) <= 2) ||
              (i < allocated.length - 1 && Math.abs(allocated[i + 1].scriptPos - m.scriptPos) <= 2 && Math.abs(allocated[i + 1].ocrId - m.ocrId) <= 2));
          if (hasCloseLocalNeighbor && m.simScore >= 0.34) {
            resultMap.set(m.ocrId, m.scriptPos);
            continue;
          }

          // Find nearest monotonic anchors before & after reading position i
          let prevAIdx = -1;
          let nextAIdx = -1;
          for (const aIdx of anchorList) {
            if (aIdx < i) prevAIdx = aIdx;
            else if (aIdx > i && nextAIdx === -1) nextAIdx = aIdx;
          }

          let outOfOrder = false;
          if (prevAIdx !== -1 && nextAIdx !== -1) {
            const prevPos = allocated[prevAIdx].scriptPos;
            const nextPos = allocated[nextAIdx].scriptPos;
            const tightBracket = nextPos - prevPos <= Math.max(4, (nextAIdx - prevAIdx) + 2);
            if (tightBracket) {
              if (m.scriptPos <= prevPos || m.scriptPos >= nextPos) {
                outOfOrder = !manualMode || m.simScore < 0.38 || Math.abs(m.scriptPos - prevPos) > 4;
              }
            } else {
              const slack = dupShort ? (manualMode ? 4 : 0) : (manualMode ? 10 : 2);
              if (m.scriptPos < prevPos - slack || m.scriptPos > nextPos + slack) {
                outOfOrder = true;
              }
            }
          } else if (prevAIdx !== -1) {
            const span = Math.max(manualMode ? 18 : 6, (i - prevAIdx) * 3 + 4);
            const prevPos = allocated[prevAIdx].scriptPos;
            if (m.scriptPos < prevPos - (dupShort ? (manualMode ? 3 : 0) : 4) || m.scriptPos > prevPos + span) {
              if (dupShort || m.simScore < (manualMode ? 0.44 : 0.72)) outOfOrder = true;
            }
          } else if (nextAIdx !== -1) {
            const span = Math.max(manualMode ? 18 : 6, (nextAIdx - i) * 3 + 4);
            const nextPos = allocated[nextAIdx].scriptPos;
            if (m.scriptPos > nextPos + (dupShort ? (manualMode ? 3 : 0) : 4) || m.scriptPos < nextPos - span) {
              if (dupShort || m.simScore < (manualMode ? 0.44 : 0.72)) outOfOrder = true;
            }
          }

          if (!outOfOrder) {
            resultMap.set(m.ocrId, m.scriptPos);
          }
        }
      } else {
        for (const m of allocated) {
          resultMap.set(m.ocrId, m.scriptPos);
        }
      }

      // Step 4 (manualMode only): Recover user-marked dialogues that AI omitted or got dropped out-of-order
      if (manualMode && resultMap.size < formattedOcr.length) {
        const usedScriptFinal = new Set<number>(resultMap.values());
        const unmatchedOcr = formattedOcr.filter((o) => !resultMap.has(o.id) && o.text.trim().length > 0);
        const unusedScript = formattedScript.filter((s) => !usedScriptFinal.has(s.pos));

        if (unmatchedOcr.length > 0 && unusedScript.length > 0) {
          // 4a. Targeted local fuzzy/containment recovery first (fast, exact, respects reading-order bracket)
          const getBracketForOcrId = (ocrId: number): { minPos: number; maxPos: number } => {
            let prevPos = 1;
            let nextPos = formattedScript[formattedScript.length - 1]?.pos || 99999;
            for (const [mId, mPos] of resultMap.entries()) {
              if (mId < ocrId && mPos > prevPos) prevPos = mPos;
              if (mId > ocrId && mPos < nextPos) nextPos = mPos;
            }
            return { minPos: prevPos, maxPos: nextPos };
          };

          const recoverCandidates: Array<{
            ocrId: number;
            scriptPos: number;
            score: number;
            inBracket: boolean;
          }> = [];

          for (const o of unmatchedOcr) {
            const bracket = getBracketForOcrId(o.id);
            let best: { scriptPos: number; score: number; inBracket: boolean } | null = null;
            for (const s of unusedScript) {
              const metrics = computeOcrMatchMetrics(o.text, s.en);
              const maxLen = Math.max(metrics.normOcrLen, metrics.normScriptLen);
              const minLen = Math.min(metrics.normOcrLen, metrics.normScriptLen);
              const inBracket = s.pos >= bracket.minPos - 2 && s.pos <= bracket.maxPos + 2;
              const nearAnyAnchor =
                resultMap.size === 0 ||
                Array.from(resultMap.values()).some((mPos) => Math.abs(mPos - s.pos) <= 12);

              let ok = false;
              if (metrics.exactNorm) {
                ok = inBracket || !isDuplicateShortLine(s.pos) || nearAnyAnchor;
              } else if (inBracket && maxLen >= 8) {
                ok =
                  metrics.simScore >= 0.34 ||
                  (minLen >= 4 && metrics.containment >= 0.56);
              } else if (inBracket && maxLen >= 4) {
                ok =
                  metrics.simScore >= 0.42 ||
                  (minLen >= 2 && metrics.containment >= 0.60);
              } else if (!inBracket && !isDuplicateShortLine(s.pos) && maxLen >= 8) {
                ok =
                  metrics.simScore >= 0.48 ||
                  (minLen >= 5 && metrics.containment >= 0.72 && metrics.tokenOverlap >= 0.28);
              } else if (!inBracket && nearAnyAnchor && maxLen >= 4) {
                ok =
                  metrics.simScore >= 0.52 ||
                  (minLen >= 4 && metrics.containment >= 0.76);
              }
              if (!ok) continue;

              const rankScore = metrics.simScore + (inBracket ? 0.14 : 0) + (metrics.exactNorm ? 0.25 : 0);
              if (!best || rankScore > best.score) {
                best = { scriptPos: s.pos, score: rankScore, inBracket };
              }
            }
            if (best) {
              recoverCandidates.push({ ocrId: o.id, ...best });
            }
          }

          recoverCandidates.sort((a, b) => b.score - a.score);
          for (const rc of recoverCandidates) {
            if (resultMap.has(rc.ocrId) || usedScriptFinal.has(rc.scriptPos)) continue;
            resultMap.set(rc.ocrId, rc.scriptPos);
            usedScriptFinal.add(rc.scriptPos);
          }

          // 4b. Focused AI second-pass ONLY for remaining unmatched manual marks against unused script lines
          const stillUnmatched = formattedOcr.filter((o) => !resultMap.has(o.id) && o.text.trim().length > 0);
          const stillUnused = formattedScript.filter((s) => !usedScriptFinal.has(s.pos));
          if (stillUnmatched.length > 0 && stillUnused.length > 0 && stillUnmatched.length <= 45) {
            try {
              const retryKeys = getRotatedApiKeys(attempt);
              let retryMatches: Array<{ ocrId: number; scriptPos: number }> = [];
              let serverRetryOk = false;
              try {
                const retryRes = await fetch('/api/gemini/match-ocr-script', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    ocrDialogues: stillUnmatched,
                    scriptLines: stillUnused,
                    model: selectedModel,
                    apiKey: retryKeys[0] || undefined,
                    apiKeys: nonEmptyKeys,
                    isSinglePage,
                    pageOrderHint,
                  }),
                });
                if (retryRes.ok) {
                  const retryJson = await retryRes.json();
                  retryMatches = Array.isArray(retryJson?.matches) ? retryJson.matches : [];
                  serverRetryOk = true;
                }
              } catch {
                // fallback to direct rotated retry below
              }
              if (!serverRetryOk) {
                let lastRetryErr: any = null;
                for (const rk of retryKeys.filter(Boolean)) {
                  try {
                    retryMatches = await callDirectGeminiMatchApi(
                      rk,
                      selectedModel,
                      stillUnmatched,
                      stillUnused,
                      isSinglePage,
                      pageOrderHint
                    );
                    markApiKeySuccess(rk);
                    lastRetryErr = null;
                    break;
                  } catch (rkErr) {
                    markApiKeyFailure(rk, rkErr);
                    lastRetryErr = rkErr;
                  }
                }
                if (lastRetryErr) throw lastRetryErr;
              }
              const retryScored: Array<{ ocrId: number; scriptPos: number; score: number }> = [];
              for (const rm of retryMatches) {
                if (resultMap.has(rm.ocrId) || usedScriptFinal.has(rm.scriptPos)) continue;
                const ocrItem = ocrById.get(rm.ocrId);
                const scriptItem = scriptByPos.get(rm.scriptPos);
                if (!ocrItem || !scriptItem) continue;
                const metrics = computeOcrMatchMetrics(ocrItem.text, scriptItem.en);
                const minLen = Math.min(metrics.normOcrLen, metrics.normScriptLen);
                const maxLen = Math.max(metrics.normOcrLen, metrics.normScriptLen);
                const ok =
                  metrics.exactNorm ||
                  (maxLen >= 8 && (metrics.simScore >= 0.28 || (minLen >= 4 && metrics.containment >= 0.52))) ||
                  (maxLen >= 4 && (metrics.simScore >= 0.36 || (minLen >= 2 && metrics.containment >= 0.62))) ||
                  metrics.simScore >= 0.48;
                if (ok) {
                  retryScored.push({ ocrId: rm.ocrId, scriptPos: rm.scriptPos, score: metrics.simScore + metrics.containment * 0.25 });
                }
              }
              retryScored.sort((a, b) => b.score - a.score);
              for (const r of retryScored) {
                if (resultMap.has(r.ocrId) || usedScriptFinal.has(r.scriptPos)) continue;
                resultMap.set(r.ocrId, r.scriptPos);
                usedScriptFinal.add(r.scriptPos);
              }
            } catch (retryErr) {
              console.warn('Manual-mode second-pass AI match skipped:', retryErr);
            }
          }
        }
      }

      return resultMap;
    } catch (err) {
      markApiKeyFailure(keyToUse, err);
      const readable = extractReadableAiError(err);
      console.warn(`matchOcrDialoguesWithScriptAI attempt ${attempt + 1} failed:`, readable);
      lastError = new Error(readable);
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, 900));
      }
    }
  }

  throw lastError || new Error('Failed to match OCR dialogues with script');
};

export interface MergedScriptSplitGroup {
  scriptPos: number;
  en: string;
  tl: string;
  bubbles: Array<{ ocrId: number; text: string }>;
}

export interface MergedScriptSplitResult {
  scriptPos: number;
  splits: Array<{ ocrId: number; translatedText: string }>;
}

export interface ResolveMergedResult {
  updatedMatches: Map<number, number>;
  overrideTextByOcrId: Map<number, string>;
  splitGroupCount: number;
  splitBubbleCount: number;
}

function getPartContainmentInScript(partText: string, scriptEn: string): number {
  const compactPart = normalizeForOcrMatch(partText).replace(/\s+/g, '');
  const compactScript = normalizeForOcrMatch(scriptEn).replace(/\s+/g, '');
  if (!compactPart || !compactScript) return 0;
  if (compactPart.length > compactScript.length * 1.15) return 0;
  if (compactScript.includes(compactPart)) return 1;
  if (compactPart.length < 4) return 0;
  const n = compactPart.length >= 6 ? 3 : 2;
  return computeContainment(compactPart, compactScript, n);
}

function removeMatchOnceFromCompact(haystack: string, needle: string): string {
  if (!haystack || !needle) return haystack;
  const exactIdx = haystack.indexOf(needle);
  if (exactIdx !== -1) {
    return haystack.slice(0, exactIdx) + ' ' + haystack.slice(exactIdx + needle.length);
  }
  return haystack;
}

function computeResidualContainment(candText: string, existingTexts: string[], scriptEn: string): number {
  const compactCand = normalizeForOcrMatch(candText).replace(/\s+/g, '');
  let residual = normalizeForOcrMatch(scriptEn).replace(/\s+/g, '');
  if (!compactCand || !residual) return 0;

  for (const ex of existingTexts) {
    const compactEx = normalizeForOcrMatch(ex).replace(/\s+/g, '');
    if (!compactEx) continue;
    const before = residual;
    residual = removeMatchOnceFromCompact(residual, compactEx);
    // If exact removal failed, remove shared word tokens once
    if (residual === before) {
      const exWords = normalizeForOcrMatch(ex).split(' ').filter((w) => w.length >= 2);
      for (const w of exWords) {
        residual = removeMatchOnceFromCompact(residual, w);
      }
    }
  }

  const residualCompact = residual.replace(/\s+/g, '');
  if (residualCompact.length < 2) return 0;
  if (residualCompact.includes(compactCand)) return 1;
  if (compactCand.length < 4) return 0;
  const n = compactCand.length >= 6 ? 3 : 2;
  return computeContainment(compactCand, residualCompact, n);
}

function buildDirectSplitMergedPrompt(groups: MergedScriptSplitGroup[]): string {
  return `You are an expert Manga/Manhwa Scanlation Script Un-Merger.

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
${JSON.stringify(groups)}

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
}

function parseSplitResultsFromText(rawText: string): MergedScriptSplitResult[] {
  const cleaned = (rawText || '[]')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: any[] = [];
  try {
    parsed = JSON.parse(cleaned || '[]');
  } catch {
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    if (arrMatch) {
      try {
        parsed = JSON.parse(arrMatch[0]);
      } catch {
        parsed = [];
      }
    }
  }

  return Array.isArray(parsed)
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
}

async function callDirectGeminiSplitMergedApi(
  apiKey: string,
  model: string,
  groups: MergedScriptSplitGroup[]
): Promise<MergedScriptSplitResult[]> {
  const prompt = buildDirectSplitMergedPrompt(groups);
  const candidateModels = Array.from(
    new Set([model || PRIMARY_GEMINI_MODEL, PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL])
  );

  const runDirectFetch = async (targetModel: string, withJsonConfig: boolean) => {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body: any = {
      contents: [{ parts: [{ text: prompt }] }],
      safetySettings: [
        { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
        { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
      ],
      ...(withJsonConfig
        ? { generationConfig: { responseMimeType: 'application/json', temperature: 0 } }
        : { generationConfig: { temperature: 0 } }),
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    const rawText = await res.text();
    let json: any = {};
    try {
      json = rawText ? JSON.parse(rawText) : {};
    } catch {
      const err = new Error(rawText || `HTTP ${res.status}`);
      (err as any).status = res.status;
      throw err;
    }

    if (!res.ok || json?.error) {
      const err = new Error(json?.error?.message || `HTTP ${res.status}`);
      (err as any).status = res.status;
      throw err;
    }

    const outText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    return parseSplitResultsFromText(outText);
  };

  let lastErr: any = null;
  for (let mi = 0; mi < candidateModels.length; mi++) {
    const candidateModel = candidateModels[mi];
    try {
      return await runDirectFetch(candidateModel, true);
    } catch (err: any) {
      lastErr = err;
      if (isInvalidKeyError(err) || isRateLimitError(err)) {
        throw err;
      }
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('invalid') || msg.includes('400') || msg.includes('mime') || msg.includes('safety')) {
        try {
          return await runDirectFetch(candidateModel, false);
        } catch (retryErr: any) {
          lastErr = retryErr;
          if (isInvalidKeyError(retryErr) || isRateLimitError(retryErr)) {
            throw retryErr;
          }
        }
      }
      if (mi < candidateModels.length - 1 || isHighDemandOrOverloadError(lastErr)) {
        console.warn(`Direct Gemini split-merged failed on ${candidateModel}, trying fallback:`, lastErr?.message || lastErr);
      }
    }
  }
  throw lastErr;
}

/**
 * Detects cases where 2+ separately marked connected bubbles on the same page
 * belong to ONE mistakenly merged line in the script, then asks Gemini to split
 * the translated (TL) line cleanly into exact non-overlapping bubble segments.
 */
export const resolveMergedScriptDialoguesAI = async ({
  ocrDialogues,
  scriptLines,
  matchedMap,
}: {
  ocrDialogues: OcrMatchInputItem[];
  scriptLines: ScriptLine[];
  matchedMap: Map<number, number> | null;
}): Promise<ResolveMergedResult> => {
  const updatedMatches = new Map<number, number>(matchedMap ? matchedMap.entries() : []);
  const overrideTextByOcrId = new Map<number, string>();

  const emptyResult: ResolveMergedResult = {
    updatedMatches,
    overrideTextByOcrId,
    splitGroupCount: 0,
    splitBubbleCount: 0,
  };

  const validKeys = getRotatedApiKeys(0);
  const nonEmptyKeys = validKeys.filter(Boolean);
  if (nonEmptyKeys.length === 0) return emptyResult;
  if (!ocrDialogues || ocrDialogues.length < 2 || !scriptLines || scriptLines.length === 0) {
    return emptyResult;
  }

  const hasAnyLText = scriptLines.some((line) => Boolean(line.lText && line.lText.trim()));
  const lStartRegex = /^(?:(?:L|O)\s*(?:_?\d+\s*[:._=-]?|[:._=-])|(?:RAW|ORIGINAL|ORIG|SRC|SOURCE|ENG|EN|LITERAL)\s*(?:_?\d*)?\s*[:._=-])/i;

  const scriptByPos = new Map<number, { pos: number; en: string; tl: string; compactEn: string }>();
  scriptLines.forEach((line, idx) => {
    const pos = idx + 1;
    const rawL = line.lText ? line.lText.trim() : '';
    const rawMain = line.text ? line.text.trim() : '';
    let en = '';
    if (rawL) {
      en = cleanEnglishLOnly(rawL);
    } else if (rawMain && lStartRegex.test(rawMain)) {
      en = cleanEnglishLOnly(rawMain);
    } else if (!hasAnyLText && rawMain) {
      en = cleanEnglishLOnly(rawMain);
    }
    const tl = rawMain || en;
    const compactEn = normalizeForOcrMatch(en).replace(/\s+/g, '');
    if (en && tl && compactEn.length >= 6) {
      scriptByPos.set(pos, { pos, en, tl, compactEn });
    }
  });

  if (scriptByPos.size === 0) return emptyResult;

  const ocrById = new Map(ocrDialogues.map((o) => [o.id, o]));
  const unmatchedIds = ocrDialogues
    .filter((o) => !updatedMatches.has(o.id) && (o.text || '').trim().length > 0)
    .map((o) => o.id);

  if (unmatchedIds.length === 0) return emptyResult;

  // Build candidate merged groups strictly on the same page
  const groupMembersByScriptPos = new Map<number, number[]>();
  const usedScriptPositions = new Set<number>(updatedMatches.values());
  const assignedUnmatched = new Set<number>();

  // Case A: An already-matched bubble on the same page + 1 or more unmatched bubbles belonging to the SAME merged script line
  const matchedByScriptPos = new Map<number, number[]>();
  for (const [oId, sPos] of updatedMatches.entries()) {
    const arr = matchedByScriptPos.get(sPos) || [];
    arr.push(oId);
    matchedByScriptPos.set(sPos, arr);
  }

  for (const uId of unmatchedIds) {
    const uItem = ocrById.get(uId);
    if (!uItem) continue;
    const compactU = normalizeForOcrMatch(uItem.text).replace(/\s+/g, '');
    if (compactU.length < 2) continue;

    let bestCandidate: { scriptPos: number; score: number } | null = null;

    for (const [sPos, mIds] of matchedByScriptPos.entries()) {
      const sItem = scriptByPos.get(sPos);
      if (!sItem) continue;

      const samePageIds = mIds.filter((id) => ocrById.get(id)?.page === uItem.page);
      if (samePageIds.length === 0) continue;

      // Require nearby reading order on the same page
      const minDist = Math.min(...samePageIds.map((id) => Math.abs(id - uId)));
      if (minDist > 5) continue;

      // Don't attach if script line is too short to realistically hold multiple bubbles
      const existingGroupIds = Array.from(new Set([...samePageIds, ...(groupMembersByScriptPos.get(sPos) || [])]));
      const existingTexts = existingGroupIds.map((id) => ocrById.get(id)?.text || '').filter(Boolean);
      const existingCompactLen = existingTexts.reduce(
        (sum, t) => sum + normalizeForOcrMatch(t).replace(/\s+/g, '').length,
        0
      );
      if (sItem.compactEn.length < existingCompactLen + Math.max(2, Math.floor(compactU.length * 0.45))) {
        continue;
      }

      // Check containment of U in the full script line AND in the residual uncovered part
      const fullContain = getPartContainmentInScript(uItem.text, sItem.en);
      const minFullContain = compactU.length >= 4 ? 0.56 : 1;
      if (fullContain < minFullContain) continue;

      const residualContain = computeResidualContainment(uItem.text, existingTexts, sItem.en);
      const minResidualContain = compactU.length >= 4 ? 0.54 : 1;
      if (residualContain < minResidualContain) continue;

      const sortedCombined = [...existingGroupIds, uId].sort((a, b) => a - b);
      const combinedText = sortedCombined.map((id) => ocrById.get(id)?.text || '').join(' ');
      const existingCombinedText = [...existingGroupIds].sort((a, b) => a - b).map((id) => ocrById.get(id)?.text || '').join(' ');
      const baseMetrics = computeOcrMatchMetrics(existingCombinedText, sItem.en);
      const newMetrics = computeOcrMatchMetrics(combinedText, sItem.en);

      // Must genuinely improve match against the merged script line
      if (newMetrics.simScore < baseMetrics.simScore + 0.03 && newMetrics.containment < baseMetrics.containment + 0.04 && newMetrics.simScore < 0.72) {
        continue;
      }

      const rankScore =
        residualContain * 0.45 +
        fullContain * 0.25 +
        (newMetrics.simScore - baseMetrics.simScore) * 0.6 +
        Math.max(0, 5 - minDist) * 0.04;

      if (!bestCandidate || rankScore > bestCandidate.score) {
        bestCandidate = { scriptPos: sPos, score: rankScore };
      }
    }

    if (bestCandidate) {
      const baseIds = matchedByScriptPos.get(bestCandidate.scriptPos) || [];
      const existing = groupMembersByScriptPos.get(bestCandidate.scriptPos) || [...baseIds];
      if (!existing.includes(uId)) existing.push(uId);
      groupMembersByScriptPos.set(bestCandidate.scriptPos, existing);
      assignedUnmatched.add(uId);
    }
  }

  // Case B: 2+ unmatched bubbles on the same page sharing ONE unused script line
  const remainingUnmatched = unmatchedIds.filter((id) => !assignedUnmatched.has(id));
  if (remainingUnmatched.length >= 2) {
    const byPage = new Map<string, number[]>();
    for (const id of remainingUnmatched) {
      const page = ocrById.get(id)?.page || '';
      const arr = byPage.get(page) || [];
      arr.push(id);
      byPage.set(page, arr);
    }

    for (const [, pageIds] of byPage.entries()) {
      pageIds.sort((a, b) => a - b);
      if (pageIds.length < 2) continue;

      for (const [sPos, sItem] of scriptByPos.entries()) {
        if (usedScriptPositions.has(sPos) || groupMembersByScriptPos.has(sPos)) continue;
        if (sItem.compactEn.length < 10) continue;

        const matchingParts: number[] = [];
        const pickedTexts: string[] = [];
        for (const uId of pageIds) {
          if (assignedUnmatched.has(uId)) continue;
          const uItem = ocrById.get(uId);
          if (!uItem) continue;
          const compactU = normalizeForOcrMatch(uItem.text).replace(/\s+/g, '');
          if (compactU.length < 2 || compactU.length >= sItem.compactEn.length * 0.92) continue;
          if (matchingParts.length > 0 && uId - matchingParts[matchingParts.length - 1] > 5) continue;

          const fullContain = getPartContainmentInScript(uItem.text, sItem.en);
          if (fullContain < (compactU.length >= 4 ? 0.56 : 1)) continue;
          const residualContain = computeResidualContainment(uItem.text, pickedTexts, sItem.en);
          if (residualContain < (compactU.length >= 4 ? 0.54 : 1)) continue;

          matchingParts.push(uId);
          pickedTexts.push(uItem.text);
        }

        if (matchingParts.length >= 2) {
          const combinedText = pickedTexts.join(' ');
          const combinedMetrics = computeOcrMatchMetrics(combinedText, sItem.en);
          if (combinedMetrics.simScore >= 0.55 || combinedMetrics.containment >= 0.74) {
            groupMembersByScriptPos.set(sPos, matchingParts);
            usedScriptPositions.add(sPos);
            matchingParts.forEach((id) => assignedUnmatched.add(id));
          }
        }
      }
    }
  }

  const groups: MergedScriptSplitGroup[] = [];
  for (const [sPos, ids] of groupMembersByScriptPos.entries()) {
    const uniqueSortedIds = Array.from(new Set(ids)).sort((a, b) => a - b);
    if (uniqueSortedIds.length < 2) continue;
    const sItem = scriptByPos.get(sPos);
    if (!sItem) continue;
    const bubbles = uniqueSortedIds
      .map((id) => ({ ocrId: id, text: (ocrById.get(id)?.text || '').trim() }))
      .filter((b) => b.text.length > 0);
    if (bubbles.length >= 2) {
      groups.push({
        scriptPos: sPos,
        en: sItem.en,
        tl: sItem.tl,
        bubbles,
      });
    }
  }

  if (groups.length === 0) return emptyResult;

  const selectedModel = PRIMARY_GEMINI_MODEL;
  let splitResults: MergedScriptSplitResult[] = [];

  for (let attempt = 0; attempt < Math.max(validKeys.length, 2); attempt++) {
    const keyToUse = validKeys[attempt % validKeys.length];
    try {
      await waitForKeyDelay(keyToUse, 400);
      try {
        const res = await fetch('/api/gemini/split-merged-dialogues', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            groups,
            model: selectedModel,
            apiKey: keyToUse,
            apiKeys: nonEmptyKeys,
          }),
        });
        const rawResText = await res.text();
        let data: any = {};
        try {
          data = rawResText ? JSON.parse(rawResText) : {};
        } catch {
          const err = new Error(rawResText || `HTTP ${res.status}`);
          (err as any).status = res.status;
          throw err;
        }
        if (!res.ok) {
          const err = new Error(data?.error || `HTTP ${res.status}: Failed to split merged dialogues`);
          (err as any).status = res.status;
          throw err;
        }
        markApiKeySuccess(keyToUse);
        splitResults = Array.isArray(data.results) ? data.results : [];
      } catch (serverErr: any) {
        markApiKeyFailure(keyToUse, serverErr);
        console.warn('Backend /api/gemini/split-merged-dialogues failed, trying direct Gemini fallback:', serverErr);
        splitResults = await callDirectGeminiSplitMergedApi(keyToUse, selectedModel, groups);
        markApiKeySuccess(keyToUse);
      }
      break;
    } catch (err) {
      markApiKeyFailure(keyToUse, err);
      if (attempt < Math.max(validKeys.length, 2) - 1) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  let splitGroupCount = 0;
  let splitBubbleCount = 0;
  const groupByScriptPos = new Map(groups.map((g) => [g.scriptPos, g]));

  for (const res of splitResults) {
    const group = groupByScriptPos.get(res.scriptPos);
    if (!group) continue;
    const validIds = new Set(group.bubbles.map((b) => b.ocrId));
    const seenIds = new Set<number>();
    const cleanSplits = res.splits.filter((s) => {
      if (!validIds.has(s.ocrId) || seenIds.has(s.ocrId)) return false;
      const text = (s.translatedText || '').trim();
      if (!text) return false;
      seenIds.add(s.ocrId);
      return true;
    });

    if (cleanSplits.length < 2) continue;

    for (const s of cleanSplits) {
      updatedMatches.set(s.ocrId, group.scriptPos);
      overrideTextByOcrId.set(s.ocrId, s.translatedText.trim());
    }
    splitGroupCount++;
    splitBubbleCount += cleanSplits.length;
  }

  return {
    updatedMatches,
    overrideTextByOcrId,
    splitGroupCount,
    splitBubbleCount,
  };
};


