import {
    ONLINE_FONT_CATALOG_BASE_URL,
    ONLINE_CATALOG_FONT_FILES,
    ONLINE_CATALOG_FONT_NAMES,
} from './onlineFontCatalog';

// Existing verified lightweight Latin Google Fonts matching index.html
export const GOOGLE_PREDEFINED_FONTS = [
  // Comic & Manga Dialogue (Casual / Hand-Lettered)
  'Comic Neue',
  'Patrick Hand',
  'Architects Daughter',
  'Kalam',
  'Mali',
  'Neucha',
  'Short Stack',
  'Handlee',
  'Coming Soon',
  'Schoolbell',
  'Dekko',
  'Sriracha',
  'Shantell Sans',
  'Itim',
  'Pangolin',
  'Gochi Hand',
  'Indie Flower',
  'Caveat',
  'Shadows Into Light',
  'Amatic SC',
  'Gloria Hallelujah',
  'Covered By Your Grace',
  'Loved by the King',
  'Kranky',
  'Just Another Hand',
  // Action, Shouting, Bold Comic & SFX
  'Bangers',
  'Luckiest Guy',
  'Anton',
  'Bebas Neue',
  'Oswald',
  'Black Ops One',
  'Bungee',
  'Bungee Shade',
  'Bungee Inline',
  'Rubik Mono One',
  'Titan One',
  'Boogaloo',
  'Carter One',
  'Russo One',
  'Passion One',
  'Fugaz One',
  'Righteous',
  'Rubik Doodle Shadow',
  'Knewave',
  'Sigmar One',
  'Bowlby One SC',
  'Alfa Slab One',
  'Ultra',
  'Lilita One',
  'Changa One',
  // Brush, Marker, Horror, Creepy & Playful
  'Permanent Marker',
  'Rock Salt',
  'Sedgwick Ave',
  'Sedgwick Ave Display',
  'Finger Paint',
  'Kaushan Script',
  'Caveat Brush',
  'Creepster',
  'Nosifer',
  'Butcherman',
  'Eater',
  'Metal Mania',
  'Rubik Glitch',
  'Rubik Wet Paint',
  'Rubik Burned',
  'Freckle Face',
  'Jolly Lodger',
  'Special Elite',
  'New Rocker',
  'Pirata One',
  'Frijole',
  'Rye',
  'Rowdies',
  'Fredoka',
  'Bubblegum Sans',
  // Cute, Handwritten, Sci-Fi, Pixel, Narration & Condensed Manhwa
  'Chewy',
  'Sniglet',
  'Coiny',
  'Modak',
  'DynaPuff',
  'Baloo 2',
  'Reenie Beanie',
  'Nothing You Could Do',
  'Homemade Apple',
  'Dancing Script',
  'Pacifico',
  'VT323',
  'Press Start 2P',
  'Silkscreen',
  'Orbitron',
  'Audiowide',
  'Chakra Petch',
  'Share Tech Mono',
  'Michroma',
  'Oxanium',
  'Cinzel',
  'Cinzel Decorative',
  'Playfair Display',
  'Merriweather',
  'EB Garamond',
  'MedievalSharp',
  'Almendra',
  'Teko',
  'Barlow Condensed',
  'Roboto Condensed',
  'Yanone Kaffeesatz',
  'Staatliches',
];

export const normalizeFontKey = (fontName: string): string =>
    fontName
        .replace(/^☞\s*/, '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '');

export const dedupeFontNames = (fonts: string[]): string[] => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of fonts) {
        if (!raw || !raw.trim()) continue;
        const name = raw.trim();
        const key = normalizeFontKey(name);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push(name);
    }
    return result;
};

// Combined deduplicated list: existing Google Fonts + English Hugging Face comic/manga catalog
export const PREDEFINED_FONTS: string[] = dedupeFontNames([
    ...GOOGLE_PREDEFINED_FONTS,
    ...ONLINE_CATALOG_FONT_NAMES,
]);

export const PREDEFINED_FONT_SET: Set<string> = new Set(PREDEFINED_FONTS);
const GOOGLE_FONT_SET: Set<string> = new Set(GOOGLE_PREDEFINED_FONTS);

export const isPredefinedFont = (fontName: string): boolean => PREDEFINED_FONT_SET.has(fontName);

export const isOnlineCatalogFont = (fontName: string): boolean =>
    Object.prototype.hasOwnProperty.call(ONLINE_CATALOG_FONT_FILES, fontName);

export const getOnlineFontUrl = (fontName: string): string | null => {
    const filename = ONLINE_CATALOG_FONT_FILES[fontName];
    if (!filename) return null;
    return `${ONLINE_FONT_CATALOG_BASE_URL}${encodeURIComponent(filename)}`;
};

const FALLBACK_FONT_STACK = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/**
 * Safely quotes a font family name for CSS and Canvas ctx.font so names containing
 * spaces, digits, punctuation, or apostrophes always resolve properly.
 */
export const formatFontFamilyCSS = (fontName?: string | null): string => {
    if (!fontName || !fontName.trim()) {
        return FALLBACK_FONT_STACK;
    }
    const escaped = fontName.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}", ${FALLBACK_FONT_STACK}`;
};

// IndexedDB permanent storage for uploaded custom fonts + auto-cached offline online fonts
const DB_NAME = 'FontDatabase';
const STORE_NAME = 'CustomFonts';
const CACHE_STORE_NAME = 'CachedOnlineFonts';
const DB_VERSION = 2;

interface CachedFaceEntry {
    weight: string;
    style: string;
    data: ArrayBuffer;
}

interface CachedOnlineFontRecord {
    name: string;
    source: 'catalog' | 'google';
    data?: ArrayBuffer;
    faces?: CachedFaceEntry[];
    cachedAt: number;
}

const loadedOnlineFontNames = new Set<string>();
const cachedOfflineFontNames = new Set<string>();
const inFlightEnsureLoads = new Map<string, Promise<boolean>>();
const inFlightPreviewLoads = new Map<string, Promise<void>>();
const cachedFontListeners = new Set<(fonts: Set<string>) => void>();

const notifyCachedFontsChanged = () => {
    const snapshot = new Set(cachedOfflineFontNames);
    cachedFontListeners.forEach((listener) => {
        try {
            listener(snapshot);
        } catch (err) {
            console.warn('Cached font listener error:', err);
        }
    });
};

export const getCachedOfflineFonts = (): Set<string> => new Set(cachedOfflineFontNames);

export const isFontCachedOffline = (fontName: string): boolean => cachedOfflineFontNames.has(fontName);

export const subscribeCachedOfflineFonts = (listener: (fonts: Set<string>) => void): (() => void) => {
    cachedFontListeners.add(listener);
    return () => {
        cachedFontListeners.delete(listener);
    };
};

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB not supported'));
            return;
        }
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'name' });
            }
            if (!db.objectStoreNames.contains(CACHE_STORE_NAME)) {
                db.createObjectStore(CACHE_STORE_NAME, { keyPath: 'name' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => {
            dbPromise = null;
            reject(request.error);
        };
    });
    return dbPromise;
}

const getCachedFontRecordFromDB = async (name: string): Promise<CachedOnlineFontRecord | null> => {
    try {
        const db = await getDB();
        return await new Promise((resolve, reject) => {
            const tx = db.transaction(CACHE_STORE_NAME, 'readonly');
            const store = tx.objectStore(CACHE_STORE_NAME);
            const req = store.get(name);
            req.onsuccess = () => resolve((req.result as CachedOnlineFontRecord) || null);
            req.onerror = () => reject(req.error);
        });
    } catch {
        return null;
    }
};

const saveCachedFontRecordToDB = async (record: CachedOnlineFontRecord): Promise<void> => {
    try {
        const db = await getDB();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(CACHE_STORE_NAME, 'readwrite');
            const store = tx.objectStore(CACHE_STORE_NAME);
            const req = store.put(record);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
        cachedOfflineFontNames.add(record.name);
        notifyCachedFontsChanged();
    } catch (err) {
        console.warn(`Failed to cache font "${record.name}" offline:`, err);
    }
};

const registerCachedRecordInDocument = async (record: CachedOnlineFontRecord): Promise<boolean> => {
    if (typeof document === 'undefined' || !document.fonts) return false;
    try {
        if (record.data) {
            const fontFace = new FontFace(record.name, record.data.slice(0));
            const loaded = await fontFace.load();
            document.fonts.add(loaded);
            loadedOnlineFontNames.add(record.name);
            return true;
        }
        if (record.faces && record.faces.length > 0) {
            let anyLoaded = false;
            for (const face of record.faces) {
                try {
                    const fontFace = new FontFace(record.name, face.data.slice(0), {
                        weight: face.weight || '400',
                        style: face.style || 'normal',
                    });
                    const loaded = await fontFace.load();
                    document.fonts.add(loaded);
                    anyLoaded = true;
                } catch {}
            }
            if (anyLoaded) {
                loadedOnlineFontNames.add(record.name);
            }
            return anyLoaded;
        }
    } catch (err) {
        console.warn(`Failed to register cached font "${record.name}":`, err);
    }
    return false;
};

/**
 * Hydrates all previously used & offline-cached online fonts from IndexedDB into document.fonts.
 * Allows previously used fonts to work immediately even when completely offline.
 */
export const loadCachedOfflineFontsFromDB = async (): Promise<string[]> => {
    try {
        const db = await getDB();
        const records: CachedOnlineFontRecord[] = await new Promise((resolve, reject) => {
            const tx = db.transaction(CACHE_STORE_NAME, 'readonly');
            const store = tx.objectStore(CACHE_STORE_NAME);
            const req = store.getAll();
            req.onsuccess = () => resolve((req.result as CachedOnlineFontRecord[]) || []);
            req.onerror = () => reject(req.error);
        });

        const hydrated: string[] = [];
        await Promise.all(
            records.map(async (record) => {
                if (!record?.name) return;
                cachedOfflineFontNames.add(record.name);
                if (!loadedOnlineFontNames.has(record.name)) {
                    const ok = await registerCachedRecordInDocument(record);
                    if (ok) hydrated.push(record.name);
                } else {
                    hydrated.push(record.name);
                }
            })
        );

        if (cachedOfflineFontNames.size > 0) {
            notifyCachedFontsChanged();
        }
        return hydrated;
    } catch (err) {
        console.warn('Failed to hydrate offline cached fonts:', err);
        return [];
    }
};

// Concurrency limiter for font list scroll previews so scrolling 500+ fonts stays buttery smooth
const MAX_CONCURRENT_PREVIEWS = 6;
let activePreviewCount = 0;
const previewQueue: Array<() => void> = [];

const runWithPreviewSlot = async (task: () => Promise<void>): Promise<void> => {
    if (activePreviewCount >= MAX_CONCURRENT_PREVIEWS) {
        await new Promise<void>((resolve) => previewQueue.push(resolve));
    }
    activePreviewCount++;
    try {
        await task();
    } finally {
        activePreviewCount--;
        const next = previewQueue.shift();
        if (next) next();
    }
};

/**
 * Lazily loads an online catalog font for preview in the font picker list (only when scrolled into view).
 * Uses IndexedDB offline cache first if available; otherwise streams online without writing to IndexedDB
 * until the user actually selects/uses the font.
 */
export const preloadCatalogFontPreview = (fontName: string): Promise<void> => {
    if (!fontName || typeof document === 'undefined' || !document.fonts) return Promise.resolve();
    if (loadedOnlineFontNames.has(fontName)) return Promise.resolve();
    if (!isOnlineCatalogFont(fontName)) return Promise.resolve();

    const existing = inFlightPreviewLoads.get(fontName);
    if (existing) return existing;

    const promise = runWithPreviewSlot(async () => {
        if (loadedOnlineFontNames.has(fontName)) return;

        // 1. Try offline IndexedDB cache first
        const cached = await getCachedFontRecordFromDB(fontName);
        if (cached) {
            cachedOfflineFontNames.add(fontName);
            await registerCachedRecordInDocument(cached);
            notifyCachedFontsChanged();
            return;
        }

        // 2. Stream lightweight font online for preview only
        const url = getOnlineFontUrl(fontName);
        if (!url) return;
        try {
            const fontFace = new FontFace(fontName, `url("${url}")`);
            const loadedFace = await fontFace.load();
            document.fonts.add(loadedFace);
            loadedOnlineFontNames.add(fontName);
        } catch {
            // Silently ignore preview failure (e.g., user is offline and font is not yet cached)
        }
    }).finally(() => {
        inFlightPreviewLoads.delete(fontName);
    });

    inFlightPreviewLoads.set(fontName, promise);
    return promise;
};

/**
 * Fetches a Google Font's Latin woff2 binaries and caches them in IndexedDB for offline reuse.
 */
const cacheGoogleFontOffline = async (fontName: string): Promise<void> => {
    if (cachedOfflineFontNames.has(fontName)) return;
    const encoded = encodeURIComponent(fontName).replace(/%20/g, '+');
    const urlsToTry = [
        `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,700;1,400;1,700&display=swap`,
        `https://fonts.googleapis.com/css2?family=${encoded}:wght@400;700&display=swap`,
        `https://fonts.googleapis.com/css2?family=${encoded}&display=swap`,
    ];

    let cssText = '';
    for (const cssUrl of urlsToTry) {
        try {
            const res = await fetch(cssUrl);
            if (res.ok) {
                cssText = await res.text();
                break;
            }
        } catch {
            return; // Offline or unreachable
        }
    }
    if (!cssText) return;

    // Parse @font-face blocks; prefer /* latin */ blocks (or any block if no comment labels exist)
    const blocks = cssText.split('@font-face').slice(1);
    const facesToFetch: Array<{ weight: string; style: string; url: string; isLatin: boolean }> = [];
    const rawSections = cssText.split(/(?=\/\*[^*]+\*\/\s*@font-face)/);

    if (rawSections.length > 1) {
        for (const section of rawSections) {
            const isLatin = /\/\*\s*latin\s*\*\//i.test(section);
            if (!isLatin) continue;
            const urlMatch = section.match(/url\(([^)]+)\)/);
            if (!urlMatch) continue;
            const weightMatch = section.match(/font-weight:\s*([^;]+)/);
            const styleMatch = section.match(/font-style:\s*([^;]+)/);
            facesToFetch.push({
                weight: (weightMatch?.[1] || '400').trim(),
                style: (styleMatch?.[1] || 'normal').trim(),
                url: urlMatch[1].replace(/['"]/g, '').trim(),
                isLatin: true,
            });
        }
    }

    if (facesToFetch.length === 0) {
        for (const block of blocks) {
            const urlMatch = block.match(/url\(([^)]+)\)/);
            if (!urlMatch) continue;
            const weightMatch = block.match(/font-weight:\s*([^;]+)/);
            const styleMatch = block.match(/font-style:\s*([^;]+)/);
            facesToFetch.push({
                weight: (weightMatch?.[1] || '400').trim(),
                style: (styleMatch?.[1] || 'normal').trim(),
                url: urlMatch[1].replace(/['"]/g, '').trim(),
                isLatin: false,
            });
            if (facesToFetch.length >= 4) break;
        }
    }

    const fetchedFaces: CachedFaceEntry[] = [];
    const seenWeightStyle = new Set<string>();
    for (const item of facesToFetch) {
        const wsKey = `${item.weight}-${item.style}`;
        if (seenWeightStyle.has(wsKey)) continue;
        seenWeightStyle.add(wsKey);
        try {
            const res = await fetch(item.url);
            if (!res.ok) continue;
            const data = await res.arrayBuffer();
            if (data.byteLength > 0) {
                fetchedFaces.push({ weight: item.weight, style: item.style, data });
            }
        } catch {
            // Skip failed face
        }
    }

    if (fetchedFaces.length > 0) {
        await saveCachedFontRecordToDB({
            name: fontName,
            source: 'google',
            faces: fetchedFaces,
            cachedAt: Date.now(),
        });
    }
};

/**
 * Actively ensures a specific font family is loaded into document.fonts for immediate DOM
 * rendering & Canvas export. When `cacheOffline` is true (default), downloads & permanently
 * caches online fonts into IndexedDB the first time they are used so they work offline afterwards.
 */
export const ensureFontLoaded = async (
    fontName?: string | null,
    options?: { cacheOffline?: boolean }
): Promise<boolean> => {
    if (!fontName || !fontName.trim() || typeof document === 'undefined' || !document.fonts) {
        return false;
    }
    const cleanName = fontName.trim();
    const cacheOffline = options?.cacheOffline !== false;

    // Fast path: already loaded and already cached (or caching not requested)
    if (loadedOnlineFontNames.has(cleanName) && (!cacheOffline || cachedOfflineFontNames.has(cleanName))) {
        return true;
    }

    const dedupeKey = `${cleanName}::${cacheOffline ? '1' : '0'}`;
    const existingPromise = inFlightEnsureLoads.get(dedupeKey);
    if (existingPromise) return existingPromise;

    const loadTask = (async (): Promise<boolean> => {
        // 1. Handle Hugging Face English Catalog Fonts (online + permanent IndexedDB offline cache)
        if (isOnlineCatalogFont(cleanName)) {
            // Try IndexedDB offline cache first
            const cached = await getCachedFontRecordFromDB(cleanName);
            if (cached) {
                cachedOfflineFontNames.add(cleanName);
                notifyCachedFontsChanged();
                if (!loadedOnlineFontNames.has(cleanName)) {
                    const ok = await registerCachedRecordInDocument(cached);
                    if (ok) return true;
                } else {
                    return true;
                }
            }

            // Not cached yet -> fetch online from Hugging Face
            const url = getOnlineFontUrl(cleanName);
            if (!url) return false;
            try {
                const res = await fetch(url);
                if (!res.ok) return false;
                const buffer = await res.arrayBuffer();
                if (!buffer || buffer.byteLength === 0) return false;

                if (!loadedOnlineFontNames.has(cleanName)) {
                    const fontFace = new FontFace(cleanName, buffer.slice(0));
                    const loadedFace = await fontFace.load();
                    document.fonts.add(loadedFace);
                    loadedOnlineFontNames.add(cleanName);
                }

                if (cacheOffline) {
                    await saveCachedFontRecordToDB({
                        name: cleanName,
                        source: 'catalog',
                        data: buffer,
                        cachedAt: Date.now(),
                    });
                }
                return true;
            } catch (err) {
                console.warn(`Warning: Could not fetch online font "${cleanName}" (offline or network error):`, err);
                return loadedOnlineFontNames.has(cleanName);
            }
        }

        // 2. Handle existing Google Fonts (load from offline IndexedDB if cached, else browser CSS + cache offline)
        if (GOOGLE_FONT_SET.has(cleanName)) {
            if (!loadedOnlineFontNames.has(cleanName)) {
                const cached = await getCachedFontRecordFromDB(cleanName);
                if (cached) {
                    cachedOfflineFontNames.add(cleanName);
                    notifyCachedFontsChanged();
                    const ok = await registerCachedRecordInDocument(cached);
                    if (ok) return true;
                }
            }

            const escaped = cleanName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
            let loaded = false;
            try {
                const loadedFaces = await Promise.all([
                    document.fonts.load(`400 16px "${escaped}"`, 'AaBbCc Manga 123'),
                    document.fonts.load(`700 16px "${escaped}"`, 'AaBbCc Manga 123'),
                ]);
                loaded = loadedFaces.some(faces => faces.length > 0);
                if (loaded) loadedOnlineFontNames.add(cleanName);
            } catch (e) {
                console.warn(`Warning: Could not load Google font ${cleanName}`, e);
            }

            if (cacheOffline && !cachedOfflineFontNames.has(cleanName)) {
                // Persist Google Font binaries to IndexedDB for offline reuse without blocking render
                cacheGoogleFontOffline(cleanName).catch(() => {});
            }
            return loaded;
        }

        // 3. Custom uploaded / web fonts
        const escaped = cleanName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        try {
            const loadedFaces = await Promise.all([
                document.fonts.load(`400 16px "${escaped}"`, 'AaBbCc Manga 123'),
                document.fonts.load(`700 16px "${escaped}"`, 'AaBbCc Manga 123'),
            ]);
            return loadedFaces.some(faces => faces.length > 0);
        } catch (e) {
            console.warn(`Warning: Could not load font ${cleanName}`, e);
            return false;
        }
    })().finally(() => {
        inFlightEnsureLoads.delete(dedupeKey);
    });

    inFlightEnsureLoads.set(dedupeKey, loadTask);
    return loadTask;
};

// Lightweight on-demand font loader: relies on lazy preview + IndexedDB offline cache
export const loadAllFontsToDocument = async (onProgress?: (percent: number) => void): Promise<string[]> => {
    if (onProgress) onProgress(100);
    return PREDEFINED_FONTS;
};

export const parseFontLinkInput = (input: string): { url: string; familyName: string } => {
    let clean = input.trim();
    if (!clean) return { url: '', familyName: '' };

    // 1. Extract href from <link ... href="..." ...>
    const linkMatch = clean.match(/<link[^>]+href=["']([^"']+)["']/i) || clean.match(/href=["']([^"']+)["']/i);
    let url = linkMatch ? linkMatch[1] : clean;

    // 2. Extract from @import url("...")
    const importMatch = url.match(/@import\s+url\(["']?([^"')]+)["']?\)/i);
    if (importMatch) {
        url = importMatch[1];
    }

    url = url.trim();

    // 3. Extract family name
    let familyName = '';
    const familyMatch = url.match(/[?&]family=([^&"'>\s]+)/i);
    if (familyMatch && familyMatch[1]) {
        let rawFamily = familyMatch[1];
        rawFamily = rawFamily.split(':')[0];
        try {
            familyName = decodeURIComponent(rawFamily.replace(/\+/g, ' ')).trim();
        } catch {
            familyName = rawFamily.replace(/\+/g, ' ').trim();
        }
    } else {
        const nameMatch = url.match(/\/([^/?#]+)\.(ttf|otf|woff|woff2)/i);
        if (nameMatch && nameMatch[1]) {
            familyName = decodeURIComponent(nameMatch[1].replace(/[-_+]/g, ' ')).trim();
        }
    }

    return { url, familyName };
};

const getFontFormatFromUrl = (fontUrl: string): string => {
    const extMatch = fontUrl.match(/\.(woff2|woff|ttf|otf)(\?.*)?$/i);
    const ext = extMatch?.[1]?.toLowerCase();
    if (ext === 'woff2') return 'woff2';
    if (ext === 'woff') return 'woff';
    if (ext === 'ttf') return 'truetype';
    if (ext === 'otf') return 'opentype';
    return '';
};

export const injectWebFontToDocument = (fontName: string, fontUrl: string): Promise<void> => {
    const id = `custom-font-${fontName.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    if (document.getElementById(id)) return Promise.resolve();

    const isDirectFont = /\.(ttf|otf|woff|woff2)(\?.*)?$/i.test(fontUrl);
    if (isDirectFont) {
        const format = getFontFormatFromUrl(fontUrl);
        const escapedName = fontName.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const escapedUrl = fontUrl.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        const style = document.createElement('style');
        style.id = id;
        style.textContent = `
            @font-face {
                font-family: '${escapedName}';
                src: url('${escapedUrl}')${format ? ` format('${format}')` : ''};
                font-display: swap;
            }
        `;
        document.head.appendChild(style);
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        const link = document.createElement('link');
        link.id = id;
        link.rel = 'stylesheet';
        link.type = 'text/css';
        link.href = fontUrl;
        const timeoutId = window.setTimeout(() => resolve(), 5000);
        link.onload = () => {
            window.clearTimeout(timeoutId);
            resolve();
        };
        link.onerror = () => {
            window.clearTimeout(timeoutId);
            resolve();
        };
        document.head.appendChild(link);
    });
};

export const saveFontToDB = async (name: string, data: ArrayBuffer): Promise<void> => {
    const db = await getDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put({ name, data, type: 'file' });
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
};

export const saveWebFont = async (name: string, urlOrTag: string): Promise<string> => {
    const parsed = parseFontLinkInput(urlOrTag);
    const finalUrl = parsed.url;
    const finalName = (name && name.trim()) ? name.trim() : (parsed.familyName || 'Custom Web Font');

    if (!finalUrl) {
        throw new Error('Please enter a valid font web link or URL');
    }

    // Inject into document and wait for stylesheet load
    await injectWebFontToDocument(finalName, finalUrl);

    // Actively load font faces
    await ensureFontLoaded(finalName);

    // Save to IndexedDB
    try {
        const db = await getDB();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const req = store.put({ name: finalName, webUrl: finalUrl, type: 'web' });
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch (err) {
        console.warn("Could not save to IndexedDB, fallback to localStorage:", err);
    }

    // Save to localStorage for instant reload availability
    try {
        const lsFonts: { name: string; url: string }[] = JSON.parse(localStorage.getItem('mangaFlow_webFonts') || '[]');
        const updated = [{ name: finalName, url: finalUrl }, ...lsFonts.filter(f => f.name !== finalName)];
        localStorage.setItem('mangaFlow_webFonts', JSON.stringify(updated));
    } catch {}

    return finalName;
};

export const deleteFontFromDB = async (name: string): Promise<void> => {
    // Remove injected link/style from DOM if present
    const id = `custom-font-${name.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const el = document.getElementById(id);
    if (el) el.remove();

    // Remove from localStorage
    try {
        const lsFonts: { name: string; url: string }[] = JSON.parse(localStorage.getItem('mangaFlow_webFonts') || '[]');
        const updated = lsFonts.filter(f => f.name !== name);
        localStorage.setItem('mangaFlow_webFonts', JSON.stringify(updated));
    } catch {}

    try {
        const db = await getDB();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            const req = store.delete(name);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error);
        });
    } catch (err) {
        console.warn("Failed to delete font from IndexedDB:", err);
    }
};

export const loadCustomFontsFromDB = async (): Promise<string[]> => {
    try {
        // 1. Immediately inject from localStorage web fonts
        try {
            const lsFonts: { name: string; url: string }[] = JSON.parse(localStorage.getItem('mangaFlow_webFonts') || '[]');
            await Promise.all(
                lsFonts
                    .filter(item => item.name && item.url)
                    .map(item => injectWebFontToDocument(item.name, item.url))
            );
        } catch {}

        const db = await getDB();
        const records: { name: string; data?: ArrayBuffer; webUrl?: string; type?: string }[] = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });

        const loadedNames: string[] = [];
        for (const record of records) {
            try {
                if (record.webUrl) {
                    await injectWebFontToDocument(record.name, record.webUrl);
                    await ensureFontLoaded(record.name);
                    loadedNames.push(record.name);
                } else if (record.data) {
                    const fontFace = new FontFace(record.name, record.data.slice(0));
                    const loadedFace = await fontFace.load();
                    document.fonts.add(loadedFace);
                    loadedNames.push(record.name);
                }
            } catch (err) {
                console.error(`Failed to load custom font from DB: ${record.name}`, err);
            }
        }

        // Merge any web fonts from localStorage
        try {
            const lsFonts: { name: string; url: string }[] = JSON.parse(localStorage.getItem('mangaFlow_webFonts') || '[]');
            for (const item of lsFonts) {
                if (item.name && !loadedNames.includes(item.name)) {
                    loadedNames.push(item.name);
                }
            }
        } catch {}

        return dedupeFontNames(loadedNames);
    } catch (err) {
        console.error("Failed to load custom fonts from IndexedDB", err);
        return [];
    }
};

export const saveFont = async (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const buffer = e.target?.result as ArrayBuffer;
                // Clean name: remove extension
                const fontName = file.name.replace(/\.[^/.]+$/, "").trim();
                
                const fontFace = new FontFace(fontName, buffer.slice(0));
                const loadedFace = await fontFace.load();
                document.fonts.add(loadedFace);
                
                console.log(`Custom font loaded: ${fontName}`);
                // Save permanently to IndexedDB
                await saveFontToDB(fontName, buffer);
                resolve(fontName);
            } catch (err) {
                console.error("Failed to load custom font", err);
                reject(err);
            }
        };
        reader.onerror = (e) => reject(e);
        reader.readAsArrayBuffer(file);
    });
};
