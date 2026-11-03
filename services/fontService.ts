
// List of fonts exactly matching the 'family' parameter in the CSS links
export const PREDEFINED_FONTS = [
  'CC Astro City Int',
  'Zud Juice',
  'augie',
  'CCSplashdown',
  'SF Grunge Sans',
  'Rabiohead V1',
  'CreativeBlock BB',
  'Elisana',
  'Royfont',
  'Rambo Killer',
  'Bringme',
  'A Safe Place to Fall',
  'A Little Pot',
  'Nightwatcher BB',
  'how cute',
  'Year supply of fairy cakes V1',
  'Mighty Zeo',
  'MidnightKernboy',
  'AquilliaComicHa',
  'Fennario',
  'Chinacat V1',
  'Zap Raygun V2.0',
  'Dadhand',
  'Oswald',
  'CreatorCredits BB',
  'Ladylike BB',
  'BlambasticBB',
  'HeavyMettle UC BB W00 Regular',
  'XORegular',
  'ComicHelvetic-Light',
  'CCMeanwhile Regular',
  'Komika Boo V2',
  'Komika',
  'Blambot Classic BB',
  'Backer',
  'Back Issues BB',
  'EuroComic',
  'Might Makes Right BB',
  'Transistor Regular',
  'Witzworx Regular',
  'Action Man',
  'Anime Ace 2.0 BB',
  'ComicType',
  'SF Wonder Comic Bold V1',
  'Comic Book Commando Distorted',
  'Comic Book Commando Bold V1',
  'HelveticaRounded-Condensed Bold',
  'Helvetica Neue LT Com 77 Bold Condensed V1',
  'Xerox Sans Serif Narrow Bold',
  'Magyar Serif',
  'AGLettericaCondensed Bold',
  'Quartermain Condensed',
  'Flying Leatherneck Condensed',
  'OldSansBlack',
  'LFCurryFR',
  'Basted Clubs ExtBd',
  'Amor Granada',
  'Fishmonger TRIAL Ex Cond Bold',
  'Collector Comic W10 Regular',
  'Common Comic W00 Bold',
  'Comic Balloon New',
  // New fonts
  'Realtime Text Rounded Test Bold',
  'RohnRounded-Heavy',
  'Sunlight Dreams',
  'GF Spezial Demo',
  'Eyes for Serifs Book',
  'Nestor Test Medium Oblique',
  'i Impressive Massive',
  'Orgovan TRIAL Rounded',
  'Cursed Gothic Drop',
  'WhizBang-Roman',
  'Tekton Pro',
  'SS Spicy Noodles',
  'SS Soapy Hands',
  'SS Pretzel',
  'Brendohand Regular',
  'SS Boba Date',
  'SS Bestagon',
  'CCYadaYadaYada',
  'CCWildWords-Roman',
  'CCSamaritan W00 Regular',
  'CCMonologous',
  'CCHushHush',
  'Face Front',
  'CCFightingWords',
  'CCDashDecent W00 Regular',
  'DASH',
  'CCComicrazy Regular',
  'Out of Line BB',
  'Jack Armstrong BB',
  'InvulnerableBB',
  'DutyCalls BB',
  'Cloudsplitter UC BB W00 Regular',
  'Clementine',
  'CCChatterbox',
  'CCJoeKubert',
  'CCMildMannered',
  'CCMightyMouth W05 Regular',
  'CCRichardStarkings Regular',
  'CC Ask For Mercy',
  'Friend or Foe Tall BB',
  'Akbar Plain',
  'Boogaloo',
  'BottleRocket BB',
  'CCLegendaryLegerdemain Regular',
  'Komika Text',
  'CCSamaritanTall W00 Regular',
  'SS Rosehip',
  'CCMarianChurchland',
  'Rooftop Run',
  'CCSezWho',
  'BlambasticAltBB',
  'CCJoeMad',
  'CCAdamKubert W00 Regular',
  'Mywriting',
  'CCKissAndTell W00 Regular',
  'CCJimLee-Regular',
  'A Hundred Miles',
  'Homer Simpson Medium',
  'Tasty Chat',
  'Wolfganger',
  'Chewed Pen BB',
  'Covered By Your Grace',
  'DomDiagonal',
  'Dom Casual',
  'Bank Gothic Medium',
  'MechEffects One BB',
  'CCCodeMonkeyVariable Regular',
  'Agency FB',
  'FoldandStaple BB',
  'Another',
  'Adam Warren pro',
  'hangover monday',
  'Rockwild',
  'Voice Activated BB',
  'Teko',
  'DK Downward Fall',
  'The 27 Club',
  'DISPLAYED',
  'Komika Slick',
  'Chemical Machines Demo',
  'CCPrimalScream',
  'FreshMeat BB',
  'CCRumble',
  'ObelixPro',
  'Fifties Movies',
  'Bunny Daydream DEMO Regular',
  'DK Astromonkey',
  'Incubus',
  'MrHorror',
  'DK Sensory Overload',
  'Grindylow DEMO Regular',
  'DK Liquid Embrace',
  'DK Face Your Fears II',
  'YDWinter M',
  'YiSunShin Regular',
  'MADE Soulmaze Brush',
  'DK More Or Less Regular',
  'Touch Over Next',
  'CCSpellcaster',
  'CCBattleCry Regular',
  'DDT W00 Condensed',
  'Jeles W01 Condensed Bold',
  'Azbuka W01 Bold Condensed',
  'JeffreyPrint JL Condensed V1',
  'Lettersano',
  'Jurnal Note',
  'QTypeWeb-CondBook W03 Regular',
  "Book Illustrator's Handwriting",
  'Comic Sans Pro W99 Regular',
  'CollectEmAllBB',
  'MangaMaster BB',
  'Always Angry BB',
  'Paralucent Condensed W00 Medium',
  'WebLetterer Pro BB Bold Italic',
  'HomePlanetBB-Bold',
  'Restless Soul BB',
  'Ready for Anything BB Regular',
  'Itim',
  'CCTimSale',
  'CCMikeKunkel W00 Bold Italic',
  'Frankfurter',
  'Bobby Jones Soft Regular',
  'CCLadronn W00 Regular',
  'Elan ITC Std Book',
  // Original Google Fonts
  'Comic Neue',       
  'Bangers',          
  'Luckiest Guy',     
  'Patrick Hand',     
  'Permanent Marker', 
  'Fredoka',          
  'Russo One',        
  'Special Elite',    
  'Creepster',        
  'Bubblegum Sans',   
  'Gochi Hand',       
  'Indie Flower',     
  'Carter One',       
  'VT323'             
];

// This function actively forces the browser to download and cache the fonts
// so they are available immediately for Canvas rendering (Export) and display.
export const loadAllFontsToDocument = async (onProgress?: (percent: number) => void): Promise<string[]> => {
    // Avoid re-loading if already done in this session, but just return list
    if ((window as any)._fontsPreloaded) {
        if(onProgress) onProgress(100);
        return PREDEFINED_FONTS;
    }

    console.log("Initiating font pre-load...");
    
    let loadedCount = 0;
    const totalFonts = PREDEFINED_FONTS.length;

    const fontPromises = PREDEFINED_FONTS.map(async (fontName) => {
        try {
            // document.fonts.load() forces the browser to resolve the @font-face
            // defined in the CSS, effectively downloading it.
            // We use generic text "Mg" to test glyphs.
            await document.fonts.load(`16px "${fontName}"`, "Manga Text");
        } catch (e) {
            console.warn(`Warning: Could not pre-load font ${fontName}`, e);
        } finally {
            loadedCount++;
            if (onProgress) {
                const percent = Math.round((loadedCount / totalFonts) * 100);
                onProgress(percent);
            }
        }
        return fontName;
    });

    await Promise.all(fontPromises);
    
    (window as any)._fontsPreloaded = true;
    console.log("All fonts downloaded and cached.");
    return PREDEFINED_FONTS;
};

// Enable local custom font loading using FileReader, FontFace API and IndexedDB for permanent storage
const DB_NAME = 'FontDatabase';
const STORE_NAME = 'CustomFonts';
const DB_VERSION = 1;

function getDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = (e) => {
            const db = request.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'name' });
            }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export const saveFontToDB = async (name: string, data: ArrayBuffer): Promise<void> => {
    const db = await getDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.put({ name, data });
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
};

export const deleteFontFromDB = async (name: string): Promise<void> => {
    const db = await getDB();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(name);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
    });
};

export const loadCustomFontsFromDB = async (): Promise<string[]> => {
    try {
        const db = await getDB();
        const records: { name: string, data: ArrayBuffer }[] = await new Promise((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });

        const loadedNames: string[] = [];
        for (const record of records) {
            try {
                const fontFace = new FontFace(record.name, record.data);
                const loadedFace = await fontFace.load();
                document.fonts.add(loadedFace);
                loadedNames.push(record.name);
                console.log(`Loaded custom font from DB: ${record.name}`);
            } catch (err) {
                console.error(`Failed to load custom font from DB: ${record.name}`, err);
            }
        }
        return loadedNames;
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

// ==========================================
// 🌐 ONLINE WEBFONTS (onlinewebfonts.com)
// ==========================================
import { OnlineWebFont } from '../types';

export const ONLINE_FONTS_STORAGE_KEY = 'manga_flow_online_fonts';

// Dynamically inject CSS into <head>
export const injectWebFont = (fontName: string, cssUrl: string) => {
  if (!cssUrl || typeof document === 'undefined') return;
  const existing = document.querySelector(`link[href="${cssUrl}"]`);
  if (existing) return;
  
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = cssUrl;
  link.dataset.fontName = fontName;
  document.head.appendChild(link);
  console.log(`[OnlineFont] Injected stylesheet for "${fontName}": ${cssUrl}`);
};

// Extract OnlineWebFont info from URL / HTML snippet / Hash string
export const extractOnlineWebFont = (input: string): OnlineWebFont | null => {
  if (!input || !input.trim()) return null;
  const str = input.trim();

  // 32-character hexadecimal MD5 hash match
  const hashMatch = str.match(/[a-f0-9]{32}/i);
  if (!hashMatch) return null;

  const hash = hashMatch[0].toLowerCase();

  // Try to find family parameter in URL or @import or CSS link
  const familyMatch = str.match(/family=([^&"'\s)]+)/i);
  let fontName = '';

  if (familyMatch && familyMatch[1]) {
    try {
      fontName = decodeURIComponent(familyMatch[1]).replace(/\+/g, ' ').trim();
    } catch {
      fontName = familyMatch[1].replace(/\+/g, ' ').trim();
    }
  }

  // If family name is missing or empty, clean from string or fallback
  if (!fontName) {
    const cleaned = str
      .replace(/https?:\/\/[^\s]+/gi, '')
      .replace(/[a-f0-9]{32}/gi, '')
      .replace(/[@import|url|link|rel|stylesheet|family|download|fonts|image|square|=|;|"|'|(|)]/gi, ' ')
      .trim();
    if (cleaned && cleaned.length > 2 && cleaned.length < 40) {
      fontName = cleaned;
    } else {
      fontName = `OnlineFont-${hash.slice(0, 6)}`;
    }
  }

  fontName = fontName.replace(/\s+/g, ' ');

  const encodedFamily = encodeURIComponent(fontName).replace(/%20/g, '+');
  const cssUrl = `https://db.onlinewebfonts.com/c/${hash}?family=${encodedFamily}`;
  const woff2Url = `https://db.onlinewebfonts.com/t/${hash}.woff2`;
  const ttfUrl = `https://db.onlinewebfonts.com/t/${hash}.ttf`;
  const previewUrl = `https://pic.onlinewebfonts.com/fonts/image/square/${hash}.jpg`;

  return {
    hash,
    fontName,
    cssUrl,
    woff2Url,
    ttfUrl,
    previewUrl,
    addedAt: Date.now()
  };
};

// Get saved online fonts from localStorage
export const getSavedOnlineFonts = (): OnlineWebFont[] => {
  try {
    const raw = localStorage.getItem(ONLINE_FONTS_STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.error("Failed to read saved online fonts from localStorage:", err);
    return [];
  }
};

// Save an online font permanently to localStorage and inject its CSS
export const saveOnlineFont = (font: OnlineWebFont): void => {
  const current = getSavedOnlineFonts();
  const filtered = current.filter(f => f.hash !== font.hash && f.fontName.toLowerCase() !== font.fontName.toLowerCase());
  const updated = [font, ...filtered];
  try {
    localStorage.setItem(ONLINE_FONTS_STORAGE_KEY, JSON.stringify(updated));
    injectWebFont(font.fontName, font.cssUrl);
  } catch (err) {
    console.error("Failed to save online font to localStorage:", err);
  }
};

// Remove a saved online font
export const deleteOnlineFont = (hash: string): void => {
  const current = getSavedOnlineFonts();
  const updated = current.filter(f => f.hash !== hash && f.fontName !== hash);
  try {
    localStorage.setItem(ONLINE_FONTS_STORAGE_KEY, JSON.stringify(updated));
  } catch (err) {
    console.error("Failed to delete online font from localStorage:", err);
  }
};

// Initialize all saved online fonts on app boot
export const initOnlineFonts = (): OnlineWebFont[] => {
  const saved = getSavedOnlineFonts();
  saved.forEach(font => {
    injectWebFont(font.fontName, font.cssUrl);
  });
  return saved;
};

// Curated list of high-quality OnlineWebFonts hashes & names for instant access
export const POPULAR_ONLINE_FONTS: OnlineWebFont[] = [
  { hash: "3a567ef174d1463f79a4d9e8fd0fb2a4", fontName: "Opera Medium", cssUrl: "https://db.onlinewebfonts.com/c/3a567ef174d1463f79a4d9e8fd0fb2a4?family=Opera+Medium", woff2Url: "https://db.onlinewebfonts.com/t/3a567ef174d1463f79a4d9e8fd0fb2a4.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/3a567ef174d1463f79a4d9e8fd0fb2a4.jpg" },
  { hash: "6b306b86cfedef6c2685fb170c487fa7", fontName: "Anime Ace 2.0 BB", cssUrl: "https://db.onlinewebfonts.com/c/6b306b86cfedef6c2685fb170c487fa7?family=Anime+Ace+2.0+BB", woff2Url: "https://db.onlinewebfonts.com/t/6b306b86cfedef6c2685fb170c487fa7.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/6b306b86cfedef6c2685fb170c487fa7.jpg" },
  { hash: "b76e1a4ef40033d67f40bdad7b57b1a1", fontName: "CC Wild Words", cssUrl: "https://db.onlinewebfonts.com/c/b76e1a4ef40033d67f40bdad7b57b1a1?family=CCWildWords-Roman", woff2Url: "https://db.onlinewebfonts.com/t/b76e1a4ef40033d67f40bdad7b57b1a1.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/b76e1a4ef40033d67f40bdad7b57b1a1.jpg" },
  { hash: "2f38d4c62bb18fb8f78aa0e0f3984606", fontName: "CC Astro City Int", cssUrl: "https://db.onlinewebfonts.com/c/2f38d4c62bb18fb8f78aa0e0f3984606?family=CC+Astro+City+Int", woff2Url: "https://db.onlinewebfonts.com/t/2f38d4c62bb18fb8f78aa0e0f3984606.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/2f38d4c62bb18fb8f78aa0e0f3984606.jpg" },
  { hash: "52a05cfc42ec734994e43e7bbbc7eb10", fontName: "Comicrazy Regular", cssUrl: "https://db.onlinewebfonts.com/c/52a05cfc42ec734994e43e7bbbc7eb10?family=CCComicrazy+Regular", woff2Url: "https://db.onlinewebfonts.com/t/52a05cfc42ec734994e43e7bbbc7eb10.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/52a05cfc42ec734994e43e7bbbc7eb10.jpg" },
  { hash: "09ddaa8c2c1a0be51b8c6f6004dfbdf4", fontName: "Zud Juice", cssUrl: "https://db.onlinewebfonts.com/c/09ddaa8c2c1a0be51b8c6f6004dfbdf4?family=Zud+Juice", woff2Url: "https://db.onlinewebfonts.com/t/09ddaa8c2c1a0be51b8c6f6004dfbdf4.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/09ddaa8c2c1a0be51b8c6f6004dfbdf4.jpg" },
  { hash: "f45ec7e2ee677bf1bb7fa13c3217b189", fontName: "Komika Text", cssUrl: "https://db.onlinewebfonts.com/c/f45ec7e2ee677bf1bb7fa13c3217b189?family=Komika+Text", woff2Url: "https://db.onlinewebfonts.com/t/f45ec7e2ee677bf1bb7fa13c3217b189.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/f45ec7e2ee677bf1bb7fa13c3217b189.jpg" },
  { hash: "d0f1b21ee25c7e3f28247076d3f23bb1", fontName: "CreativeBlock BB", cssUrl: "https://db.onlinewebfonts.com/c/d0f1b21ee25c7e3f28247076d3f23bb1?family=CreativeBlock+BB", woff2Url: "https://db.onlinewebfonts.com/t/d0f1b21ee25c7e3f28247076d3f23bb1.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/d0f1b21ee25c7e3f28247076d3f23bb1.jpg" },
  { hash: "459ee69ab83cfc09fa650ad6627aa52b", fontName: "Action Man", cssUrl: "https://db.onlinewebfonts.com/c/459ee69ab83cfc09fa650ad6627aa52b?family=Action+Man", woff2Url: "https://db.onlinewebfonts.com/t/459ee69ab83cfc09fa650ad6627aa52b.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/459ee69ab83cfc09fa650ad6627aa52b.jpg" },
  { hash: "14e7a8e24c5bb9f2f2e022ef45dd643b", fontName: "ObelixPro", cssUrl: "https://db.onlinewebfonts.com/c/14e7a8e24c5bb9f2f2e022ef45dd643b?family=ObelixPro", woff2Url: "https://db.onlinewebfonts.com/t/14e7a8e24c5bb9f2f2e022ef45dd643b.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/14e7a8e24c5bb9f2f2e022ef45dd643b.jpg" },
  { hash: "74a275dded0c84bc225adac69e6b36aa", fontName: "Badaboom BB", cssUrl: "https://db.onlinewebfonts.com/c/74a275dded0c84bc225adac69e6b36aa?family=Badaboom+BB", woff2Url: "https://db.onlinewebfonts.com/t/74a275dded0c84bc225adac69e6b36aa.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/74a275dded0c84bc225adac69e6b36aa.jpg" },
  { hash: "8a2d1d0f5080c10b7793b8655e88e288", fontName: "Back Issues BB", cssUrl: "https://db.onlinewebfonts.com/c/8a2d1d0f5080c10b7793b8655e88e288?family=Back+Issues+BB", woff2Url: "https://db.onlinewebfonts.com/t/8a2d1d0f5080c10b7793b8655e88e288.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/8a2d1d0f5080c10b7793b8655e88e288.jpg" },
  { hash: "55a1d7f88417c62bb652d06ea80e819b", fontName: "MangaMaster BB", cssUrl: "https://db.onlinewebfonts.com/c/55a1d7f88417c62bb652d06ea80e819b?family=MangaMaster+BB", woff2Url: "https://db.onlinewebfonts.com/t/55a1d7f88417c62bb652d06ea80e819b.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/55a1d7f88417c62bb652d06ea80e819b.jpg" },
  { hash: "695fb19ddbdcf3249071190bcbf9a89c", fontName: "Jack Armstrong BB", cssUrl: "https://db.onlinewebfonts.com/c/695fb19ddbdcf3249071190bcbf9a89c?family=Jack+Armstrong+BB", woff2Url: "https://db.onlinewebfonts.com/t/695fb19ddbdcf3249071190bcbf9a89c.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/695fb19ddbdcf3249071190bcbf9a89c.jpg" },
  { hash: "8503fa34c0e4c6c0620f4c9c61bc8eef", fontName: "Blambot Classic BB", cssUrl: "https://db.onlinewebfonts.com/c/8503fa34c0e4c6c0620f4c9c61bc8eef?family=Blambot+Classic+BB", woff2Url: "https://db.onlinewebfonts.com/t/8503fa34c0e4c6c0620f4c9c61bc8eef.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/8503fa34c0e4c6c0620f4c9c61bc8eef.jpg" },
  { hash: "e295edccf03761358efc58efeb90f42b", fontName: "Bangers", cssUrl: "https://db.onlinewebfonts.com/c/e295edccf03761358efc58efeb90f42b?family=Bangers", woff2Url: "https://db.onlinewebfonts.com/t/e295edccf03761358efc58efeb90f42b.woff2", previewUrl: "https://pic.onlinewebfonts.com/fonts/image/square/e295edccf03761358efc58efeb90f42b.jpg" }
];

// Live fetching from onlinewebfonts.com/recent with CORS proxies
export const fetchRecentOnlineFonts = async (page = 1): Promise<OnlineWebFont[]> => {
  const targetUrl = `https://www.onlinewebfonts.com/recent/${page}`;
  const proxies = [
    `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
    `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`,
    `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(targetUrl)}`
  ];

  for (const proxyUrl of proxies) {
    try {
      const res = await fetch(proxyUrl, { cache: 'no-cache' });
      if (!res.ok) continue;
      const html = await res.text();
      
      const parsedFonts: OnlineWebFont[] = [];
      const seenHashes = new Set<string>();

      const regex1 = /hash="([a-f0-9]{32})"\s+var-title="([^"]+)"/gi;
      let match;
      while ((match = regex1.exec(html)) !== null) {
        const hash = match[1].toLowerCase();
        const fontName = match[2].trim();
        if (!seenHashes.has(hash)) {
          seenHashes.add(hash);
          const encodedFamily = encodeURIComponent(fontName).replace(/%20/g, '+');
          parsedFonts.push({
            hash,
            fontName,
            cssUrl: `https://db.onlinewebfonts.com/c/${hash}?family=${encodedFamily}`,
            woff2Url: `https://db.onlinewebfonts.com/t/${hash}.woff2`,
            ttfUrl: `https://db.onlinewebfonts.com/t/${hash}.ttf`,
            previewUrl: `https://pic.onlinewebfonts.com/fonts/image/square/${hash}.jpg`
          });
        }
      }

      if (parsedFonts.length === 0) {
        const regex2 = /\/download\/([a-f0-9]{32})/gi;
        let match2;
        while ((match2 = regex2.exec(html)) !== null) {
          const hash = match2[1].toLowerCase();
          if (!seenHashes.has(hash)) {
            seenHashes.add(hash);
            const fontName = `OnlineFont-${hash.slice(0, 6)}`;
            parsedFonts.push({
              hash,
              fontName,
              cssUrl: `https://db.onlinewebfonts.com/c/${hash}?family=${fontName}`,
              woff2Url: `https://db.onlinewebfonts.com/t/${hash}.woff2`,
              previewUrl: `https://pic.onlinewebfonts.com/fonts/image/square/${hash}.jpg`
            });
          }
        }
      }

      if (parsedFonts.length > 0) {
        return parsedFonts;
      }
    } catch (err) {
      console.warn(`Proxy ${proxyUrl} failed:`, err);
    }
  }

  return POPULAR_ONLINE_FONTS;
};

