import { GoogleGenAI } from '@google/genai';
import { MangaChapter, ScriptLine } from '../types';
import { getZipFileNames, getZipImageBase64 } from './zipService';
import { sortPageNames, parseScriptContent, normalizeText } from '../utils';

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

export const getAiSettings = (): AiSettings => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AI_SETTINGS);
    if (!raw) return DEFAULT_AI_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
      apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : []
    };
  } catch (err) {
    console.error('Failed to parse AI settings, using default', err);
    return DEFAULT_AI_SETTINGS;
  }
};

export const saveAiSettings = (settings: AiSettings): void => {
  try {
    localStorage.setItem(STORAGE_KEY_AI_SETTINGS, JSON.stringify(settings));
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

export const aiCleanAndFixChapterScript = async (
  scriptLines: ScriptLine[],
  settings: AiSettings,
  chapterName?: string,
  targetModel: string = 'gemini-3.5-flash-lite',
  chapterFile?: File
): Promise<ScriptLine[]> => {
  const validKeys = settings.apiKeys.map(k => k.trim()).filter(Boolean);
  if (validKeys.length === 0) {
    throw new Error('No Gemini API Key found. Please add at least 1 API key in AI OCR Settings or Import window.');
  }

  if (!scriptLines || scriptLines.length === 0) {
    throw new Error('Script is empty. Please select or import a script to scan and fix.');
  }

  const apiKey = validKeys[0];
  const ai = new GoogleGenAI({ apiKey });

  // 1. Extract sample chapter page images for visual character & speaker identification if chapter file is provided
  const imageParts: any[] = [];
  if (chapterFile) {
    try {
      const pageFiles = await getZipFileNames(chapterFile);
      if (pageFiles.length > 0) {
        const sortedPages = sortPageNames(pageFiles);
        const totalPgs = sortedPages.length;
        const sampleIndices = new Set<number>();
        
        if (totalPgs <= 6) {
          for (let i = 0; i < totalPgs; i++) sampleIndices.add(i);
        } else {
          sampleIndices.add(0);
          sampleIndices.add(Math.floor(totalPgs * 0.2));
          sampleIndices.add(Math.floor(totalPgs * 0.4));
          sampleIndices.add(Math.floor(totalPgs * 0.6));
          sampleIndices.add(Math.floor(totalPgs * 0.8));
          sampleIndices.add(totalPgs - 1);
        }

        const samplePages = Array.from(sampleIndices).map(idx => sortedPages[idx]);

        for (let i = 0; i < samplePages.length; i++) {
          const pName = samplePages[i];
          const imgData = await getZipImageBase64(chapterFile, pName);
          if (imgData) {
            imageParts.push({ text: `--- CHAPTER PAGE VISUAL REFERENCE (${pName}) ---` });
            imageParts.push({
              inlineData: {
                mimeType: imgData.mimeType,
                data: imgData.base64
              }
            });
          }
        }
      }
    } catch (err) {
      console.warn("Could not load chapter images for AI script scan:", err);
    }
  }

  const rawTextDump = scriptLines.map((l, i) => `Dialogue ${i + 1}: ${l.text}${l.lText ? ` [Original/Raw: ${l.lText}]` : ''}`).join('\n');

  const promptText = `You are an Elite Manga/Comic Story Director, Character Analyst, and Localization Editor.
Chapter Context: "${chapterName || 'Manga Chapter'}".
Target Style: Natural Hinglish (Hindi in Roman script) or English as provided.

YOUR MISSION:
Perform a deep story & character scan of this chapter. Understand WHAT IS HAPPENING IN THE STORY, WHO IS SPEAKING EACH DIALOGUE, WHAT THEIR GENDER IS, WHO THEY ARE SPEAKING TO, AND WHAT THAT LISTENER'S GENDER IS. Then, edit and rewrite the script dialogues to fix all gender mistakes, correct out-of-order dialogue positions, split merged lines, remove non-typesetting trash, and re-number serial numbers sequentially.

EXECUTE THIS 4-STEP ANALYSIS IN YOUR MIND:

STEP 1: CHAPTER PLOT & CHARACTER DISCOVERY
- What is happening in this scene/chapter story?
- Who are all the characters appearing in the images/dialogues? Identify each character's Name/Role and Gender (Male / Female / Group).

STEP 2: SPEAKER & LISTENER GENDER MATCHING (WHO IS SPEAKING TO WHOM)
For EVERY single dialogue line in chronological sequence:
- Identify WHO IS SPEAKING (Speaker Name + Speaker Gender: Male or Female).
- Identify WHO IS RECEIVING / BEING SPOKEN TO (Listener Name + Listener Gender: Male or Female).

STEP 3: DIALOGUE EDITING & GRAMMAR/GENDER CORRECTION
Edit every dialogue line so that verbs, pronouns, possessives, and Hinglish gender inflections match BOTH the Speaker's Gender AND Listener's Gender 100% accurately:
- MALE SPEAKER (Hinglish): "main aa raha hoon", "main karoonga", "main gaya tha", "mera kaam", "main soch raha tha".
- FEMALE SPEAKER (Hinglish): "main aa rahi hoon", "main karoongi", "main gayi thi", "meri baat", "main soch rahi thi".
- ADDRESSING MALE LISTENER: "tum kaise ho?", "kya hua bhai?", "aao", "tumhe kya hua?".
- ADDRESSING FEMALE LISTENER: "tum kaisi ho?", "suno", "tumhaari wajah se", "ladki".
- POSITION / ORDER FIX: If dialogues are swapped, inverted, or out of reading order (aage-piche), re-order them so the dialogue flow matches natural chronological comic reading order.
- SPLIT MERGED DIALOGUES: If 2 dialogues from different speakers or bubbles got merged into 1 line, split them into two separate dialogue items.
- REMOVE TRASH: Delete SFX tags (e.g. [SFX: ...]), OCR noise, page numbers, watermark notes, or non-dialogue garbage.

STEP 4: SEQUENTIAL SERIAL NUMBERING
- Re-number the final dialogue items serially starting strictly from 1 to N ("1", "2", "3", ...).

STRICT OUTPUT FORMAT REQUIREMENT:
Return ONLY a valid JSON array of objects. Do NOT include markdown commentary or codeblock wrappers outside the JSON:
[
  {
    "index": "1",
    "text": "Corrected dialogue text 1",
    "lText": "Original/raw text 1 (optional)"
  },
  {
    "index": "2",
    "text": "Corrected dialogue text 2"
  }
]

INPUT DIALOGUE LINES TO SCAN & EDIT:
${rawTextDump}`;

  const candidateModels = [
    targetModel,
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-2.5-flash',
    'gemini-3.8-flash'
  ];

  let lastError: any = null;

  for (const model of candidateModels) {
    try {
      await waitForKeyDelay(apiKey, 1500);
      const response = await ai.models.generateContent({
        model,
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

      const responseText = response.text || '';
      const jsonMatch = responseText.match(/\[\s*\{[\s\S]*\}\s*\]/);
      const jsonStr = jsonMatch ? jsonMatch[0] : responseText.trim();
      
      const parsedArr = JSON.parse(jsonStr);

      if (Array.isArray(parsedArr) && parsedArr.length > 0) {
        const cleanedResult: ScriptLine[] = parsedArr
          .filter((item: any) => item && typeof item.text === 'string' && item.text.trim())
          .map((item: any, idx: number) => ({
            index: (idx + 1).toString(),
            text: normalizeText(item.text),
            ...(item.lText ? { lText: normalizeText(item.lText) } : {})
          }));

        if (cleanedResult.length > 0) {
          return cleanedResult;
        }
      }
    } catch (err: any) {
      console.warn(`AI deep script scan failed with model ${model}:`, err);
      lastError = err;
    }
  }

  throw new Error(`AI Chapter Scan failed: ${lastError?.message || 'Could not parse response from Gemini'}`);
};
