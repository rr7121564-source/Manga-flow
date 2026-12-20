import { BubbleSelection, MangaChapter, PenStroke, PlacedDialogue, ReadingMode } from '../types';
import {
  cleanSfxText,
  clearWordWidthCache,
  computePerfectBubbleTextLayout,
  filterAndRenumberScriptLines,
  formatDialogueTextCase,
  isSfxText,
  parseScriptContent,
  sortPageNames,
} from '../utils';
import { detectDialoguesOnPageWithTesseract } from './ocrAutoMarkService';
import { hasTranslationApiKeyConfigured, matchOcrDialoguesWithScriptAI } from './geminiService';
import { cleanBubbleAtPoint, CleanKnownRegion } from './magicWand';
import { ensureFontLoaded } from './fontService';
import { getGlobalSettings } from './storageService';
import { getImageBlob, getZipFileNames, preloadPatchImage } from './zipService';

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
  cleanedCount?: number;
  pastedCount?: number;
  statusText: string;
  completedAt?: number;
  bubbleSelections?: Record<string, BubbleSelection[]>;
  drawings?: Record<string, PenStroke[]>;
  placedTexts?: Record<string, PlacedDialogue[]>;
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
  autoCleanOnMatch?: boolean;
  autoPasteOnMatch?: boolean;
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
  autoCleanOnMatch = false,
  autoPasteOnMatch = false,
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
      const scannedMetaByMarkerId = new Map<
        string,
        {
          isInsideBubble?: boolean;
          lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
          origFontSizePct?: number;
          origLineCount?: number;
          edgeCut?: 'top' | 'bottom';
          seamMate?: {
            pageName: string;
            x: number;
            y: number;
            width: number;
            height: number;
            isInsideBubble?: boolean;
            lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
          };
        }
      >();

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
            },
            () => runToken !== activeRunToken
          );

          if (runToken !== activeRunToken) return;

          const currentPlacedTexts =
            (globalGetChapter?.(chapterId)?.placedTexts ?? latestChapter.placedTexts) || {};
          const existingTextsOnPage = currentPlacedTexts[pageName] || [];

          for (const box of detectedBoxes) {
            const alreadyCovered = existingTextsOnPage.some(
              (t) => Math.hypot(t.x - box.x, t.y - box.y) < 4.5
            );
            if (alreadyCovered) continue;

            const markerId = `auto_marker_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            scannedMetaByMarkerId.set(markerId, {
              isInsideBubble: box.isInsideBubble,
              lineBoxes: box.lineBoxes,
              origFontSizePct: box.origFontSizePct,
              origLineCount: box.origLineCount,
              edgeCut: box.edgeCut,
            });
            scannedItems.push({
              pageName,
              ocrText: (box.text || '').trim(),
              marker: {
                id: markerId,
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

      // Merge half-cut split bubbles straddling consecutive pages (bottom of Page N + top of Page N+1)
      if (sortedPages.length > 1) {
        const removedSeamIds = new Set<string>();
        for (let i = 0; i < sortedPages.length - 1; i++) {
          const pBot = sortedPages[i];
          const pTop = sortedPages[i + 1];
          const botEntries = scannedItems.filter(
            (e) =>
              e.pageName === pBot &&
              !removedSeamIds.has(e.marker.id) &&
              (scannedMetaByMarkerId.get(e.marker.id)?.edgeCut === 'bottom' ||
                e.marker.y + e.marker.height / 2 >= 96)
          );
          const topEntries = scannedItems.filter(
            (e) =>
              e.pageName === pTop &&
              !removedSeamIds.has(e.marker.id) &&
              (scannedMetaByMarkerId.get(e.marker.id)?.edgeCut === 'top' ||
                e.marker.y - e.marker.height / 2 <= 4)
          );
          for (const bEnt of botEntries) {
            if (removedSeamIds.has(bEnt.marker.id)) continue;
            const matchTop = topEntries.find((tEnt) => {
              if (removedSeamIds.has(tEnt.marker.id)) return false;
              const dx = Math.abs(bEnt.marker.x - tEnt.marker.x);
              const maxOverlapDist = Math.max(18, (bEnt.marker.width + tEnt.marker.width) * 0.48);
              return dx <= maxOverlapDist;
            });
            if (!matchTop) continue;

            const bArea = bEnt.marker.width * bEnt.marker.height;
            const tArea = matchTop.marker.width * matchTop.marker.height;
            const primary = bArea >= tArea ? bEnt : matchTop;
            const secondary = bArea >= tArea ? matchTop : bEnt;
            const primaryMeta = scannedMetaByMarkerId.get(primary.marker.id) || {};
            const secondaryMeta = scannedMetaByMarkerId.get(secondary.marker.id) || {};

            primary.ocrText = [bEnt.ocrText, matchTop.ocrText].filter(Boolean).join(' ').trim();
            primaryMeta.seamMate = {
              pageName: secondary.pageName,
              x: secondary.marker.x,
              y: secondary.marker.y,
              width: secondary.marker.width,
              height: secondary.marker.height,
              isInsideBubble: secondaryMeta.isInsideBubble,
              lineBoxes: secondaryMeta.lineBoxes,
            };
            scannedMetaByMarkerId.set(primary.marker.id, primaryMeta);
            removedSeamIds.add(secondary.marker.id);
          }
        }
        if (removedSeamIds.size > 0) {
          for (let idx = scannedItems.length - 1; idx >= 0; idx--) {
            if (removedSeamIds.has(scannedItems[idx].marker.id)) {
              scannedItems.splice(idx, 1);
            }
          }
        }
      }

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

      let cleanedCount = 0;
      let pastedCount = 0;
      let updatedDrawings: Record<string, PenStroke[]> | undefined = undefined;
      let updatedPlacedTexts: Record<string, PlacedDialogue[]> | undefined = undefined;

      // Auto-clean and/or auto-paste independently only after AI match succeeds and only on the final retained matched marks
      if ((autoCleanOnMatch || autoPasteOnMatch) && usedAiScriptMatch && addedCount > 0) {
        const latestChapterBeforeClean = globalGetChapter?.(chapterId) || latestChapterAfterScan;
        const baseDrawings: Record<string, PenStroke[]> = { ...(latestChapterBeforeClean.drawings || {}) };
        const basePlacedTexts: Record<string, PlacedDialogue[]> = { ...(latestChapterBeforeClean.placedTexts || {}) };
        const globalSettings = getGlobalSettings();
        const activePreset = globalSettings.activePresetId
          ? globalSettings.presets?.find((p) => p.id === globalSettings.activePresetId)
          : (globalSettings.presets && globalSettings.presets.length > 0 ? globalSettings.presets[0] : null);
        const baseFontSize = activePreset ? activePreset.fontSize : globalSettings.fontSize;
        const baseStrokeWidth = activePreset ? activePreset.strokeWidth : globalSettings.strokeWidth;
        const baseFontStyle = activePreset ? activePreset.fontStyle : globalSettings.fontStyle;
        const baseFontWeight = activePreset ? activePreset.fontWeight : globalSettings.fontWeight;
        const baseFontFamily = activePreset ? activePreset.fontFamily : globalSettings.fontFamily;
        const baseLineHeight = activePreset ? activePreset.lineHeight : globalSettings.lineHeight;
        const baseTextAlign = activePreset ? activePreset.textAlign : globalSettings.textAlign;
        const baseTextCase = activePreset?.textCase || globalSettings.textCase || 'uppercase';

        if (autoPasteOnMatch && baseFontFamily) {
          try {
            const fontLoaded = await ensureFontLoaded(baseFontFamily, { cacheOffline: true });
            if (fontLoaded) clearWordWidthCache();
          } catch {}
        }

        const matchedEntries = Object.entries(finalMap).filter(([, list]) => Array.isArray(list) && list.length > 0);
        const totalToClean = matchedEntries.reduce((sum, [, list]) => sum + list.length, 0);
        let processedClean = 0;

        for (const [pageName, markers] of matchedEntries) {
          if (runToken !== activeRunToken) return;
          let tempBlobUrl: string | null = null;
          try {
            if (autoCleanOnMatch) {
              tempBlobUrl = await getImageBlob(latestChapter.file, pageName);
              if (!tempBlobUrl) {
                processedClean += markers.length;
                continue;
              }
            }
            const currentPageDrawings = [...(baseDrawings[pageName] || [])];
            const currentPageTexts = [...(basePlacedTexts[pageName] || [])];
            const remainingMarkers: BubbleSelection[] = [];
            let pageTextsModified = false;

            for (const marker of markers) {
              if (runToken !== activeRunToken) return;
              processedClean++;
              const progressActionLabel = autoCleanOnMatch && autoPasteOnMatch
                ? '🧼 Cleaning & pasting'
                : autoCleanOnMatch
                  ? '🧼 Cleaning bubbles'
                  : '📋 Pasting dialogues';
              currentBatchState = {
                ...currentBatchState,
                chapterStates: {
                  ...currentBatchState.chapterStates,
                  [chapterId]: {
                    ...currentBatchState.chapterStates[chapterId],
                    status: 'processing',
                    pageName,
                    pageProgress: Math.round((processedClean / Math.max(1, totalToClean)) * 100),
                    statusText: `${progressActionLabel} (${processedClean}/${totalToClean})...`,
                  },
                },
              };
              notifyListeners();

              const markerMeta = scannedMetaByMarkerId.get(marker.id);
              let cleanedPatch: Awaited<ReturnType<typeof cleanBubbleAtPoint>> = null;

              if (autoCleanOnMatch && tempBlobUrl) {
                const knownRegion: CleanKnownRegion = {
                  x: marker.x,
                  y: marker.y,
                  width: marker.width,
                  height: marker.height,
                  isInsideBubble: markerMeta?.isInsideBubble,
                  lineBoxes: markerMeta?.lineBoxes,
                };

                try {
                  cleanedPatch = await cleanBubbleAtPoint(tempBlobUrl, marker.x, marker.y, knownRegion);
                  if (cleanedPatch && cleanedPatch.patchDataUrl) {
                    const alreadyCleaned = currentPageDrawings.some(
                      (s) =>
                        s.isImagePatch &&
                        s.rect &&
                        Math.abs(s.rect.x - cleanedPatch!.rect.x) < 0.4 &&
                        Math.abs(s.rect.y - cleanedPatch!.rect.y) < 0.4 &&
                        Math.abs(s.rect.w - cleanedPatch!.rect.w) < 0.6 &&
                        Math.abs(s.rect.h - cleanedPatch!.rect.h) < 0.6
                    );
                    if (!alreadyCleaned) {
                      await preloadPatchImage(cleanedPatch.patchDataUrl);
                      currentPageDrawings.push({
                        points: [],
                        color: cleanedPatch.sampledColor,
                        size: 1,
                        isEraser: false,
                        isImagePatch: true,
                        patchDataUrl: cleanedPatch.patchDataUrl,
                        rect: cleanedPatch.rect,
                      });
                      cleanedCount++;
                    }
                  }
                } catch (cleanErr) {
                  console.warn(`Auto-clean failed on ${pageName} marker #${marker.number}:`, cleanErr);
                }

                // Also clean leftover text on the adjacent page half of a split seam bubble
                if (markerMeta?.seamMate && runToken === activeRunToken) {
                  const mate = markerMeta.seamMate;
                  let mateBlobUrl: string | null = null;
                  try {
                    mateBlobUrl = await getImageBlob(latestChapter.file, mate.pageName);
                    if (mateBlobUrl && runToken === activeRunToken) {
                      const matePatch = await cleanBubbleAtPoint(mateBlobUrl, mate.x, mate.y, {
                        x: mate.x,
                        y: mate.y,
                        width: mate.width,
                        height: mate.height,
                        isInsideBubble: mate.isInsideBubble,
                        lineBoxes: mate.lineBoxes,
                      });
                      if (matePatch && matePatch.patchDataUrl && runToken === activeRunToken) {
                        const mateDrawings = [...(baseDrawings[mate.pageName] || [])];
                        const mateExists = mateDrawings.some(
                          (s) =>
                            s.isImagePatch &&
                            s.rect &&
                            Math.abs(s.rect.x - matePatch.rect.x) < 0.4 &&
                            Math.abs(s.rect.y - matePatch.rect.y) < 0.4 &&
                            Math.abs(s.rect.w - matePatch.rect.w) < 0.6 &&
                            Math.abs(s.rect.h - matePatch.rect.h) < 0.6
                        );
                        if (!mateExists) {
                          await preloadPatchImage(matePatch.patchDataUrl);
                          mateDrawings.push({
                            points: [],
                            color: matePatch.sampledColor,
                            size: 1,
                            isEraser: false,
                            isImagePatch: true,
                            patchDataUrl: matePatch.patchDataUrl,
                            rect: matePatch.rect,
                          });
                          baseDrawings[mate.pageName] = mateDrawings;
                          cleanedCount++;
                        }
                      }
                    }
                  } catch (mateErr) {
                    console.warn(`Seam mate clean failed on ${mate.pageName}:`, mateErr);
                  } finally {
                    if (mateBlobUrl && mateBlobUrl.startsWith('blob:')) {
                      URL.revokeObjectURL(mateBlobUrl);
                    }
                  }
                }
              }

              if (!autoPasteOnMatch) {
                // Keep marker intact when Auto Paste is OFF (even when Auto Clean is ON)
                remainingMarkers.push(marker);
                continue;
              }

              const scriptLine = marker.number >= 1 ? chapterScriptLines[marker.number - 1] : undefined;
              const rawDialogue = cleanSfxText(scriptLine?.text || '');
              if (rawDialogue && !isSfxText(rawDialogue)) {
                const isOpenBg = cleanedPatch
                  ? cleanedPatch.cleanType === 'text-cluster'
                  : markerMeta?.isInsideBubble === false;
                let posX = marker.x;
                const posY = marker.y;
                const interiorNearMarker =
                  cleanedPatch?.bubbleInterior &&
                  Math.abs(cleanedPatch.bubbleInterior.centerX - marker.x) <= 6.5 &&
                  Math.abs(cleanedPatch.bubbleInterior.centerY - marker.y) <= 4.5
                    ? cleanedPatch.bubbleInterior
                    : null;
                const targetW = interiorNearMarker
                  ? interiorNearMarker.widthPct
                  : Math.max(marker.width, cleanedPatch?.rect ? cleanedPatch.rect.w * 1.12 : marker.width);
                const targetH = interiorNearMarker
                  ? interiorNearMarker.heightPct
                  : Math.max(marker.height, cleanedPatch?.rect ? cleanedPatch.rect.h * 1.18 : marker.height);

                const alreadyHasDialogue = currentPageTexts.some(
                  (t) => !t.isShape && Math.hypot(t.x - posX, t.y - posY) < 4.2
                );

                if (!alreadyHasDialogue) {
                  const formattedText = formatDialogueTextCase(rawDialogue, baseTextCase);
                  const layout = computePerfectBubbleTextLayout({
                    text: formattedText,
                    targetWidthPct: targetW,
                    targetHeightPct: targetH,
                    pageAspectRatio: cleanedPatch?.pageAspectRatio,
                    baseFontSize,
                    fontFamily: baseFontFamily,
                    fontWeight: baseFontWeight,
                    fontStyle: baseFontStyle,
                    lineHeightOffset: baseLineHeight,
                    origFontSizePct: markerMeta?.origFontSizePct,
                    origWidthPct: Math.max(marker.width, cleanedPatch?.rect?.w || 0),
                    origHeightPct: Math.max(marker.height, cleanedPatch?.rect?.h || 0),
                    origLineCount: markerMeta?.origLineCount,
                    isOpenBackground: isOpenBg,
                    centerX: posX,
                  });

                  if (isOpenBg) {
                    const minSafeX = Math.min(48, layout.width / 2 + 2.5);
                    const maxSafeX = Math.max(52, 100 - layout.width / 2 - 2.5);
                    posX = Math.max(minSafeX, Math.min(maxSafeX, posX));
                  }

                  currentPageTexts.push({
                    id: `auto_clean_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                    text: formattedText,
                    lText: scriptLine?.lText ? cleanSfxText(scriptLine.lText) : undefined,
                    x: Number(posX.toFixed(3)),
                    y: Number(posY.toFixed(3)),
                    fontSize: layout.fontSize,
                    scale: 1.0,
                    width: layout.width,
                    height: undefined,
                    rotation: 0,
                    shape: 'rectangle',
                    textAlign: baseTextAlign || 'center',
                    strokeWidth: (isOpenBg && cleanedPatch?.hasTexturedArtBg)
                      ? Math.max(2, baseStrokeWidth || 0)
                      : (baseStrokeWidth || 0),
                    backgroundColor: 'transparent',
                    textColor: cleanedPatch?.isDark ? '#FFFFFF' : '#000000',
                    paddingX: 0,
                    paddingY: 0,
                    fontStyle: baseFontStyle,
                    fontWeight: baseFontWeight,
                    fontFamily: baseFontFamily,
                    lineHeight: baseLineHeight,
                    lineWrap: layout.lineWrap,
                  });
                  pastedCount++;
                  pageTextsModified = true;
                }
              } else {
                remainingMarkers.push(marker);
              }
            }

            if (autoCleanOnMatch && currentPageDrawings.length > 0) {
              baseDrawings[pageName] = currentPageDrawings;
            }
            if (pageTextsModified) {
              basePlacedTexts[pageName] = currentPageTexts;
            }
            if (remainingMarkers.length > 0) {
              finalMap[pageName] = remainingMarkers;
            } else {
              delete finalMap[pageName];
            }
          } finally {
            if (tempBlobUrl && tempBlobUrl.startsWith('blob:')) {
              URL.revokeObjectURL(tempBlobUrl);
            }
          }
        }

        if (cleanedCount > 0) {
          updatedDrawings = baseDrawings;
        }
        if (pastedCount > 0) {
          updatedPlacedTexts = basePlacedTexts;
        }
      }

      // Persist onto the chapter BEFORE marking completed so newly opened chapters receive markers, patches & pasted dialogues immediately
      if (globalUpdateChapter) {
        globalUpdateChapter(chapterId, {
          bubbleSelections: finalMap,
          ...(updatedDrawings ? { drawings: updatedDrawings } : {}),
          ...(updatedPlacedTexts ? { placedTexts: updatedPlacedTexts } : {}),
        });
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
            cleanedCount,
            pastedCount,
            statusText: `Completed (${addedCount} matched${cleanedCount > 0 ? `, ${cleanedCount} cleaned` : ''}${pastedCount > 0 ? `, ${pastedCount} pasted` : ''})`,
            completedAt: Date.now(),
            bubbleSelections: finalMap,
            ...(updatedDrawings ? { drawings: updatedDrawings } : {}),
            ...(updatedPlacedTexts ? { placedTexts: updatedPlacedTexts } : {}),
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
