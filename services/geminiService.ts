import { GoogleGenAI, Type } from '@google/genai';
import { MangaChapter, ScriptLine } from '../types';
import { getZipFileNames, getZipImageBase64 } from './zipService';
import { sortPageNames, parseScriptContent, normalizeText } from '../utils';

export interface DetectedBubble {
  x: number;
  y: number;
  width: number;
  height: number;
  originalText?: string;
}

export const detectSpeechBubblesWithGemini = async (
  imageBase64: string,
  mimeType: string = 'image/png',
  readingMode: 'manga' | 'webtoon' = 'manga',
  apiKey?: string
): Promise<DetectedBubble[]> => {
  const keys = getAiSettings().apiKeys;
  const keyToUse = apiKey || (keys.length > 0 ? keys[0] : (process.env.GEMINI_API_KEY || ''));
  if (!keyToUse) {
    throw new Error('Gemini API Key missing. Please set your key in AI Settings.');
  }

  const ai = new GoogleGenAI({ apiKey: keyToUse });
  const modelName = 'gemini-3.8-flash';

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

  const response = await ai.models.generateContent({
    model: modelName,
    contents: [
      {
        role: 'user',
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType,
              data: imageBase64
            }
          }
        ]
      }
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            x: { type: Type.NUMBER, description: 'Center X percentage (0-100)' },
            y: { type: Type.NUMBER, description: 'Center Y percentage (0-100)' },
            width: { type: Type.NUMBER, description: 'Width percentage (1-100)' },
            height: { type: Type.NUMBER, description: 'Height percentage (1-100)' },
            originalText: { type: Type.STRING, description: 'Original text in bubble' }
          },
          required: ['x', 'y', 'width', 'height']
        }
      }
    }
  });

  const text = response.text || '[]';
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
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
];

export const TRANSLATE_MODELS = [
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.7-flash',
  'gemini-3.8-flash',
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
  ocrModel: 'gemini-3.1-flash-lite',
  translateModel: 'gemini-3.8-flash',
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
      apiKeys: keys
    };
  } catch (err) {
    console.error('Failed to parse AI settings, using default', err);
    return DEFAULT_AI_SETTINGS;
  }
};

export const saveAiSettings = (settings: AiSettings): void => {
  try {
    localStorage.setItem(STORAGE_KEY_AI_SETTINGS, JSON.stringify(settings));
    if (settings.apiKeys && settings.apiKeys.length > 0) {
      localStorage.setItem(STORAGE_KEY_API_KEY, settings.apiKeys[0].trim());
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
  const validKeys = settings.apiKeys.map(k => k.trim()).filter(Boolean);
  if (validKeys.length === 0) {
    throw new Error('No Gemini API key configured. Please add at least one key in Settings.');
  }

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

        const ocrSelectedModel = (settings.ocrModel && settings.ocrModel.trim()) || 'gemini-3.1-flash-lite';
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
          model: ocrSelectedModel,
          contents: [
            {
              role: 'user',
              parts: [
                { text: promptText },
                ...imageParts
              ]
            }
          ]
        });

        const outputText = response.text || '';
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
          activeKeyIndex: activeKeyIdx,
          totalKeys,
          ocrModel: ocrSelectedModel,
          message: `OCR (${ocrSelectedModel}): Batch ${completedBatchesCount}/${totalBatches} (${processedPagesCount}/${totalPages} pages) via Key #${activeKeyIdx + 1}...`,
          percent,
        });

        return; // Batch successfully processed
      } catch (err: any) {
        console.warn(`OCR Batch ${batch.batchIndex + 1} attempt failed with ${settings.ocrModel} on Key #${activeKeyIdx + 1}:`, err);
        attempts++;
        // Switch to next API key if available
        activeKeyIdx = (activeKeyIdx + 1) % validKeys.length;
        if (attempts < maxAttempts) {
          await new Promise(r => setTimeout(r, 1500 * attempts));
        } else {
          throw new Error(`OCR failed with model ${settings.ocrModel} for pages ${batch.startPageNum}-${batch.startPageNum + batch.pageNames.length - 1}: ${err?.message || err}`);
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

  const ocrSelectedModel = (settings.ocrModel && settings.ocrModel.trim()) || 'gemini-3.1-flash-lite';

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
