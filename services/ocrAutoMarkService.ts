import * as ort from 'onnxruntime-web';
import { ReadingMode } from '../types';
import { isSfxText } from '../utils';

export interface AutoMarkProgress {
  currentPage: number;
  totalPages: number;
  pageName: string;
  pageProgress: number; // 0 to 100
  statusText: string;
}

export interface DetectedDialogueBox {
  x: number;
  y: number;
  width: number;
  height: number;
  text?: string;
  isDarkBg?: boolean;
  isInsideBubble?: boolean;
  isNarration?: boolean;
  dialogueType?: 'speech' | 'thought' | 'narration' | 'caption';
  pageName?: string;
  lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
  contourPoints?: Array<{ x: number; y: number }>;
}

interface TextLineBox {
  x0: number; // in fullCanvas coordinates
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  score: number;
  isDarkBg: boolean;
  isInsideBubble: boolean;
  isNarration?: boolean;
  bgUniformity: number;
  colorRatio: number;
  recognizedText: string;
  recConfidence: number;
}

interface DialogueParagraph {
  lines: TextLineBox[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  centerX: number;
  centerY: number;
  w: number;
  h: number;
  avgLineH: number;
  isDarkBg: boolean;
  isInsideBubble: boolean;
  isNarration?: boolean;
}

let cachedDetSession: ort.InferenceSession | null = null;
let cachedRecSession: ort.InferenceSession | null = null;
let cachedDictionary: string[] | null = null;
let initPromise: Promise<{
  det: ort.InferenceSession;
  rec: ort.InferenceSession;
  dict: string[];
}> | null = null;

/**
 * Initializes the complete PP-OCRv4 Pipeline:
 * 1. Detection Model (`ch_PP-OCRv4_det_infer.onnx`)
 * 2. Recognition Model (`ch_PP-OCRv4_rec_infer.onnx`)
 * 3. Character Dictionary (`ppocr_keys_v1.txt`)
 */
async function getOrCreatePpOcrPipeline(): Promise<{
  det: ort.InferenceSession;
  rec: ort.InferenceSession;
  dict: string[];
}> {
  if (cachedDetSession && cachedRecSession && cachedDictionary) {
    return {
      det: cachedDetSession,
      rec: cachedRecSession,
      dict: cachedDictionary,
    };
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;

    const [det, rec, dictResp] = await Promise.all([
      ort.InferenceSession.create('/models/ch_PP-OCRv4_det_infer.onnx', {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }),
      ort.InferenceSession.create('/models/ch_PP-OCRv4_rec_infer.onnx', {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      }),
      fetch('/models/ppocr_keys_v1.txt'),
    ]);

    const dictText = await dictResp.text();
    const dict = [...dictText.split(/\r?\n/), ' '];

    cachedDetSession = det;
    cachedRecSession = rec;
    cachedDictionary = dict;
    initPromise = null;

    return { det, rec, dict };
  })();

  return initPromise;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

/**
 * Comprehensive SFX, Moan, Breath, Sign, and Non-Dialogue Filter
 * Rejects:
 *  - Drawn Sound Effects (BAM, BOOM, THUD, SWOOSH, CRASH, CLANG, TAP, STEP, SLAP, etc.)
 *  - Moans / Breaths / Panting / Vocalizations (AHH, MMPH, NGH, UGH, HAA, PANT, GASP, HUFF, SOB, SNIFF, etc.)
 *  - Non-English / CJK raw background characters if no English letters exist
 *  - Background signs / numbers / labels outside bubbles
 */
const SFX_AND_MOAN_WORD_REGEX = new RegExp(
  '^(' +
    // Impact & Action SFX
    'B+A+M+|B+O+O+M+|K+A+B+O+O+M+|S+L+A+M+|W+H+A+M+|T+H+U+D+|T+H+U+M+P+|B+U+M+P+|' +
    'C+R+A+S+H+|S+M+A+S+H+|B+A+S+H+|D+A+S+H+|C+L+A+N+G+|C+L+A+N+K+|C+L+I+N+K+|C+L+A+C+K+|' +
    'C+L+I+C+K+|S+N+A+P+|C+R+A+C+K+|C+R+U+N+C+H+|K+R+A+K+|S+W+O+O+S+H+|W+H+O+O+S+H+|' +
    'S+W+I+S+H+|W+H+I+S+H+|F+W+O+O+S+H+|Z+O+O+M+|Z+A+P+|B+Z+Z+T+|Z+Z+T+|F+W+I+P+|' +
    'F+L+A+P+|F+L+I+C+K+|F+L+I+P+|P+O+P+|P+U+F+F+|P+O+O+F+|P+A+F+|P+O+W+|' +
    'D+I+N+G+|D+O+N+G+|R+I+N+G+|B+E+E+P+|B+U+Z+Z+|R+U+M+B+L+E+|G+R+U+M+B+L+E+|' +
    'R+O+A+R+|G+R+O+W+L+|H+O+W+L+|S+C+R+E+E+C+H+|S+Q+U+E+A+K+|S+Q+U+E+A+L+|' +
    'S+P+L+A+S+H+|S+P+L+A+T+|S+P+L+A+T+T+E+R+|D+R+I+P+|D+R+O+P+|G+U+L+P+|S+L+U+R+P+|' +
    'M+U+N+C+H+|C+H+O+M+P+|N+O+M+|K+L+A+N+G+|S+H+I+N+G+|S+L+A+S+H+|S+L+I+C+E+|' +
    'S+T+A+B+|T+H+W+A+C+K+|W+H+A+C+K+|S+M+A+C+K+|S+L+A+P+|P+A+T+|T+A+P+|' +
    'S+T+E+P+|S+T+O+M+P+|T+R+E+M+B+L+E+|S+H+I+V+E+R+|S+H+U+D+D+E+R+|Q+U+I+V+E+R+|' +
    'B+A+D+U+M+P+|B+A+D+U+M+|T+H+R+O+B+|P+U+L+S+E+|D+O+K+I+|' +
    'G+L+I+N+T+|G+L+E+A+M+|S+P+A+R+K+L+E+|F+L+A+S+H+|G+L+O+W+|S+H+I+N+E+|' +
    'R+U+S+T+L+E+|S+H+U+F+F+L+E+|R+A+T+T+L+E+|C+R+E+A+K+|S+Q+U+I+S+H+|S+Q+U+E+E+Z+E+|' +
    'B+O+I+N+G+|B+O+U+N+C+E+|V+R+O+O+M+|S+C+R+E+E+|K+R+S+H+|F+S+H+H+|' +
    'T+I+C+K+|T+O+C+K+|K+N+O+C+K+|B+A+N+G+|C+L+A+P+|G+R+A+B+|G+R+I+P+|' +
    'S+N+A+T+C+H+|T+U+G+|P+U+L+L+|P+U+S+H+|S+H+O+V+E+|P+O+K+E+|N+U+D+G+E+|' +
    'R+U+B+|S+C+R+A+T+C+H+|S+C+R+A+P+E+|S+L+I+D+E+|S+L+I+P+|T+R+I+P+|' +
    'W+O+B+B+L+E+|S+T+A+G+G+E+R+|F+L+I+N+C+H+|J+O+L+T+|T+W+I+T+C+H+|' +
    'S+I+Z+Z+L+E+|F+I+Z+Z+|H+I+S+S+|W+H+I+R+R+|H+U+M+|C+H+A+T+T+E+R+|M+U+R+M+U+R+|' +
    // Moans, Breaths, Sighs, Panting, Crying, Laughing SFX
    'A+H+|A+H+H+|A+A+H+|O+H+H+|O+O+H+|U+H+H+|E+H+H+|M+M+|M+M+H+|M+M+P+H+|M+P+H+|' +
    'N+G+H+|N+N+G+H+|N+G+U+H+|H+N+G+|H+N+G+H+|U+G+H+|G+U+H+|K+U+H+|G+A+H+|B+A+H+|' +
    'H+A+A+|H+A+A+H+|H+A+H+|H+U+F+F+|P+U+F+F+|P+A+N+T+|G+A+S+P+|S+I+G+H+|' +
    'W+H+E+W+|P+H+E+W+|S+O+B+|S+N+I+F+F+|S+N+I+F+F+L+E+|W+H+I+M+P+E+R+|G+R+O+A+N+|M+O+A+N+|' +
    'K+Y+A+A+|K+Y+A+H+|E+E+K+|A+C+K+|E+R+K+|U+R+K+|G+R+R+|G+R+R+R+|B+R+R+|S+H+H+|P+S+S+T+|' +
    'T+S+K+|T+C+H+|H+M+P+H+|P+F+F+T+|B+W+A+H+A+|H+A+H+A+|H+E+H+E+|H+I+H+I+|K+E+K+E+|' +
    'C+H+U+C+K+L+E+|G+I+G+G+L+E+|S+N+I+C+K+E+R+|C+O+U+G+H+|A+H+E+M+|S+N+E+E+Z+E+|' +
    'Y+A+W+N+|S+N+O+R+E+|Z+Z+Z+|S+M+O+O+C+H+|C+H+U+|K+I+S+S+|L+I+C+K+|S+U+C+K+|B+I+T+E+' +
  ')$',
  'i'
);

/**
 * Common genuine short English dialogue words (so "What?", "Why?", "No!", "Wait!", "Stop!", "Yes", "I see" are NEVER skipped!)
 */
const REAL_DIALOGUE_WORDS = new Set([
  'WHAT', 'WHY', 'WHO', 'WHEN', 'WHERE', 'HOW', 'YES', 'NO', 'NOT', 'WAIT', 'STOP',
  'COME', 'HERE', 'THERE', 'LOOK', 'SEE', 'LISTEN', 'HEAR', 'SAY', 'SAID', 'TELL',
  'TOLD', 'ASK', 'KNOW', 'THINK', 'THOUGHT', 'FEEL', 'WANT', 'NEED', 'LIKE', 'LOVE',
  'HATE', 'GOOD', 'BAD', 'FINE', 'OKAY', 'OK', 'SURE', 'WELL', 'NOW', 'THEN', 'TIME',
  'DAY', 'WAY', 'MAN', 'GIRL', 'BOY', 'GUY', 'SIR', 'MAAM', 'LADY', 'LORD', 'KING',
  'QUEEN', 'BOSS', 'MASTER', 'DOCTOR', 'MOM', 'DAD', 'BROTHER', 'SISTER', 'FRIEND',
  'YOU', 'YOUR', 'YOURS', 'ME', 'MY', 'MINE', 'WE', 'OUR', 'US', 'THEY', 'THEM',
  'THEIR', 'HE', 'HIM', 'HIS', 'SHE', 'HER', 'IT', 'ITS', 'THIS', 'THAT', 'THESE',
  'THOSE', 'ALL', 'SOME', 'ANY', 'NONE', 'ONE', 'TWO', 'THREE', 'FIRST', 'LAST',
  'NEXT', 'BACK', 'OUT', 'OFF', 'DOWN', 'OVER', 'AGAIN', 'MORE', 'MOST', 'MUCH',
  'MANY', 'VERY', 'TOO', 'SO', 'JUST', 'ONLY', 'EVEN', 'STILL', 'ALREADY', 'YET',
  'NEVER', 'ALWAYS', 'MAYBE', 'PERHAPS', 'REALLY', 'TRULY', 'RIGHT', 'WRONG',
  'SORRY', 'PLEASE', 'THANK', 'THANKS', 'HELLO', 'HI', 'HEY', 'BYE', 'WELCOME',
  'HELP', 'SAVE', 'RUN', 'GO', 'GOING', 'GONE', 'WENT', 'LEAVE', 'STAY', 'KEEP',
  'LET', 'MAKE', 'MADE', 'TAKE', 'TOOK', 'GIVE', 'GAVE', 'GET', 'GOT', 'HAVE',
  'HAD', 'HAS', 'DO', 'DID', 'DONE', 'DOES', 'CAN', 'COULD', 'WILL', 'WOULD',
  'SHALL', 'SHOULD', 'MAY', 'MIGHT', 'MUST', 'ARE', 'WAS', 'WERE', 'BEEN', 'BEING',
  'AM', 'IS', 'FOR', 'FROM', 'WITH', 'WITHOUT', 'ABOUT', 'INTO', 'ONTO', 'UPON',
  'UNDER', 'ABOVE', 'BEFORE', 'AFTER', 'SINCE', 'UNTIL', 'WHILE', 'BECAUSE',
  'THOUGH', 'ALTHOUGH', 'IF', 'UNLESS', 'OR', 'AND', 'BUT', 'NOR', 'YET', 'THE'
]);

/**
 * Evaluates the recognized text of a paragraph to decide if it is a REAL English Dialogue
 * vs SFX / Moan / Breath / Sign / Non-Dialogue!
 */
function isParagraphRealDialogue(
  para: DialogueParagraph
): boolean {
  const fullText = para.lines
    .map((l) => l.recognizedText.trim())
    .filter(Boolean)
    .join(' ')
    .trim();

  if (!fullText) return false;
  if (isSfxText(fullText)) return false;

  // Extract English alphabetic words
  const rawTokens = fullText.split(/\s+/).filter(Boolean);
  const alphaWords = rawTokens
    .map((t) => t.replace(/[^a-zA-Z]/g, '').toUpperCase())
    .filter((w) => w.length > 0);

  const totalEnglishLetters = alphaWords.reduce((s, w) => s + w.length, 0);
  const avgRecConf =
    para.lines.reduce((s, l) => s + l.recConfidence, 0) / Math.max(1, para.lines.length);

  // 1. Must contain English letters (or classic speech bubble punctuation "?!" / "..." inside an enclosed bubble)
  if (totalEnglishLetters === 0) {
    const isBubblePunct = para.isInsideBubble && /^[?!.…]{2,6}$/.test(fullText.replace(/\s+/g, ''));
    return isBubblePunct && avgRecConf >= 0.65;
  }

  // Reject pure numbers / prices / dates / floor signs (e.g. "24", "100%", "3F", "2024")
  const digitsCount = (fullText.match(/[0-9]/g) || []).length;
  if (digitsCount > totalEnglishLetters && alphaWords.length <= 1) {
    return false;
  }

  // 2. Check how many words are SFX / Moan / Breath vs Real Dialogue Words
  let sfxOrMoanCount = 0;
  let realDialogueWordCount = 0;

  for (const w of alphaWords) {
    if (REAL_DIALOGUE_WORDS.has(w)) {
      realDialogueWordCount++;
    }
    if (SFX_AND_MOAN_WORD_REGEX.test(w)) {
      sfxOrMoanCount++;
    } else if (w.length >= 3 && /^([A-Z])\1{2,}$/.test(w)) {
      // Repeated single letter like "AAAA", "GGGG", "SSSS", "ZZZZ"
      sfxOrMoanCount++;
    } else if (w.length >= 4 && /^([A-Z]{2})\1+$/.test(w)) {
      // Repeated 2-letter sound like "HAHAHA", "HEHEHE", "KUKUKU"
      sfxOrMoanCount++;
    }
  }

  // If ALL words in the paragraph are SFX / Moans / Breaths (e.g. "Ahh...", "Mmph!", "Haa... Haa...", "Thump", "Bam!", "Swish", "Gasp")
  // and there are no real conversational dialogue words -> REJECT!
  if (sfxOrMoanCount === alphaWords.length && realDialogueWordCount === 0) {
    return false;
  }

  // Even for a 1-2 word paragraph, if it has no real dialogue word and matches vowel-less/stretched moan patterns
  if (alphaWords.length <= 2 && realDialogueWordCount === 0) {
    if (sfxOrMoanCount >= 1) return false;

    // Check stretched vowels common in moans/screams: "AAAH", "OOOH", "EEEEK", "UUUGH", "NNNGH", "MMMPH", "HAAAH"
    const joined = alphaWords.join('');
    if (/([AEIOU])\1{2,}|([MNGH])\2{1,}/i.test(joined)) {
      return false;
    }

    // Must have at least one vowel to be a valid English word
    if (!/[AEIOUY]/i.test(joined)) {
      return false;
    }
  }

  // 3. Distinguish Inside-Bubble vs Outside-Bubble (Floating narration / caption boxes)
  if (para.isInsideBubble) {
    // Inside a verified speech bubble or narration box:
    if (totalEnglishLetters >= 2 && avgRecConf >= 0.48) {
      return true;
    }
    return false;
  } else {
    // OUTSIDE a bubble (floating narration text, caption panels, thought monologues on screentones):
    // Reject single stylized characters without sentence punctuation (common manga SFX like "D", "K", "Z", "Ah", "B")
    if (alphaWords.length === 1 && !/[.!?,"']/.test(fullText)) {
      if (realDialogueWordCount === 0 || totalEnglishLetters <= 2) {
        return false;
      }
    }

    const avgColorRatio =
      para.lines.reduce((s, l) => s + l.colorRatio, 0) / Math.max(1, para.lines.length);
    const avgBgUniformity =
      para.lines.reduce((s, l) => s + l.bgUniformity, 0) / Math.max(1, para.lines.length);

    // Accept narration even on screentones or colored narrative caption boxes (colorRatio up to 0.45, uniformity >= 0.28)
    if (avgColorRatio > 0.48 || avgBgUniformity < 0.22) {
      return false;
    }

    // Outside single word without any conversational marker is rejected as sign/SFX
    if (alphaWords.length === 1 && realDialogueWordCount === 0) {
      return false;
    }

    // Accept real narrative dialogue with >= 2 words or recognized dialogue keyword
    if (avgRecConf >= 0.50 && (realDialogueWordCount >= 1 || (alphaWords.length >= 2 && totalEnglishLetters >= 4))) {
      para.isNarration = true;
      return true;
    }

    return false;
  }
}

/**
 * Runs the PP-OCRv4 Recognition Model (`ch_PP-OCRv4_rec_infer.onnx`) on a cropped text line
 * to decode the exact English text string and confidence score.
 */
async function recognizeLineWithPpOcr(
  recSession: ort.InferenceSession,
  dict: string[],
  fullCanvas: HTMLCanvasElement,
  line: TextLineBox
): Promise<{ text: string; confidence: number }> {
  const padX = Math.max(4, Math.round(line.h * 0.25));
  const padY = Math.max(2, Math.round(line.h * 0.15));
  const sx = Math.max(0, Math.floor(line.x0 - padX));
  const sy = Math.max(0, Math.floor(line.y0 - padY));
  const sw = Math.min(fullCanvas.width - sx, Math.ceil(line.w + padX * 2));
  const sh = Math.min(fullCanvas.height - sy, Math.ceil(line.h + padY * 2));

  if (sw < 6 || sh < 4) {
    return { text: '', confidence: 0 };
  }

  // PP-OCRv4 recognition input height is fixed at 48px
  const targetH = 48;
  const targetW = Math.max(32, Math.min(960, Math.round((sw / sh) * targetH)));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = targetW;
  cropCanvas.height = targetH;
  const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { text: '', confidence: 0 };

  ctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH).data;
  const area = targetW * targetH;
  const floatData = new Float32Array(3 * area);

  // Match @gutenye/ocr-common ModelBase.imageToInput: BGR in [0, 1] range
  for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
    let r = imgData[i];
    let g = imgData[i + 1];
    let b = imgData[i + 2];
    if (line.isDarkBg) {
      r = 255 - r;
      g = 255 - g;
      b = 255 - b;
    }
    floatData[p] = b / 255.0;
    floatData[area + p] = g / 255.0;
    floatData[2 * area + p] = r / 255.0;
  }

  const inputTensor = new ort.Tensor('float32', floatData, [1, 3, targetH, targetW]);
  const inputName = recSession.inputNames[0];
  const outputName = recSession.outputNames[0];

  const outputs = await recSession.run({ [inputName]: inputTensor });
  const outTensor = outputs[outputName];
  if (!outTensor || !outTensor.data) {
    return { text: '', confidence: 0 };
  }

  // CTC Greedy Decoder over [1, timeSteps, vocabSize]
  const data = outTensor.data as Float32Array;
  const timeSteps = outTensor.dims[1];
  const vocabSize = outTensor.dims[2];

  const chars: string[] = [];
  const probs: number[] = [];
  let prevIdx = 0;

  for (let t = 0; t < timeSteps; t++) {
    const offset = t * vocabSize;
    let maxProb = -Infinity;
    let maxIdx = 0;
    for (let v = 0; v < vocabSize; v++) {
      const val = data[offset + v];
      if (val > maxProb) {
        maxProb = val;
        maxIdx = v;
      }
    }

    if (maxIdx !== 0 && maxIdx !== prevIdx) {
      const ch = dict[maxIdx - 1];
      if (ch !== undefined) {
        chars.push(ch);
        probs.push(maxProb);
      }
    }
    prevIdx = maxIdx;
  }

  if (chars.length === 0) {
    return { text: '', confidence: 0 };
  }

  const text = chars.join('');
  const confidence = probs.reduce((a, b) => a + b, 0) / probs.length;
  return { text, confidence };
}

/**
 * Checks if a line is enclosed inside a speech bubble or narration box by raycasting outward
 * in 4 cardinal directions (Left, Right, Top, Bottom).
 * Relaxed to also detect rectangular narration boxes, caption panels, and screentoned backgrounds
 * without discarding floating narrative text.
 */
function checkIsInsideSpeechBubble(
  lum: Uint8Array,
  sat: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  isDarkBg: boolean
): { isInsideBubble: boolean; isNarration: boolean } {
  const cx = Math.round((x0 + x1) / 2);
  const cy = Math.round((y0 + y1) / 2);
  const maxRayX = Math.round(w * 0.40);
  const maxRayY = Math.round(h * 0.28);

  const castRayForBubbleBorder = (sx: number, sy: number, dx: number, dy: number, maxDist: number): boolean => {
    let cleanBgSteps = 0;
    for (let d = 1; d < maxDist; d += 2) {
      const px = sx + dx * d;
      const py = sy + dy * d;
      if (px <= 1 || px >= w - 2 || py <= 1 || py >= h - 2) return false;
      const idx = py * w + px;
      const l = lum[idx];
      const s = sat[idx];

      // Relaxed background check (supports screentone / tinted bubbles too)
      const isBg = !isDarkBg ? (l >= 170 && s <= 65) : (l <= 80 && s <= 65);
      const isBorder = !isDarkBg ? l <= 140 : l >= 140;

      if (isBg) {
        cleanBgSteps++;
      } else if (isBorder && cleanBgSteps >= 2) {
        return true;
      }
    }
    return false;
  };

  let bordersHit = 0;
  if (castRayForBubbleBorder(Math.round(x0), cy, -1, 0, maxRayX)) bordersHit++;
  if (castRayForBubbleBorder(Math.round(x1), cy, 1, 0, maxRayX)) bordersHit++;
  if (castRayForBubbleBorder(cx, Math.round(y0), 0, -1, maxRayY)) bordersHit++;
  if (castRayForBubbleBorder(cx, Math.round(y1), 0, 1, maxRayY)) bordersHit++;

  const isInsideBubble = bordersHit >= 2;
  const isNarration = !isInsideBubble;

  return { isInsideBubble, isNarration };
}

function canvasToDbNetTensor(tileCanvas: HTMLCanvasElement): {
  tensor: ort.Tensor;
  netW: number;
  netH: number;
  scaleX: number;
  scaleY: number;
} {
  const srcW = tileCanvas.width;
  const srcH = tileCanvas.height;

  const netW = Math.max(32, Math.round(srcW / 32) * 32);
  const netH = Math.max(32, Math.round(srcH / 32) * 32);

  const resizeCanvas = document.createElement('canvas');
  resizeCanvas.width = netW;
  resizeCanvas.height = netH;
  const ctx = resizeCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not get 2D context for DBNet resize');
  }
  ctx.drawImage(tileCanvas, 0, 0, netW, netH);

  const imgData = ctx.getImageData(0, 0, netW, netH).data;
  const area = netW * netH;
  const floatData = new Float32Array(3 * area);

  const meanR = 0.485, meanG = 0.456, meanB = 0.406;
  const stdR = 0.229, stdG = 0.224, stdB = 0.225;

  for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
    const r = imgData[i] / 255.0;
    const g = imgData[i + 1] / 255.0;
    const b = imgData[i + 2] / 255.0;

    floatData[p] = (b - meanB) / stdB;
    floatData[area + p] = (g - meanG) / stdG;
    floatData[2 * area + p] = (r - meanR) / stdR;
  }

  const tensor = new ort.Tensor('float32', floatData, [1, 3, netH, netW]);
  return {
    tensor,
    netW,
    netH,
    scaleX: srcW / netW,
    scaleY: srcH / netH,
  };
}

function extractLineBoxesFromDbNetMap(
  probMap: Float32Array,
  netW: number,
  netH: number,
  scaleX: number,
  scaleY: number,
  tileTopOffset: number,
  lum: Uint8Array,
  sat: Uint8Array,
  fullW: number,
  fullH: number
): TextLineBox[] {
  const numPixels = netW * netH;
  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  const thresh = 0.30;
  const minBoxThresh = 0.54;

  const boxes: TextLineBox[] = [];

  for (let y = 1; y < netH - 1; y++) {
    const rowOff = y * netW;
    for (let x = 1; x < netW - 1; x++) {
      const idx = rowOff + x;
      if (visited[idx]) continue;
      if (probMap[idx] < thresh) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = idx;
      visited[idx] = 1;

      let minX = x, maxX = x;
      let minY = y, maxY = y;
      let sumScore = 0;

      while (head < tail) {
        const curr = queue[head++];
        const cy = (curr / netW) | 0;
        const cx = curr - cy * netW;
        const prob = probMap[curr];
        sumScore += prob;

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        if (cx > 0) {
          const n = curr - 1;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cx < netW - 1) {
          const n = curr + 1;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy > 0) {
          const n = curr - netW;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
        if (cy < netH - 1) {
          const n = curr + netW;
          if (!visited[n] && probMap[n] >= thresh) {
            visited[n] = 1;
            queue[tail++] = n;
          }
        }
      }

      const pixelCount = tail;
      if (pixelCount < 10) continue;

      const meanScore = sumScore / pixelCount;
      if (meanScore < minBoxThresh) continue;

      const coreW = maxX - minX + 1;
      const coreH = maxY - minY + 1;
      if (coreW < 3 || coreH < 2) continue;

      const unclipRatio = 1.6;
      const perimeter = 2 * (coreW + coreH);
      const expandDist = (pixelCount * unclipRatio) / Math.max(1, perimeter);

      const ux0 = Math.max(0, (minX - expandDist) * scaleX);
      const uy0 = Math.max(0, (minY - expandDist) * scaleY + tileTopOffset);
      const ux1 = Math.min(fullW - 1, (maxX + expandDist) * scaleX);
      const uy1 = Math.min(fullH - 1, (maxY + expandDist) * scaleY + tileTopOffset);

      const bw = ux1 - ux0;
      const bh = uy1 - uy0;

      if (bw < 8 || bh < 6) continue;
      if (bh > fullW * 0.12) continue; // Reject oversized drawn SFX
      if (bh > bw * 1.9) continue; // Reject vertical SFX / strokes

      const bgInfo = analyzeLineBackground(lum, sat, fullW, fullH, ux0, uy0, ux1, uy1);
      if (!bgInfo.valid) continue;

      const bubbleCheck = checkIsInsideSpeechBubble(
        lum,
        sat,
        fullW,
        fullH,
        ux0,
        uy0,
        ux1,
        uy1,
        bgInfo.isDarkBg
      );

      boxes.push({
        x0: ux0,
        y0: uy0,
        x1: ux1,
        y1: uy1,
        cx: (ux0 + ux1) / 2,
        cy: (uy0 + uy1) / 2,
        w: bw,
        h: bh,
        score: meanScore,
        isDarkBg: bgInfo.isDarkBg,
        isInsideBubble: bubbleCheck.isInsideBubble,
        isNarration: bubbleCheck.isNarration,
        bgUniformity: bgInfo.bgUniformity,
        colorRatio: bgInfo.colorRatio,
        recognizedText: '',
        recConfidence: 0,
      });
    }
  }

  return boxes;
}

function analyzeLineBackground(
  lum: Uint8Array,
  sat: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { valid: boolean; isDarkBg: boolean; bgUniformity: number; colorRatio: number } {
  const pad = 4;
  const sx0 = Math.max(0, Math.floor(x0 - pad));
  const sy0 = Math.max(0, Math.floor(y0 - pad));
  const sx1 = Math.min(w - 1, Math.ceil(x1 + pad));
  const sy1 = Math.min(h - 1, Math.ceil(y1 + pad));

  let lightPixels = 0;
  let darkPixels = 0;
  let colorfulPixels = 0;
  let total = 0;

  for (let y = sy0; y <= sy1; y += 2) {
    for (let x = sx0; x <= sx1; x += 2) {
      const idx = y * w + x;
      const l = lum[idx];
      const s = sat[idx];
      total++;

      if (s > 48) colorfulPixels++;
      if (l >= 200 && s <= 35) lightPixels++;
      else if (l <= 55 && s <= 38) darkPixels++;
    }
  }

  if (total === 0) return { valid: false, isDarkBg: false, bgUniformity: 0, colorRatio: 1 };

  const lightRatio = lightPixels / total;
  const darkRatio = darkPixels / total;
  const colorRatio = colorfulPixels / total;

  // Reject colorful drawn SFX
  if (colorRatio > 0.25) {
    return { valid: false, isDarkBg: false, bgUniformity: 0, colorRatio };
  }

  const isDarkBg = darkRatio > lightRatio && darkRatio >= 0.38;
  const bgUniformity = isDarkBg ? darkRatio : lightRatio;

  if (bgUniformity < 0.35) {
    return { valid: false, isDarkBg: false, bgUniformity, colorRatio };
  }

  return { valid: true, isDarkBg, bgUniformity, colorRatio };
}

function hasBubbleBorderOrPinchBetweenLines(
  lum: Uint8Array,
  w: number,
  h: number,
  topLine: TextLineBox,
  botLine: TextLineBox,
  isDarkBg: boolean
): boolean {
  const startY = Math.round(topLine.y1) + 1;
  const endY = Math.round(botLine.y0) - 1;

  if (endY > startY) {
    const spanW = Math.min(topLine.w, botLine.w);
    const midX = (topLine.cx + botLine.cx) / 2;
    const xStart = Math.max(0, Math.round(midX - spanW * 0.3));
    const xEnd = Math.min(w - 1, Math.round(midX + spanW * 0.3));
    const numRays = 5;
    let raysHitBorder = 0;

    for (let r = 0; r < numRays; r++) {
      const rx = Math.round(xStart + ((xEnd - xStart) * r) / Math.max(1, numRays - 1));
      let hit = false;
      for (let y = startY; y <= endY; y++) {
        if (y < 0 || y >= h) continue;
        const l = lum[y * w + rx];
        if (!isDarkBg && l < 125) {
          hit = true;
          break;
        }
        if (isDarkBg && l > 145) {
          hit = true;
          break;
        }
      }
      if (hit) raysHitBorder++;
    }

    if (raysHitBorder >= 4) {
      return true;
    }
  }

  const midY = Math.round((topLine.y1 + botLine.y0) / 2);
  const cx = Math.round((topLine.cx + botLine.cx) / 2);

  const measureSpan = (ry: number, sx: number): number => {
    const y = Math.max(0, Math.min(h - 1, ry));
    const startX = Math.max(0, Math.min(w - 1, sx));
    let left = startX;
    let right = startX;
    const maxSearch = Math.round(w * 0.42);

    for (let d = 1; d < maxSearch; d++) {
      if (startX - d < 0) break;
      const l = lum[y * w + (startX - d)];
      if (!isDarkBg ? l < 130 : l > 140) break;
      left = startX - d;
    }
    for (let d = 1; d < maxSearch; d++) {
      if (startX + d >= w) break;
      const l = lum[y * w + (startX + d)];
      if (!isDarkBg ? l < 130 : l > 140) break;
      right = startX + d;
    }
    return right - left;
  };

  const spanTop = measureSpan(Math.round(topLine.cy), Math.round(topLine.cx));
  const spanBot = measureSpan(Math.round(botLine.cy), Math.round(botLine.cx));
  const spanMid = measureSpan(midY, cx);
  const minLobe = Math.min(spanTop, spanBot);

  // If there is an inward pinch (waist/neck) between two lobes (ratio < 0.78), they are separate touching bubbles!
  if (minLobe > 35 && spanMid < minLobe * 0.78) {
    return true;
  }

  // Check horizontal pinch / vertical boundary if bubbles are side-by-side or touching diagonally
  const xLeft = Math.min(topLine.x0, botLine.x0);
  const xRight = Math.max(topLine.x1, botLine.x1);
  const centerDx = Math.abs(topLine.cx - botLine.cx);
  if (centerDx > Math.min(topLine.w, botLine.w) * 0.75 && (xRight - xLeft) > Math.max(topLine.w, botLine.w) * 1.35) {
    return true; // Separate staggered/connected bubbles
  }

  return false;
}

/**
 * Deduplicates and merges horizontal segments into clean lines before running Recognition
 */
function consolidateHorizontalLines(rawLines: TextLineBox[]): TextLineBox[] {
  if (rawLines.length === 0) return [];

  const sorted = [...rawLines].sort((a, b) => a.y0 - b.y0);
  const uniqueLines: TextLineBox[] = [];

  for (const ln of sorted) {
    const existing = uniqueLines.find((u) => {
      const overlapX = Math.max(0, Math.min(ln.x1, u.x1) - Math.max(ln.x0, u.x0));
      const overlapY = Math.max(0, Math.min(ln.y1, u.y1) - Math.max(ln.y0, u.y0));
      const minArea = Math.min(ln.w * ln.h, u.w * u.h);
      return (
        (overlapX * overlapY) / Math.max(1, minArea) > 0.4 ||
        (Math.abs(ln.cx - u.cx) < Math.max(ln.h, u.h) * 0.9 &&
          Math.abs(ln.cy - u.cy) < Math.max(ln.h, u.h) * 0.65)
      );
    });

    if (existing) {
      existing.x0 = Math.min(existing.x0, ln.x0);
      existing.y0 = Math.min(existing.y0, ln.y0);
      existing.x1 = Math.max(existing.x1, ln.x1);
      existing.y1 = Math.max(existing.y1, ln.y1);
      existing.w = existing.x1 - existing.x0;
      existing.h = existing.y1 - existing.y0;
      existing.cx = (existing.x0 + existing.x1) / 2;
      existing.cy = (existing.y0 + existing.y1) / 2;
      existing.score = Math.max(existing.score, ln.score);
      existing.isInsideBubble = existing.isInsideBubble || ln.isInsideBubble;
    } else {
      uniqueLines.push({ ...ln });
    }
  }

  const horizontalLines: TextLineBox[] = [];
  for (const seg of uniqueLines) {
    const sameRow = horizontalLines.find((row) => {
      if (row.isDarkBg !== seg.isDarkBg) return false;
      const vOverlap = Math.max(0, Math.min(row.y1, seg.y1) - Math.max(row.y0, seg.y0));
      const minH = Math.min(row.h, seg.h);
      const refH = (row.h + seg.h) / 2;
      const hGap = Math.max(0, Math.max(row.x0 - seg.x1, seg.x0 - row.x1));
      return (
        (vOverlap / Math.max(1, minH) >= 0.4 || Math.abs(row.cy - seg.cy) <= refH * 0.45) &&
        hGap <= refH * 1.85
      );
    });

    if (sameRow) {
      sameRow.x0 = Math.min(sameRow.x0, seg.x0);
      sameRow.y0 = Math.min(sameRow.y0, seg.y0);
      sameRow.x1 = Math.max(sameRow.x1, seg.x1);
      sameRow.y1 = Math.max(sameRow.y1, seg.y1);
      sameRow.w = sameRow.x1 - sameRow.x0;
      sameRow.h = sameRow.y1 - sameRow.y0;
      sameRow.cx = (sameRow.x0 + sameRow.x1) / 2;
      sameRow.cy = (sameRow.y0 + sameRow.y1) / 2;
      sameRow.score = Math.max(sameRow.score, seg.score);
      sameRow.isInsideBubble = sameRow.isInsideBubble || seg.isInsideBubble;
    } else {
      horizontalLines.push({ ...seg });
    }
  }

  return horizontalLines;
}

/**
 * Groups recognized lines into DialogueParagraphs and filters out SFX, Moans, Signs, and Non-Dialogues!
 */
function groupRecognizedLinesIntoDialogues(
  horizontalLines: TextLineBox[],
  lum: Uint8Array,
  w: number,
  h: number
): DialogueParagraph[] {
  if (horizontalLines.length === 0) return [];

  const paragraphs: DialogueParagraph[] = horizontalLines.map((ln) => ({
    lines: [ln],
    x0: ln.x0,
    y0: ln.y0,
    x1: ln.x1,
    y1: ln.y1,
    centerX: ln.cx,
    centerY: ln.cy,
    w: ln.w,
    h: ln.h,
    avgLineH: ln.h,
    isDarkBg: ln.isDarkBg,
    isInsideBubble: ln.isInsideBubble,
  }));

  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < paragraphs.length; i++) {
      for (let j = i + 1; j < paragraphs.length; j++) {
        const pa = paragraphs[i];
        const pb = paragraphs[j];
        if (pa.isDarkBg !== pb.isDarkBg) continue;

        const topP = pa.y0 <= pb.y0 ? pa : pb;
        const botP = pa.y0 <= pb.y0 ? pb : pa;

        const botLineOfTop = topP.lines[topP.lines.length - 1];
        const topLineOfBot = botP.lines[0];

        const refH = (botLineOfTop.h + topLineOfBot.h) / 2;
        const hRatio =
          Math.max(botLineOfTop.h, topLineOfBot.h) /
          Math.max(1, Math.min(botLineOfTop.h, topLineOfBot.h));
        if (hRatio > 2.0) continue;

        const vGap = topLineOfBot.y0 - botLineOfTop.y1;
        if (vGap < -refH * 0.6 || vGap > refH * 1.45) continue;

        const overlapX = Math.max(0, Math.min(topP.x1, botP.x1) - Math.max(topP.x0, botP.x0));
        const minW = Math.max(1, Math.min(topP.w, botP.w));
        const maxW = Math.max(topP.w, botP.w);
        const centerDiffX = Math.abs(topP.centerX - botP.centerX);

        const isAligned =
          overlapX / minW >= 0.25 || centerDiffX <= Math.min(maxW * 0.45, refH * 3.0);
        if (!isAligned) continue;

        if (hasBubbleBorderOrPinchBetweenLines(lum, w, h, botLineOfTop, topLineOfBot, pa.isDarkBg)) {
          continue;
        }

        const combLines = [...topP.lines, ...botP.lines].sort((a, b) => a.y0 - b.y0);
        const nx0 = Math.min(topP.x0, botP.x0);
        const ny0 = Math.min(topP.y0, botP.y0);
        const nx1 = Math.max(topP.x1, botP.x1);
        const ny1 = Math.max(topP.y1, botP.y1);

        paragraphs[i] = {
          lines: combLines,
          x0: nx0,
          y0: ny0,
          x1: nx1,
          y1: ny1,
          centerX: (nx0 + nx1) / 2,
          centerY: (ny0 + ny1) / 2,
          w: nx1 - nx0,
          h: ny1 - ny0,
          avgLineH: combLines.reduce((s, l) => s + l.h, 0) / combLines.length,
          isDarkBg: pa.isDarkBg,
          isInsideBubble: pa.isInsideBubble || pb.isInsideBubble,
        };
        paragraphs.splice(j, 1);
        merged = true;
        break;
      }
      if (merged) break;
    }
  }

  // Filter paragraphs using PP-OCRv4 recognized text + bubble/background verification!
  // This removes SFX, Moans, Breaths, Signs, and Non-Dialogue text!
  const validDialogues = paragraphs.filter((p) => isParagraphRealDialogue(p));

  // Final Same-Dialogue Overlap Consolidation (Guarantees ZERO Multiple Marks on 1 Dialogue!)
  let consolidated = true;
  while (consolidated) {
    consolidated = false;
    for (let i = 0; i < validDialogues.length; i++) {
      for (let j = i + 1; j < validDialogues.length; j++) {
        const a = validDialogues[i];
        const b = validDialogues[j];

        const overlapX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
        const overlapY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
        const minArea = Math.min(a.w * a.h, b.w * b.h);
        const centerDist = Math.hypot(a.centerX - b.centerX, a.centerY - b.centerY);
        const refH = (a.avgLineH + b.avgLineH) / 2;

        const isOverlapping = (overlapX * overlapY) / Math.max(1, minArea) > 0.18;
        const isVeryClose = centerDist < Math.max(38, refH * 2.2);

        if (isOverlapping || isVeryClose) {
          const topP = a.y0 <= b.y0 ? a : b;
          const botP = a.y0 <= b.y0 ? b : a;
          const botLine = topP.lines[topP.lines.length - 1];
          const topLine = botP.lines[0];

          if (!isOverlapping && hasBubbleBorderOrPinchBetweenLines(lum, w, h, botLine, topLine, a.isDarkBg)) {
            continue;
          }

          const nx0 = Math.min(a.x0, b.x0);
          const ny0 = Math.min(a.y0, b.y0);
          const nx1 = Math.max(a.x1, b.x1);
          const ny1 = Math.max(a.y1, b.y1);
          const combLines = [...a.lines, ...b.lines].sort((x, y) => x.y0 - y.y0);

          validDialogues[i] = {
            lines: combLines,
            x0: nx0,
            y0: ny0,
            x1: nx1,
            y1: ny1,
            centerX: (nx0 + nx1) / 2,
            centerY: (ny0 + ny1) / 2,
            w: nx1 - nx0,
            h: ny1 - ny0,
            avgLineH: refH,
            isDarkBg: a.isDarkBg,
            isInsideBubble: a.isInsideBubble || b.isInsideBubble,
          };
          validDialogues.splice(j, 1);
          consolidated = true;
          break;
        }
      }
      if (consolidated) break;
    }
  }

  return validDialogues;
}

let ocrInferenceMutex: Promise<void> = Promise.resolve();

function runWithOcrInferenceLock<T>(task: () => Promise<T>): Promise<T> {
  const prev = ocrInferenceMutex;
  let release!: () => void;
  ocrInferenceMutex = new Promise<void>((resolve) => {
    release = resolve;
  });
  return prev.then(task).finally(() => {
    release();
  });
}

/**
 * Main Entry Point: Full PP-OCRv4 Pipeline (DBNet Detection + SVTR/CRNN Recognition + Dialogue/SFX/Moan Classifier)
 */
export async function detectDialoguesOnPageWithTesseract(
  imageSrc: string,
  pageName: string,
  mode: ReadingMode,
  onTileProgress?: (pct: number) => void
): Promise<DetectedDialogueBox[]> {
  return runWithOcrInferenceLock(async () => {
    const img = await loadImageElement(imageSrc);
    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 1200;

    const targetW = 960;
    const scaleToTarget = targetW / natW;
    const targetH = Math.max(32, Math.round(natH * scaleToTarget));

    const fullCanvas = document.createElement('canvas');
    fullCanvas.width = targetW;
    fullCanvas.height = targetH;
    const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
    if (!fullCtx) return [];
    fullCtx.drawImage(img, 0, 0, targetW, targetH);

    const imgData = fullCtx.getImageData(0, 0, targetW, targetH).data;
    const numPixels = targetW * targetH;
    const lum = new Uint8Array(numPixels);
    const sat = new Uint8Array(numPixels);

    for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
      const r = imgData[i];
      const g = imgData[i + 1];
      const b = imgData[i + 2];
      lum[p] = (r * 77 + g * 150 + b * 29) >> 8;
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      sat[p] = maxC - minC;
    }

    const maxTileH = 1280;
    const overlapH = 256;
    const stepH = maxTileH - overlapH;

    const tileRanges: Array<{ top: number; height: number }> = [];
    if (targetH <= maxTileH + 128) {
      tileRanges.push({ top: 0, height: targetH });
    } else {
      for (let y = 0; y < targetH; y += stepH) {
        const h = Math.min(maxTileH, targetH - y);
        if (h < 64) break;
        tileRanges.push({ top: y, height: h });
        if (y + h >= targetH) break;
      }
    }

    const { det: detSession, rec: recSession, dict } = await getOrCreatePpOcrPipeline();
    const detInputName = detSession.inputNames[0];
    const detOutputName = detSession.outputNames[0];

    const allDetectedLines: TextLineBox[] = [];

    // Stage 1: DBNet Text Detection across tiles
    for (let tIdx = 0; tIdx < tileRanges.length; tIdx++) {
      const tile = tileRanges[tIdx];
      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = targetW;
      tileCanvas.height = tile.height;
      const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
      if (!tileCtx) continue;

      tileCtx.drawImage(
        fullCanvas,
        0,
        tile.top,
        targetW,
        tile.height,
        0,
        0,
        targetW,
        tile.height
      );

      const { tensor, netW, netH, scaleX, scaleY } = canvasToDbNetTensor(tileCanvas);
      const results = await detSession.run({ [detInputName]: tensor });
      const outputTensor = results[detOutputName];

      if (outputTensor && outputTensor.data) {
        const probMap = outputTensor.data as Float32Array;
        const tileLines = extractLineBoxesFromDbNetMap(
          probMap,
          netW,
          netH,
          scaleX,
          scaleY,
          tile.top,
          lum,
          sat,
          targetW,
          targetH
        );
        allDetectedLines.push(...tileLines);
      }

      if (onTileProgress) {
        onTileProgress(Math.round(((tIdx + 1) / tileRanges.length) * 60));
      }
    }

    // Consolidate horizontal line segments
    const horizontalLines = consolidateHorizontalLines(allDetectedLines);

    // Stage 2: PP-OCRv4 Text Recognition on each detected line to read the actual words!
    for (let i = 0; i < horizontalLines.length; i++) {
      const ln = horizontalLines[i];
      const recResult = await recognizeLineWithPpOcr(recSession, dict, fullCanvas, ln);
      ln.recognizedText = recResult.text;
      ln.recConfidence = recResult.confidence;

      if (onTileProgress) {
        onTileProgress(60 + Math.round(((i + 1) / Math.max(1, horizontalLines.length)) * 40));
      }
    }

    // Stage 3: Group into paragraphs and filter out SFX, Moans, Breaths, Signs, and Non-Dialogues!
    const paragraphs = groupRecognizedLinesIntoDialogues(horizontalLines, lum, targetW, targetH);

    // Convert to percentage coordinates (0-100) and sort in natural reading order
    const finalBoxes: DetectedDialogueBox[] = paragraphs.map((p) => {
      const fullText = p.lines
        .map((l) => l.recognizedText.trim())
        .filter(Boolean)
        .join(' ')
        .trim();

      const lineBoxes = p.lines.map((l) => ({
        x: Math.max(1, Math.min(99, (l.cx / targetW) * 100)),
        y: Math.max(1, Math.min(99, (l.cy / targetH) * 100)),
        width: Math.max(2, Math.min(95, (l.w / targetW) * 100)),
        height: Math.max(1, Math.min(95, (l.h / targetH) * 100)),
      }));

      // Expand bounding box so width and height represent the full usable bubble area (not just tight glyph boundaries)
      // Speech bubbles typically provide ~20-30% cushion around the text block for lettering
      const expandPaddingW = Math.max(1.8, (p.w / targetW) * 100 * 0.22);
      const expandPaddingH = Math.max(1.4, (p.h / targetH) * 100 * 0.25);
      const bubbleWidth = Math.min(94, Math.max(6, (p.w / targetW) * 100 + expandPaddingW));
      const bubbleHeight = Math.min(94, Math.max(4, (p.h / targetH) * 100 + expandPaddingH));

      return {
        x: Math.max(2, Math.min(98, (p.centerX / targetW) * 100)),
        y: Math.max(1, Math.min(99, (p.centerY / targetH) * 100)),
        width: bubbleWidth,
        height: bubbleHeight,
        text: fullText,
        isDarkBg: p.isDarkBg,
        isInsideBubble: p.isInsideBubble,
        isNarration: p.isNarration,
        dialogueType: p.isNarration ? 'narration' : (p.isInsideBubble ? 'speech' : 'caption'),
        pageName,
        lineBoxes,
      };
    });

    finalBoxes.sort((a, b) => {
      const rowThreshold = Math.max(1.2, (a.height + b.height) * 0.45);
      if (Math.abs(a.y - b.y) > rowThreshold) {
        return a.y - b.y;
      }
      return mode === 'manga' ? b.x - a.x : a.x - b.x;
    });

    return finalBoxes;
  });
}
