import { MangaChapter, ScriptLine, ScriptScanState } from '../types';
import { cleanScriptWithGemini, getAiSettings } from './geminiService';
import { filterAndRenumberScriptLines } from '../utils';

export interface ScriptScanJob {
  chapterId: string;
  chapterName: string;
  scriptLines: ScriptLine[];
  scriptFileName?: string;
  rawText?: string;
  onSuccess?: (chapterId: string, cleaned: ScriptLine[], removedCount: number) => void;
}

export type UpdateChapterFn = (id: string, data: Partial<MangaChapter>) => void;

let globalUpdateChapter: UpdateChapterFn | null = null;

export const registerScriptScanChapterUpdater = (updater: UpdateChapterFn) => {
  globalUpdateChapter = updater;
};

// Queue state
const jobQueue: ScriptScanJob[] = [];
let isQueueRunning = false;
let totalEnqueuedInBatch = 0;
let completedInBatch = 0;

let currentState: ScriptScanState = {
  isScanning: false,
  currentChapterId: null,
  currentChapterName: '',
  totalChapters: 0,
  completedChapters: 0,
  totalRemovedCount: 0,
  statusMessage: '',
};

type StateListener = (state: ScriptScanState) => void;
const listeners = new Set<StateListener>();

const notifyListeners = () => {
  listeners.forEach(fn => {
    try {
      fn({ ...currentState });
    } catch (e) {
      console.warn('Error in script scan listener:', e);
    }
  });
};

export const subscribeScriptScanState = (listener: StateListener): (() => void) => {
  listeners.add(listener);
  listener({ ...currentState });
  return () => {
    listeners.delete(listener);
  };
};

export const getScriptScanState = (): ScriptScanState => ({ ...currentState });

export const hasValidApiKey = (): boolean => {
  const settings = getAiSettings();
  return Boolean(settings.apiKeys && settings.apiKeys.some(k => k.trim().length > 0));
};

/**
 * Enqueue chapters for background sequential AI scanning & cleaning.
 * As per specification:
 * - Only runs if API key is present in settings.
 * - Uses the translation model configured in settings (e.g. gemini-3.8-flash).
 * - Scans whole chapter at once.
 * - Processes sequentially: when one chapter finishes, automatically starts the next chapter.
 * - Background non-blocking execution.
 */
export const enqueueChaptersForScriptScan = (
  jobs: ScriptScanJob[],
  updater?: UpdateChapterFn
) => {
  if (updater) {
    globalUpdateChapter = updater;
  }

  // 1. Strict Requirement Check: Only scan if API key is added in Settings
  if (!hasValidApiKey()) {
    return;
  }

  // 2. Filter valid jobs with dialogues
  const validJobs = jobs.filter(j => j.scriptLines && j.scriptLines.length > 0);
  if (validJobs.length === 0) return;

  // 3. Avoid duplicate enqueuing of the same chapter already in queue or currently processing
  const newJobs: ScriptScanJob[] = [];
  for (const job of validJobs) {
    const isAlreadyInQueue = jobQueue.some(q => q.chapterId === job.chapterId);
    const isCurrentlyProcessing = currentState.isScanning && currentState.currentChapterId === job.chapterId;
    if (!isAlreadyInQueue && !isCurrentlyProcessing) {
      newJobs.push(job);
    }
  }

  if (newJobs.length === 0) return;

  if (!isQueueRunning) {
    totalEnqueuedInBatch = newJobs.length;
    completedInBatch = 0;
  } else {
    totalEnqueuedInBatch += newJobs.length;
  }

  jobQueue.push(...newJobs);

  currentState = {
    ...currentState,
    totalChapters: totalEnqueuedInBatch,
    completedChapters: completedInBatch,
    statusMessage: `Queued ${newJobs.length} chapter(s) for AI dialogue cleaning...`,
  };
  notifyListeners();

  // Start processing loop if not already running
  if (!isQueueRunning) {
    processNextInQueue();
  }
};

const processNextInQueue = async () => {
  if (jobQueue.length === 0) {
    isQueueRunning = false;
    currentState = {
      ...currentState,
      isScanning: false,
      currentChapterId: null,
      currentChapterName: '',
      statusMessage: completedInBatch > 0
        ? `✨ AI dialogue scan complete across ${completedInBatch} chapter(s)! Purged noise & SFX.`
        : '',
    };
    notifyListeners();

    // Clear status message after 4.5 seconds
    setTimeout(() => {
      if (!isQueueRunning) {
        currentState = {
          ...currentState,
          statusMessage: '',
          lastCleanedChapterName: undefined,
          lastCleanedRemovedCount: undefined,
        };
        notifyListeners();
      }
    }, 4500);
    return;
  }

  isQueueRunning = true;
  const currentJob = jobQueue.shift()!;
  const settings = getAiSettings();
  const modelToUse = (settings.translateModel && settings.translateModel.trim()) || 'gemini-3.8-flash';

  currentState = {
    ...currentState,
    isScanning: true,
    currentChapterId: currentJob.chapterId,
    currentChapterName: currentJob.chapterName,
    totalChapters: totalEnqueuedInBatch,
    completedChapters: completedInBatch,
    statusMessage: `AI Scanning: "${currentJob.chapterName}" (${currentJob.scriptLines.length} dialogues) with ${modelToUse}...`,
  };
  notifyListeners();

  try {
    // Scan whole chapter in one go using the translate model
    const result = await cleanScriptWithGemini(
      currentJob.scriptLines,
      modelToUse,
      undefined,
      currentJob.chapterName
    );

    const cleanedLines = filterAndRenumberScriptLines(result.cleanedLines);
    completedInBatch++;

    // Update chapter state if updater function is registered
    if (globalUpdateChapter) {
      globalUpdateChapter(currentJob.chapterId, {
        script: cleanedLines,
        isAiScanned: true,
      });
    }

    if (currentJob.onSuccess) {
      try {
        currentJob.onSuccess(currentJob.chapterId, cleanedLines, result.removedCount);
      } catch (err) {
        console.warn('onSuccess callback failed:', err);
      }
    }

    currentState = {
      ...currentState,
      completedChapters: completedInBatch,
      totalRemovedCount: currentState.totalRemovedCount + result.removedCount,
      lastCleanedChapterName: currentJob.chapterName,
      lastCleanedRemovedCount: result.removedCount,
      statusMessage: result.removedCount > 0
        ? `✨ "${currentJob.chapterName}" cleaned! Removed ${result.removedCount} SFX/moan noise lines.`
        : `✨ "${currentJob.chapterName}" scanned! Dialogues verified.`,
    };
    notifyListeners();
  } catch (error) {
    console.error(`AI Script scan failed for "${currentJob.chapterName}":`, error);
    completedInBatch++;
    currentState = {
      ...currentState,
      completedChapters: completedInBatch,
      statusMessage: `⚠️ AI Scan skipped for "${currentJob.chapterName}" due to API error. Preserved original.`,
    };
    notifyListeners();
  }

  // Brief delay (400ms) before scanning the next chapter in queue to ensure smooth UI and rate limit safety
  await new Promise(res => setTimeout(res, 400));
  processNextInQueue();
};
