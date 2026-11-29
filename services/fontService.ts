
// Verified lightweight Latin Google Fonts matching index.html
export const PREDEFINED_FONTS = [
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

/**
 * Actively ensures a specific font family (regular + bold) is loaded into document.fonts
 * for immediate DOM preview and Canvas export rendering.
 */
export const ensureFontLoaded = async (fontName?: string | null): Promise<boolean> => {
    if (!fontName || !fontName.trim() || typeof document === 'undefined' || !document.fonts) {
        return false;
    }
    const clean = fontName.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    try {
        const loadedFaces = await Promise.all([
            document.fonts.load(`400 16px "${clean}"`, 'AaBbCc Manga 123'),
            document.fonts.load(`700 16px "${clean}"`, 'AaBbCc Manga 123'),
        ]);
        return loadedFaces.some(faces => faces.length > 0);
    } catch (e) {
        console.warn(`Warning: Could not load font ${fontName}`, e);
        return false;
    }
};

// Lightweight on-demand font loader: relies on CSS font-display: swap so the browser
// only downloads fonts actually visible or selected instead of freezing mobile startup
// with 100+ simultaneous font downloads.
export const loadAllFontsToDocument = async (onProgress?: (percent: number) => void): Promise<string[]> => {
    if (onProgress) onProgress(100);
    return PREDEFINED_FONTS;
};

// Enable local custom font loading using FileReader, FontFace API and IndexedDB for permanent storage
const DB_NAME = 'FontDatabase';
const STORE_NAME = 'CustomFonts';
const DB_VERSION = 1;

function getDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'name' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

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
                    const fontFace = new FontFace(record.name, record.data);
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

        return Array.from(new Set(loadedNames));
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
                
                const fontFace = new FontFace(fontName, buffer);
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
