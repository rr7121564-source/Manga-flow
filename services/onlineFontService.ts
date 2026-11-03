/**
 * Service for CarbonScans Manga & Comic Font Repository API
 * Supports online search, live download, native FontFace registration,
 * and persistent offline caching in IndexedDB ('typesetter_fonts_db').
 */

export interface OnlineFontFile {
  id: number;
  name: string;
  is_regular?: boolean;
  face_index?: number | null;
  file_name: string;
  preview_url: string;
}

export interface OnlineFontFamily {
  id: number;
  family: string;
  styles: string[];
  default_font_id: number;
  fonts: OnlineFontFile[];
  tags?: string[];
  genres?: string[];
  collections?: string[];
}

export interface OnlineFontSearchResponse {
  success: boolean;
  families: OnlineFontFamily[];
  pagination?: {
    page: number;
    per_page: number;
    total: number;
    has_more: boolean;
  };
}

export interface CachedFontRecord {
  family: string;
  postscriptName: string;
  buffer: ArrayBuffer;
  fontId?: number;
  fileName?: string;
  installedAt: number;
}

const API_BASE_URL = 'https://tools.carbonscans.com/fonts/api';
const DB_NAME = 'typesetter_fonts_db';
const STORE_NAME = 'cached_fonts';
const DB_VERSION = 1;

/**
 * Open IndexedDB for offline font persistence
 */
function getFontsDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this environment'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'family' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open font database'));
  });
}

/**
 * Search the CarbonScans online manga font repository
 */
export async function searchOnlineFonts(
  query: string = '',
  perPage: number = 24,
  page: number = 1
): Promise<OnlineFontFamily[]> {
  try {
    const trimmed = query.trim();
    let url = `${API_BASE_URL}/fonts?per_page=${perPage}&page=${page}`;
    if (trimmed) {
      url += `&q=${encodeURIComponent(trimmed)}`;
    }

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Font server returned error: ${response.status} ${response.statusText}`);
    }

    const data: OnlineFontSearchResponse = await response.json();
    if (!data.success || !Array.isArray(data.families)) {
      return [];
    }

    return data.families;
  } catch (error: any) {
    console.error('Failed to search online manga fonts:', error);
    throw error;
  }
}

/**
 * Download raw binary font file from CarbonScans, register with FontFace API,
 * and persist permanently to IndexedDB
 */
export async function downloadAndRegisterFont(
  fontId: number,
  familyName: string,
  postscriptName?: string
): Promise<boolean> {
  try {
    const downloadUrl = `${API_BASE_URL}/fonts/${fontId}/file`;
    const response = await fetch(downloadUrl);

    if (!response.ok) {
      throw new Error(`Failed to download font binary (HTTP ${response.status})`);
    }

    const arrayBuffer = await response.arrayBuffer();
    if (!arrayBuffer || arrayBuffer.byteLength === 0) {
      throw new Error('Downloaded font file is empty or corrupted');
    }

    // Register with browser native FontFace API
    const effectiveFamily = familyName.trim();
    const effectivePsName = postscriptName?.trim() || effectiveFamily;

    const fontFace = new FontFace(effectiveFamily, arrayBuffer);
    const loadedFace = await fontFace.load();
    document.fonts.add(loadedFace);

    // Persist to IndexedDB
    try {
      const db = await getFontsDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record: CachedFontRecord = {
          family: effectiveFamily,
          postscriptName: effectivePsName,
          buffer: arrayBuffer,
          fontId,
          installedAt: Date.now(),
        };
        const putReq = store.put(record);
        putReq.onsuccess = () => resolve();
        putReq.onerror = () => reject(putReq.error);
      });
    } catch (idbErr) {
      console.warn('Font loaded into memory but failed to cache in IndexedDB:', idbErr);
    }

    return true;
  } catch (error: any) {
    console.error(`Error downloading and registering font "${familyName}":`, error);
    throw error;
  }
}

/**
 * On application startup/refresh, read all saved fonts from IndexedDB,
 * create FontFace instances, and register them to document.fonts
 * Returns list of successfully restored font families.
 */
export async function loadCachedFontsOnStartup(): Promise<string[]> {
  try {
    const db = await getFontsDB();
    const records: CachedFontRecord[] = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    const installedFamilies: string[] = [];

    for (const record of records) {
      if (!record.family || !record.buffer) continue;
      try {
        const fontFace = new FontFace(record.family, record.buffer);
        const loadedFace = await fontFace.load();
        document.fonts.add(loadedFace);
        installedFamilies.push(record.family);
      } catch (fontErr) {
        console.warn(`Could not register cached font "${record.family}":`, fontErr);
      }
    }

    console.log(`Successfully restored ${installedFamilies.length} cached online fonts from IndexedDB`);
    return installedFamilies;
  } catch (error) {
    console.error('Failed to load cached fonts from IndexedDB on startup:', error);
    return [];
  }
}

/**
 * Check if a specific font family is already cached in IndexedDB
 */
export async function isFontCached(familyName: string): Promise<boolean> {
  try {
    const db = await getFontsDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(familyName);
      req.onsuccess = () => resolve(!!req.result);
      req.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
}

/**
 * Delete a cached font from IndexedDB
 */
export async function deleteCachedFont(familyName: string): Promise<boolean> {
  try {
    const db = await getFontsDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(familyName);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.error(`Failed to delete cached font "${familyName}":`, err);
    return false;
  }
}
