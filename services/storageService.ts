import { PlacedDialogue, TextShape, BackgroundColor, TextAlign, ReadingMode, MangaChapter, ViewState } from '../types';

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

export const saveNavState = (state: NavState) => {
    safeSetItem(STORAGE_KEYS.NAV_STATE, JSON.stringify(state));
};

export const getNavState = (): NavState | null => {
    try {
        const data = safeGetItem(STORAGE_KEYS.NAV_STATE);
        return data ? JSON.parse(data) : null;
    } catch (e) {
        return null;
    }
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
  textCase: 'uppercase'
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

export const saveChaptersToIDB = async (chapters: MangaChapter[]): Promise<void> => {
  try {
    const db = await getChaptersDB();
    const cleanChapters = chapters.map(c => {
      const copy = { ...c };
      delete copy.file;
      return copy;
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHAPTERS_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CHAPTERS_STORE_NAME);
      const req = store.put(cleanChapters, 'all_chapters');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to save chapters to IndexedDB:', e);
  }
};

export const getChaptersFromIDB = async (): Promise<MangaChapter[]> => {
  try {
    const db = await getChaptersDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(CHAPTERS_STORE_NAME, 'readonly');
      const store = tx.objectStore(CHAPTERS_STORE_NAME);
      const req = store.get('all_chapters');
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('Failed to get chapters from IndexedDB:', e);
    return [];
  }
};

export const saveChapters = (chapters: MangaChapter[]) => {
    const cleanChapters = chapters.map(c => {
        // Create a shallow copy
        const copy = { ...c };
        // Remove non-serializable or heavy transient data
        delete copy.file;
        return copy;
    });

    // Save full chapter state to IndexedDB (supports large storage quotas)
    saveChaptersToIDB(cleanChapters);

    // Try saving to localStorage with graceful quota fallback
    try {
        const jsonString = JSON.stringify(cleanChapters);
        localStorage.setItem(STORAGE_KEYS.CHAPTERS, jsonString);
    } catch (e) {
        console.warn("localStorage quota exceeded for chapters. Utilizing IndexedDB & trimming localStorage copy...", e);
        try {
            // Trim non-critical large strings for localStorage backup
            const trimmedChapters = cleanChapters.map(c => {
                const trimmed = { ...c };
                if (trimmed.rawText && trimmed.rawText.length > 5000) {
                    delete trimmed.rawText;
                }
                return trimmed;
            });
            localStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(trimmedChapters));
        } catch (e2) {
            console.warn("Secondary localStorage attempt failed. Storing minimal metadata stubs in localStorage.", e2);
            try {
                const minimalStubs: MangaChapter[] = cleanChapters.map(c => ({
                    id: c.id,
                    originalName: c.originalName,
                    displayName: c.displayName,
                    chapterNumber: c.chapterNumber,
                    placedTexts: c.placedTexts || {},
                    drawings: c.drawings || {}
                }));
                localStorage.setItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(minimalStubs));
            } catch (e3) {
                console.warn("localStorage full. Chapter data persisted in IndexedDB.", e3);
            }
        }
    }
};

export const getChapters = (): MangaChapter[] => {
    try {
        const data = safeGetItem(STORAGE_KEYS.CHAPTERS);
        return data ? JSON.parse(data) : [];
    } catch (e) {
        console.error("Failed to parse chapters", e);
        return [];
    }
};

// Save exact progress
export const saveChapterProgress = (chapterId: string, pageName: string, offsetY: number, mode: ReadingMode) => {
  let allProgress: any = {};
  try {
      allProgress = JSON.parse(safeGetItem(STORAGE_KEYS.PROGRESS) || '{}');
  } catch (e) {
      console.error("Failed to parse progress, resetting", e);
  }
  allProgress[chapterId] = { pageName, offsetY, mode };
  safeSetItem(STORAGE_KEYS.PROGRESS, JSON.stringify(allProgress));
};

// Get exact progress
export const getChapterProgress = (chapterId: string): ChapterProgress | null => {
  try {
      const allProgress = JSON.parse(safeGetItem(STORAGE_KEYS.PROGRESS) || '{}');
      return allProgress[chapterId] || null;
  } catch (e) {
      console.error("Failed to parse progress", e);
      return null;
  }
};

// Delete chapter progress
export const deleteChapterProgress = (chapterId: string) => {
  try {
      const data = safeGetItem(STORAGE_KEYS.PROGRESS);
      if (data) {
          const allProgress = JSON.parse(data);
          if (allProgress[chapterId]) {
              delete allProgress[chapterId];
              safeSetItem(STORAGE_KEYS.PROGRESS, JSON.stringify(allProgress));
          }
      }
  } catch (e) {
      console.error("Failed to delete chapter progress", e);
  }
};

// Emergency Reset / Rollback
export const clearAllData = () => {
    // Clear standard keys
    safeRemoveItem(STORAGE_KEYS.SETTINGS);
    safeRemoveItem(STORAGE_KEYS.FAV_FONTS);
    safeRemoveItem(STORAGE_KEYS.PROGRESS);
    safeRemoveItem(STORAGE_KEYS.CHAPTERS);
    safeRemoveItem(STORAGE_KEYS.NAV_STATE);
    
    // Clear potential migration keys
    safeRemoveItem('mangaFlow_chapterProgress_v3');
    
    // Force reload to apply clean state
    window.location.reload();
};