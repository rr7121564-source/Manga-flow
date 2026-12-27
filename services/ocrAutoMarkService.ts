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
  origFontSizePct?: number;
  origLineCount?: number;
  edgeCut?: 'top' | 'bottom';
  rotation?: number; // Detected text tilt angle in degrees (-28..+28)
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
  bubbleOwnerId?: number;
  freeOwnerId?: number;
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
  bubbleOwnerId?: number;
  freeOwnerId?: number;
}

interface ComicDetection {
  label: 0 | 1 | 2; // 0 = bubble, 1 = text_bubble, 2 = text_free
  score: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
}

let cachedDetSession: ort.InferenceSession | null = null;
let cachedRecSession: ort.InferenceSession | null = null;
let cachedBubbleDetSession: ort.InferenceSession | null = null;
let cachedDictionary: string[] | null = null;
let detInitPromise: Promise<ort.InferenceSession> | null = null;
let initPromise: Promise<{
  rec: ort.InferenceSession;
  bubbleDet: ort.InferenceSession | null;
  dict: string[];
}> | null = null;

function configureOrtWasm() {
  ort.env.wasm.simd = true;
  ort.env.wasm.numThreads =
    typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated
      ? Math.min(6, Math.max(2, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 2))
      : 1;
  ort.env.wasm.proxy = false;
}

const ORT_SESSION_OPTIONS: ort.InferenceSession.SessionOptions = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'basic',
  enableCpuMemArena: true,
  enableMemPattern: true,
};

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const ONNX_MODEL_CACHE_NAME = 'mangaflow-onnx-models-v1';

async function fetchValidOnnxBytes(
  url: string,
  minBytes: number,
  retries = 2,
  timeoutMs = 25000
): Promise<Uint8Array | null> {
  // 1. Instant local Cache Storage lookup (avoids re-downloading 18MB+ ONNX models on reload)
  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(ONNX_MODEL_CACHE_NAME);
      const cachedResp = await cache.match(url);
      if (cachedResp && cachedResp.ok) {
        const ab = await cachedResp.arrayBuffer();
        if (ab.byteLength >= minBytes) {
          return new Uint8Array(ab);
        }
      }
    } catch {
      // Ignore Cache API errors (private mode / restricted webviews)
    }
  }

  for (let attempt = 0; attempt < Math.max(1, retries); attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) continue;
      const ab = await res.arrayBuffer();
      if (ab.byteLength < minBytes) continue;
      // Store valid ONNX bytes in Cache Storage for instant subsequent loads
      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(ONNX_MODEL_CACHE_NAME);
          await cache.put(
            url,
            new Response(ab.slice(0), {
              headers: { 'Content-Type': 'application/octet-stream' },
            })
          );
        } catch {
          // Ignore quota / cache write failures
        }
      }
      return new Uint8Array(ab);
    } catch {
      // Retry on transient network error/timeout
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Silent background warm-up helper: preloads & caches ONNX models when Reader opens
 * so the first Auto-Mark tap runs immediately without download/init delay.
 */
export function warmupPpOcrPipeline(): void {
  if (cachedRecSession && cachedDictionary) return;
  getOrCreatePpOcrPipeline().catch(() => {
    // Non-fatal; Auto-Mark will retry on demand
  });
}

/**
 * Lazy DBNet loader: only loaded if Comic Bubble ONNX fails or finds 0 detections on an unusual page.
 */
async function getOrCreateDetFallbackSession(): Promise<ort.InferenceSession> {
  if (cachedDetSession) return cachedDetSession;
  if (detInitPromise) return detInitPromise;
  configureOrtWasm();
  detInitPromise = (async () => {
    const modelBytes = await fetchValidOnnxBytes('/models/ch_PP-OCRv4_det_infer.onnx', 1_000_000, 2);
    if (!modelBytes) {
      throw new Error('Failed to load /models/ch_PP-OCRv4_det_infer.onnx');
    }
    await yieldToUi();
    const sess = await ort.InferenceSession.create(modelBytes, ORT_SESSION_OPTIONS);
    cachedDetSession = sess;
    detInitPromise = null;
    return sess;
  })().catch((err) => {
    detInitPromise = null;
    throw err;
  });
  return detInitPromise;
}

/**
 * Initializes the Fast Offline Comic Auto-Mark Pipeline upfront:
 * 1. Comic Speech Bubble & Text Detector (`comic_bubble_det.onnx`, 10.6 MB)
 * 2. PP-OCRv4 Text Recognition — prefers lightweight English-only
 *    (`en_PP-OCRv4_rec_infer.onnx` + `en_dict.txt`, 2-3x faster & more accurate on
 *    English comic lettering) when present, seamlessly falling back to bundled
 *    `ch_PP-OCRv4_rec_infer.onnx` + `ppocr_keys_v1.txt`.
 * (`ch_PP-OCRv4_det_infer.onnx` DBNet is loaded lazily ONLY if needed as fallback.)
 */
async function getOrCreatePpOcrPipeline(
  onProgress?: (pct: number) => void
): Promise<{
  rec: ort.InferenceSession;
  bubbleDet: ort.InferenceSession | null;
  dict: string[];
}> {
  if (cachedRecSession && cachedDictionary) {
    return {
      rec: cachedRecSession,
      bubbleDet: cachedBubbleDetSession,
      dict: cachedDictionary,
    };
  }
  if (initPromise) return initPromise;

  initPromise = (async () => {
    configureOrtWasm();
    onProgress?.(4);
    await yieldToUi();

    const tryLoadEnDict = async (): Promise<string | null> => {
      try {
        const res = await fetch('/models/en_dict.txt');
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        // Ignore SPA index.html fallback (200 text/html)
        if (!res.ok || ct.includes('text/html')) return null;
        const txt = await res.text();
        if (!txt || txt.trim().length < 20 || txt.includes('<!DOCTYPE')) return null;
        return txt;
      } catch {
        return null;
      }
    };

    const [enRecBytes, enDictText, bubbleBytes] = await Promise.all([
      fetchValidOnnxBytes('/models/en_PP-OCRv4_rec_infer.onnx', 1_000_000, 1),
      tryLoadEnDict(),
      fetchValidOnnxBytes('/models/comic_bubble_det.onnx', 2_000_000, 2),
    ]);

    let rec: ort.InferenceSession;
    let dictText: string;

    onProgress?.(9);
    await yieldToUi();

    if (enRecBytes && enDictText) {
      try {
        rec = await ort.InferenceSession.create(enRecBytes, ORT_SESSION_OPTIONS);
        dictText = enDictText;
        console.info('[OCR] Using fast English-only en_PP-OCRv4_rec_infer.onnx model');
      } catch (enErr) {
        console.warn('[OCR] en_PP-OCRv4_rec failed to create session, falling back to ch_PP-OCRv4_rec:', enErr);
        const [chRecBytes, chDictResp] = await Promise.all([
          fetchValidOnnxBytes('/models/ch_PP-OCRv4_rec_infer.onnx', 2_000_000, 2),
          fetch('/models/ppocr_keys_v1.txt'),
        ]);
        if (!chRecBytes) {
          throw new Error('Failed to load /models/ch_PP-OCRv4_rec_infer.onnx');
        }
        if (!chDictResp.ok) {
          throw new Error('Failed to load /models/ppocr_keys_v1.txt');
        }
        rec = await ort.InferenceSession.create(chRecBytes, ORT_SESSION_OPTIONS);
        dictText = await chDictResp.text();
      }
    } else {
      const [chRecBytes, chDictResp] = await Promise.all([
        fetchValidOnnxBytes('/models/ch_PP-OCRv4_rec_infer.onnx', 2_000_000, 2),
        fetch('/models/ppocr_keys_v1.txt'),
      ]);
      if (!chRecBytes) {
        throw new Error('Failed to load /models/ch_PP-OCRv4_rec_infer.onnx');
      }
      if (!chDictResp.ok) {
        throw new Error('Failed to load /models/ppocr_keys_v1.txt');
      }
      rec = await ort.InferenceSession.create(chRecBytes, ORT_SESSION_OPTIONS);
      dictText = await chDictResp.text();
      console.info('[OCR] en_PP-OCRv4_rec not found — using bundled ch_PP-OCRv4_rec_infer.onnx fallback');
    }

    let bubbleDet: ort.InferenceSession | null = null;
    if (bubbleBytes) {
      onProgress?.(14);
      await yieldToUi();
      try {
        bubbleDet = await ort.InferenceSession.create(bubbleBytes, ORT_SESSION_OPTIONS);
      } catch (err) {
        console.warn('Comic bubble ONNX detector failed to initialize, falling back to DBNet:', err);
        bubbleDet = null;
      }
    } else {
      console.warn('Comic bubble ONNX bytes unavailable, falling back to DBNet');
    }

    const dict = [...dictText.split(/\r?\n/), ' '];

    cachedRecSession = rec;
    cachedBubbleDetSession = bubbleDet;
    cachedDictionary = dict;
    initPromise = null;
    onProgress?.(18);

    return { rec, bubbleDet, dict };
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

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
const HARD_ACTION_SFX_REGEX = new RegExp(
  '^(' +
    // Impact & Action SFX (never dialogue even inside a bubble unless mixed with real words)
    'B+A+M+|B+O+O+M+|K+A+B+O+O+M+|S+L+A+M+|W+H+A+M+|T+H+U+D+|T+H+U+M+P+|B+U+M+P+|' +
    'C+R+A+S+H+|S+M+A+S+H+|B+A+S+H+|D+A+S+H+|C+L+A+N+G+|C+L+A+N+K+|C+L+I+N+K+|C+L+A+C+K+|' +
    'C+L+I+C+K+|S+N+A+P+|C+R+A+C+K+|C+R+U+N+C+H+|K+R+A+K+|S+W+O+O+S+H+|W+H+O+O+S+H+|' +
    'S+W+I+S+H+|W+H+I+S+H+|F+W+O+O+S+H+|F+W+O+P+|F+W+A+P+|Z+O+O+M+|Z+A+P+|B+Z+Z+T+|Z+Z+T+|F+W+I+P+|' +
    'F+L+A+P+|F+L+I+C+K+|F+L+I+P+|P+O+P+|P+U+F+F+|P+O+O+F+|P+A+F+|P+O+W+|' +
    'D+I+N+G+|D+O+N+G+|R+I+N+G+|B+E+E+P+|B+U+Z+Z+|R+U+M+B+L+E+|G+R+U+M+B+L+E+|' +
    'R+O+A+R+|G+R+O+W+L+|H+O+W+L+|S+C+R+E+E+C+H+|S+Q+U+E+A+K+|S+Q+U+E+A+L+|S+Q+U+E+L+C+H+|' +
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
    'S+I+Z+Z+L+E+|F+I+Z+Z+|H+I+S+S+|W+H+I+R+R+|S+M+O+O+C+H+|' +
    'S+M+I+R+K+|G+R+I+N+|S+T+A+R+E+|G+L+A+R+E+|B+L+U+S+H+|S+H+R+U+G+|G+U+L+P+S+|P+E+E+K+|' +
    'S+T+I+L+L+N+E+S+S+|' +
    // Common OCR misreads of drawn pink/stylized SFX (FWOP, SQUELCH, WHOOSH)
    '[FE]?W+[O0]+[PR]|W+O+P+|S?O?U?E+L+C+H|C+A+U+F+L+C+H|S+O+U+E+L|W+H+[O0]+[CS]+|' +
    'W+H+[O0]{2,}[CS]+H?|C+O+U+E+L+C+H' +
  ')$',
  'i'
);

const SFX_AND_MOAN_WORD_REGEX = new RegExp(
  '^(' +
    'A+H+|A+H+H+|A+A+H+|O+H+H+|O+O+H+|U+H+H+|E+H+H+|M+M+|M+M+H+|M+M+P+H+|M+P+H+|' +
    'N+G+H+|N+N+G+H+|N+G+U+H+|H+N+G+|H+N+G+H+|U+G+H+|G+U+H+|K+U+H+|G+A+H+|B+A+H+|' +
    'H+A+A+|H+A+A+H+|H+A+H+|H+U+F+F+|P+U+F+F+|P+A+N+T+|G+A+S+P+|S+I+G+H+|' +
    'W+H+E+W+|P+H+E+W+|S+O+B+|S+N+I+F+F+|S+N+I+F+F+L+E+|W+H+I+M+P+E+R+|G+R+O+A+N+|M+O+A+N+|' +
    'K+Y+A+A+|K+Y+A+H+|E+E+K+|A+C+K+|E+R+K+|U+R+K+|G+R+R+|G+R+R+R+|B+R+R+|S+H+H+|P+S+S+T+|' +
    'T+S+K+|T+C+H+|H+M+P+H+|H+M+M+|P+F+F+T+|B+W+A+H+A+|H+A+H+A+|H+E+H+E+|H+I+H+I+|K+E+K+E+|' +
    'C+H+U+C+K+L+E+|G+I+G+G+L+E+|S+N+I+C+K+E+R+|C+O+U+G+H+|A+H+E+M+|S+N+E+E+Z+E+|' +
    'Y+A+W+N+|S+N+O+R+E+|Z+Z+Z+|C+H+U+|K+I+S+S+|L+I+C+K+|S+U+C+K+|B+I+T+E+|H+U+M+' +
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
  'THOUGH', 'ALTHOUGH', 'IF', 'UNLESS', 'OR', 'AND', 'BUT', 'NOR', 'YET', 'THE',
  'OH', 'HUH', 'YEAH', 'YEP', 'NOPE', 'WOW', 'JEEZ', 'DAMN', 'SHIT', 'FUCK', 'OK',
  'UM', 'UH', 'ER', 'GET', 'PREGNANT', 'SHAME', 'MATTER', 'NOTHING', 'DOING', 'STOP'
]);

/**
 * Evaluates the recognized text of a paragraph to decide if it is a REAL English Dialogue
 * vs SFX / Moan / Breath / Sign / Non-Dialogue!
 */
function isParagraphRealDialogue(
  para: DialogueParagraph,
  pageH = 0
): boolean {
  const fullText = para.lines
    .map((l) => l.recognizedText.trim())
    .filter(Boolean)
    .join(' ')
    .trim();

  if (!fullText) return false;
  if (isSfxText(fullText)) return false;

  // Reject explicit chapter credit lines outside speech bubbles (e.g. "Written by ... Illustrated by ...")
  if (
    !para.isInsideBubble &&
    /\b(?:written|illustrated|drawn|story|art|script|translated|translation|typeset|cleaned|redraw|proofread|edited)\s+by\b/i.test(fullText)
  ) {
    return false;
  }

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

  // Reject CJK/Hangul garbled OCR noise when no real English phrase exists (e.g. "o1包·.")
  const cjkCount = (fullText.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/g) || []).length;
  if (cjkCount >= 1 && totalEnglishLetters < 5) {
    return false;
  }

  // Reject pure numbers / prices / dates / floor signs (e.g. "24", "100%", "3F", "2024")
  const digitsCount = (fullText.match(/[0-9]/g) || []).length;
  if (digitsCount > totalEnglishLetters && alphaWords.length <= 1) {
    return false;
  }

  // 2. Check how many words are HARD action SFX vs voiced moans/breaths vs Real Dialogue Words
  let hardActionSfxCount = 0;
  let moanOrBreathCount = 0;
  let realDialogueWordCount = 0;

  for (const w of alphaWords) {
    if (REAL_DIALOGUE_WORDS.has(w)) {
      realDialogueWordCount++;
    }
    if (HARD_ACTION_SFX_REGEX.test(w)) {
      hardActionSfxCount++;
    } else if (SFX_AND_MOAN_WORD_REGEX.test(w)) {
      moanOrBreathCount++;
    } else if (w.length >= 3 && /^([A-Z])\1{2,}$/.test(w)) {
      // Repeated single letter like "AAAA", "GGGG", "SSSS", "ZZZZ"
      moanOrBreathCount++;
    } else if (w.length >= 4 && /^([A-Z]{2})\1+$/.test(w)) {
      // Repeated 2-letter sound like "HAHAHA", "HEHEHE", "KUKUKU"
      moanOrBreathCount++;
    }
  }

  // Hard drawn action SFX (FWOP, SQUELCH, WHOOSH, BAM, etc.) are NEVER dialogues unless mixed with real sentences
  if (hardActionSfxCount > 0 && realDialogueWordCount === 0) {
    return false;
  }
  if (alphaWords.length >= 2 && hardActionSfxCount >= Math.ceil(alphaWords.length * 0.5) && realDialogueWordCount === 0) {
    return false;
  }

  // Reject pure garbled floating SFX like "SOUEL CH. COUELCH 5wu" / "CAUFLCH SouELer" / "WHO0C.. OOSu OH"
  if (!para.isInsideBubble && realDialogueWordCount === 0) {
    const looksLikeSfxText = /FW[O0P]|SQUEL|COUEL|SOUEL|CAUFL|WHO0|OOSu|GUS|HUFE/i.test(fullText);
    if (looksLikeSfxText) return false;
  }

  // Outside a speech bubble, reject moan/breath/action vocalizations with no real dialogue words
  if (!para.isInsideBubble) {
    if (moanOrBreathCount === alphaWords.length && realDialogueWordCount === 0) {
      return false;
    }
    if (alphaWords.length <= 2 && realDialogueWordCount === 0) {
      if (moanOrBreathCount >= 1) return false;
      const joined = alphaWords.join('');
      if (/([AEIOU])\1{2,}|([MNGH])\2{1,}/i.test(joined)) return false;
      if (!/[AEIOUY]/i.test(joined)) return false;
    }
  }

  // 3. Distinguish Inside-Bubble vs Outside-Bubble (Floating narration / caption boxes)
  const touchesTopOrBotEdge =
    para.lines.some((l) => l.y0 <= 12 || (pageH > 0 && l.y1 >= pageH - 12));

  if (para.isInsideBubble) {
    // Inside a verified speech bubble: KEEP voiced interjections & breaths ("Ah", "HMPH", "HAAA", "HNN", "NNGH", "OH...", "UGH", "SOB")!
    // Reject only pure single-char non-speech noise (e.g. stray punctuation artifact) or hard SFX (already dropped above).
    if (totalEnglishLetters >= 2 && avgRecConf >= 0.20) {
      return true;
    }
    if (
      totalEnglishLetters === 1 &&
      (realDialogueWordCount >= 1 || /[AIO]/i.test(alphaWords[0] || '') || /[?!.]/.test(fullText) || touchesTopOrBotEdge) &&
      avgRecConf >= 0.42
    ) {
      return true;
    }
    if (touchesTopOrBotEdge && totalEnglishLetters >= 1 && avgRecConf >= 0.20) {
      return true;
    }
    return false;
  } else {
    // OUTSIDE a bubble (floating narration text, caption panels, thought monologues on art/screentones):
    const commonShortDialogue = /^(WAIT|STOP|NO|YES|HUH|WHAT|HEY|HI|BYE|OK|OKAY|SURE|FINE|COME|RUN|LOOK|HELP|HOLD|PLEASE|REALLY|WHY|HOW|WHO|WHERE|WHEN|TRUE|FALSE|SORRY|THANKS|SHIT|DAMN|FUCK|WOW|WHOA|YEAH|YEP|NOPE|RIGHT|LEFT|HERE|THERE|NOW|LATER|NEVER|ALWAYS|MAYBE|MORE|LESS|MINE|YOURS|GOOD|BAD|NICE|COOL|OH|AH|UH|UM|HM|HMM)[!?.…,"']*$/i;
    const isShortRealWord =
      alphaWords.length === 1 &&
      commonShortDialogue.test(fullText.trim()) &&
      avgRecConf >= 0.48;

    if (alphaWords.length === 1 && !/[.!?,"']/.test(fullText) && !isShortRealWord) {
      if (realDialogueWordCount === 0 || totalEnglishLetters <= 3) {
        return false;
      }
    }

    const avgColorRatio =
      para.lines.reduce((s, l) => s + l.colorRatio, 0) / Math.max(1, para.lines.length);
    const avgBgUniformity =
      para.lines.reduce((s, l) => s + l.bgUniformity, 0) / Math.max(1, para.lines.length);

    if (alphaWords.length === 1 && realDialogueWordCount === 0 && !isShortRealWord) {
      return false;
    }

    // Require either a real English dialogue word OR very confident clean multi-word phrase (blocks "SOUEL CH. COUELCH 5wu"!)
    const looksLikeRealSentence =
      isShortRealWord ||
      (realDialogueWordCount >= 1 && avgRecConf >= 0.25) ||
      (alphaWords.length >= 3 && totalEnglishLetters >= 10 && avgRecConf >= 0.62);

    if (looksLikeRealSentence) {
      return true;
    }

    // Fallback for clean narration boxes with high OCR confidence and low color noise
    if (avgColorRatio <= 0.45 && avgBgUniformity >= 0.28 && avgRecConf >= 0.48 && totalEnglishLetters >= 4 && realDialogueWordCount >= 1) {
      para.isNarration = true;
      return true;
    }

    return false;
  }
}

let cachedBatchRecSupported: boolean | null = null;

/**
 * Decodes CTC sequence for a single item in output tensor `[batch, timeSteps, vocabSize]`.
 */
function decodeCtcSlice(
  data: Float32Array,
  batchIdx: number,
  timeSteps: number,
  vocabSize: number,
  dict: string[]
): { text: string; confidence: number } {
  const batchOffset = batchIdx * timeSteps * vocabSize;
  const chars: string[] = [];
  const probs: number[] = [];
  let prevIdx = 0;

  for (let t = 0; t < timeSteps; t++) {
    const offset = batchOffset + t * vocabSize;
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

  return {
    text: chars.join(''),
    confidence: probs.reduce((a, b) => a + b, 0) / probs.length,
  };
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

  // PP-OCRv4 recognition input height is fixed at 48px; 480px width is sharp for comic lines & ~2x faster
  const targetH = 48;
  const targetW = Math.max(32, Math.min(480, Math.round((sw / sh) * targetH)));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = targetW;
  cropCanvas.height = targetH;
  const ctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { text: '', confidence: 0 };

  ctx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, targetW, targetH);
  const imgData = ctx.getImageData(0, 0, targetW, targetH).data;
  const area = targetW * targetH;
  const floatData = new Float32Array(3 * area);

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

  const data = outTensor.data as Float32Array;
  const timeSteps = outTensor.dims[1];
  const vocabSize = outTensor.dims[2];
  return decodeCtcSlice(data, 0, timeSteps, vocabSize, dict);
}

/**
 * Width-sorted mini-batch PP-OCRv4 recognition with reusable canvas, tight 480px width cap,
 * and smart representative-line sampling for very wordy 4+ line bubbles.
 */
async function recognizeLinesBatchWithPpOcr(
  recSession: ort.InferenceSession,
  dict: string[],
  fullCanvas: HTMLCanvasElement,
  lines: TextLineBox[],
  onProgress?: (done: number, total: number) => void,
  shouldCancel?: () => boolean,
  options?: { preserveAllLines?: boolean; maxRecW?: number }
): Promise<void> {
  if (lines.length === 0 || shouldCancel?.()) return;

  const preserveAllLines = Boolean(options?.preserveAllLines);
  const linesByBubbleGroup = new Map<string, TextLineBox[]>();
  const deferredFollowerLines = new Map<string, TextLineBox[]>();
  const linesToRecognize: TextLineBox[] = [];

  if (preserveAllLines) {
    // Manual-marker OCR: recognize EVERY line in exact reading order (never drop lines 7+!)
    linesToRecognize.push(...lines);
  } else {
    // Group very long bubbles (>6 lines) so we keep accurate OCR text for up to 6 lines per bubble
    // while keeping all tight `lineBoxes` intact for Auto-Clean & Layout!
    for (const ln of lines) {
      const gKey =
        ln.bubbleOwnerId !== undefined
          ? `b_${ln.bubbleOwnerId}`
          : ln.freeOwnerId !== undefined
          ? `f_${ln.freeOwnerId}`
          : '';
      if (gKey) {
        const list = linesByBubbleGroup.get(gKey) || [];
        list.push(ln);
        linesByBubbleGroup.set(gKey, list);
      } else {
        linesToRecognize.push(ln);
      }
    }

    for (const [gKey, grp] of linesByBubbleGroup.entries()) {
      if (grp.length <= 6) {
        linesToRecognize.push(...grp);
      } else {
        const ranked = [...grp].sort((a, b) => b.w - a.w);
        linesToRecognize.push(...ranked.slice(0, 6));
        deferredFollowerLines.set(gKey, ranked.slice(6));
      }
    }
  }

  const targetH = 48;
  const maxRecW = options?.maxRecW ?? 384;
  const prepared = linesToRecognize.map((line, origIdx) => {
    const padX = Math.max(preserveAllLines ? 6 : 4, Math.round(line.h * (preserveAllLines ? 0.30 : 0.22)));
    const padY = Math.max(preserveAllLines ? 3 : 2, Math.round(line.h * (preserveAllLines ? 0.20 : 0.14)));
    const sx = Math.max(0, Math.floor(line.x0 - padX));
    const sy = Math.max(0, Math.floor(line.y0 - padY));
    const sw = Math.min(fullCanvas.width - sx, Math.ceil(line.w + padX * 2));
    const sh = Math.min(fullCanvas.height - sy, Math.ceil(line.h + padY * 2));
    const targetW = sw >= 6 && sh >= 4 ? Math.max(32, Math.min(maxRecW, Math.round((sw / sh) * targetH))) : 0;
    return { line, origIdx, sx, sy, sw, sh, targetW };
  });

  if (cachedBatchRecSupported === false || prepared.length <= 2) {
    for (let i = 0; i < linesToRecognize.length; i++) {
      if (shouldCancel?.()) return;
      const res = await recognizeLineWithPpOcr(recSession, dict, fullCanvas, linesToRecognize[i]);
      linesToRecognize[i].recognizedText = res.text;
      linesToRecognize[i].recConfidence = res.confidence;
      onProgress?.(i + 1, linesToRecognize.length);
    }
  } else {
    const validItems = prepared.filter((p) => p.targetW > 0).sort((a, b) => a.targetW - b.targetW);
    const batchSize = 8;
    const inputName = recSession.inputNames[0];
    const outputName = recSession.outputNames[0];
    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = maxRecW;
    cropCanvas.height = targetH;
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
    // Reusable tensor buffer to minimize GC allocations on mobile
    let reusableBatchBuf = new Float32Array(batchSize * 3 * maxRecW * targetH);

    let doneCount = prepared.length - validItems.length;
    if (doneCount > 0) onProgress?.(doneCount, linesToRecognize.length);

    for (let start = 0; start < validItems.length; start += batchSize) {
      if (shouldCancel?.()) return;
      const chunk = validItems.slice(start, start + batchSize);
      const maxW = Math.max(...chunk.map((c) => c.targetW));
      const area = maxW * targetH;
      const neededLen = chunk.length * 3 * area;
      if (reusableBatchBuf.length < neededLen) {
        reusableBatchBuf = new Float32Array(neededLen);
      }
      const batchFloat = reusableBatchBuf.subarray(0, neededLen);
      batchFloat.fill(1.0);

      try {
        for (let bIdx = 0; bIdx < chunk.length; bIdx++) {
          const item = chunk[bIdx];
          if (!cropCtx) continue;

          cropCtx.drawImage(fullCanvas, item.sx, item.sy, item.sw, item.sh, 0, 0, item.targetW, targetH);
          const imgData = cropCtx.getImageData(0, 0, item.targetW, targetH).data;
          const bOff = bIdx * 3 * area;

          for (let y = 0; y < targetH; y++) {
            const rowSrc = y * item.targetW * 4;
            const rowDst = y * maxW;
            for (let x = 0; x < item.targetW; x++) {
              const si = rowSrc + x * 4;
              let r = imgData[si];
              let g = imgData[si + 1];
              let b = imgData[si + 2];
              if (item.line.isDarkBg) {
                r = 255 - r;
                g = 255 - g;
                b = 255 - b;
              }
              const dst = bOff + rowDst + x;
              batchFloat[dst] = b / 255.0;
              batchFloat[area + dst] = g / 255.0;
              batchFloat[2 * area + dst] = r / 255.0;
            }
          }
        }

        const inputTensor = new ort.Tensor('float32', batchFloat, [chunk.length, 3, targetH, maxW]);
        const outputs = await recSession.run({ [inputName]: inputTensor });
        if (shouldCancel?.()) return;
        const outTensor = outputs[outputName];
        if (!outTensor || !outTensor.data) {
          throw new Error('Empty batch recognition output');
        }

        cachedBatchRecSupported = true;
        const data = outTensor.data as Float32Array;
        const timeSteps = outTensor.dims[1];
        const vocabSize = outTensor.dims[2];

        for (let bIdx = 0; bIdx < chunk.length; bIdx++) {
          const res = decodeCtcSlice(data, bIdx, timeSteps, vocabSize, dict);
          chunk[bIdx].line.recognizedText = res.text;
          chunk[bIdx].line.recConfidence = res.confidence;
        }
        doneCount += chunk.length;
        onProgress?.(doneCount, linesToRecognize.length);
      } catch (batchErr) {
        console.warn('Batch PP-OCRv4 inference unsupported, falling back to sequential line rec:', batchErr);
        cachedBatchRecSupported = false;
        for (let idx = start; idx < validItems.length; idx++) {
          if (shouldCancel?.()) return;
          const res = await recognizeLineWithPpOcr(recSession, dict, fullCanvas, validItems[idx].line);
          validItems[idx].line.recognizedText = res.text;
          validItems[idx].line.recConfidence = res.confidence;
          doneCount++;
          onProgress?.(doneCount, linesToRecognize.length);
        }
        break;
      }
    }
  }

  // Propagate representative confidence to any skipped 4th+ follower lines inside the same bubble
  for (const [gKey, followers] of deferredFollowerLines.entries()) {
    const grp = linesByBubbleGroup.get(gKey) || [];
    const recognizedSiblings = grp.filter((l) => l.recognizedText.trim().length > 0 && l.recConfidence > 0);
    if (recognizedSiblings.length > 0) {
      const avgConf =
        recognizedSiblings.reduce((s, l) => s + l.recConfidence, 0) / recognizedSiblings.length;
      for (const fl of followers) {
        fl.recConfidence = avgConf;
      }
    }
  }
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
  const maxRayX = Math.round(w * 0.44);
  const maxRayY = Math.round(h * 0.32);

  // Sample median outer background brightness around the box perimeter (supports pastel/tinted/gray bubbles)
  const bgSamples: number[] = [];
  const sampleRingY0 = Math.max(0, Math.round(y0 - 4));
  const sampleRingY1 = Math.min(h - 1, Math.round(y1 + 4));
  const sampleRingX0 = Math.max(0, Math.round(x0 - 5));
  const sampleRingX1 = Math.min(w - 1, Math.round(x1 + 5));
  for (let x = sampleRingX0; x <= sampleRingX1; x += 4) {
    bgSamples.push(lum[sampleRingY0 * w + x], lum[sampleRingY1 * w + x]);
  }
  for (let y = sampleRingY0; y <= sampleRingY1; y += 4) {
    bgSamples.push(lum[y * w + sampleRingX0], lum[y * w + sampleRingX1]);
  }
  bgSamples.sort((a, b) => a - b);
  const refBgLum =
    bgSamples.length > 0
      ? bgSamples[isDarkBg ? Math.floor(bgSamples.length * 0.35) : Math.floor(bgSamples.length * 0.72)]
      : (isDarkBg ? 25 : 240);

  const castRayForBubbleBorder = (sx: number, sy: number, dx: number, dy: number, maxDist: number): boolean => {
    let cleanBgSteps = 0;
    for (let d = 1; d < maxDist; d += 2) {
      const px = sx + dx * d;
      const py = sy + dy * d;
      if (px <= 1 || px >= w - 2) return false;
      if (py <= 1 || py >= h - 2) {
        // Half-cut bubble touching top/bottom page seam: if walking on clean bubble paper, treat cut seam as neutral-compatible!
        return cleanBgSteps >= 2;
      }
      const idx = py * w + px;
      const l = lum[idx];
      const s = sat[idx];

      // Relative to sampled bubble paper (handles white, gray, cream, pastel tinted & dark bubbles)
      const isBg = !isDarkBg
        ? (l >= Math.max(135, refBgLum - 42) && s <= 85)
        : (l <= Math.min(105, refBgLum + 42) && s <= 85);
      const isBorder = !isDarkBg ? (l <= Math.min(145, refBgLum - 45)) : (l >= Math.max(130, refBgLum + 45));

      if (isBg) {
        cleanBgSteps++;
      } else if (isBorder && cleanBgSteps >= 2) {
        return true;
      } else if (!isBg && cleanBgSteps >= 4) {
        // Reached sustained exterior color change (e.g. colored background outside borderless bubble)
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
  fullH: number,
  options?: { relaxed?: boolean; tileLeftOffset?: number }
): TextLineBox[] {
  const relaxed = Boolean(options?.relaxed);
  const tileLeftOffset = options?.tileLeftOffset ?? 0;
  const numPixels = netW * netH;
  const visited = new Uint8Array(numPixels);
  const queue = new Int32Array(numPixels);
  const thresh = relaxed ? 0.16 : 0.28;
  const minBoxThresh = relaxed ? 0.25 : 0.42;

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
      if (pixelCount < 6) continue;

      const meanScore = sumScore / pixelCount;
      if (meanScore < minBoxThresh) continue;

      const coreW = maxX - minX + 1;
      const coreH = maxY - minY + 1;
      if (coreW < 2 || coreH < 2) continue;

      const unclipRatio = 1.6;
      const perimeter = 2 * (coreW + coreH);
      const expandDist = (pixelCount * unclipRatio) / Math.max(1, perimeter);

      const ux0 = Math.max(0, (minX - expandDist) * scaleX + tileLeftOffset);
      const uy0 = Math.max(0, (minY - expandDist) * scaleY + tileTopOffset);
      const ux1 = Math.min(fullW - 1, (maxX + expandDist) * scaleX + tileLeftOffset);
      const uy1 = Math.min(fullH - 1, (maxY + expandDist) * scaleY + tileTopOffset);

      const bw = ux1 - ux0;
      const bh = uy1 - uy0;

      if (bw < (relaxed ? 4 : 6) || bh < (relaxed ? 4 : 5)) continue;
      if (bh > fullW * (relaxed ? 0.24 : 0.16)) continue; // Reject oversized drawn SFX
      if (bh > bw * (relaxed ? 3.2 : 2.4)) continue; // Reject vertical SFX / strokes

      const bgInfo = analyzeLineBackground(lum, sat, fullW, fullH, ux0, uy0, ux1, uy1);
      if (!relaxed && !bgInfo.valid) continue;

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
  // Sample generous halo around the text line so thick letters don't skew background detection
  const pad = 6;
  const sx0 = Math.max(0, Math.floor(x0 - pad));
  const sy0 = Math.max(0, Math.floor(y0 - pad));
  const sx1 = Math.min(w - 1, Math.ceil(x1 + pad));
  const sy1 = Math.min(h - 1, Math.ceil(y1 + pad));

  let lightPixels = 0;
  let darkPixels = 0;
  let pastelOrGrayBgPixels = 0;
  let colorfulPixels = 0;
  let highContrastPixels = 0;
  let total = 0;

  for (let y = sy0; y <= sy1; y += 2) {
    for (let x = sx0; x <= sx1; x += 2) {
      const idx = y * w + x;
      const l = lum[idx];
      const s = sat[idx];
      total++;

      if (s > 68) colorfulPixels++;
      if (l >= 185 && s <= 58) lightPixels++;
      else if (l <= 72 && s <= 58) darkPixels++;
      else if (s <= 68 && l >= 95 && l <= 185) pastelOrGrayBgPixels++;

      if (l < 75 || l > 205) highContrastPixels++;
    }
  }

  if (total === 0) return { valid: false, isDarkBg: false, bgUniformity: 0, colorRatio: 1 };

  const lightRatio = lightPixels / total;
  const darkRatio = darkPixels / total;
  const midRatio = pastelOrGrayBgPixels / total;
  const colorRatio = colorfulPixels / total;
  const contrastRatio = highContrastPixels / total;

  const isDarkBg = darkRatio > lightRatio && darkRatio >= 0.30;
  const bgUniformity = Math.max(isDarkBg ? darkRatio : lightRatio, (lightRatio + midRatio) * 0.88);

  // Allow pastel/colored/floating narration boxes or high-contrast white/black outlined text on art;
  // only reject noisy low-contrast multicolored art textures with no clear text contrast.
  if (colorRatio > 0.62 && contrastRatio < 0.25 && bgUniformity < 0.20) {
    return { valid: false, isDarkBg: false, bgUniformity: 0, colorRatio };
  }

  if (bgUniformity < 0.16 && contrastRatio < 0.22) {
    return { valid: false, isDarkBg: false, bgUniformity, colorRatio };
  }

  return { valid: true, isDarkBg, bgUniformity, colorRatio };
}

function estimateLocalPaperLum(
  lum: Uint8Array,
  w: number,
  h: number,
  box: { x0: number; y0: number; x1: number; y1: number },
  isDarkBg: boolean
): number {
  const samples: number[] = [];
  const sy0 = Math.max(0, Math.round(box.y0 - 4));
  const sy1 = Math.min(h - 1, Math.round(box.y1 + 4));
  const sx0 = Math.max(0, Math.round(box.x0 - 4));
  const sx1 = Math.min(w - 1, Math.round(box.x1 + 4));

  for (let x = sx0; x <= sx1; x += 3) {
    samples.push(lum[sy0 * w + x], lum[sy1 * w + x]);
  }
  for (let y = sy0; y <= sy1; y += 3) {
    samples.push(lum[y * w + sx0], lum[y * w + sx1]);
  }
  if (samples.length === 0) return isDarkBg ? 25 : 242;
  samples.sort((a, b) => a - b);
  return samples[isDarkBg ? Math.floor(samples.length * 0.25) : Math.floor(samples.length * 0.78)];
}

/**
 * Measures full interior bubble horizontal span at row `ry` skipping internal letters inside [textMinX, textMaxX]
 * so two connected bubbles never fail the pinch-waist check just because black glyphs sat on centerX!
 */
function measureBubbleRowSpanSkippingText(
  lum: Uint8Array,
  w: number,
  h: number,
  ry: number,
  sx: number,
  textMinX: number,
  textMaxX: number,
  paperLum: number,
  isDarkBg: boolean
): { left: number; right: number; width: number } {
  const y = Math.max(0, Math.min(h - 1, Math.round(ry)));
  const startX = Math.max(0, Math.min(w - 1, Math.round(sx)));
  const maxSearch = Math.round(w * 0.48);

  const isPaper = (l: number) =>
    !isDarkBg ? l >= Math.max(145, paperLum - 42) : l <= Math.min(105, paperLum + 42);

  const traceDir = (dir: -1 | 1): number => {
    let lastValidX = startX;
    let d = 1;
    while (d < maxSearch) {
      const px = startX + dir * d;
      if (px < 0 || px >= w) break;
      const l = lum[y * w + px];
      if (isPaper(l)) {
        lastValidX = px;
        d++;
        continue;
      }

      // If still near/inside the text bounding box (or crossing thin internal character ink),
      // look ahead up to 16px to see if clean bubble paper resumes on the other side of the letter!
      const inTextZone = px >= textMinX - 8 && px <= textMaxX + 8;
      const maxSkip = inTextZone ? 16 : 6;
      let resumedAt = -1;
      let paperRun = 0;
      for (let s = 1; s <= maxSkip; s++) {
        const tx = px + dir * s;
        if (tx < 0 || tx >= w) break;
        if (isPaper(lum[y * w + tx])) {
          if (resumedAt === -1) resumedAt = d + s;
          paperRun++;
          if (paperRun >= 2) break;
        } else {
          resumedAt = -1;
          paperRun = 0;
        }
      }

      if (resumedAt !== -1 && paperRun >= 2) {
        lastValidX = startX + dir * (resumedAt + 1);
        d = resumedAt + 2;
      } else {
        break; // Hit the true outer bubble wall!
      }
    }
    return lastValidX;
  };

  const left = traceDir(-1);
  const right = traceDir(1);
  return { left, right, width: Math.max(0, right - left) };
}

/**
 * Checks whether TWO horizontally adjacent segments sit in SEPARATE connected bubbles
 * (separated by a vertical dividing line or an inward vertical pinch / waist).
 */
function hasHorizontalBubbleWallOrPinch(
  lum: Uint8Array,
  w: number,
  h: number,
  segA: TextLineBox,
  segB: TextLineBox,
  isDarkBg: boolean
): boolean {
  const leftSeg = segA.cx <= segB.cx ? segA : segB;
  const rightSeg = segA.cx <= segB.cx ? segB : segA;

  const startX = Math.round(leftSeg.x1) + 1;
  const endX = Math.round(rightSeg.x0) - 1;
  if (endX <= startX) return false;

  const paperLum = Math.round(
    (estimateLocalPaperLum(lum, w, h, leftSeg, isDarkBg) +
      estimateLocalPaperLum(lum, w, h, rightSeg, isDarkBg)) /
      2
  );

  const yTop = Math.max(0, Math.round(Math.min(leftSeg.y0, rightSeg.y0)));
  const yBot = Math.min(h - 1, Math.round(Math.max(leftSeg.y1, rightSeg.y1)));
  const spanH = Math.max(6, yBot - yTop);
  const numRays = 7;
  let raysHitWall = 0;

  for (let r = 0; r < numRays; r++) {
    const ry = Math.round(yTop + (spanH * r) / Math.max(1, numRays - 1));
    let hit = false;
    for (let x = startX; x <= endX; x++) {
      const l = lum[ry * w + x];
      if (!isDarkBg && l < paperLum - 38) {
        hit = true;
        break;
      }
      if (isDarkBg && l > paperLum + 38) {
        hit = true;
        break;
      }
    }
    if (hit) raysHitWall++;
  }

  if (raysHitWall >= 5) {
    return true;
  }

  // Also check vertical height profile across the gap between leftSeg and rightSeg to detect vertical pinch waist
  const isPaper = (l: number) =>
    !isDarkBg ? l >= Math.max(145, paperLum - 42) : l <= Math.min(105, paperLum + 42);

  const measureColH = (rx: number, sy: number, textY0: number, textY1: number): number => {
    const x = Math.max(0, Math.min(w - 1, rx));
    const midY = Math.max(0, Math.min(h - 1, sy));
    const maxSearch = Math.round(h * 0.25);

    const traceV = (dir: -1 | 1) => {
      let lastY = midY;
      let d = 1;
      while (d < maxSearch) {
        const py = midY + dir * d;
        if (py < 0 || py >= h) break;
        if (isPaper(lum[py * w + x])) {
          lastY = py;
          d++;
          continue;
        }
        const inText = py >= textY0 - 6 && py <= textY1 + 6;
        const maxSkip = inText ? 14 : 5;
        let resumed = -1;
        let run = 0;
        for (let s = 1; s <= maxSkip; s++) {
          const ty = py + dir * s;
          if (ty < 0 || ty >= h) break;
          if (isPaper(lum[ty * w + x])) {
            if (resumed === -1) resumed = d + s;
            run++;
            if (run >= 2) break;
          } else {
            resumed = -1;
            run = 0;
          }
        }
        if (resumed !== -1 && run >= 2) {
          lastY = midY + dir * (resumed + 1);
          d = resumed + 2;
        } else {
          break;
        }
      }
      return lastY;
    };

    return Math.max(0, traceV(1) - traceV(-1));
  };

  const leftH = measureColH(Math.round(leftSeg.cx), Math.round(leftSeg.cy), leftSeg.y0, leftSeg.y1);
  const rightH = measureColH(Math.round(rightSeg.cx), Math.round(rightSeg.cy), rightSeg.y0, rightSeg.y1);
  const minLobeH = Math.min(leftH, rightH);
  if (minLobeH > 24) {
    let minGapH = Infinity;
    for (let x = startX; x <= endX; x += 2) {
      const ch = measureColH(x, Math.round((leftSeg.cy + rightSeg.cy) / 2), yTop, yBot);
      if (ch < minGapH) minGapH = ch;
    }
    if (minGapH < minLobeH * 0.78) {
      return true;
    }
  }

  return false;
}

function hasBubbleBorderOrPinchBetweenLines(
  lum: Uint8Array,
  w: number,
  h: number,
  topLine: TextLineBox,
  botLine: TextLineBox,
  isDarkBg: boolean
): boolean {
  const paperLum = Math.round(
    (estimateLocalPaperLum(lum, w, h, topLine, isDarkBg) +
      estimateLocalPaperLum(lum, w, h, botLine, isDarkBg)) /
      2
  );

  const startY = Math.round(topLine.y1) + 1;
  const endY = Math.round(botLine.y0) - 1;

  // 1. Check for horizontal/curved dividing stroke between top and bottom boxes
  if (endY > startY) {
    const spanW = Math.max(16, Math.min(topLine.w, botLine.w));
    const midX = (topLine.cx + botLine.cx) / 2;
    const xStart = Math.max(0, Math.round(midX - spanW * 0.35));
    const xEnd = Math.min(w - 1, Math.round(midX + spanW * 0.35));
    const numRays = 7;
    let raysHitBorder = 0;

    for (let r = 0; r < numRays; r++) {
      const rx = Math.round(xStart + ((xEnd - xStart) * r) / Math.max(1, numRays - 1));
      let hit = false;
      for (let y = startY; y <= endY; y++) {
        if (y < 0 || y >= h) continue;
        const l = lum[y * w + rx];
        if (!isDarkBg && l < paperLum - 38) {
          hit = true;
          break;
        }
        if (isDarkBg && l > paperLum + 38) {
          hit = true;
          break;
        }
      }
      if (hit) raysHitBorder++;
    }

    if (raysHitBorder >= 5) {
      return true;
    }
  }

  // 2. Measure true outer bubble widths across top lobe, bottom lobe, and every row in between (skipping letters!)
  const topSpanA = measureBubbleRowSpanSkippingText(
    lum,
    w,
    h,
    topLine.cy,
    topLine.cx,
    topLine.x0,
    topLine.x1,
    paperLum,
    isDarkBg
  );
  const botSpanA = measureBubbleRowSpanSkippingText(
    lum,
    w,
    h,
    botLine.cy,
    botLine.cx,
    botLine.x0,
    botLine.x1,
    paperLum,
    isDarkBg
  );

  const minLobe = Math.min(topSpanA.width, botSpanA.width);
  if (minLobe > 32) {
    const scanY0 = Math.max(0, Math.round(topLine.cy));
    const scanY1 = Math.min(h - 1, Math.round(botLine.cy));
    let minMidW = Infinity;

    for (let sy = scanY0; sy <= scanY1; sy += 2) {
      const t = (sy - scanY0) / Math.max(1, scanY1 - scanY0);
      const sx = topLine.cx + (botLine.cx - topLine.cx) * t;
      const tMinX = Math.min(topLine.x0, botLine.x0);
      const tMaxX = Math.max(topLine.x1, botLine.x1);
      const midSpan = measureBubbleRowSpanSkippingText(
        lum,
        w,
        h,
        sy,
        sx,
        tMinX,
        tMaxX,
        paperLum,
        isDarkBg
      );
      if (midSpan.width < minMidW) minMidW = midSpan.width;
    }

    // Figure-8 / snowman connected bubbles narrow cleanly below 80% of the narrower lobe's width
    if (minMidW < minLobe * 0.80) {
      return true;
    }
  }

  // 3. Staggered diagonally-connected bubbles: centers significantly offset horizontally across vertical gap
  const xLeft = Math.min(topLine.x0, botLine.x0);
  const xRight = Math.max(topLine.x1, botLine.x1);
  const centerDx = Math.abs(topLine.cx - botLine.cx);
  if (centerDx > Math.min(topLine.w, botLine.w) * 0.65 && (xRight - xLeft) > Math.max(topLine.w, botLine.w) * 1.28) {
    return true;
  }

  // Also check if there is a vertical/diagonal separating stroke between diagonally shifted bubbles
  if (centerDx > Math.min(topLine.w, botLine.w) * 0.45 && endY >= startY - 2) {
    if (hasHorizontalBubbleWallOrPinch(lum, w, h, topLine, botLine, isDarkBg)) {
      return true;
    }
  }

  return false;
}

/**
 * Deduplicates and merges horizontal segments into clean lines before running Recognition
 * while NEVER merging segments separated by a bubble dividing wall or vertical pinch!
 */
function consolidateHorizontalLines(
  rawLines: TextLineBox[],
  lum: Uint8Array,
  w: number,
  h: number
): TextLineBox[] {
  if (rawLines.length === 0) return [];

  const sorted = [...rawLines].sort((a, b) => a.y0 - b.y0);
  const uniqueLines: TextLineBox[] = [];

  for (const ln of sorted) {
    const existing = uniqueLines.find((u) => {
      if (
        ln.bubbleOwnerId !== undefined &&
        u.bubbleOwnerId !== undefined &&
        ln.bubbleOwnerId !== u.bubbleOwnerId
      ) {
        return false;
      }
      const overlapX = Math.max(0, Math.min(ln.x1, u.x1) - Math.max(ln.x0, u.x0));
      const overlapY = Math.max(0, Math.min(ln.y1, u.y1) - Math.max(ln.y0, u.y0));
      const minArea = Math.min(ln.w * ln.h, u.w * u.h);
      const overlapRatio = (overlapX * overlapY) / Math.max(1, minArea);
      if (
        ln.freeOwnerId !== undefined &&
        u.freeOwnerId !== undefined &&
        ln.freeOwnerId !== u.freeOwnerId &&
        overlapRatio < 0.72
      ) {
        return false;
      }
      return (
        overlapRatio > 0.4 ||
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
      if (existing.bubbleOwnerId === undefined) existing.bubbleOwnerId = ln.bubbleOwnerId;
      if (existing.freeOwnerId === undefined) existing.freeOwnerId = ln.freeOwnerId;
    } else {
      uniqueLines.push({ ...ln });
    }
  }

  const horizontalLines: TextLineBox[] = [];
  // Process left-to-right within rows so chain merging catches wide word gaps without crossing bubble walls
  uniqueLines.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  for (const seg of uniqueLines) {
    const sameRow = horizontalLines.find((row) => {
      if (row.isDarkBg !== seg.isDarkBg) return false;

      // Strict Comic Bubble ONNX guard: never merge lines belonging to 2 different speech bubbles!
      if (
        row.bubbleOwnerId !== undefined &&
        seg.bubbleOwnerId !== undefined &&
        row.bubbleOwnerId !== seg.bubbleOwnerId
      ) {
        return false;
      }
      if ((row.bubbleOwnerId !== undefined) !== (seg.bubbleOwnerId !== undefined)) {
        return false;
      }
      if (
        row.freeOwnerId !== undefined &&
        seg.freeOwnerId !== undefined &&
        row.freeOwnerId !== seg.freeOwnerId
      ) {
        return false;
      }

      const sameFreeGroup =
        row.freeOwnerId !== undefined &&
        seg.freeOwnerId !== undefined &&
        row.freeOwnerId === seg.freeOwnerId;
      const sameBubbleGroup =
        row.bubbleOwnerId !== undefined &&
        seg.bubbleOwnerId !== undefined &&
        row.bubbleOwnerId === seg.bubbleOwnerId;

      const vOverlap = Math.max(0, Math.min(row.y1, seg.y1) - Math.max(row.y0, seg.y0));
      const minH = Math.min(row.h, seg.h);
      const refH = (row.h + seg.h) / 2;
      const hGap = Math.max(0, Math.max(row.x0 - seg.x1, seg.x0 - row.x1));
      const verticallyAligned =
        vOverlap / Math.max(1, minH) >= 0.42 || Math.abs(row.cy - seg.cy) <= refH * 0.42;
      const maxGapAllowed = sameFreeGroup || sameBubbleGroup ? refH * 4.5 : refH * 2.45;
      if (!verticallyAligned || hGap > maxGapAllowed) return false;

      // CRITICAL: Never merge two horizontally adjacent segments separated by a bubble border or pinch!
      if (!sameBubbleGroup && hGap > 2 && hasHorizontalBubbleWallOrPinch(lum, w, h, row, seg, row.isDarkBg)) {
        return false;
      }
      return true;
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
      if (sameRow.bubbleOwnerId === undefined) sameRow.bubbleOwnerId = seg.bubbleOwnerId;
      if (sameRow.freeOwnerId === undefined) sameRow.freeOwnerId = seg.freeOwnerId;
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

  const getParaBubbleOwner = (p: DialogueParagraph): number | undefined =>
    p.lines.find((l) => l.bubbleOwnerId !== undefined)?.bubbleOwnerId;
  const getParaFreeOwner = (p: DialogueParagraph): number | undefined =>
    p.lines.find((l) => l.freeOwnerId !== undefined)?.freeOwnerId;

  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < paragraphs.length; i++) {
      for (let j = i + 1; j < paragraphs.length; j++) {
        const pa = paragraphs[i];
        const pb = paragraphs[j];
        const ownerA = getParaBubbleOwner(pa);
        const ownerB = getParaBubbleOwner(pb);
        if (ownerA !== undefined && ownerB !== undefined && ownerA !== ownerB) continue;

        const freeA = getParaFreeOwner(pa);
        const freeB = getParaFreeOwner(pb);
        const sameComicBubble = ownerA !== undefined && ownerA === ownerB;
        const sameComicFree = freeA !== undefined && freeA === freeB;
        // Allow merging floating art lines even when isDarkBg heuristic disagreed (e.g. P09 "What if you" / "get pregnant?")
        const bothFloatingArt = ownerA === undefined && ownerB === undefined && !pa.isInsideBubble && !pb.isInsideBubble;
        if (!sameComicBubble && !sameComicFree && !bothFloatingArt && pa.isDarkBg !== pb.isDarkBg) continue;
        if (!sameComicBubble && !sameComicFree && ownerA !== undefined !== (ownerB !== undefined)) continue;
        if (freeA !== undefined && freeB !== undefined && freeA !== freeB) {
          // If tightly stacked in exact same horizontal column on artwork, still treat as same floating dialogue
          const sameColGap = Math.max(pa.y0, pb.y0) - Math.min(pa.y1, pb.y1);
          const colCenterDx = Math.abs(pa.centerX - pb.centerX);
          const refLH = (pa.avgLineH + pb.avgLineH) / 2;
          if (!(bothFloatingArt && sameColGap <= refLH * 1.15 && colCenterDx <= Math.min(pa.w, pb.w) * 0.40)) {
            continue;
          }
        }

        const topP = pa.y0 <= pb.y0 ? pa : pb;
        const botP = pa.y0 <= pb.y0 ? pb : pa;

        const botLineOfTop = topP.lines[topP.lines.length - 1];
        const topLineOfBot = botP.lines[0];

        const refH = (botLineOfTop.h + topLineOfBot.h) / 2;
        const hRatio =
          Math.max(botLineOfTop.h, topLineOfBot.h) /
          Math.max(1, Math.min(botLineOfTop.h, topLineOfBot.h));
        if (hRatio > (sameComicBubble || sameComicFree ? 3.2 : 2.0)) continue;

        const vGap = topLineOfBot.y0 - botLineOfTop.y1;
        const maxVGap = sameComicBubble || sameComicFree ? refH * 2.6 : refH * 1.45;
        const minVGap = sameComicBubble || sameComicFree ? -refH * 0.95 : -refH * 0.6;
        if (vGap < minVGap || vGap > maxVGap) continue;

        const overlapX = Math.max(0, Math.min(topP.x1, botP.x1) - Math.max(topP.x0, botP.x0));
        const minW = Math.max(1, Math.min(topP.w, botP.w));
        const maxW = Math.max(topP.w, botP.w);
        const centerDiffX = Math.abs(topP.centerX - botP.centerX);

        const isAligned =
          sameComicBubble ||
          sameComicFree ||
          overlapX / minW >= 0.25 ||
          centerDiffX <= Math.min(maxW * 0.45, refH * 3.0);
        if (!isAligned) continue;

        // Outlined floating art text (sameComicFree) has dark glyph strokes between lines — don't mistake them for bubble borders!
        if (!sameComicBubble && !sameComicFree && hasBubbleBorderOrPinchBetweenLines(lum, w, h, botLineOfTop, topLineOfBot, pa.isDarkBg)) {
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
  const rawValidDialogues = paragraphs.filter((p) => isParagraphRealDialogue(p, h));

  // Suppress tiny non-bubble text sitting immediately above/beside a real speech bubble
  // when it has low OCR confidence or looks like a stray tiny label/annotation (prevents marking tiny top text instead of bubble!)
  const validDialogues = rawValidDialogues.filter((p, idx) => {
    const pOwner = getParaBubbleOwner(p);
    if (p.isInsideBubble || pOwner !== undefined) return true;
    const pArea = p.w * p.h;
    const pConf = p.lines.reduce((s, l) => s + l.recConfidence, 0) / Math.max(1, p.lines.length);
    const pWords = p.lines.map((l) => l.recognizedText.trim()).join(' ').trim().split(/\s+/).filter(Boolean);

    const sitsAboveMainBubble = rawValidDialogues.some((other, oIdx) => {
      if (oIdx === idx) return false;
      const oOwner = getParaBubbleOwner(other);
      if (!other.isInsideBubble && oOwner === undefined) return false;
      const oArea = other.w * other.h;
      if (pArea >= oArea * 0.28) return false;
      const vGap = other.y0 - p.y1;
      const hOverlap = Math.max(0, Math.min(p.x1, other.x1) - Math.max(p.x0, other.x0));
      const aligned = hOverlap > p.w * 0.25 || Math.abs(p.centerX - other.centerX) < other.w * 0.52;
      const nearTopEdge = vGap >= -p.h * 0.5 && vGap <= Math.max(28, other.avgLineH * 2.2);
      return aligned && nearTopEdge && p.avgLineH <= other.avgLineH * 0.85;
    });

    if (sitsAboveMainBubble && (pWords.length <= 2 || pConf < 0.72)) {
      return false;
    }
    return true;
  });

  // Final Same-Dialogue Overlap Consolidation (Guarantees ZERO Multiple Marks on 1 Dialogue
  // while strictly preserving 2 connected bubbles!)
  let consolidated = true;
  while (consolidated) {
    consolidated = false;
    for (let i = 0; i < validDialogues.length; i++) {
      for (let j = i + 1; j < validDialogues.length; j++) {
        const a = validDialogues[i];
        const b = validDialogues[j];

        const ownerA = getParaBubbleOwner(a);
        const ownerB = getParaBubbleOwner(b);
        if (ownerA !== undefined && ownerB !== undefined && ownerA !== ownerB) continue;

        const overlapX = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0));
        const overlapY = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
        const minArea = Math.min(a.w * a.h, b.w * b.h);
        const heavyOverlap = (overlapX * overlapY) / Math.max(1, minArea) > 0.35;
        // Only refuse merging mismatched bubbleOwnerId when NOT heavily overlapping duplicates (fixes P02/P11 duplicate boxes!)
        if (!heavyOverlap && (ownerA !== undefined) !== (ownerB !== undefined)) continue;
        const centerDist = Math.hypot(a.centerX - b.centerX, a.centerY - b.centerY);
        const refH = (a.avgLineH + b.avgLineH) / 2;

        const isOverlapping = (overlapX * overlapY) / Math.max(1, minArea) > 0.18;
        const isVeryClose = centerDist < Math.max(38, refH * 2.2);

        if (isOverlapping || isVeryClose) {
          const topP = a.y0 <= b.y0 ? a : b;
          const botP = a.y0 <= b.y0 ? b : a;
          const botLine = topP.lines[topP.lines.length - 1];
          const topLine = botP.lines[0];

          if (
            !isOverlapping &&
            (hasBubbleBorderOrPinchBetweenLines(lum, w, h, botLine, topLine, a.isDarkBg) ||
              hasHorizontalBubbleWallOrPinch(lum, w, h, botLine, topLine, a.isDarkBg))
          ) {
            continue;
          }

          const nx0 = Math.min(a.x0, b.x0);
          const ny0 = Math.min(a.y0, b.y0);
          const nx1 = Math.max(a.x1, b.x1);
          const ny1 = Math.max(a.y1, b.y1);
          const aArea = a.w * a.h;
          const bArea = b.w * b.h;
          const aIsBubble = a.isInsideBubble || ownerA !== undefined;
          const bIsBubble = b.isInsideBubble || ownerB !== undefined;

          // If a tiny non-bubble floating caption overlaps a main bubble, drop the tiny intruder instead of stealing the bubble's center!
          if (aIsBubble && !bIsBubble && bArea < aArea * 0.35 && b.y1 <= a.y0 + a.avgLineH * 1.4) {
            validDialogues.splice(j, 1);
            consolidated = true;
            break;
          }
          if (bIsBubble && !aIsBubble && aArea < bArea * 0.35 && a.y1 <= b.y0 + b.avgLineH * 1.4) {
            validDialogues.splice(i, 1);
            consolidated = true;
            break;
          }

          const combLines = [...a.lines, ...b.lines].sort((x, y) => x.y0 - y.y0);
          const preferA = aIsBubble !== bIsBubble ? aIsBubble : aArea >= bArea;
          const anchor = preferA ? a : b;

          validDialogues[i] = {
            lines: combLines,
            x0: nx0,
            y0: ny0,
            x1: nx1,
            y1: ny1,
            centerX: Math.abs(nx1 - nx0 - anchor.w) > anchor.w * 0.35 ? anchor.centerX : (nx0 + nx1) / 2,
            centerY: Math.abs(ny1 - ny0 - anchor.h) > anchor.h * 0.35 ? anchor.centerY : (ny0 + ny1) / 2,
            w: nx1 - nx0,
            h: ny1 - ny0,
            avgLineH: refH,
            isDarkBg: anchor.isDarkBg,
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
 * Runs Comic-Specific Bubble & Text Detector ONNX (`comic_bubble_det.onnx`, 640x640 RGB)
 * to explicitly detect:
 *  - class 0: speech bubbles (cleanly splits 2 touching/connected bubbles)
 *  - class 1: text inside bubbles
 *  - class 2: floating/borderless comic text on art or paper
 */
async function runComicBubbleDetector(
  bubbleSession: ort.InferenceSession,
  fullCanvas: HTMLCanvasElement,
  targetW: number,
  targetH: number,
  lum: Uint8Array,
  sat: Uint8Array,
  shouldCancel?: () => boolean,
  onSliceProgress?: (done: number, total: number) => void
): Promise<ComicDetection[]> {
  const netSize = 640;
  const maxSliceH = Math.round(targetW * 1.32);
  const overlapH = Math.round(targetW * 0.25);
  const stepH = Math.max(64, maxSliceH - overlapH);

  const slices: Array<{ top: number; height: number }> = [];
  if (targetH <= Math.round(targetW * 1.50)) {
    slices.push({ top: 0, height: targetH });
  } else {
    for (let y = 0; y < targetH; y += stepH) {
      let top = y;
      let h = Math.min(maxSliceH, targetH - top);
      if (h < Math.min(maxSliceH, Math.round(targetW * 0.55)) && targetH > maxSliceH) {
        // Shift final seam slice upward so half-cut bottom bubbles keep natural aspect ratio inside 640x640!
        top = Math.max(0, targetH - maxSliceH);
        h = targetH - top;
      }
      if (h < 20) break;
      const prev = slices[slices.length - 1];
      if (!prev || prev.top !== top || prev.height !== h) {
        slices.push({ top, height: h });
      }
      if (top + h >= targetH) break;
    }
  }

  const resizeCanvas = document.createElement('canvas');
  resizeCanvas.width = netSize;
  resizeCanvas.height = netSize;
  const ctx = resizeCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return [];

  const area = netSize * netSize;
  const floatData = new Float32Array(3 * area);
  const origTargetSizes = new ort.Tensor('int64', BigInt64Array.from([640n, 640n]), [1, 2]);
  const rawDetections: ComicDetection[] = [];

  for (let sIdx = 0; sIdx < slices.length; sIdx++) {
    const slice = slices[sIdx];
    if (shouldCancel?.()) return [];

    // Fast blank/solid Webtoon gutter check: fine grid so small bubbles in white gutters are never skipped!
    let minL = 255, maxL = 0, maxS = 0;
    const stepY = Math.max(8, Math.floor(slice.height / 28));
    const stepX = Math.max(8, Math.floor(targetW / 28));
    for (let y = slice.top; y < slice.top + slice.height; y += stepY) {
      const row = y * targetW;
      for (let x = 0; x < targetW; x += stepX) {
        const l = lum[row + x];
        const s = sat[row + x];
        if (l < minL) minL = l;
        if (l > maxL) maxL = l;
        if (s > maxS) maxS = s;
      }
    }
    if (maxL - minL < 9 && maxS < 14) {
      onSliceProgress?.(sIdx + 1, slices.length);
      continue;
    }

    ctx.clearRect(0, 0, netSize, netSize);
    ctx.drawImage(fullCanvas, 0, slice.top, targetW, slice.height, 0, 0, netSize, netSize);
    const imgData = ctx.getImageData(0, 0, netSize, netSize).data;

    // RT-DETR ImageProcessor: rescale 1/255 RGB (do_normalize = false)
    for (let i = 0, p = 0; i < imgData.length; i += 4, p++) {
      floatData[p] = imgData[i] / 255.0;
      floatData[area + p] = imgData[i + 1] / 255.0;
      floatData[2 * area + p] = imgData[i + 2] / 255.0;
    }

    await yieldToUi();
    if (shouldCancel?.()) return [];

    const imageTensor = new ort.Tensor('float32', floatData, [1, 3, netSize, netSize]);
    const outputs = await bubbleSession.run({
      images: imageTensor,
      orig_target_sizes: origTargetSizes,
    });
    if (shouldCancel?.()) return [];

    const labelsData = outputs.labels?.data as BigInt64Array | Int32Array | undefined;
    const boxesData = outputs.boxes?.data as Float32Array | undefined;
    const scoresData = outputs.scores?.data as Float32Array | undefined;
    if (!labelsData || !boxesData || !scoresData) {
      onSliceProgress?.(sIdx + 1, slices.length);
      continue;
    }

    const scaleX = targetW / netSize;
    const scaleY = slice.height / netSize;
    const numQueries = scoresData.length;

    for (let q = 0; q < numQueries; q++) {
      const score = scoresData[q];
      const labelNum = Number(labelsData[q]);
      if (labelNum !== 0 && labelNum !== 1 && labelNum !== 2) continue;

      const minScore = labelNum === 0 ? 0.14 : labelNum === 1 ? 0.13 : 0.15;
      if (score < minScore) continue;

      const bx0 = Math.max(0, Math.min(targetW, boxesData[q * 4] * scaleX));
      const by0 = Math.max(0, Math.min(targetH, boxesData[q * 4 + 1] * scaleY + slice.top));
      const bx1 = Math.max(0, Math.min(targetW, boxesData[q * 4 + 2] * scaleX));
      const by1 = Math.max(0, Math.min(targetH, boxesData[q * 4 + 3] * scaleY + slice.top));
      const bw = bx1 - bx0;
      const bh = by1 - by0;
      if (bw < 6 || bh < 5) continue;

      rawDetections.push({
        label: labelNum as 0 | 1 | 2,
        score,
        x0: bx0,
        y0: by0,
        x1: bx1,
        y1: by1,
        cx: (bx0 + bx1) / 2,
        cy: (by0 + by1) / 2,
        w: bw,
        h: bh,
      });
    }

    onSliceProgress?.(sIdx + 1, slices.length);
  }

  // Class-wise IoU NMS across overlapping slices
  rawDetections.sort((a, b) => b.score - a.score);
  const kept: ComicDetection[] = [];
  for (const cand of rawDetections) {
    const candArea = cand.w * cand.h;
    const dup = kept.some((k) => {
      if (k.label !== cand.label) return false;
      const ix = Math.max(0, Math.min(k.x1, cand.x1) - Math.max(k.x0, cand.x0));
      const iy = Math.max(0, Math.min(k.y1, cand.y1) - Math.max(k.y0, cand.y0));
      const inter = ix * iy;
      const kArea = k.w * k.h;
      const union = kArea + candArea - inter;
      const iou = inter / Math.max(1, union);
      const minContain = inter / Math.max(1, Math.min(kArea, candArea));
      return iou > 0.46 || minContain > 0.80;
    });
    if (!dup) kept.push(cand);
  }

  return kept;
}

/**
 * Splits a comic text detection into clean horizontal line crops with tight horizontal & vertical ink trimming
 * plus valley splitting — giving DBNet-grade lines in < 0.3ms!
 */
function splitComicTextBoxIntoLines(
  box: ComicDetection,
  lum: Uint8Array,
  sat: Uint8Array,
  w: number,
  h: number,
  bubbleOwnerId: number | undefined,
  freeOwnerId: number | undefined
): TextLineBox[] {
  const sx0 = Math.max(0, Math.floor(box.x0));
  const sy0 = Math.max(0, Math.floor(box.y0));
  const sx1 = Math.min(w - 1, Math.ceil(box.x1));
  const sy1 = Math.min(h - 1, Math.ceil(box.y1));
  const bw = sx1 - sx0 + 1;
  const bh = sy1 - sy0 + 1;
  if (bw < 6 || bh < 5) return [];

  const bgInfo = analyzeLineBackground(lum, sat, w, h, sx0, sy0, sx1, sy1);
  const isDarkBg = bgInfo.isDarkBg;
  const paperLum = estimateLocalPaperLum(lum, w, h, { x0: sx0, y0: sy0, x1: sx1, y1: sy1 }, isDarkBg);

  // Estimate perimeter median saturation so colored dialogue text on pastel/gray/neutral paper is detected accurately
  let satSum = 0, satCnt = 0;
  for (let x = sx0; x <= sx1; x += 4) {
    satSum += sat[sy0 * w + x] + sat[sy1 * w + x];
    satCnt += 2;
  }
  const paperSat = satCnt > 0 ? satSum / satCnt : 0;

  const isInk = (idx: number) => {
    const l = lum[idx];
    const s = sat[idx];
    const lumHit = !isDarkBg ? l < Math.max(115, paperLum - 24) : l > Math.min(140, paperLum + 24);
    const satHit = Math.abs(s - paperSat) > 32 && Math.abs(l - paperLum) > 10;
    return lumHit || satHit;
  };

  const rowInkCounts = new Int32Array(bh);
  const rowHasInk = new Uint8Array(bh);
  const rowTransitions = new Int32Array(bh);
  const minInkPerRow = bh < 18 ? 1 : 2;
  let saturatedRows = 0;
  for (let y = 0; y < bh; y++) {
    const py = sy0 + y;
    const rowOff = py * w;
    let inkCount = 0;
    let transCount = 0;
    let prevL = lum[rowOff + sx0];
    for (let x = sx0; x <= sx1; x++) {
      const curL = lum[rowOff + x];
      if (isInk(rowOff + x)) inkCount++;
      if (Math.abs(curL - prevL) >= 42) transCount++;
      prevL = curL;
    }
    rowInkCounts[y] = inkCount;
    rowTransitions[y] = transCount;
    if (inkCount >= minInkPerRow) {
      rowHasInk[y] = 1;
      saturatedRows++;
    }
  }

  // CRITICAL FIX for floating outlined italic text over detailed artwork (e.g. P11/P12):
  // When raw lum threshold saturates (> 82% of box rows have "ink" because art behind white text is darker than paperLum=255),
  // switch to sharp horizontal edge-transition density which cleanly finds the inter-line valleys!
  const useEdgeTransitions = bh >= 36 && saturatedRows / Math.max(1, bh) > 0.82;
  let activeCounts = rowInkCounts;
  if (useEdgeTransitions) {
    let peakTrans = 0;
    for (let y = 0; y < bh; y++) {
      if (rowTransitions[y] > peakTrans) peakTrans = rowTransitions[y];
    }
    // Text rows with black-outlined white or white-outlined black glyphs have dense sharp edge transitions
    const transThresh = Math.max(8, Math.floor(peakTrans * 0.30));
    activeCounts = rowTransitions;
    for (let y = 0; y < bh; y++) {
      rowHasInk[y] = rowTransitions[y] >= transThresh ? 1 : 0;
    }
  }

  const rawRuns: Array<{ r0: number; r1: number }> = [];
  let inRun = false;
  let rStart = 0;
  for (let y = 0; y < bh; y++) {
    if (rowHasInk[y] && !inRun) {
      inRun = true;
      rStart = y;
    } else if (!rowHasInk[y] && inRun) {
      if (y - rStart >= (useEdgeTransitions ? 6 : 3)) {
        rawRuns.push({ r0: rStart, r1: y - 1 });
      }
      inRun = false;
    }
  }
  if (inRun && bh - rStart >= (useEdgeTransitions ? 6 : 3)) {
    rawRuns.push({ r0: rStart, r1: bh - 1 });
  }

  // Merge tiny diacritic gaps <= 2px
  const mergedRuns: Array<{ r0: number; r1: number }> = [];
  for (const r of rawRuns) {
    const prev = mergedRuns[mergedRuns.length - 1];
    if (prev && r.r0 - prev.r1 <= 2) {
      prev.r1 = r.r1;
    } else {
      mergedRuns.push({ ...r });
    }
  }

  // Split vertically merged tall blocks at clear ink-density valleys (e.g. tight stacked lines with 1px touching outline)
  const splitRuns: Array<{ r0: number; r1: number }> = [];
  for (const r of mergedRuns) {
    const rh = r.r1 - r.r0 + 1;
    if (rh <= 26) {
      splitRuns.push(r);
      continue;
    }
    let peakCnt = 0;
    for (let y = r.r0; y <= r.r1; y++) {
      if (activeCounts[y] > peakCnt) peakCnt = activeCounts[y];
    }
    const valleyThresh = Math.max(useEdgeTransitions ? 6 : 2, Math.floor(peakCnt * (useEdgeTransitions ? 0.34 : 0.20)));
    let curStart = r.r0;
    let y = r.r0 + 7;
    while (y <= r.r1 - 7) {
      if (activeCounts[y] <= valleyThresh) {
        let minY = y;
        let minVal = activeCounts[y];
        let vEnd = y;
        while (vEnd + 1 <= r.r1 - 5 && activeCounts[vEnd + 1] <= valleyThresh) {
          vEnd++;
          if (activeCounts[vEnd] < minVal) {
            minVal = activeCounts[vEnd];
            minY = vEnd;
          }
        }
        if (minY - curStart >= 6 && r.r1 - minY >= 6) {
          splitRuns.push({ r0: curStart, r1: minY - 1 });
          curStart = minY + 1;
          y = curStart + 7;
          continue;
        }
        y = vEnd + 1;
      } else {
        y++;
      }
    }
    if (r.r1 - curStart + 1 >= 3) {
      splitRuns.push({ r0: curStart, r1: r.r1 });
    }
  }

  // Fallback for ultra-dense multi-line artwork text blocks where even edge transitions didn't dip deeply:
  // If a single run is still very tall (> 55px) on a wide floating box, split gently at its lowest-transition midpoints
  if (useEdgeTransitions && splitRuns.length === 1 && splitRuns[0].r1 - splitRuns[0].r0 >= 66) {
    const r = splitRuns[0];
    const rh = r.r1 - r.r0 + 1;
    const estLines = Math.max(2, Math.min(4, Math.round(rh / 36)));
    const approxLineH = rh / estLines;
    const forcedSplits: Array<{ r0: number; r1: number }> = [];
    let cur = r.r0;
    for (let li = 1; li < estLines; li++) {
      const target = Math.round(r.r0 + li * approxLineH);
      const search0 = Math.max(cur + 12, target - 14);
      const search1 = Math.min(r.r1 - 12, target + 14);
      let bestY = target;
      let bestV = Infinity;
      for (let yy = search0; yy <= search1; yy++) {
        if (rowTransitions[yy] < bestV) {
          bestV = rowTransitions[yy];
          bestY = yy;
        }
      }
      forcedSplits.push({ r0: cur, r1: Math.max(cur + 6, bestY - 1) });
      cur = bestY + 1;
    }
    forcedSplits.push({ r0: cur, r1: r.r1 });
    splitRuns.splice(0, splitRuns.length, ...forcedSplits);
  }

  const finalRuns = splitRuns.length > 0 ? splitRuns : [{ r0: 0, r1: bh - 1 }];
  return finalRuns.map((r) => {
    const y0 = sy0 + r.r0;
    const y1 = sy0 + r.r1;
    const lh = Math.max(5, y1 - y0 + 1);

    // Tighten horizontal ink bounds per line with slight breathing pad so outlines/italics never clip!
    let lx0 = sx1;
    let lx1 = sx0;
    for (let py = y0; py <= y1; py++) {
      const rowOff = py * w;
      for (let px = sx0; px <= sx1; px++) {
        if (isInk(rowOff + px)) {
          if (px < lx0) lx0 = px;
          if (px > lx1) lx1 = px;
        }
      }
    }
    // On saturated artwork boxes, keep full horizontal box span (sx0..sx1) so art never skews trim; pad tightly on clean paper
    if (useEdgeTransitions) {
      lx0 = sx0;
      lx1 = sx1;
    } else if (lx1 <= lx0 + 2) {
      lx0 = sx0;
      lx1 = sx1;
    } else {
      lx0 = Math.max(sx0, lx0 - 3);
      lx1 = Math.min(sx1, lx1 + 3);
    }
    const lw = Math.max(6, lx1 - lx0 + 1);

    return {
      x0: lx0,
      y0,
      x1: lx1,
      y1,
      cx: (lx0 + lx1) / 2,
      cy: (y0 + y1) / 2,
      w: lw,
      h: lh,
      score: box.score,
      isDarkBg,
      isInsideBubble: bubbleOwnerId !== undefined || box.label === 1,
      isNarration: bubbleOwnerId === undefined && box.label === 2,
      bgUniformity: Math.max(0.25, bgInfo.bgUniformity),
      colorRatio: bgInfo.colorRatio,
      recognizedText: '',
      recConfidence: 0,
      bubbleOwnerId,
      freeOwnerId,
    };
  });
}

function findBestOwnerBoxIdx(cx: number, cy: number, owners: ComicDetection[]): number | undefined {
  let bestIdx: number | undefined = undefined;
  let bestNormDist = Infinity;

  for (let i = 0; i < owners.length; i++) {
    const b = owners[i];
    if (cx >= b.x0 - 8 && cx <= b.x1 + 8 && cy >= b.y0 - 8 && cy <= b.y1 + 8) {
      const normDist = Math.hypot((cx - b.cx) / Math.max(8, b.w), (cy - b.cy) / Math.max(8, b.h));
      if (normDist < bestNormDist) {
        bestNormDist = normDist;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

/**
 * Main Entry Point: Fast Comic-Specific Bubble + Text ONNX Pipeline
 * (`comic_bubble_det.onnx` + Tight Row-Projection Line Splitter + Batched PP-OCRv4 Recognition;
 * DBNet runs only as fallback if Comic ONNX returns 0 detections or fails to load)
 */
export async function detectDialoguesOnPageWithTesseract(
  imageSrc: string,
  pageName: string,
  mode: ReadingMode,
  onTileProgress?: (pct: number) => void,
  shouldCancel?: () => boolean
): Promise<DetectedDialogueBox[]> {
  if (shouldCancel?.()) return [];
  return runWithOcrInferenceLock(async () => {
    if (shouldCancel?.()) return [];
    const img = await loadImageElement(imageSrc);
    if (shouldCancel?.()) return [];
    onTileProgress?.(2);
    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 1200;

    const { rec: recSession, bubbleDet: bubbleDetSession, dict } =
      await getOrCreatePpOcrPipeline((pct) => onTileProgress?.(pct));
    if (shouldCancel?.()) return [];
    onTileProgress?.(18);
    await yieldToUi();

    const targetW = bubbleDetSession ? 832 : 800;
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

    // Stage 0: Run Comic-Specific Bubble + Text ONNX Detector
    let comicDetections: ComicDetection[] = [];
    if (bubbleDetSession) {
      try {
        comicDetections = await runComicBubbleDetector(
          bubbleDetSession,
          fullCanvas,
          targetW,
          targetH,
          lum,
          sat,
          shouldCancel,
          (done, total) => {
            onTileProgress?.(18 + Math.round((done / Math.max(1, total)) * 27));
          }
        );
        if (shouldCancel?.()) return [];
      } catch (bubbleErr) {
        console.warn('Comic bubble ONNX inference failed, falling back to DBNet:', bubbleErr);
        comicDetections = [];
      }
    }
    onTileProgress?.(45);

    const comicBubbles = comicDetections.filter((d) => d.label === 0);
    const comicTextBubbles = comicDetections.filter((d) => d.label === 1);
    const comicTextFree = comicDetections.filter((d) => d.label === 2);

    const allDetectedLines: TextLineBox[] = [];

    const runDbNetOnRanges = async (ranges: Array<{ top: number; height: number }>, progressStart: number, progressSpan: number) => {
      if (ranges.length === 0 || shouldCancel?.()) return;
      const detSession = await getOrCreateDetFallbackSession();
      if (shouldCancel?.()) return;
      const detInputName = detSession.inputNames[0];
      const detOutputName = detSession.outputNames[0];
      const tileCanvas = document.createElement('canvas');
      tileCanvas.width = targetW;

      for (let tIdx = 0; tIdx < ranges.length; tIdx++) {
        if (shouldCancel?.()) return;
        const tile = ranges[tIdx];
        tileCanvas.height = tile.height;
        const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
        if (tileCtx) {
          tileCtx.drawImage(fullCanvas, 0, tile.top, targetW, tile.height, 0, 0, targetW, tile.height);
          const { tensor, netW, netH, scaleX, scaleY } = canvasToDbNetTensor(tileCanvas);
          const results = await detSession.run({ [detInputName]: tensor });
          if (shouldCancel?.()) return;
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
            for (const ln of tileLines) {
              const dup = allDetectedLines.some((ex) => {
                const ix = Math.max(0, Math.min(ex.x1, ln.x1) - Math.max(ex.x0, ln.x0));
                const iy = Math.max(0, Math.min(ex.y1, ln.y1) - Math.max(ex.y0, ln.y0));
                const inter = ix * iy;
                const minArea = Math.max(1, Math.min(ex.w * ex.h, ln.w * ln.h));
                return inter / minArea > 0.55;
              });
              if (dup) continue;
              const bOwner = findBestOwnerBoxIdx(ln.cx, ln.cy, comicBubbles);
              if (bOwner !== undefined) {
                ln.bubbleOwnerId = bOwner;
                ln.isInsideBubble = true;
              } else {
                const fOwner = findBestOwnerBoxIdx(ln.cx, ln.cy, comicTextFree);
                if (fOwner !== undefined) {
                  ln.freeOwnerId = fOwner;
                }
              }
              allDetectedLines.push(ln);
            }
          }
        }
        onTileProgress?.(progressStart + Math.round(((tIdx + 1) / ranges.length) * progressSpan));
      }
    };

    // Stage 1: DBNet runs if Comic ONNX isn't available or returned 0 detections
    if (!bubbleDetSession || comicDetections.length === 0) {
      const maxTileH = 1120;
      const overlapH = 224;
      const stepH = maxTileH - overlapH;

      const tileRanges: Array<{ top: number; height: number }> = [];
      if (targetH <= maxTileH + 128) {
        tileRanges.push({ top: 0, height: targetH });
      } else {
        for (let y = 0; y < targetH; y += stepH) {
          const h = Math.min(maxTileH, targetH - y);
          if (h < 24) break;
          tileRanges.push({ top: y, height: h });
          if (y + h >= targetH) break;
        }
      }
      await runDbNetOnRanges(tileRanges, 40, 25);
      if (shouldCancel?.()) return [];
    } else {
      // Cross-class NMS between text_bubble (1) and text_free (2):
      // ALWAYS prefer text_bubble (1) or detections physically inside a speech bubble (0) over floating text_free (2),
      // and prefer the larger main dialogue box when a tiny stray label overlaps it!
      const isOwnedByBubble = (ct: ComicDetection) =>
        ct.label === 1 || findBestOwnerBoxIdx(ct.cx, ct.cy, comicBubbles) !== undefined;
      const mergedComicTextBoxes: ComicDetection[] = [];
      const sortedTextDets = [...comicTextBubbles, ...comicTextFree].sort((a, b) => {
        const aIn = isOwnedByBubble(a) ? 1 : 0;
        const bIn = isOwnedByBubble(b) ? 1 : 0;
        if (aIn !== bIn) return bIn - aIn;
        const aArea = a.w * a.h;
        const bArea = b.w * b.h;
        // Prefer notably larger box if scores are comparable (prevents tiny top/edge label from winning over main bubble)
        if (Math.abs(a.score - b.score) < 0.25 && Math.max(aArea, bArea) > Math.min(aArea, bArea) * 2.2) {
          return bArea - aArea;
        }
        return b.score - a.score;
      });
      for (const ct of sortedTextDets) {
        const dup = mergedComicTextBoxes.some((k) => {
          const ix = Math.max(0, Math.min(k.x1, ct.x1) - Math.max(k.x0, ct.x0));
          const iy = Math.max(0, Math.min(k.y1, ct.y1) - Math.max(k.y0, ct.y0));
          const inter = ix * iy;
          const kArea = k.w * k.h;
          const cArea = ct.w * ct.h;
          const iou = inter / Math.max(1, kArea + cArea - inter);
          const minContain = inter / Math.max(1, Math.min(kArea, cArea));
          return iou > 0.38 || minContain > 0.65;
        });
        if (!dup) mergedComicTextBoxes.push(ct);
      }

      // Fast extraction directly from deduplicated Comic Bubble + Text ONNX detections.
      // Check comicBubbles owner for ALL detections (even label === 2) so misclassified bubble dialogues keep isInsideBubble = true!
      for (const ct of mergedComicTextBoxes) {
        const bOwner = findBestOwnerBoxIdx(ct.cx, ct.cy, comicBubbles);
        const fOwner = bOwner === undefined && ct.label === 2 ? findBestOwnerBoxIdx(ct.cx, ct.cy, comicTextFree) : undefined;
        const lines = splitComicTextBoxIntoLines(ct, lum, sat, targetW, targetH, bOwner, fOwner);
        allDetectedLines.push(...lines);
      }

      // Recover speech bubbles that have NO lines OR only grabbed a tiny speck/edge fragment (< 8% of bubble area)
      for (let bIdx = 0; bIdx < comicBubbles.length; bIdx++) {
        const cb = comicBubbles[bIdx];
        if (cb.w < 18 || cb.h < 14) continue;
        const ownerLines = allDetectedLines.filter((ln) => ln.bubbleOwnerId === bIdx);
        const bubbleArea = cb.w * cb.h;
        const coveredArea = ownerLines.reduce((s, ln) => s + ln.w * ln.h, 0);
        const hasMainInteriorLine = ownerLines.some(
          (ln) => Math.abs(ln.cy - cb.cy) <= cb.h * 0.28 && ln.w >= cb.w * 0.14
        );
        if (ownerLines.length > 0 && (coveredArea >= bubbleArea * 0.08 || hasMainInteriorLine)) continue;

        const insetBox: ComicDetection = {
          label: 1,
          score: cb.score,
          x0: cb.x0 + cb.w * 0.06,
          y0: cb.y0 + cb.h * 0.06,
          x1: cb.x1 - cb.w * 0.06,
          y1: cb.y1 - cb.h * 0.06,
          cx: cb.cx,
          cy: cb.cy,
          w: cb.w * 0.88,
          h: cb.h * 0.88,
        };
        const recovered = splitComicTextBoxIntoLines(insetBox, lum, sat, targetW, targetH, bIdx, undefined);
        allDetectedLines.push(...recovered);
      }

      // Seam-band + uncovered middle-gap DBNet recovery so NO half-cut OR missed middle bubbles are ever skipped!
      const seamBandH = Math.min(targetH, 240);
      const hasContrastInBand = (yStart: number, yEnd: number) => {
        let strongDiffs = 0;
        for (let y = yStart; y < yEnd; y += 6) {
          const row = y * targetW;
          for (let x = 8; x < targetW - 8; x += 10) {
            if (Math.abs(lum[row + x] - lum[row + x - 4]) > 65) strongDiffs++;
          }
        }
        return strongDiffs >= 8;
      };
      const recoveryRanges: Array<{ top: number; height: number }> = [];
      const addRangeIfNew = (top: number, height: number) => {
        const clampedTop = Math.max(0, Math.min(targetH - 24, Math.floor(top)));
        const clampedH = Math.max(24, Math.min(targetH - clampedTop, Math.ceil(height)));
        const overlaps = recoveryRanges.some(
          (r) => Math.max(0, Math.min(r.top + r.height, clampedTop + clampedH) - Math.max(r.top, clampedTop)) > Math.min(r.height, clampedH) * 0.65
        );
        if (!overlaps) recoveryRanges.push({ top: clampedTop, height: clampedH });
      };

      const hasTopDet = allDetectedLines.some((l) => l.y0 <= 40);
      const hasBotDet = allDetectedLines.some((l) => l.y1 >= targetH - 40);
      if (!hasTopDet && hasContrastInBand(0, Math.min(seamBandH, Math.round(targetH * 0.45)))) {
        addRangeIfNew(0, Math.max(96, Math.min(seamBandH, targetH)));
      }
      if (!hasBotDet && targetH > seamBandH + 64 && hasContrastInBand(targetH - seamBandH, targetH)) {
        addRangeIfNew(targetH - seamBandH, seamBandH);
      }

      // Scan vertical gaps between RT-DETR detections (catches floating/pastel/stylized bubbles missed mid-page!)
      const coveredIntervals = allDetectedLines
        .map((l) => [Math.max(0, l.y0 - 20), Math.min(targetH, l.y1 + 20)] as const)
        .sort((a, b) => a[0] - b[0]);
      const mergedCov: Array<[number, number]> = [];
      for (const iv of coveredIntervals) {
        const prev = mergedCov[mergedCov.length - 1];
        if (prev && iv[0] <= prev[1] + 24) {
          prev[1] = Math.max(prev[1], iv[1]);
        } else {
          mergedCov.push([iv[0], iv[1]]);
        }
      }

      const maxGapTiles = 8; // recover missed bubbles across tall webtoon strips
      let gapTilesAdded = 0;
      let cursorY = 0;
      for (const [cStart, cEnd] of mergedCov) {
        if (gapTilesAdded >= maxGapTiles) break;
        const gapH = cStart - cursorY;
        if (gapH >= 110 && hasContrastInBand(Math.floor(cursorY), Math.ceil(cStart))) {
          addRangeIfNew(cursorY, Math.min(gapH, 900));
          gapTilesAdded++;
        }
        cursorY = Math.max(cursorY, cEnd);
      }
      if (gapTilesAdded < maxGapTiles && targetH - cursorY >= 110 && hasContrastInBand(Math.floor(cursorY), targetH)) {
        addRangeIfNew(cursorY, Math.min(targetH - cursorY, 900));
      }

      if (recoveryRanges.length > 0 && !shouldCancel?.()) {
        try {
          await runDbNetOnRanges(recoveryRanges, 52, 13);
        } catch (seamErr) {
          console.warn('Gap/Seam DBNet recovery skipped:', seamErr);
        }
      }
      if (shouldCancel?.()) return [];

      onTileProgress?.(65);
    }

    // Consolidate horizontal line segments (strictly respecting comic bubble owners & walls/pinches)
    const horizontalLines = consolidateHorizontalLines(allDetectedLines, lum, targetW, targetH);

    // Stage 2: Fast Batched PP-OCRv4 Text Recognition!
    await recognizeLinesBatchWithPpOcr(
      recSession,
      dict,
      fullCanvas,
      horizontalLines,
      (done, total) => {
        onTileProgress?.(65 + Math.round((done / Math.max(1, total)) * 35));
      },
      shouldCancel
    );
    if (shouldCancel?.()) return [];

    // Stage 3: Group into paragraphs and filter out SFX, Moans, Breaths, Signs, and Non-Dialogues!
    const paragraphs = groupRecognizedLinesIntoDialogues(horizontalLines, lum, targetW, targetH);

    // Convert to percentage coordinates (0-100) and sort in natural reading order
    const edgePxThreshold = Math.max(10, Math.round(targetH * 0.015));
    const finalBoxes: DetectedDialogueBox[] = paragraphs.map((p) => {
      const fullText = p.lines
        .map((l) => l.recognizedText.trim())
        .filter(Boolean)
        .join(' ')
        .trim();

      const lineBoxes = p.lines.map((l) => ({
        x: Math.max(0.5, Math.min(99.5, (l.cx / targetW) * 100)),
        y: Math.max(0.2, Math.min(99.8, (l.cy / targetH) * 100)),
        width: Math.max(1.2, Math.min(95, (l.w / targetW) * 100)),
        height: Math.max(0.15, Math.min(95, (l.h / targetH) * 100)),
      }));

      // Estimate original dialogue font size (% of page width) from median line box height
      const sortedLineHeights = p.lines.map((l) => l.h).sort((a, b) => a - b);
      const medianLineH = sortedLineHeights[Math.floor(sortedLineHeights.length / 2)] || p.avgLineH;
      const origFontSizePct = Number(
        Math.max(1.25, Math.min(4.8, ((medianLineH / 1.32) / targetW) * 100)).toFixed(2)
      );

      // Fast horizontal-projection-variance deskew estimator to detect slanted dialogues (e.g. -12° "I'M... CUMMING!")
      const detectedRotation = (() => {
        try {
          const sx = Math.max(0, Math.floor(p.x0));
          const sy = Math.max(0, Math.floor(p.y0));
          const sw = Math.max(8, Math.min(targetW - sx, Math.ceil(p.w)));
          const sh = Math.max(8, Math.min(targetH - sy, Math.ceil(p.h)));
          if (sw < 16 || sh < 12) return 0;
          const maxDim = 96;
          const sc = Math.min(1, maxDim / Math.max(sw, sh));
          const gw = Math.max(12, Math.round(sw * sc));
          const gh = Math.max(10, Math.round(sh * sc));
          const c = document.createElement('canvas');
          c.width = gw;
          c.height = gh;
          const gCtx = c.getContext('2d', { willReadFrequently: true });
          if (!gCtx) return 0;
          gCtx.drawImage(fullCanvas, sx, sy, sw, sh, 0, 0, gw, gh);
          const pixels = gCtx.getImageData(0, 0, gw, gh).data;
          const inkPts: Array<[number, number]> = [];
          const cx0 = gw * 0.5;
          const cy0 = gh * 0.5;
          for (let y = 0; y < gh; y++) {
            for (let x = 0; x < gw; x++) {
              const off = (y * gw + x) * 4;
              const lum = (pixels[off] * 299 + pixels[off + 1] * 587 + pixels[off + 2] * 114) / 1000;
              const isInk = p.isDarkBg ? lum > 165 : lum < 95;
              if (isInk) inkPts.push([x - cx0, y - cy0]);
            }
          }
          if (inkPts.length < 18 || inkPts.length > gw * gh * 0.65) return 0;

          const maxBins = Math.ceil(Math.hypot(gw, gh)) + 4;
          const midBin = maxBins >> 1;
          const scoreAngle = (deg: number): number => {
            const rad = (-deg * Math.PI) / 180;
            const s = Math.sin(rad);
            const co = Math.cos(rad);
            const bins = new Int32Array(maxBins);
            for (let i = 0; i < inkPts.length; i++) {
              const [dx, dy] = inkPts[i];
              const ry = Math.round(dx * s + dy * co) + midBin;
              if (ry >= 0 && ry < maxBins) bins[ry]++;
            }
            let sumSq = 0;
            for (let b = 0; b < maxBins; b++) {
              if (bins[b] > 0) sumSq += bins[b] * bins[b];
            }
            return sumSq;
          };

          const zeroScore = scoreAngle(0);
          let bestDeg = 0;
          let bestScore = zeroScore;
          for (let deg = -28; deg <= 28; deg += 2) {
            if (deg === 0) continue;
            const scVal = scoreAngle(deg);
            if (scVal > bestScore) {
              bestScore = scVal;
              bestDeg = deg;
            }
          }
          if (Math.abs(bestDeg) >= 4 && bestScore >= zeroScore * 1.18) {
            // 1-degree refinement around bestDeg
            for (const d of [bestDeg - 1, bestDeg + 1]) {
              const scVal = scoreAngle(d);
              if (scVal > bestScore) {
                bestScore = scVal;
                bestDeg = d;
              }
            }
            return bestDeg;
          }
          return 0;
        } catch {
          return 0;
        }
      })();

      // Expand bounding box slightly for bubble cushion using aspect-aware height padding
      // (CRITICAL: never clamp tall 10,000px webtoon bubbles to 4.0% = 400px!)
      const expandPaddingW = Math.max(1.8, (p.w / targetW) * 100 * 0.22);
      const expandPaddingH = Math.max(0.25, (p.h / targetH) * 100 * 0.20);
      const bubbleWidth = Math.min(94, Math.max(6, (p.w / targetW) * 100 + expandPaddingW));
      const bubbleHeight = Math.min(94, Math.max(0.8, (p.h / targetH) * 100 + expandPaddingH));

      const cyPct = Math.max(1, Math.min(99, (p.centerY / targetH) * 100));
      let edgeCut: 'top' | 'bottom' | undefined = undefined;
      if (p.y0 <= edgePxThreshold || cyPct - bubbleHeight / 2 <= 1.2) {
        edgeCut = 'top';
      } else if (p.y1 >= targetH - edgePxThreshold || cyPct + bubbleHeight / 2 >= 98.8) {
        edgeCut = 'bottom';
      }

      return {
        x: Math.max(2, Math.min(98, (p.centerX / targetW) * 100)),
        y: cyPct,
        width: bubbleWidth,
        height: bubbleHeight,
        text: fullText,
        isDarkBg: p.isDarkBg,
        isInsideBubble: p.isInsideBubble,
        isNarration: p.isNarration,
        ...(detectedRotation !== 0 ? { rotation: detectedRotation } : {}),
        dialogueType: p.isNarration ? 'narration' : (p.isInsideBubble ? 'speech' : 'caption'),
        pageName,
        lineBoxes,
        origFontSizePct,
        origLineCount: p.lines.length,
        ...(edgeCut ? { edgeCut } : {}),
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

export interface ManualMarkerOcrResult {
  markerId: string;
  text: string;
  x: number;
  y: number;
  textCenterX?: number;
  textCenterY?: number;
  width: number;
  height: number;
  lineBoxes: Array<{ x: number; y: number; width: number; height: number }>;
  origFontSizePct: number;
  origLineCount: number;
}

/**
 * Fast OCR strictly around manually placed circle markers (`bubbleSelections`).
 * Skips the full-page Comic Bubble detector and runs DBNet ONLY on small vertical bands
 * around the placed markers, then assigns contiguous lines per marker and runs batched PP-OCRv4.
 */
export async function ocrTextAtManualMarkersOnPage(
  imageSrc: string,
  markers: Array<{
    id: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    cropRect?: { x: number; y: number; w: number; h: number };
  }>,
  onProgress?: (pct: number) => void,
  shouldCancel?: () => boolean
): Promise<ManualMarkerOcrResult[]> {
  if (!markers.length || shouldCancel?.()) return [];
  return runWithOcrInferenceLock(async () => {
    if (shouldCancel?.()) return [];
    const img = await loadImageElement(imageSrc);
    if (shouldCancel?.()) return [];
    onProgress?.(5);

    const natW = img.naturalWidth || img.width || 800;
    const natH = img.naturalHeight || img.height || 1200;

    const { rec: recSession, dict } = await getOrCreatePpOcrPipeline((pct) =>
      onProgress?.(Math.min(28, Math.round(pct * 1.4)))
    );
    if (shouldCancel?.()) return [];
    const detSession = await getOrCreateDetFallbackSession();
    if (shouldCancel?.()) return [];
    onProgress?.(34);
    await yieldToUi();

    const targetW = 800;
    const targetH = Math.max(32, Math.round(natH * (targetW / natW)));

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

    const markerPts = markers.map((m, idx) => ({
      idx,
      marker: m,
      mx: Math.max(0, Math.min(targetW - 1, (m.x / 100) * targetW)),
      my: Math.max(0, Math.min(targetH - 1, (m.y / 100) * targetH)),
    }));

    const rectMarkers = markerPts.filter(
      (mp) => mp.marker.cropRect && mp.marker.cropRect.w > 0.5 && mp.marker.cropRect.h > 0.2
    );
    const freeMarkers = markerPts.filter(
      (mp) => !(mp.marker.cropRect && mp.marker.cropRect.w > 0.5 && mp.marker.cropRect.h > 0.2)
    );

    // Build generous merged vertical bands ONLY for non-rect markers
    const bandPadY = Math.max(185, Math.min(340, Math.round(targetW * 0.34)));
    const rawBands = freeMarkers
      .map((mp) => ({
        start: Math.max(0, Math.floor(mp.my - bandPadY)),
        end: Math.min(targetH, Math.ceil(mp.my + bandPadY)),
      }))
      .sort((a, b) => a.start - b.start);

    const mergedBands: Array<{ start: number; end: number }> = [];
    for (const b of rawBands) {
      const prev = mergedBands[mergedBands.length - 1];
      if (prev && b.start <= prev.end + 24) {
        prev.end = Math.max(prev.end, b.end);
      } else {
        mergedBands.push({ ...b });
      }
    }

    const tileRanges: Array<{ top: number; height: number }> = [];
    const maxTileH = 1120;
    const tileStep = 940;
    for (const band of mergedBands) {
      const bh = band.end - band.start;
      if (bh < 24) continue;
      if (bh <= maxTileH + 80) {
        tileRanges.push({ top: band.start, height: Math.min(bh, targetH - band.start) });
      } else {
        for (let y = band.start; y < band.end; y += tileStep) {
          const h = Math.min(maxTileH, band.end - y, targetH - y);
          if (h < 24) break;
          tileRanges.push({ top: y, height: h });
          if (y + h >= band.end) break;
        }
      }
    }

    const detInputName = detSession.inputNames[0];
    const detOutputName = detSession.outputNames[0];
    const tileCanvas = document.createElement('canvas');
    tileCanvas.width = targetW;

    const dedupeAppend = (target: TextLineBox[], incoming: TextLineBox[]) => {
      for (const ln of incoming) {
        const dup = target.some((ex) => {
          const ix = Math.max(0, Math.min(ex.x1, ln.x1) - Math.max(ex.x0, ln.x0));
          const iy = Math.max(0, Math.min(ex.y1, ln.y1) - Math.max(ex.y0, ln.y0));
          const inter = ix * iy;
          const minArea = Math.max(1, Math.min(ex.w * ex.h, ln.w * ln.h));
          return inter / minArea > 0.55;
        });
        if (!dup) target.push(ln);
      }
    };

    const allDetectedLines: TextLineBox[] = [];
    for (let tIdx = 0; tIdx < tileRanges.length; tIdx++) {
      if (shouldCancel?.()) return [];
      const tile = tileRanges[tIdx];
      tileCanvas.height = tile.height;
      const tileCtx = tileCanvas.getContext('2d', { willReadFrequently: true });
      if (tileCtx) {
        tileCtx.drawImage(fullCanvas, 0, tile.top, targetW, tile.height, 0, 0, targetW, tile.height);
        const { tensor, netW, netH, scaleX, scaleY } = canvasToDbNetTensor(tileCanvas);
        const results = await detSession.run({ [detInputName]: tensor });
        if (shouldCancel?.()) return [];
        const outputTensor = results[detOutputName];
        if (outputTensor && outputTensor.data) {
          const tileLines = extractLineBoxesFromDbNetMap(
            outputTensor.data as Float32Array,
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
          dedupeAppend(allDetectedLines, tileLines);
        }
      }
      onProgress?.(34 + Math.round(((tIdx + 1) / Math.max(1, tileRanges.length)) * 24));
    }

    const sortReadingOrder = (list: TextLineBox[]) =>
      list.sort((a, b) => {
        const rowThresh = Math.max(8, Math.min(a.h, b.h) * 0.55);
        if (Math.abs(a.cy - b.cy) > rowThresh) return a.cy - b.cy;
        return a.cx - b.cx;
      });

    const clusterLinesForMarkers = (
      pool: TextLineBox[],
      targetMarkers: typeof markerPts,
      relaxedAssign: boolean
    ) => {
      const maxAssignDx = relaxedAssign ? targetW * 0.48 : targetW * 0.40;
      const maxAssignDy = relaxedAssign
        ? Math.max(230, targetW * 0.36)
        : Math.max(185, targetW * 0.30);
      const maxSeedDist = relaxedAssign
        ? Math.max(235, targetW * 0.34)
        : Math.max(205, targetW * 0.29);

      // Pre-tag raw lines with their closest marker BEFORE horizontal consolidation so
      // two side-by-side connected bubbles with 2 markers NEVER merge into ONE OCR line!
      const preTaggedPool = targetMarkers.length >= 2
        ? pool.map((ln) => {
            let bestIdx = -1;
            let bestDist = Infinity;
            for (const mp of targetMarkers) {
              const insideX = mp.mx >= ln.x0 - 16 && mp.mx <= ln.x1 + 16;
              const insideY = mp.my >= ln.y0 - 16 && mp.my <= ln.y1 + 16;
              const dxEdge = mp.mx < ln.x0 ? ln.x0 - mp.mx : mp.mx > ln.x1 ? mp.mx - ln.x1 : 0;
              const dyEdge = mp.my < ln.y0 ? ln.y0 - mp.my : mp.my > ln.y1 ? mp.my - ln.y1 : 0;
              if (!insideX && dxEdge > maxAssignDx) continue;
              if (!insideY && dyEdge > maxAssignDy) continue;
              const dist = insideX && insideY ? 0 : Math.hypot(dxEdge * 0.9, dyEdge * 1.05);
              if (dist < bestDist) {
                bestDist = dist;
                bestIdx = mp.idx;
              }
            }
            return bestIdx !== -1 ? { ...ln, freeOwnerId: bestIdx } : { ...ln };
          })
        : pool;

      const consolidated = consolidateHorizontalLines(preTaggedPool, lum, targetW, targetH);

      const assignedByMarker = new Map<number, TextLineBox[]>();
      for (const ln of consolidated) {
        let bestIdx = -1;
        let bestDist = Infinity;
        for (const mp of targetMarkers) {
          const insideX = mp.mx >= ln.x0 - 16 && mp.mx <= ln.x1 + 16;
          const insideY = mp.my >= ln.y0 - 16 && mp.my <= ln.y1 + 16;
          const dxEdge = mp.mx < ln.x0 ? ln.x0 - mp.mx : mp.mx > ln.x1 ? mp.mx - ln.x1 : 0;
          const dyEdge = mp.my < ln.y0 ? ln.y0 - mp.my : mp.my > ln.y1 ? mp.my - ln.y1 : 0;
          if (!insideX && dxEdge > maxAssignDx) continue;
          if (!insideY && dyEdge > maxAssignDy) continue;
          // Prefer edge distance so taps anywhere above/below/around a bubble attach cleanly to the closest dialogue
          const dist = insideX && insideY ? 0 : Math.hypot(dxEdge * 0.9, dyEdge * 1.05);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = mp.idx;
          }
        }
        if (bestIdx !== -1) {
          const list = assignedByMarker.get(bestIdx) || [];
          list.push(ln);
          assignedByMarker.set(bestIdx, list);
        }
      }

      const selected = new Map<number, TextLineBox[]>();
      for (const mp of targetMarkers) {
        const cands = assignedByMarker.get(mp.idx);
        if (!cands || cands.length === 0) continue;

        let seed = cands[0];
        let seedDist = Infinity;
        for (const ln of cands) {
          const dx = mp.mx < ln.x0 ? ln.x0 - mp.mx : mp.mx > ln.x1 ? mp.mx - ln.x1 : 0;
          const dy = mp.my < ln.y0 ? ln.y0 - mp.my : mp.my > ln.y1 ? mp.my - ln.y1 : 0;
          const d = Math.hypot(dx, dy);
          if (d < seedDist) {
            seedDist = d;
            seed = ln;
          }
        }
        if (seedDist > maxSeedDist) continue;

        const keptSet = new Set<TextLineBox>([seed]);
        const queue: TextLineBox[] = [seed];
        while (queue.length > 0) {
          const cur = queue.pop()!;
          for (const other of cands) {
            if (keptSet.has(other)) continue;
            const refH = Math.max(12, cur.h, other.h);
            const gapY = Math.max(0, Math.max(other.y0 - cur.y1, cur.y0 - other.y1));
            const gapX = Math.max(0, Math.max(other.x0 - cur.x1, cur.x0 - other.x1));
            const overlapX = Math.min(cur.x1, other.x1) - Math.max(cur.x0, other.x0);
            const maxGapY = Math.max(36, refH * 2.35);
            const maxGapX = Math.max(48, refH * 2.8);
            if (gapY > maxGapY || (overlapX <= -maxGapX && gapX > maxGapX)) continue;

            // Avoid spilling across a real bubble wall into a separate unmarked bubble
            const topL = cur.cy <= other.cy ? cur : other;
            const botL = cur.cy <= other.cy ? other : cur;
            if (gapY > refH * 0.5 && cur.isDarkBg === other.isDarkBg && hasBubbleBorderOrPinchBetweenLines(lum, targetW, targetH, topL, botL, cur.isDarkBg)) {
              continue;
            }
            if (gapX > refH * 0.7 && gapY < refH * 0.5 && cur.isDarkBg === other.isDarkBg && hasHorizontalBubbleWallOrPinch(lum, targetW, targetH, cur, other, cur.isDarkBg)) {
              continue;
            }

            keptSet.add(other);
            queue.push(other);
          }
        }

        const keptLines = sortReadingOrder(Array.from(keptSet));
        for (const kl of keptLines) kl.freeOwnerId = mp.idx;
        selected.set(mp.idx, keptLines);
      }
      return selected;
    };

    const selectedLinesByMarker =
      freeMarkers.length > 0
        ? clusterLinesForMarkers(allDetectedLines, freeMarkers, false)
        : new Map<number, TextLineBox[]>();

    // Strict Rectangle OCR: for markers with cropRect, scan ONLY inside that exact rectangle!
    if (rectMarkers.length > 0 && !shouldCancel?.()) {
      const rectCanvas = document.createElement('canvas');
      for (let rIdx = 0; rIdx < rectMarkers.length; rIdx++) {
        if (shouldCancel?.()) return [];
        const mp = rectMarkers[rIdx];
        const cr = mp.marker.cropRect!;
        const padPx = 3;
        const rx0 = Math.max(0, Math.floor((cr.x / 100) * targetW) - padPx);
        const ry0 = Math.max(0, Math.floor((cr.y / 100) * targetH) - padPx);
        const rx1 = Math.min(targetW, Math.ceil(((cr.x + cr.w) / 100) * targetW) + padPx);
        const ry1 = Math.min(targetH, Math.ceil(((cr.y + cr.h) / 100) * targetH) + padPx);
        const cropW = rx1 - rx0;
        const cropH = ry1 - ry0;
        if (cropW < 12 || cropH < 10) continue;

        const strictMinX = Math.max(0, (cr.x / 100) * targetW - 2);
        const strictMaxX = Math.min(targetW, ((cr.x + cr.w) / 100) * targetW + 2);
        const strictMinY = Math.max(0, (cr.y / 100) * targetH - 2);
        const strictMaxY = Math.min(targetH, ((cr.y + cr.h) / 100) * targetH + 2);

        // Upscale small tight rectangles so DBNet reads even single short words sharply
        const maxSide = Math.max(cropW, cropH);
        const upscale = maxSide < 220 ? 2.0 : maxSide < 420 ? 1.5 : 1.15;
        rectCanvas.width = Math.max(32, Math.round((cropW * upscale) / 32) * 32);
        rectCanvas.height = Math.max(32, Math.round((cropH * upscale) / 32) * 32);
        const rCtx = rectCanvas.getContext('2d', { willReadFrequently: true });
        if (!rCtx) continue;
        rCtx.drawImage(fullCanvas, rx0, ry0, cropW, cropH, 0, 0, rectCanvas.width, rectCanvas.height);

        const runRectDb = async (canvasEl: HTMLCanvasElement) => {
          const { tensor, netW, netH, scaleX, scaleY } = canvasToDbNetTensor(canvasEl);
          const results = await detSession.run({ [detInputName]: tensor });
          const outTensor = results[detOutputName];
          if (!outTensor || !outTensor.data) return [];
          return extractLineBoxesFromDbNetMap(
            outTensor.data as Float32Array,
            netW,
            netH,
            scaleX * (cropW / canvasEl.width),
            scaleY * (cropH / canvasEl.height),
            ry0,
            lum,
            sat,
            targetW,
            targetH,
            { relaxed: true, tileLeftOffset: rx0 }
          );
        };

        let found = await runRectDb(rectCanvas);
        if (shouldCancel?.()) return [];

        if (found.length === 0) {
          const rImg = rCtx.getImageData(0, 0, rectCanvas.width, rectCanvas.height);
          const d = rImg.data;
          let sumLum = 0;
          let samples = 0;
          for (let i = 0; i < d.length; i += 64) {
            sumLum += (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
            samples++;
          }
          const avgLum = samples > 0 ? sumLum / samples : 180;
          if (avgLum < 160) {
            for (let i = 0; i < d.length; i += 4) {
              d[i] = 255 - d[i];
              d[i + 1] = 255 - d[i + 1];
              d[i + 2] = 255 - d[i + 2];
            }
            rCtx.putImageData(rImg, 0, 0);
            found = await runRectDb(rectCanvas);
            if (shouldCancel?.()) return [];
            for (const f of found) f.isDarkBg = true;
          }
        }

        // Keep strictly lines centered inside this user-adjusted rectangle & clip box edges to it
        const strictlyInside: TextLineBox[] = [];
        for (const ln of found) {
          if (ln.cx < strictMinX || ln.cx > strictMaxX || ln.cy < strictMinY || ln.cy > strictMaxY) {
            continue;
          }
          const cx0 = Math.max(strictMinX, ln.x0);
          const cy0 = Math.max(strictMinY, ln.y0);
          const cx1 = Math.min(strictMaxX, ln.x1);
          const cy1 = Math.min(strictMaxY, ln.y1);
          if (cx1 - cx0 < 3 || cy1 - cy0 < 3) continue;
          strictlyInside.push({
            ...ln,
            x0: cx0,
            y0: cy0,
            x1: cx1,
            y1: cy1,
            w: cx1 - cx0,
            h: cy1 - cy0,
            cx: (cx0 + cx1) / 2,
            cy: (cy0 + cy1) / 2,
            freeOwnerId: mp.idx,
          });
        }

        if (strictlyInside.length > 0) {
          const consolidated = consolidateHorizontalLines(strictlyInside, lum, targetW, targetH);
          const ordered = sortReadingOrder(consolidated);
          for (const ol of ordered) ol.freeOwnerId = mp.idx;
          selectedLinesByMarker.set(mp.idx, ordered);
        } else {
          // Last-resort direct crop fallback: if DBNet found no boxes inside a tight single-word rect, pass the rect itself to PP-OCRv4
          const rawCropBox: TextLineBox = {
            x0: strictMinX,
            y0: strictMinY,
            x1: strictMaxX,
            y1: strictMaxY,
            w: strictMaxX - strictMinX,
            h: strictMaxY - strictMinY,
            cx: (strictMinX + strictMaxX) / 2,
            cy: (strictMinY + strictMaxY) / 2,
            score: 0.5,
            isDarkBg: false,
            isInsideBubble: true,
            bgUniformity: 1,
            colorRatio: 0,
            recognizedText: '',
            recConfidence: 0,
            freeOwnerId: mp.idx,
          };
          if (rawCropBox.w >= 14 && rawCropBox.h >= 10 && rawCropBox.h <= 140) {
            selectedLinesByMarker.set(mp.idx, [rawCropBox]);
          }
        }
        onProgress?.(34 + Math.round(((rIdx + 1) / Math.max(1, rectMarkers.length)) * 28));
      }
    }

    // Pass 2 (Rescue): Any non-rect marker with 0 detected lines gets a focused, upscaled, relaxed DBNet scan (+ inverted scan on dark bg)
    const missingMarkers = freeMarkers.filter((mp) => (selectedLinesByMarker.get(mp.idx)?.length || 0) === 0);
    if (missingMarkers.length > 0 && !shouldCancel?.()) {
      const rescueLines: TextLineBox[] = [];
      const rescueCanvas = document.createElement('canvas');
      const upscale = 1.35;

      for (const mp of missingMarkers) {
        if (shouldCancel?.()) return [];
        const cropW = Math.min(targetW, Math.max(480, Math.round(targetW * 0.72)));
        const cropH = Math.min(targetH, 460);
        const sx = Math.max(0, Math.min(targetW - cropW, Math.round(mp.mx - cropW / 2)));
        const sy = Math.max(0, Math.min(targetH - cropH, Math.round(mp.my - cropH / 2)));
        if (cropW < 32 || cropH < 32) continue;

        rescueCanvas.width = Math.max(32, Math.round((cropW * upscale) / 32) * 32);
        rescueCanvas.height = Math.max(32, Math.round((cropH * upscale) / 32) * 32);
        const rCtx = rescueCanvas.getContext('2d', { willReadFrequently: true });
        if (!rCtx) continue;
        rCtx.drawImage(fullCanvas, sx, sy, cropW, cropH, 0, 0, rescueCanvas.width, rescueCanvas.height);

        const runRescueDb = async (canvasEl: HTMLCanvasElement) => {
          const { tensor, netW, netH, scaleX, scaleY } = canvasToDbNetTensor(canvasEl);
          const results = await detSession.run({ [detInputName]: tensor });
          const outTensor = results[detOutputName];
          if (!outTensor || !outTensor.data) return [];
          return extractLineBoxesFromDbNetMap(
            outTensor.data as Float32Array,
            netW,
            netH,
            scaleX * (cropW / canvasEl.width),
            scaleY * (cropH / canvasEl.height),
            sy,
            lum,
            sat,
            targetW,
            targetH,
            { relaxed: true, tileLeftOffset: sx }
          );
        };

        let found = await runRescueDb(rescueCanvas);
        if (shouldCancel?.()) return [];

        // If dark region or faint white text yielded 0 lines, retry on an inverted copy
        if (found.length === 0) {
          const rImg = rCtx.getImageData(0, 0, rescueCanvas.width, rescueCanvas.height);
          const d = rImg.data;
          let sumLum = 0;
          const step = 16;
          let samples = 0;
          for (let i = 0; i < d.length; i += 4 * step) {
            sumLum += (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
            samples++;
          }
          const avgLum = samples > 0 ? sumLum / samples : 180;
          if (avgLum < 155) {
            for (let i = 0; i < d.length; i += 4) {
              d[i] = 255 - d[i];
              d[i + 1] = 255 - d[i + 1];
              d[i + 2] = 255 - d[i + 2];
            }
            rCtx.putImageData(rImg, 0, 0);
            found = await runRescueDb(rescueCanvas);
            if (shouldCancel?.()) return [];
            for (const f of found) f.isDarkBg = true;
          }
        }

        dedupeAppend(rescueLines, found);
      }

      if (rescueLines.length > 0) {
        const rescuedMap = clusterLinesForMarkers(rescueLines, missingMarkers, true);
        for (const [mIdx, lines] of rescuedMap.entries()) {
          if (lines.length > 0) selectedLinesByMarker.set(mIdx, lines);
        }
      }
    }

    onProgress?.(64);
    const linesToRecognize: TextLineBox[] = [];
    for (const mp of markerPts) {
      const kept = selectedLinesByMarker.get(mp.idx);
      if (kept && kept.length > 0) linesToRecognize.push(...kept);
    }

    if (linesToRecognize.length === 0 || shouldCancel?.()) return [];

    await recognizeLinesBatchWithPpOcr(
      recSession,
      dict,
      fullCanvas,
      linesToRecognize,
      (done, total) => onProgress?.(64 + Math.round((done / Math.max(1, total)) * 28)),
      shouldCancel,
      { preserveAllLines: true, maxRecW: 640 }
    );
    if (shouldCancel?.()) return [];

    // Dual-polarity rescue: retry any low-confidence / empty line with flipped dark-bg polarity
    const lowConfLines = linesToRecognize.filter((ln) => {
      const txt = (ln.recognizedText || '').trim();
      const alphaCount = (txt.match(/[a-zA-Z0-9]/g) || []).length;
      return alphaCount === 0 || ln.recConfidence < 0.72;
    });
    if (lowConfLines.length > 0 && !shouldCancel?.()) {
      for (const ln of lowConfLines) {
        if (shouldCancel?.()) return [];
        const flippedLine: TextLineBox = { ...ln, isDarkBg: !ln.isDarkBg };
        const alt = await recognizeLineWithPpOcr(recSession, dict, fullCanvas, flippedLine);
        const origTxt = (ln.recognizedText || '').trim();
        const altTxt = (alt.text || '').trim();
        const origAlpha = (origTxt.match(/[a-zA-Z]/g) || []).length;
        const altAlpha = (altTxt.match(/[a-zA-Z]/g) || []).length;
        const origScore = ln.recConfidence + Math.min(0.12, origAlpha * 0.015);
        const altScore = alt.confidence + Math.min(0.12, altAlpha * 0.015);
        if (altAlpha > 0 && (origAlpha === 0 || altScore > origScore + 0.04)) {
          ln.recognizedText = altTxt;
          ln.recConfidence = alt.confidence;
          ln.isDarkBg = flippedLine.isDarkBg;
        }
      }
    }
    onProgress?.(98);

    const results: ManualMarkerOcrResult[] = [];
    for (const mp of markerPts) {
      const lines = selectedLinesByMarker.get(mp.idx);
      if (!lines || lines.length === 0) continue;
      const text = lines
        .map((l) => (l.recognizedText || '').trim())
        .filter(Boolean)
        .join(' ')
        .trim();
      if (!text) continue;

      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const l of lines) {
        if (l.x0 < x0) x0 = l.x0;
        if (l.y0 < y0) y0 = l.y0;
        if (l.x1 > x1) x1 = l.x1;
        if (l.y1 > y1) y1 = l.y1;
      }

      const lineBoxes = lines.map((l) => ({
        x: Math.max(1, Math.min(99, (l.cx / targetW) * 100)),
        y: Math.max(1, Math.min(99, (l.cy / targetH) * 100)),
        width: Math.max(2, Math.min(95, (l.w / targetW) * 100)),
        height: Math.max(1, Math.min(95, (l.h / targetH) * 100)),
      }));
      const sortedH = lines.map((l) => l.h).sort((a, b) => a - b);
      const medH = sortedH[Math.floor(sortedH.length / 2)] || 20;
      const origFontSizePct = Number(
        Math.max(1.2, Math.min(3.6, ((medH / 1.32) / targetW) * 100)).toFixed(2)
      );

      const boxW = Math.min(94, Math.max(6, ((x1 - x0) / targetW) * 100 * 1.18 + 1.5));
      const boxH = Math.min(94, Math.max(1.2, ((y1 - y0) / targetH) * 100 * 1.18 + 0.3));
      const textCenterX = Math.max(1, Math.min(99, (((x0 + x1) / 2) / targetW) * 100));
      const textCenterY = Math.max(1, Math.min(99, (((y0 + y1) / 2) / targetH) * 100));

      results.push({
        markerId: mp.marker.id,
        text,
        x: mp.marker.x,
        y: mp.marker.y,
        textCenterX,
        textCenterY,
        width: boxW,
        height: boxH,
        lineBoxes,
        origFontSizePct,
        origLineCount: lines.length,
      });
    }

    return results;
  });
}
