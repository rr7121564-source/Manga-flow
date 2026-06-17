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
  presets: [
    { id: 'p1', name: '1. Speech', fontSize: 2.0, strokeWidth: 0, backgroundColor: 'white', paddingX: 10, paddingY: 10, fontStyle: 'normal', fontWeight: 'normal', fontFamily: 'Inter', lineHeight: 0, shape: 'ellipse', lineWrap: 'auto', textAlign: 'center' },
    { id: 'p2', name: '2. Thought', fontSize: 2.0, strokeWidth: 0, backgroundColor: 'white', paddingX: 10, paddingY: 10, fontStyle: 'normal', fontWeight: 'normal', fontFamily: 'Inter', lineHeight: 0, shape: 'ellipse', lineWrap: 'auto', textAlign: 'center' },
    { id: 'p3', name: '3. Narration', fontSize: 2.0, strokeWidth: 0, backgroundColor: 'white', paddingX: 5, paddingY: 5, fontStyle: 'normal', fontWeight: 'normal', fontFamily: 'Inter', lineHeight: 0, shape: 'rectangle', lineWrap: 'auto', textAlign: 'center' },
    { id: 'p4', name: '4. Shouting', fontSize: 3.0, strokeWidth: 0, backgroundColor: 'white', paddingX: 15, paddingY: 15, fontStyle: 'normal', fontWeight: 'bold', fontFamily: 'Inter', lineHeight: 0, shape: 'ellipse', lineWrap: 'auto', textAlign: 'center' },
    { id: 'p5', name: '5. Whisper', fontSize: 1.5, strokeWidth: 0, backgroundColor: 'transparent', paddingX: 5, paddingY: 5, fontStyle: 'italic', fontWeight: 'normal', fontFamily: 'Inter', lineHeight: 0, shape: 'rectangle', lineWrap: 'auto', textAlign: 'center' }
  ],
  activePresetId: 'p1'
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
      
      // Force default presets if empty
      if (!settings.presets || settings.presets.length === 0) {
          settings.presets = defaultSettings.presets;
      }
      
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

export const saveChapters = (chapters: MangaChapter[]) => {
    const cleanChapters = chapters.map(c => {
        // Create a shallow copy
        const copy = { ...c };
        // Remove non-serializable or heavy transient data
        delete copy.file;
        return copy;
    });
    safeSetItem(STORAGE_KEYS.CHAPTERS, JSON.stringify(cleanChapters));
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