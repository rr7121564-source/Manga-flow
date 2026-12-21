import { PenStroke, PlacedDialogue, ScriptLine, TextPreset } from '../types';
import { DetectedDialogueBox } from './ocrAutoMarkService';
import { calculateSmartDialogueWrap } from '../utils';
import { extractBubbleContourFromImage } from './magicWand';
import {
  PRIMARY_GEMINI_MODEL,
  FALLBACK_GEMINI_MODEL,
  getRotatedApiKeys,
  isInvalidKeyError,
  isRateLimitError,
  markApiKeyFailure,
  markApiKeySuccess,
} from './geminiService';

export const formatTextCase = (text: string, casing: 'uppercase' | 'lowercase' | 'sentence' = 'sentence'): string => {
  if (!text) return '';
  if (casing === 'uppercase') return text.toUpperCase();
  if (casing === 'lowercase') return text.toLowerCase();
  // sentence case
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export interface OcrDetectedItem {
  id: string;
  pageName: string;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  isDarkBg?: boolean;
  isInsideBubble?: boolean;
  lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
  contourPoints?: Array<{ x: number; y: number }>;
}

export interface AiMatchResultItem {
  id: string;
  translatedText: string;
  scriptIndex?: number;
  confidence?: number;
}

export function normalizeDialogueString(str: string): string {
  if (!str) return '';
  return str
    .toLowerCase()
    .replace(/['’"“”`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function calculateLevenshteinDistance(a: string, b: string): number {
  const an = a.length, bn = b.length;
  if (an === 0) return bn;
  if (bn === 0) return an;
  const matrix: number[][] = [];
  for (let i = 0; i <= bn; i++) matrix[i] = [i];
  for (let j = 0; j <= an; j++) matrix[0][j] = j;
  for (let i = 1; i <= bn; i++) {
    for (let j = 1; j <= an; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }
  return matrix[bn][an];
}

export function calculateStringSimilarity(str1: string, str2: string): number {
  const s1 = normalizeDialogueString(str1);
  const s2 = normalizeDialogueString(str2);
  if (s1 === s2) return 1.0;
  if (!s1 || !s2) return 0.0;
  if (s1.includes(s2) || s2.includes(s1)) {
    const minLen = Math.min(s1.length, s2.length);
    const maxLen = Math.max(s1.length, s2.length);
    if (minLen >= 4 && minLen / maxLen >= 0.70) return 0.90;
  }
  const dist = calculateLevenshteinDistance(s1, s2);
  const maxLen = Math.max(s1.length, s2.length);
  return 1 - dist / maxLen;
}

/**
 * Fallback fuzzy matcher when offline or if server endpoint is unavailable
 */
export function fallbackFuzzyMatchAll(
  ocrItems: OcrDetectedItem[],
  scriptLines: ScriptLine[]
): Map<string, AiMatchResultItem> {
  const resultMap = new Map<string, AiMatchResultItem>();
  const usedIndices = new Set<number>();

  for (const item of ocrItems) {
    const cleanOcr = normalizeDialogueString(item.text);
    if (!cleanOcr || cleanOcr.length < 2) continue;

    let bestIdx = -1;
    let highestSim = 0;

    for (let i = 0; i < scriptLines.length; i++) {
      if (usedIndices.has(i)) continue;
      const line = scriptLines[i];
      if (!line) continue;
      const sim1 = calculateStringSimilarity(cleanOcr, line.text || '');
      const sim2 = line.lText ? calculateStringSimilarity(cleanOcr, line.lText) : 0;
      const maxSim = Math.max(sim1, sim2);

      if (maxSim > highestSim && maxSim >= 0.40) {
        highestSim = maxSim;
        bestIdx = i;
      }
    }

    if (bestIdx !== -1) {
      usedIndices.add(bestIdx);
      resultMap.set(item.id, {
        id: item.id,
        translatedText: scriptLines[bestIdx].text,
        scriptIndex: bestIdx,
        confidence: highestSim,
      });
    }
  }

  return resultMap;
}

/**
 * Calls Gemini AI to match all detected OCR items against the entire dialogue script.
 * 1. Tries backend `/api/gemini/match-dialogues`
 * 2. If client-side or HTTP 404, falls back to direct client-side Gemini SDK call
 * 3. If no API key or network failure, falls back to local fuzzy matcher
 */
export async function matchAllDialoguesWithAi(
  ocrItems: OcrDetectedItem[],
  scriptLines: ScriptLine[],
  model: string = PRIMARY_GEMINI_MODEL,
  apiKey?: string
): Promise<Map<string, AiMatchResultItem>> {
  const resultMap = new Map<string, AiMatchResultItem>();
  if (!ocrItems || ocrItems.length === 0 || !scriptLines || scriptLines.length === 0) {
    return resultMap;
  }

  const orderedKeys = getRotatedApiKeys(0, apiKey);
  const nonEmptyKeys = orderedKeys.filter(Boolean);

  // 1. Try server endpoint (rotates across all keys + falls back 3.5 -> 3.1)
  try {
    const res = await fetch('/api/gemini/match-dialogues', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ocrItems,
        scriptLines,
        model: model || PRIMARY_GEMINI_MODEL,
        apiKey: nonEmptyKeys[0] || undefined,
        apiKeys: nonEmptyKeys.length > 0 ? nonEmptyKeys : undefined,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      const text = data?.text || '[]';
      const parsed = JSON.parse(text);

      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && item.id && item.translatedText) {
            resultMap.set(item.id, {
              id: item.id,
              translatedText: item.translatedText,
              scriptIndex: typeof item.scriptIndex === 'number' ? item.scriptIndex : undefined,
              confidence: typeof item.confidence === 'number' ? item.confidence : 1.0,
            });
          }
        }
        if (resultMap.size > 0) {
          if (nonEmptyKeys[0]) markApiKeySuccess(nonEmptyKeys[0]);
          return resultMap;
        }
      }
    }
  } catch (err) {
    console.warn('Backend /api/gemini/match-dialogues unavailable, attempting direct client fallback:', err);
  }

  // 2. Direct client-side SDK fallback with multi-key rotation & model fallback
  if (nonEmptyKeys.length > 0) {
    const prompt = `You are an elite Manga Scanlation AI Dialogue Matcher and Alignment Engine.
Match OCR-detected dialogue bubbles from comic pages to the user's translation script.

INSTRUCTIONS:
1. SCRIPT UNMERGING: If 2 or more OCR bubbles belong to 1 merged line in script, cleanly unmerge/split translation.
2. FUZZY MATCHING: Match OCR text with script using semantics and meaning.

INPUT OCR ITEMS:
${JSON.stringify(ocrItems.map((item) => ({
  id: item.id,
  pageName: item.pageName,
  ocrText: item.text,
  y: item.y
})))}

INPUT SCRIPT LINES:
${JSON.stringify(scriptLines.map((line, idx) => ({
  index: idx,
  text: line.text,
  lText: line.lText
})))}

Return ONLY a valid JSON array of objects:
[
  {
    "id": "<id of matching ocrItem>",
    "translatedText": "<exact translation for this bubble>",
    "scriptIndex": <script index>,
    "confidence": 1.0
  }
]`;

    const candidateModels = Array.from(
      new Set([model || PRIMARY_GEMINI_MODEL, PRIMARY_GEMINI_MODEL, FALLBACK_GEMINI_MODEL])
    );

    try {
      const { GoogleGenAI } = await import('@google/genai');
      for (const activeKey of nonEmptyKeys) {
        const ai = new GoogleGenAI({ apiKey: activeKey });
        for (let mi = 0; mi < candidateModels.length; mi++) {
          const targetModel = candidateModels[mi];
          try {
            const response = await ai.models.generateContent({
              model: targetModel,
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              config: { responseMimeType: 'application/json' },
            });

            const text = response.text || '[]';
            const parsed = JSON.parse(text);
            if (Array.isArray(parsed)) {
              for (const item of parsed) {
                if (item && item.id && item.translatedText) {
                  resultMap.set(item.id, {
                    id: item.id,
                    translatedText: item.translatedText,
                    scriptIndex: typeof item.scriptIndex === 'number' ? item.scriptIndex : undefined,
                    confidence: typeof item.confidence === 'number' ? item.confidence : 1.0,
                  });
                }
              }
              if (resultMap.size > 0) {
                markApiKeySuccess(activeKey);
                return resultMap;
              }
            }
            break;
          } catch (sdkErr: any) {
            markApiKeyFailure(activeKey, sdkErr);
            if (isInvalidKeyError(sdkErr) || isRateLimitError(sdkErr)) {
              break; // rotate to next key immediately
            }
            if (mi < candidateModels.length - 1) {
              console.warn(`Direct SDK model ${targetModel} failed, falling back to ${candidateModels[mi + 1]}:`, sdkErr);
              continue;
            }
          }
        }
      }
    } catch (sdkErr) {
      console.warn('Direct Gemini SDK matching error, falling back to local fuzzy matcher:', sdkErr);
    }
  }

  // 3. Robust local fuzzy matcher fallback
  return fallbackFuzzyMatchAll(ocrItems, scriptLines);
}

/**
 * Samples surrounding bubble interior background color (white, black, or custom bubble tint).
 * Manga & Webtoon speech bubbles are 95%+ pure white. We heavily favor clean white (#FFFFFF)
 * whenever the interior or perimeter has high luminosity / low saturation to prevent dirty muddy tints!
 */
export function sampleBubbleBackgroundColor(
  img: HTMLImageElement,
  box: DetectedDialogueBox
): { color: 'white' | 'black' | string; isDark: boolean; hex: string } {
  try {
    // If OCR already detected it is inside a speech bubble or not dark background, default to pure white!
    if (box.isInsideBubble || !box.isDarkBg) {
      return { color: 'white', isDark: false, hex: '#ffffff' };
    }

    const w = img.naturalWidth || img.width || 800;
    const h = img.naturalHeight || img.height || 1200;

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { color: box.isDarkBg ? 'black' : 'white', isDark: !!box.isDarkBg, hex: box.isDarkBg ? '#000000' : '#ffffff' };

    ctx.drawImage(img, 0, 0);

    const bx = (box.x / 100) * w;
    const by = (box.y / 100) * h;
    const bw = (box.width / 100) * w;
    const bh = (box.height / 100) * h;

    const pad = Math.max(3, Math.round(bh * 0.10));
    const sx0 = Math.max(0, Math.floor(bx - bw / 2 - pad));
    const sy0 = Math.max(0, Math.floor(by - bh / 2 - pad));
    const sx1 = Math.min(w - 1, Math.ceil(bx + bw / 2 + pad));
    const sy1 = Math.min(h - 1, Math.ceil(by + bh / 2 + pad));

    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    let highLumCount = 0;
    let darkLumCount = 0;

    const samplePixel = (x: number, y: number) => {
      const p = ctx.getImageData(x, y, 1, 1).data;
      const r = p[0], g = p[1], b = p[2];
      sumR += r;
      sumG += g;
      sumB += b;
      count++;
      const lum = (r * 299 + g * 587 + b * 114) / 1000;
      if (lum >= 190) highLumCount++;
      if (lum <= 60) darkLumCount++;
    };

    for (let x = sx0; x <= sx1; x += 3) {
      samplePixel(x, sy0);
      samplePixel(x, sy1);
    }
    for (let y = sy0; y <= sy1; y += 3) {
      samplePixel(sx0, y);
      samplePixel(sx1, y);
    }

    if (count === 0) {
      return { color: box.isDarkBg ? 'black' : 'white', isDark: !!box.isDarkBg, hex: box.isDarkBg ? '#000000' : '#ffffff' };
    }

    // If at least 35% of perimeter is white/light, it is definitely a white speech bubble!
    if (highLumCount / count >= 0.35) {
      return { color: 'white', isDark: false, hex: '#ffffff' };
    }

    // If mostly dark, treat as pure black
    if (darkLumCount / count >= 0.65) {
      return { color: 'black', isDark: true, hex: '#000000' };
    }

    const avgR = Math.round(sumR / count);
    const avgG = Math.round(sumG / count);
    const avgB = Math.round(sumB / count);
    const brightness = (avgR * 299 + avgG * 587 + avgB * 114) / 1000;

    // Favor white if brightness is high
    if (brightness >= 170) {
      return { color: 'white', isDark: false, hex: '#ffffff' };
    }

    const toHex = (n: number) => n.toString(16).padStart(2, '0');
    const hex = `#${toHex(avgR)}${toHex(avgG)}${toHex(avgB)}`;
    return { color: hex, isDark: brightness < 120, hex };
  } catch {
    return { color: box.isDarkBg ? 'black' : 'white', isDark: !!box.isDarkBg, hex: box.isDarkBg ? '#000000' : '#ffffff' };
  }
}

/**
 * SMART CONTOUR-AWARE BUBBLE FILL (Canvas Drawing Layer):
 * Performs boundary-aware flood-fill contour extraction starting from inside the bubble.
 * The fill expands outward until hitting the bubble's dark border/spikes, exactly following
 * the organic/spiky contour and stopping 1.5 - 2px inside the black outline.
 * All spikes and black outlines remain 100% crisp and intact while erasing all original text inside.
 * If the bubble has no solid border (e.g. open/floating thought bubble on screentone),
 * uses an elliptical shape with feathered/blurred edges (blur: 4px).
 */
export function createDialogueCleanerStrokes(
  box: DetectedDialogueBox,
  bgInfo: { color: 'white' | 'black' | string; isDark: boolean; hex: string },
  img?: HTMLImageElement
): { strokes: PenStroke[]; visualCenter?: { x: number; y: number } } {
  // If text is drawn on art outside of bubbles, keep artwork untouched
  if (box.isInsideBubble === false) {
    return { strokes: [], visualCenter: { x: box.x, y: box.y } };
  }

  // 1. Primary: Extract exact contour from image if available
  if (img) {
    const contourResult = extractBubbleContourFromImage(img, box);

    // If no solid border, use soft feathered ellipse (blur: 4px)
    if (!contourResult.hasSolidBorder) {
      const stroke: PenStroke = {
        isEllipse: true,
        rect: {
          x: Math.max(0.5, box.x - box.width * 0.5),
          y: Math.max(0.5, box.y - box.height * 0.5),
          w: Math.min(99, box.width),
          h: Math.min(99, box.height)
        },
        color: bgInfo.color,
        blur: 4,
        size: 20,
        isEraser: false,
        points: []
      };
      return { strokes: [stroke], visualCenter: { x: box.x, y: box.y } };
    }

    // Solid border / spiky contour: Fill exact organic contour directly onto canvas drawings layer
    const stroke: PenStroke = {
      isLasso: true,
      points: contourResult.contourPoints,
      color: bgInfo.color,
      size: 20,
      isEraser: false,
    };
    return { strokes: [stroke], visualCenter: contourResult.visualCenter };
  }

  // 2. Fallback if image element is not passed directly:
  if (box.contourPoints && box.contourPoints.length >= 8) {
    return {
      strokes: [{
        isLasso: true,
        points: box.contourPoints,
        color: bgInfo.color,
        size: 20,
        isEraser: false,
      }],
      visualCenter: { x: box.x, y: box.y }
    };
  }

  // Soft elliptical fallback (never rigid rectangles)
  const stroke: PenStroke = {
    isEllipse: true,
    rect: {
      x: Math.max(0.5, box.x - box.width * 0.5),
      y: Math.max(0.5, box.y - box.height * 0.5),
      w: Math.min(99, box.width),
      h: Math.min(99, box.height)
    },
    color: bgInfo.color,
    blur: 4,
    size: 20,
    isEraser: false,
    points: []
  };
  return { strokes: [stroke], visualCenter: { x: box.x, y: box.y } };
}

/**
 * Creates the perfectly styled translated PlacedDialogue at 70% of the OCR detected box size.
 * Uses transparent background because the original text is already cleanly hidden underneath
 * by the curved-corner erase stroke on the drawing layer!
 * strokeWidth = 0 ensures no outline border will ever appear.
 */
/**
 * AUTO-FIT LETTERING CALCULATION:
 * Automatically calculates optimal fontSize based on the speech bubble's width and height
 * using a binary search and canvas measureText fit, ensuring text is perfectly centered with safe padding.
 */
export function calculateAutoFitFontSize(
  text: string,
  bubbleWidthPct: number,
  bubbleHeightPct: number,
  fontFamily: string,
  fontWeight: string,
  fontStyle: string,
  lineHeightRatio: number,
  basePresetSize: number = 2.2
): { fontSize: number; width: number; lineWrap?: number | 'auto' } {
  const clean = (text || '').trim();
  if (!clean) return { fontSize: basePresetSize, width: Math.max(8, bubbleWidthPct * 0.85) };

  // Usable area: 78% of width and 75% of height gives a comfortable reading cushion
  const usableWidthPct = Math.max(6, Math.min(88, bubbleWidthPct * 0.80));
  const usableHeightPct = Math.max(3, Math.min(88, bubbleHeightPct * 0.78));

  const safeWeight: 'normal' | 'bold' = fontWeight === 'bold' ? 'bold' : 'normal';
  const safeStyle: 'normal' | 'italic' = fontStyle === 'italic' ? 'italic' : 'normal';

  let low = 0.8;
  let high = Math.min(6.5, Math.max(basePresetSize * 1.4, 3.2));
  let bestFontSize = basePresetSize;
  let bestWrap = calculateSmartDialogueWrap(clean, {
    fontSize: basePresetSize,
    fontFamily,
    fontWeight: safeWeight,
    fontStyle: safeStyle,
    lineHeight: lineHeightRatio,
    targetLines: 'auto',
  });

  // Binary search to find highest font size that fits both width and height constraints
  for (let iter = 0; iter < 7; iter++) {
    const mid = (low + high) / 2;
    const wrap = calculateSmartDialogueWrap(clean, {
      fontSize: mid,
      fontFamily,
      fontWeight: safeWeight,
      fontStyle: safeStyle,
      lineHeight: lineHeightRatio,
      targetLines: 'auto',
    });

    const lines = typeof wrap.lineWrap === 'number' ? wrap.lineWrap : 2;
    // Estimated text height in percentage
    const estHeightPct = lines * mid * (lineHeightRatio || 1.15) * 1.1;

    if (wrap.width <= usableWidthPct && estHeightPct <= usableHeightPct) {
      bestFontSize = mid;
      bestWrap = wrap;
      low = mid; // Try larger
    } else {
      high = mid; // Try smaller
    }
  }

  const finalSize = Number(Math.max(1.0, Math.min(bestFontSize, basePresetSize * 1.25)).toFixed(2));
  return {
    fontSize: finalSize,
    width: Math.min(88, Math.max(usableWidthPct, bestWrap.width)),
    lineWrap: bestWrap.lineWrap,
  };
}

/**
 * Creates the perfectly styled translated PlacedDialogue at the exact dimensions of the speech bubble
 * with auto-fit lettering calculation, safe padding, and transparent art handling.
 */
export function createTranslatedPlacedDialogue(
  box: DetectedDialogueBox,
  translatedText: string,
  lText: string | undefined,
  activePreset: TextPreset | null,
  bgInfo: { color: 'white' | 'black' | string; isDark: boolean; hex: string },
  defaultTextCase: 'uppercase' | 'lowercase' | 'sentence' = 'sentence',
  visualCenter?: { x: number; y: number }
): PlacedDialogue {
  const formattedText = formatTextCase(translatedText, defaultTextCase);

  const baseFontSize = activePreset?.fontSize || 2.2;
  const baseFontFamily = activePreset?.fontFamily || 'Anime Ace';
  const baseFontWeight = activePreset?.fontWeight || 'normal';
  const baseFontStyle = activePreset?.fontStyle || 'normal';
  const baseLineHeight = activePreset?.lineHeight || 1.15;
  const baseTextAlign = activePreset?.textAlign || 'center';

  // Binary search auto-fit font size based on bubble width and height
  const autoFit = calculateAutoFitFontSize(
    formattedText,
    box.width,
    box.height,
    baseFontFamily,
    baseFontWeight,
    baseFontStyle,
    baseLineHeight,
    baseFontSize
  );

  const posX = visualCenter ? visualCenter.x : box.x;
  const posY = visualCenter ? visualCenter.y : box.y;

  return {
    id: `auto_trans_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    text: formattedText,
    lText: lText,
    x: posX,
    y: posY,
    fontSize: autoFit.fontSize,
    scale: 1.0,
    width: autoFit.width,
    height: undefined,
    rotation: 0,
    shape: 'rectangle', // neutral shape
    textAlign: baseTextAlign,
    strokeWidth: 2, // Text outline for crisp readability!
    backgroundColor: 'transparent', // 100% transparent: bubble erase fill is on the canvas layer!
    textColor: bgInfo.isDark ? 'white' : 'black',
    paddingX: 0,
    paddingY: 0,
    fontStyle: baseFontStyle,
    fontWeight: baseFontWeight,
    fontFamily: baseFontFamily,
    lineHeight: baseLineHeight,
    lineWrap: autoFit.lineWrap,
    isBubbleShape: false,
    serialNumber: undefined,
  };
}
