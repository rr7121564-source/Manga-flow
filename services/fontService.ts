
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
