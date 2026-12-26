import { MangaChapter } from '../types';

export const BACKUP_SCHEMA_VERSION = 1;

const PRESERVED_SETTINGS_KEYS = [
  'mangaFlow_globalSettings',
  'mangaFlow_favFonts',
  'mangaFlow_customWatermark',
  'manga_flow_online_fonts',
  'mangaFlow_webFonts',
  'mangaFlow_wordReplaceRules',
];

export interface MangaFlowChapterBackup {
  id: string;
  originalName: string;
  displayName: string;
  chapterNumber: number;
  script?: MangaChapter['script'];
  scriptFileName?: string;
  rawText?: string;
  availableScripts?: MangaChapter['availableScripts'];
  lastScriptIndex?: number;
  lastOpenedPageIndex?: number;
  placedTexts?: MangaChapter['placedTexts'];
  drawings?: MangaChapter['drawings'];
  bubbleSelections?: MangaChapter['bubbleSelections'];
  isExported?: boolean;
  isAiScanned?: boolean;
}

export interface MangaFlowProjectBackup {
  app: 'MangaFlow';
  version: number;
  createdAt: string;
  settings: Record<string, string>;
  chapters: MangaFlowChapterBackup[];
}

export interface RestoreBackupResult {
  mergedChapters: MangaChapter[];
  matchedChapters: number;
  totalBackupChapters: number;
  restoredSettingsCount: number;
}

function stripNonSerializableChapter(ch: MangaChapter): MangaFlowChapterBackup {
  return {
    id: ch.id,
    originalName: ch.originalName,
    displayName: ch.displayName,
    chapterNumber: ch.chapterNumber,
    script: ch.script,
    scriptFileName: ch.scriptFileName,
    rawText: ch.rawText,
    availableScripts: ch.availableScripts,
    lastScriptIndex: ch.lastScriptIndex,
    lastOpenedPageIndex: ch.lastOpenedPageIndex,
    placedTexts: ch.placedTexts,
    drawings: ch.drawings,
    bubbleSelections: ch.bubbleSelections,
    isExported: ch.isExported,
    isAiScanned: ch.isAiScanned,
  };
}

/**
 * Creates a portable `.mangaflow.json` backup blob containing all chapter edits
 * (scripts, placed dialogues, drawings/clean patches, bubble markers) plus app
 * settings, presets, fonts, and watermark. API keys are intentionally excluded
 * so backup files are safe to share or store in the cloud.
 */
export function createProjectBackupBlob(chapters: MangaChapter[]): Blob {
  const settings: Record<string, string> = {};
  try {
    for (const key of PRESERVED_SETTINGS_KEYS) {
      const value = localStorage.getItem(key);
      if (value !== null) {
        settings[key] = value;
      }
    }
  } catch (err) {
    console.warn('[backupService] Failed to read settings for backup:', err);
  }

  const payload: MangaFlowProjectBackup = {
    app: 'MangaFlow',
    version: BACKUP_SCHEMA_VERSION,
    createdAt: new Date().toISOString(),
    settings,
    chapters: chapters.map(stripNonSerializableChapter),
  };

  return new Blob([JSON.stringify(payload)], { type: 'application/json' });
}

export function downloadProjectBackup(chapters: MangaChapter[]): string {
  const blob = createProjectBackupBlob(chapters);
  const stamp = new Date().toISOString().slice(0, 10);
  const fileName = `mangaflow-backup-${stamp}.mangaflow.json`;
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return fileName;
}

/**
 * Parses and restores a `.mangaflow.json` backup file.
 * - Restores saved settings, presets, fonts & watermark into localStorage.
 * - Merges chapter edits onto matching loaded chapters (by id, originalName,
 *   displayName, or chapterNumber) while preserving attached ZIP `file` handles.
 */
export async function parseAndRestoreProjectBackup(
  file: File,
  currentChapters: MangaChapter[]
): Promise<RestoreBackupResult> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<MangaFlowProjectBackup>;

  if (!parsed || parsed.app !== 'MangaFlow' || !Array.isArray(parsed.chapters)) {
    throw new Error('Invalid MangaFlow backup file.');
  }

  let restoredSettingsCount = 0;
  if (parsed.settings && typeof parsed.settings === 'object') {
    for (const key of PRESERVED_SETTINGS_KEYS) {
      const value = parsed.settings[key];
      if (typeof value === 'string') {
        try {
          localStorage.setItem(key, value);
          restoredSettingsCount++;
        } catch (err) {
          console.warn(`[backupService] Failed to restore setting "${key}":`, err);
        }
      }
    }
  }

  const backupChapters = parsed.chapters;
  const matchedBackupIds = new Set<string>();
  let matchedChapters = 0;

  const findMatchingBackup = (ch: MangaChapter): MangaFlowChapterBackup | undefined => {
    const byId = backupChapters.find((b) => b.id === ch.id);
    if (byId) return byId;
    const normOrig = (ch.originalName || '').trim().toLowerCase();
    if (normOrig) {
      const byOrig = backupChapters.find((b) => (b.originalName || '').trim().toLowerCase() === normOrig);
      if (byOrig) return byOrig;
    }
    const normDisp = (ch.displayName || '').trim().toLowerCase();
    if (normDisp) {
      const byDisp = backupChapters.find((b) => (b.displayName || '').trim().toLowerCase() === normDisp);
      if (byDisp) return byDisp;
    }
    if (Number.isFinite(ch.chapterNumber) && ch.chapterNumber < 9999) {
      return backupChapters.find((b) => b.chapterNumber === ch.chapterNumber);
    }
    return undefined;
  };

  const mergedChapters = currentChapters.map((ch) => {
    const match = findMatchingBackup(ch);
    if (!match) return ch;
    matchedBackupIds.add(match.id);
    matchedChapters++;
    return {
      ...ch,
      script: match.script ?? ch.script,
      scriptFileName: match.scriptFileName ?? ch.scriptFileName,
      rawText: match.rawText ?? ch.rawText,
      availableScripts: match.availableScripts ?? ch.availableScripts,
      lastScriptIndex: match.lastScriptIndex ?? ch.lastScriptIndex,
      lastOpenedPageIndex: match.lastOpenedPageIndex ?? ch.lastOpenedPageIndex,
      placedTexts: match.placedTexts ?? ch.placedTexts,
      drawings: match.drawings ?? ch.drawings,
      bubbleSelections: match.bubbleSelections ?? ch.bubbleSelections,
      isExported: match.isExported ?? ch.isExported,
      isAiScanned: match.isAiScanned ?? ch.isAiScanned,
    };
  });

  return {
    mergedChapters,
    matchedChapters,
    totalBackupChapters: backupChapters.length,
    restoredSettingsCount,
  };
}
