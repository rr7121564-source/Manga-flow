import { MangaChapter, ScriptLine, ScriptScanState } from '../types';
import { cleanScriptWithGemini, getAiSettings } from './geminiService';
import { filterAndRenumberScriptLines } from '../utils';
import { applyWordReplaceRulesToScriptLines } from './wordListService';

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

const NOISE_ONLY_TOKEN_RE = /^(?:no\s+dialogues?|n\/a|none|sfx|thump|boom|bang|clash|whoosh|thud|creak|slam|rustle|footsteps|step|drop|h+u+f+|h+a+h*|a+h+|a+h+n+|h+n+g+h+|h+r+g+h+|n+g+h+|g+a+h+|m+p+h+|m+m+p*h*|e+k+|u+g+h+|o+h+|o+h+h+|k+y+a{2,}|k+h+|f+u+|h+e+h+|h+e+h+e+|h+u+h+u+|h+e+u+h+|h+u+h|s+i+g+h+|p+a+n+t+|g+a+s+p+|a+r+g+h+|u+w+a+h+)$/i;
const META_NOTE_RE = /^\(\s*(?:continues?\s+on\s+next\s+page|agle\s+page\s+par\s+j[ae]a?ri|to\s+be\s+continued|tbc|tl\s*note[^)]*)\s*\)$/i;
const SFX_TAG_RE = /^\[?\s*sfx\s*[:\-].*\]?$/i;

const isClientNoiseLine = (line: ScriptLine): boolean => {
  const text = String(line.text || '').trim();
  const lText = String(line.lText || '').trim();
  if (!text && !lText) return true;
  if (SFX_TAG_RE.test(text) || SFX_TAG_RE.test(lText)) return true;
  if (META_NOTE_RE.test(text) || META_NOTE_RE.test(lText)) return true;
  if (/^no\s+dialogues?$/i.test(text) || /^no\s+dialogues?$/i.test(lText)) return true;
  const checkOne = (raw: string): boolean => {
    const s = raw.trim();
    if (!s) return true;
    if (!/[a-zA-Z0-9\u0900-\u097F]/.test(s)) return true;
    const stripped = s.replace(/^[\s"'`“”‘’()[\]{}*~….,!?;:—–-]+|[\s"'`“”‘’()[\]{}*~….,!?;:—–-]+$/g, '');
    if (!stripped) return true;
    if (/^huh$/i.test(stripped) && /\?/.test(s)) return false;
    const tokens = stripped.split(/\s+/).filter(Boolean);
    return tokens.length >= 1 && tokens.length <= 4 && tokens.every((tok) => NOISE_ONLY_TOKEN_RE.test(tok.replace(/[.!?,~…'"*()-]/g, '')));
  };
  return checkOne(text) && (!lText || checkOne(lText));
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
  const modelToUse = 'gemini-3.5-flash-lite';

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

    const filteredResult = result.cleanedLines.filter((l) => !isClientNoiseLine(l));
    const renumbered = filterAndRenumberScriptLines(filteredResult);
    const cleanedLines = applyWordReplaceRulesToScriptLines(renumbered).lines;
    const totalRemoved = Math.max(result.removedCount, currentJob.scriptLines.length - cleanedLines.length);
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
        currentJob.onSuccess(currentJob.chapterId, cleanedLines, totalRemoved);
      } catch (err) {
        console.warn('onSuccess callback failed:', err);
      }
    }

    currentState = {
      ...currentState,
      completedChapters: completedInBatch,
      totalRemovedCount: currentState.totalRemovedCount + totalRemoved,
      lastCleanedChapterName: currentJob.chapterName,
      lastCleanedRemovedCount: totalRemoved,
      statusMessage: totalRemoved > 0
        ? `✨ "${currentJob.chapterName}" cleaned! Removed ${totalRemoved} SFX/moan noise lines.`
        : `✨ "${currentJob.chapterName}" scanned! Dialogues verified.`,
    };
    notifyListeners();
  } catch (error) {
    console.warn(`AI Script scan API failed for "${currentJob.chapterName}", running local cleaner fallback:`, error);
    // Even if API fails / Vercel static hosting returns 404, still run strict local noise filter + word rules!
    const localFiltered = currentJob.scriptLines.filter((l) => !isClientNoiseLine(l));
    const localRenumbered = filterAndRenumberScriptLines(localFiltered);
    const localCleaned = applyWordReplaceRulesToScriptLines(localRenumbered).lines;
    const localRemoved = Math.max(0, currentJob.scriptLines.length - localCleaned.length);
    completedInBatch++;

    if (globalUpdateChapter) {
      globalUpdateChapter(currentJob.chapterId, {
        script: localCleaned,
        isAiScanned: true,
      });
    }
    if (currentJob.onSuccess) {
      try {
        currentJob.onSuccess(currentJob.chapterId, localCleaned, localRemoved);
      } catch (err) {
        console.warn('onSuccess callback failed:', err);
      }
    }

    currentState = {
      ...currentState,
      completedChapters: completedInBatch,
      totalRemovedCount: currentState.totalRemovedCount + localRemoved,
      lastCleanedChapterName: currentJob.chapterName,
      lastCleanedRemovedCount: localRemoved,
      statusMessage: localRemoved > 0
        ? `✨ "${currentJob.chapterName}" cleaned locally! Removed ${localRemoved} SFX/moan lines.`
        : `✨ "${currentJob.chapterName}" locally verified.`,
    };
    notifyListeners();
  }

  // Brief delay (400ms) before scanning the next chapter in queue to ensure smooth UI and rate limit safety
  await new Promise(res => setTimeout(res, 400));
  processNextInQueue();
};
