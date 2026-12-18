import { BubbleSelection, MangaChapter, ReadingMode } from '../types';
import { filterAndRenumberScriptLines, parseScriptContent, sortPageNames } from '../utils';
import { detectDialoguesOnPageWithTesseract } from './ocrAutoMarkService';
import { hasTranslationApiKeyConfigured, matchOcrDialoguesWithScriptAI } from './geminiService';
import { getImageBlob, getZipFileNames } from './zipService';

export type ChapterAutoMarkStatus = 'pending' | 'processing' | 'completed' | 'cancelled' | 'error';

export interface ChapterAutoMarkState {
  chapterId: string;
  chapterName: string;
  status: ChapterAutoMarkStatus;
  currentPage: number;
  totalPages: number;
  pageName: string;
  pageProgress: number; // 0 to 100
  addedCount: number;
  statusText: string;
  completedAt?: number;
  bubbleSelections?: Record<string, BubbleSelection[]>;
}

export interface AutoMarkBatchState {
  batchId: string | null;
  isRunning: boolean;
  isCancelled: boolean;
  activeChapterId: string | null;
  activeChapterName: string;
  totalChapters: number;
  completedChapters: number;
  chapterOrder: string[];
  chapterStates: Record<string, ChapterAutoMarkState>;
}

export type UpdateChapterFn = (id: string, data: Partial<MangaChapter>) => void;
export type GetChapterFn = (id: string) => MangaChapter | undefined;

let globalUpdateChapter: UpdateChapterFn | null = null;
let globalGetChapter: GetChapterFn | null = null;

export const registerAutoMarkChapterUpdater = (updater: UpdateChapterFn) => {
  globalUpdateChapter = updater;
};

export const registerAutoMarkChapterGetter = (getter: GetChapterFn) => {
  globalGetChapter = getter;
};

const createInitialState = (): AutoMarkBatchState => ({
  batchId: null,
  isRunning: false,
  isCancelled: false,
  activeChapterId: null,
  activeChapterName: '',
  totalChapters: 0,
  completedChapters: 0,
  chapterOrder: [],
  chapterStates: {},
});

let currentBatchState: AutoMarkBatchState = createInitialState();
let activeRunToken = 0;

type BatchListener = (state: AutoMarkBatchState) => void;
const listeners = new Set<BatchListener>();

const notifyListeners = () => {
  const snapshot: AutoMarkBatchState = {
    ...currentBatchState,
    chapterOrder: [...currentBatchState.chapterOrder],
    chapterStates: { ...currentBatchState.chapterStates },
  };
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (err) {
      console.warn('AutoMark batch listener error:', err);
    }
  });
};

export const getAutoMarkBatchState = (): AutoMarkBatchState => ({
  ...currentBatchState,
  chapterOrder: [...currentBatchState.chapterOrder],
  chapterStates: { ...currentBatchState.chapterStates },
});

export const subscribeAutoMarkBatchState = (listener: BatchListener): (() => void) => {
  listeners.add(listener);
  listener(getAutoMarkBatchState());
  return () => {
    listeners.delete(listener);
  };
};

export const cancelAutoMarkBatch = () => {
  if (!currentBatchState.isRunning) return;
  activeRunToken++;
  const nextStates: Record<string, ChapterAutoMarkState> = { ...currentBatchState.chapterStates };
  for (const chId of Object.keys(nextStates)) {
    const st = nextStates[chId];
    if (st.status === 'pending' || st.status === 'processing') {
      nextStates[chId] = {
        ...st,
        status: 'cancelled',
        statusText: 'Cancelled',
      };
    }
  }
  currentBatchState = {
    ...currentBatchState,
    isRunning: false,
    isCancelled: true,
    activeChapterId: null,
    activeChapterName: '',
    chapterStates: nextStates,
  };
  notifyListeners();
};

export interface StartAutoMarkAllChaptersParams {
  chapters: MangaChapter[];
  currentChapterId: string;
  mode: ReadingMode;
}

/**
 * Runs PP-OCRv4 auto-marking sequentially across all imported chapters.
 * Processes the currently open chapter first so the user can start editing it
 * as soon as its scan completes, while remaining chapters continue in the background.
 */
export const startAutoMarkAllChapters = async ({
  chapters,
  currentChapterId,
  mode,
}: StartAutoMarkAllChaptersParams): Promise<void> => {
  if (!chapters || chapters.length === 0) return;

  // Build sequential order starting with the currently opened chapter, followed by next chapters in order
  const currentIdx = chapters.findIndex((c) => c.id === currentChapterId);
  const orderedChapters: MangaChapter[] =
    currentIdx >= 0
      ? [chapters[currentIdx], ...chapters.slice(currentIdx + 1), ...chapters.slice(0, currentIdx)]
      : [...chapters];

  const runToken = ++activeRunToken;
  const batchId = `automark_batch_${Date.now()}`;

  const initialChapterStates: Record<string, ChapterAutoMarkState> = {};
  for (const ch of orderedChapters) {
    initialChapterStates[ch.id] = {
      chapterId: ch.id,
      chapterName: ch.displayName,
      status: 'pending',
      currentPage: 0,
      totalPages: 0,
      pageName: '',
      pageProgress: 0,
      addedCount: 0,
      statusText: 'Waiting in queue...',
    };
  }

  currentBatchState = {
    batchId,
    isRunning: true,
    isCancelled: false,
    activeChapterId: orderedChapters[0]?.id || null,
    activeChapterName: orderedChapters[0]?.displayName || '',
    totalChapters: orderedChapters.length,
    completedChapters: 0,
    chapterOrder: orderedChapters.map((c) => c.id),
    chapterStates: initialChapterStates,
  };
  notifyListeners();

  for (let chIdx = 0; chIdx < orderedChapters.length; chIdx++) {
    if (runToken !== activeRunToken) return;

    const initialChapter = orderedChapters[chIdx];
    const latestChapter = globalGetChapter?.(initialChapter.id) || initialChapter;
    const chapterId = latestChapter.id;
    const chapterName = latestChapter.displayName;

    currentBatchState = {
      ...currentBatchState,
      activeChapterId: chapterId,
      activeChapterName: chapterName,
      chapterStates: {
        ...currentBatchState.chapterStates,
        [chapterId]: {
          ...currentBatchState.chapterStates[chapterId],
          status: 'processing',
          statusText: 'Loading pages...',
        },
      },
    };
    notifyListeners();

    if (!latestChapter.file) {
      currentBatchState = {
        ...currentBatchState,
        completedChapters: currentBatchState.completedChapters + 1,
        chapterStates: {
          ...currentBatchState.chapterStates,
          [chapterId]: {
            ...currentBatchState.chapterStates[chapterId],
            status: 'error',
            statusText: 'Chapter file missing',
            completedAt: Date.now(),
          },
        },
      };
      notifyListeners();
      continue;
    }

    try {
      const fileNames = await getZipFileNames(latestChapter.file);
      if (runToken !== activeRunToken) return;

      const sortedPages = sortPageNames(fileNames);
      if (sortedPages.length === 0) {
        currentBatchState = {
          ...currentBatchState,
          completedChapters: currentBatchState.completedChapters + 1,
          chapterStates: {
            ...currentBatchState.chapterStates,
            [chapterId]: {
              ...currentBatchState.chapterStates[chapterId],
              status: 'completed',
              totalPages: 0,
              addedCount: 0,
              statusText: 'No pages found',
              completedAt: Date.now(),
              bubbleSelections: {},
            },
          },
        };
        notifyListeners();
        continue;
      }

      const scannedItems: Array<{ pageName: string; marker: BubbleSelection; ocrText: string }> = [];

      for (let i = 0; i < sortedPages.length; i++) {
        if (runToken !== activeRunToken) return;

        const pageName = sortedPages[i];
        currentBatchState = {
          ...currentBatchState,
          chapterStates: {
            ...currentBatchState.chapterStates,
            [chapterId]: {
              ...currentBatchState.chapterStates[chapterId],
              status: 'processing',
              currentPage: i + 1,
              totalPages: sortedPages.length,
              pageName,
              pageProgress: 0,
              addedCount: scannedItems.length,
              statusText: `Scanning Page ${i + 1} of ${sortedPages.length}...`,
            },
          },
        };
        notifyListeners();

        let tempBlobUrl: string | null = null;
        try {
          tempBlobUrl = await getImageBlob(latestChapter.file, pageName);
          if (!tempBlobUrl || runToken !== activeRunToken) {
            if (runToken !== activeRunToken) return;
            continue;
          }

          const detectedBoxes = await detectDialoguesOnPageWithTesseract(
            tempBlobUrl,
            pageName,
            mode,
            (pct) => {
              if (runToken !== activeRunToken) return;
              currentBatchState = {
                ...currentBatchState,
                chapterStates: {
                  ...currentBatchState.chapterStates,
                  [chapterId]: {
                    ...currentBatchState.chapterStates[chapterId],
                    status: 'processing',
                    currentPage: i + 1,
                    totalPages: sortedPages.length,
                    pageName,
                    pageProgress: pct,
                    addedCount: scannedItems.length,
                    statusText: `Scanning Page ${i + 1} / ${sortedPages.length} (${pct}%)`,
                  },
                },
              };
              notifyListeners();
            }
          );

          if (runToken !== activeRunToken) return;

          const currentPlacedTexts =
            (globalGetChapter?.(chapterId)?.placedTexts ?? latestChapter.placedTexts) || {};
          const existingTextsOnPage = currentPlacedTexts[pageName] || [];

          for (const box of detectedBoxes) {
            const alreadyCovered = existingTextsOnPage.some(
              (t) => Math.hypot(t.x - box.x, t.y - box.y) < 6
            );
            if (alreadyCovered) continue;

            scannedItems.push({
              pageName,
              ocrText: (box.text || '').trim(),
              marker: {
                id: `auto_marker_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                number: 0,
                x: box.x,
                y: box.y,
                width: Math.max(6, box.width),
                height: Math.max(6, box.height),
                pageName,
              },
            });
          }
        } finally {
          if (tempBlobUrl && tempBlobUrl.startsWith('blob:')) {
            URL.revokeObjectURL(tempBlobUrl);
          }
        }
      }

      if (runToken !== activeRunToken) return;

      const latestChapterAfterScan = globalGetChapter?.(chapterId) || latestChapter;
      let chapterScriptLines = filterAndRenumberScriptLines(latestChapterAfterScan.script || []);
      const rawFallbackScript =
        latestChapterAfterScan.rawText ||
        latestChapterAfterScan.availableScripts?.find(
          (s) => s.name === latestChapterAfterScan.scriptFileName
        )?.rawText ||
        '';
      if (
        rawFallbackScript &&
        (chapterScriptLines.length === 0 ||
          chapterScriptLines.some((l) =>
            /(?:TL|TR|TRANS|TRANSLATE|TRANSLATION)\s*[_]?\d+\s*[:=]/i.test(l.lText || l.text || '')
          ))
      ) {
        const reparsed = filterAndRenumberScriptLines(parseScriptContent(rawFallbackScript).scriptLines);
        if (reparsed.length > 0) {
          chapterScriptLines = reparsed;
        }
      }
      const canMatchWithAi =
        hasTranslationApiKeyConfigured() && chapterScriptLines.length > 0 && scannedItems.length > 0;

      let finalMap: Record<string, BubbleSelection[]> = {};
      let addedCount = 0;
      let usedAiScriptMatch = false;

      if (canMatchWithAi) {
        currentBatchState = {
          ...currentBatchState,
          chapterStates: {
            ...currentBatchState.chapterStates,
            [chapterId]: {
              ...currentBatchState.chapterStates[chapterId],
              status: 'processing',
              currentPage: sortedPages.length,
              totalPages: sortedPages.length,
              pageProgress: 100,
              addedCount: scannedItems.length,
              statusText: '🤖 AI matching OCR dialogues with English script...',
            },
          },
        };
        notifyListeners();

        try {
          const ocrInputs = scannedItems
            .map((item, idx) => ({ id: idx, page: item.pageName, text: item.ocrText }))
            .filter((item) => item.text.length > 0);

          const matchedMap = await matchOcrDialoguesWithScriptAI({
            ocrDialogues: ocrInputs,
            scriptLines: chapterScriptLines,
            isSinglePage: false,
          });

          if (runToken !== activeRunToken) return;

          if (matchedMap) {
            usedAiScriptMatch = true;
            for (let idx = 0; idx < scannedItems.length; idx++) {
              const scriptPos = matchedMap.get(idx);
              if (scriptPos === undefined) continue;
              const item = scannedItems[idx];
              if (!finalMap[item.pageName]) finalMap[item.pageName] = [];
              finalMap[item.pageName].push({
                ...item.marker,
                number: scriptPos,
              });
              addedCount++;
            }
          }
        } catch (aiErr) {
          console.warn(`AI OCR-script match failed for "${chapterName}", keeping OCR marks:`, aiErr);
        }
      }

      if (!usedAiScriptMatch) {
        // Fallback / No API key added: keep all PP-OCRv4 marks with 1, 2, 3... sequential numbering
        let serial = 1;
        finalMap = {};
        addedCount = 0;
        for (const item of scannedItems) {
          if (!finalMap[item.pageName]) finalMap[item.pageName] = [];
          finalMap[item.pageName].push({
            ...item.marker,
            number: serial++,
          });
          addedCount++;
        }
      }

      // Persist onto the chapter BEFORE marking completed so newly opened chapters receive markers immediately
      if (globalUpdateChapter) {
        globalUpdateChapter(chapterId, { bubbleSelections: finalMap });
      }

      currentBatchState = {
        ...currentBatchState,
        completedChapters: currentBatchState.completedChapters + 1,
        chapterStates: {
          ...currentBatchState.chapterStates,
          [chapterId]: {
            ...currentBatchState.chapterStates[chapterId],
            status: 'completed',
            currentPage: sortedPages.length,
            totalPages: sortedPages.length,
            pageProgress: 100,
            addedCount,
            statusText: `Completed (${addedCount} dialogues)`,
            completedAt: Date.now(),
            bubbleSelections: finalMap,
          },
        },
      };
      notifyListeners();
    } catch (err) {
      console.error(`Auto-Mark failed for chapter "${chapterName}":`, err);
      if (runToken !== activeRunToken) return;
      currentBatchState = {
        ...currentBatchState,
        completedChapters: currentBatchState.completedChapters + 1,
        chapterStates: {
          ...currentBatchState.chapterStates,
          [chapterId]: {
            ...currentBatchState.chapterStates[chapterId],
            status: 'error',
            statusText: 'Auto-mark failed for this chapter',
            completedAt: Date.now(),
          },
        },
      };
      notifyListeners();
    }

    // Brief yield before starting next chapter so UI interactions stay responsive
    await new Promise((r) => setTimeout(r, 120));
  }

  if (runToken === activeRunToken) {
    currentBatchState = {
      ...currentBatchState,
      isRunning: false,
      activeChapterId: null,
      activeChapterName: '',
    };
    notifyListeners();
  }
};
