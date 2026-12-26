import { PlacedDialogue, TextShape, BackgroundColor, TextAlign, ReadingMode, MangaChapter, ViewState } from '../types';
import { BubbleAutoFitSettings, DEFAULT_BUBBLE_AUTOFIT_SETTINGS } from './bubbleAutoFit';

const STORAGE_KEYS = {
  SETTINGS: 'mangaFlow_globalSettings',
  FAV_FONTS: 'mangaFlow_favFonts',
  PROGRESS: 'mangaFlow_chapterProgress', 
  CHAPTERS: 'mangaFlow_chapters',
  NAV_STATE: 'mangaFlow_navState',
};

export interface NavState {
    viewState: ViewState;
    selectedChapterId: string | null;
    readingMode: ReadingMode;
}

export const clearAllDataOnStart = () => {
    try {
        // Preserve user settings, presets, Gemini API key, and custom online fonts across app restarts
        const savedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
        const savedFavFonts = localStorage.getItem(STORAGE_KEYS.FAV_FONTS);
        const savedAiSettings = localStorage.getItem('mangaFlow_aiSettings');
        const savedApiKey = localStorage.getItem('mangaFlow_geminiApiKey');
        const savedOnlineFonts = localStorage.getItem('manga_flow_online_fonts');
        const savedWebFonts = localStorage.getItem('mangaFlow_webFonts');
        const savedWordRules = localStorage.getItem('mangaFlow_wordReplaceRules');
        localStorage.clear();
        sessionStorage.clear();
        if (savedSettings) localStorage.setItem(STORAGE_KEYS.SETTINGS, savedSettings);
        if (savedFavFonts) localStorage.setItem(STORAGE_KEYS.FAV_FONTS, savedFavFonts);
        if (savedAiSettings) localStorage.setItem('mangaFlow_aiSettings', savedAiSettings);
        if (savedApiKey) localStorage.setItem('mangaFlow_geminiApiKey', savedApiKey);
        if (savedOnlineFonts) localStorage.setItem('manga_flow_online_fonts', savedOnlineFonts);
        if (savedWebFonts) localStorage.setItem('mangaFlow_webFonts', savedWebFonts);
        if (savedWordRules) localStorage.setItem('mangaFlow_wordReplaceRules', savedWordRules);
    } catch (e) {
        console.error("Failed to clear browser storage", e);
    }
    try {
        if (typeof indexedDB !== 'undefined') {
            indexedDB.deleteDatabase('MangaFlow_ChaptersDB');
        }
    } catch (e) {
        console.warn("Failed to delete IndexedDB", e);
    }
};

// Automatically execute storage wipe on startup
clearAllDataOnStart();

export const saveNavState = (_state: NavState) => {
    // No-op: Session only, clear on restart
};

export const getNavState = (): NavState | null => {
    return null;
};

export interface GlobalSettings {
  fontSize: number;
  strokeWidth: number;
  backgroundColor: BackgroundColor;
  paddingX: number;
  paddingY: number;
  fontStyle: 'normal' | 'italic';
  fontWeight: 'normal' | 'bold';
  fontFamily: string;
  lineHeight: number;
  shape: TextShape;
  lineWrap: number | 'auto'; 
  textAlign: TextAlign;
  presets: import('../types').TextPreset[];
  activePresetId: string | null;
  textCase?: 'uppercase' | 'lowercase' | 'sentence';
  bubbleAutoFitSettings?: BubbleAutoFitSettings;
}

export interface ChapterProgress {
    pageName: string;
    offsetY: number; // Percentage (0-1) of scroll down the page
    mode: ReadingMode;
}

export const defaultSettings: GlobalSettings = {
  fontSize: 2.0,
  strokeWidth: 0,
  backgroundColor: 'white',
  paddingX: 0,
  paddingY: 0,
  fontStyle: 'normal',
  fontWeight: 'normal',
  fontFamily: '',
  lineHeight: 0,
  shape: 'rectangle',
  lineWrap: 'auto',
  textAlign: 'center',
  presets: [],
  activePresetId: null,
  textCase: 'uppercase',
  bubbleAutoFitSettings: DEFAULT_BUBBLE_AUTOFIT_SETTINGS,
};

const safeGetItem = (key: string): string | null => {
    try {
        return localStorage.getItem(key);
    } catch (e) {
        console.error("Failed to access localStorage", e);
        return null;
    }
};

const safeSetItem = (key: string, value: string) => {
    try {
        localStorage.setItem(key, value);
    } catch (e) {
        console.error("Failed to set localStorage", e);
    }
};

const safeRemoveItem = (key: string) => {
    try {
        localStorage.removeItem(key);
    } catch (e) {
        console.error("Failed to remove localStorage", e);
    }
};

export const saveGlobalSettings = (settings: Partial<GlobalSettings>) => {
  const current = getGlobalSettings();
  const updated = { ...current, ...settings };
  safeSetItem(STORAGE_KEYS.SETTINGS, JSON.stringify(updated));
};

export const getGlobalSettings = (): GlobalSettings => {
  try {
      const data = safeGetItem(STORAGE_KEYS.SETTINGS);
      const parsed = data ? JSON.parse(data) : {};
      const settings = { ...defaultSettings, ...parsed };
      
      return settings;
  } catch (e) {
      console.error("Failed to parse settings, resetting", e);
      return defaultSettings;
  }
};

export const toggleFavoriteFont = (fontName: string) => {
  const favs = getFavoriteFonts();
  if (favs.includes(fontName)) {
    const newFavs = favs.filter(f => f !== fontName);
    safeSetItem(STORAGE_KEYS.FAV_FONTS, JSON.stringify(newFavs));
    return newFavs;
  } else {
    const newFavs = [...favs, fontName];
    safeSetItem(STORAGE_KEYS.FAV_FONTS, JSON.stringify(newFavs));
    return newFavs;
  }
};

export const getFavoriteFonts = (): string[] => {
  try {
      const data = safeGetItem(STORAGE_KEYS.FAV_FONTS);
      return data ? JSON.parse(data) : [];
  } catch (e) {
      console.error("Failed to parse fav fonts", e);
      return [];
  }
};

const CHAPTERS_DB_NAME = 'MangaFlow_ChaptersDB';
const CHAPTERS_STORE_NAME = 'chapters_store';
const CHAPTERS_DB_VERSION = 1;

function getChaptersDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB not supported'));
    }
    const request = indexedDB.open(CHAPTERS_DB_NAME, CHAPTERS_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(CHAPTERS_STORE_NAME)) {
        db.createObjectStore(CHAPTERS_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export const saveChaptersToIDB = async (_chapters: MangaChapter[]): Promise<void> => {
    // Ephemeral session mode: Do not write heavy files to disk storage
    return Promise.resolve();
};

export const getChaptersFromIDB = async (): Promise<MangaChapter[]> => {
    return Promise.resolve([]);
};

export const saveChapters = (_chapters: MangaChapter[]) => {
    // Ephemeral session mode: Chapters stay in React memory only during runtime
};

export const getChapters = (): MangaChapter[] => {
    return [];
};

// Save exact progress
export const saveChapterProgress = (chapterId: string, pageName: string, offsetY: number, mode: ReadingMode) => {
    try {
        const raw = safeGetItem(STORAGE_KEYS.PROGRESS);
        const map: Record<string, ChapterProgress> = raw ? JSON.parse(raw) : {};
        map[chapterId] = { pageName, offsetY, mode };
        safeSetItem(STORAGE_KEYS.PROGRESS, JSON.stringify(map));
    } catch (e) {
        console.warn("Failed to save chapter progress", e);
    }
};

// Get exact progress
export const getChapterProgress = (chapterId: string): ChapterProgress | null => {
    try {
        const raw = safeGetItem(STORAGE_KEYS.PROGRESS);
        if (!raw) return null;
        const map: Record<string, ChapterProgress> = JSON.parse(raw);
        return map[chapterId] || null;
    } catch (e) {
        return null;
    }
};

// Delete chapter progress
export const deleteChapterProgress = (chapterId: string) => {
    try {
        const raw = safeGetItem(STORAGE_KEYS.PROGRESS);
        if (!raw) return;
        const map: Record<string, ChapterProgress> = JSON.parse(raw);
        delete map[chapterId];
        safeSetItem(STORAGE_KEYS.PROGRESS, JSON.stringify(map));
    } catch (e) {
        console.warn("Failed to delete chapter progress", e);
    }
};

// Emergency Reset / Rollback
export const clearAllData = () => {
    clearAllDataOnStart();
    window.location.reload();
};