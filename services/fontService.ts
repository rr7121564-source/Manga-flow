
// List of fonts exactly matching the 'family' parameter in the CSS links
export const PREDEFINED_FONTS = [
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

// Enable local custom font loading using FileReader and FontFace API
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
