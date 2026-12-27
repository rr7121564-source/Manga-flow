import * as ort from 'onnxruntime-web';

/**
 * Optional local ONNX Inpainting Service (MI-GAN compatible, 512x512).
 *
 * Hybrid Strategy:
 * - Solid white/black/flat speech bubbles bypass ONNX completely and use the
 *   fast classical cleaner in `magicWand.ts` (~0.05s per bubble).
 * - Complex artwork / gradient / screentone / SFX regions (`hasTexturedArtBg`)
 *   and manual lasso selections invoke this model when available.
 *
 * Model lookup order:
 * 1. `localStorage.getItem('mangaFlow_inpaintModelUrl')`
 * 2. `/models/migan.onnx`
 *
 * If the model is missing or fails to load, every entry point returns `null`
 * so callers seamlessly fall back to the classical inpainting engine.
 */

export const INPAINT_MODEL_STORAGE_KEY = 'mangaFlow_inpaintModelUrl';
export const DEFAULT_INPAINT_MODEL_URL = '/models/migan.onnx';

const MODEL_INPUT_SIZE = 512;

let cachedSession: ort.InferenceSession | null = null;
let cachedSessionUrl: string | null = null;
let initPromise: Promise<ort.InferenceSession | null> | null = null;
const availabilityCache = new Map<string, boolean>();

export function getInpaintModelUrl(): string {
  try {
    const custom = localStorage.getItem(INPAINT_MODEL_STORAGE_KEY);
    if (custom && custom.trim()) {
      return custom.trim();
    }
  } catch {
    // Ignore storage access failures (e.g., SSR/restricted webviews)
  }
  return DEFAULT_INPAINT_MODEL_URL;
}

export function clearOnnxInpaintCache(): void {
  cachedSession = null;
  cachedSessionUrl = null;
  initPromise = null;
  availabilityCache.clear();
}

export async function isOnnxInpaintModelAvailable(url: string = getInpaintModelUrl()): Promise<boolean> {
  if (availabilityCache.has(url)) {
    return availabilityCache.get(url) === true;
  }
  if (typeof fetch !== 'function') {
    availabilityCache.set(url, false);
    return false;
  }

  try {
    const res = await fetch(url, { method: 'HEAD' });
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Avoid treating SPA index.html fallbacks (200 text/html) as a valid ONNX file
    const looksLikeHtml = contentType.includes('text/html');
    const available = res.ok && !looksLikeHtml;
    availabilityCache.set(url, available);
    return available;
  } catch {
    availabilityCache.set(url, false);
    return false;
  }
}

const ONNX_INPAINT_CACHE_NAME = 'mangaflow-onnx-models-v1';

async function getOrCreateInpaintSession(): Promise<ort.InferenceSession | null> {
  const url = getInpaintModelUrl();
  if (cachedSession && cachedSessionUrl === url) {
    return cachedSession;
  }
  if (initPromise && cachedSessionUrl === url) {
    return initPromise;
  }

  cachedSessionUrl = url;
  initPromise = (async () => {
    // 1. Try local Cache Storage first so 26.8MB migan.onnx downloads only ONCE
    let bytes: Uint8Array | null = null;
    if (typeof caches !== 'undefined') {
      try {
        const cache = await caches.open(ONNX_INPAINT_CACHE_NAME);
        const cachedResp = await cache.match(url);
        if (cachedResp && cachedResp.ok) {
          const ab = await cachedResp.arrayBuffer();
          if (ab.byteLength >= 1024) {
            bytes = new Uint8Array(ab);
          }
        }
      } catch {
        // Ignore Cache API access errors
      }
    }

    if (!bytes) {
      const available = await isOnnxInpaintModelAvailable(url);
      if (!available) return null;

      try {
        const response = await fetch(url);
        if (!response.ok) return null;
        const ab = await response.arrayBuffer();
        if (ab.byteLength < 1024) return null;
        bytes = new Uint8Array(ab);
        if (typeof caches !== 'undefined') {
          try {
            const cache = await caches.open(ONNX_INPAINT_CACHE_NAME);
            await cache.put(
              url,
              new Response(ab.slice(0), {
                headers: { 'Content-Type': 'application/octet-stream' },
              })
            );
          } catch {
            // Ignore cache quota failures
          }
        }
      } catch (err) {
        console.warn('[onnxInpaintService] Failed to fetch ONNX inpainting model:', err);
        availabilityCache.set(url, false);
        return null;
      }
    }

    try {
      const session = await ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'basic',
      });
      cachedSession = session;
      console.info('[MI-GAN] ONNX inpainting model loaded successfully:', url);
      return session;
    } catch (err) {
      console.warn('[onnxInpaintService] Failed to initialize ONNX inpainting model:', err);
      availabilityCache.set(url, false);
      return null;
    } finally {
      initPromise = null;
    }
  })();

  return initPromise;
}

function buildInputTensors(
  session: ort.InferenceSession,
  imgData: ImageData,
  maskBinaryKeep: Uint8Array,
  size: number,
  forceDtype?: 'uint8' | 'float32'
): Record<string, ort.Tensor> {
  const pixels = size * size;
  const src = imgData.data;

  const inputNames = session.inputNames || [];
  const imageName = inputNames.find((n) => n.toLowerCase().includes('image')) || inputNames[0] || 'image';
  const maskName = inputNames.find((n) => n.toLowerCase().includes('mask')) || inputNames[1] || 'mask';

  const imgMeta = (session as any).inputMetadata?.[imageName];
  const maskMeta = (session as any).inputMetadata?.[maskName];
  const imgMetaType = String(imgMeta?.type || '').toLowerCase();
  const maskMetaType = String(maskMeta?.type || '').toLowerCase();
  // Default to `uint8` for official `migan_pipeline_v2.onnx` (because ORT WASM often omits inputMetadata.type!)
  const useUint8Image = forceDtype
    ? forceDtype === 'uint8'
    : imgMetaType !== 'float32' && imgMetaType !== 'float';
  const useUint8Mask = forceDtype
    ? forceDtype === 'uint8'
    : maskMetaType !== 'float32' && maskMetaType !== 'float';

  let imageTensor: ort.Tensor;
  if (useUint8Image) {
    const data = new Uint8Array(3 * pixels);
    for (let i = 0; i < pixels; i++) {
      const off = i * 4;
      data[i] = src[off];
      data[pixels + i] = src[off + 1];
      data[2 * pixels + i] = src[off + 2];
    }
    imageTensor = new ort.Tensor('uint8', data, [1, 3, size, size]);
  } else {
    // Standard MI-GAN float32 normalization: [-1, 1] with masked region zeroed
    const data = new Float32Array(3 * pixels);
    for (let i = 0; i < pixels; i++) {
      const off = i * 4;
      const keep = maskBinaryKeep[i] === 1;
      data[i] = keep ? (src[off] / 127.5) - 1.0 : 0.0;
      data[pixels + i] = keep ? (src[off + 1] / 127.5) - 1.0 : 0.0;
      data[2 * pixels + i] = keep ? (src[off + 2] / 127.5) - 1.0 : 0.0;
    }
    imageTensor = new ort.Tensor('float32', data, [1, 3, size, size]);
  }

  let maskTensor: ort.Tensor;
  if (useUint8Mask) {
    const mData = new Uint8Array(pixels);
    for (let i = 0; i < pixels; i++) {
      mData[i] = maskBinaryKeep[i] === 1 ? 255 : 0;
    }
    maskTensor = new ort.Tensor('uint8', mData, [1, 1, size, size]);
  } else {
    const mData = new Float32Array(pixels);
    for (let i = 0; i < pixels; i++) {
      mData[i] = maskBinaryKeep[i] === 1 ? 1.0 : 0.0;
    }
    maskTensor = new ort.Tensor('float32', mData, [1, 1, size, size]);
  }

  return {
    [imageName]: imageTensor,
    [maskName]: maskTensor,
  };
}

function decodeOutputToImageData(output: ort.Tensor, size: number): ImageData {
  const out = new ImageData(size, size);
  const dst = out.data;
  const raw = output.data as Uint8Array | Float32Array;
  const pixels = size * size;
  const isUint8 = output.type === 'uint8';

  for (let i = 0; i < pixels; i++) {
    const off = i * 4;
    if (isUint8) {
      dst[off] = raw[i];
      dst[off + 1] = raw[pixels + i];
      dst[off + 2] = raw[2 * pixels + i];
    } else {
      const rVal = raw[i];
      const gVal = raw[pixels + i];
      const bVal = raw[2 * pixels + i];
      // Support both [0, 1] / [-1, 1] and [0, 255] float outputs safely
      const isSigned = rVal < -0.05 || gVal < -0.05 || bVal < -0.05;
      const toByte = (v: number) => {
        if (isSigned) return Math.max(0, Math.min(255, Math.round((v + 1.0) * 127.5)));
        if (v <= 1.5) return Math.max(0, Math.min(255, Math.round(v * 255)));
        return Math.max(0, Math.min(255, Math.round(v)));
      };
      dst[off] = toByte(rVal);
      dst[off + 1] = toByte(gVal);
      dst[off + 2] = toByte(bVal);
    }
    dst[off + 3] = 255;
  }
  return out;
}

function loadImageElement(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith('blob:') && !src.startsWith('data:')) {
      img.crossOrigin = 'Anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export interface OnnxInpaintPatchOptions {
  /** Source full manga/webtoon page image */
  sourceImg: HTMLImageElement;
  /** Target patch rectangle in page percentage coordinates (0-100) */
  patchRect: { x: number; y: number; w: number; h: number };
  /** PNG/dataURL patch whose alpha channel (> 12) marks pixels to inpaint */
  maskPatchDataUrl: string;
  /** Extra context padding fraction around patchRect (default 0.35) */
  contextPadRatio?: number;
}

/**
 * Runs optional MI-GAN ONNX inpainting on a masked artwork patch and returns a
 * tight PNG data URL keeping the exact original alpha mask so surrounding art is untouched.
 * Returns `null` if the model is unavailable or inference fails.
 */
export async function tryOnnxInpaintOnCanvasPatch({
  sourceImg,
  patchRect,
  maskPatchDataUrl,
  contextPadRatio = 0.35,
}: OnnxInpaintPatchOptions): Promise<string | null> {
  const session = await getOrCreateInpaintSession();
  if (!session) return null;

  const maskImg = await loadImageElement(maskPatchDataUrl);
  if (!maskImg) return null;

  try {
    const natW = sourceImg.naturalWidth || sourceImg.width;
    const natH = sourceImg.naturalHeight || sourceImg.height;
    if (!natW || !natH) return null;

    const px = Math.max(0, Math.floor((patchRect.x / 100) * natW));
    const py = Math.max(0, Math.floor((patchRect.y / 100) * natH));
    const pw = Math.max(1, Math.min(natW - px, Math.ceil((patchRect.w / 100) * natW)));
    const ph = Math.max(1, Math.min(natH - py, Math.ceil((patchRect.h / 100) * natH)));

    const padPx = Math.max(24, Math.min(180, Math.round(Math.max(pw, ph) * contextPadRatio)));
    const ctxX = Math.max(0, px - padPx);
    const ctxY = Math.max(0, py - padPx);
    const ctxW = Math.min(natW - ctxX, pw + (px - ctxX) + padPx);
    const ctxH = Math.min(natH - ctxY, ph + (py - ctxY) + padPx);

    // 1. Prepare 512x512 RGB context canvas
    const imgCanvas = document.createElement('canvas');
    imgCanvas.width = MODEL_INPUT_SIZE;
    imgCanvas.height = MODEL_INPUT_SIZE;
    const imgCtx = imgCanvas.getContext('2d', { willReadFrequently: true });
    if (!imgCtx) return null;
    imgCtx.drawImage(sourceImg, ctxX, ctxY, ctxW, ctxH, 0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
    const ctxImageData = imgCtx.getImageData(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);

    // 2. Prepare 512x512 mask canvas (1 = keep background, 0 = inpaint text/halo)
    const mCanvas = document.createElement('canvas');
    mCanvas.width = MODEL_INPUT_SIZE;
    mCanvas.height = MODEL_INPUT_SIZE;
    const mCtx = mCanvas.getContext('2d', { willReadFrequently: true });
    if (!mCtx) return null;
    mCtx.clearRect(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE);
    const relX = ((px - ctxX) / ctxW) * MODEL_INPUT_SIZE;
    const relY = ((py - ctxY) / ctxH) * MODEL_INPUT_SIZE;
    const relW = (pw / ctxW) * MODEL_INPUT_SIZE;
    const relH = (ph / ctxH) * MODEL_INPUT_SIZE;
    mCtx.drawImage(maskImg, relX, relY, relW, relH);
    const mData = mCtx.getImageData(0, 0, MODEL_INPUT_SIZE, MODEL_INPUT_SIZE).data;

    const total = MODEL_INPUT_SIZE * MODEL_INPUT_SIZE;
    const maskKeep = new Uint8Array(total);
    let maskedCount = 0;
    for (let i = 0; i < total; i++) {
      const alpha = mData[i * 4 + 3];
      if (alpha > 12) {
        maskKeep[i] = 0;
        maskedCount++;
      } else {
        maskKeep[i] = 1;
      }
    }
    if (maskedCount === 0) return null;

    // 3. Execute ONNX inference (defaults to uint8 for migan_pipeline_v2.onnx; retries float32 if custom model needs it)
    let results: ort.InferenceSession.OnnxValueMapType;
    try {
      const feeds = buildInputTensors(session, ctxImageData, maskKeep, MODEL_INPUT_SIZE, 'uint8');
      results = await session.run(feeds);
    } catch (uint8Err) {
      console.warn('[MI-GAN] uint8 run failed, retrying float32:', uint8Err);
      const feedsFloat = buildInputTensors(session, ctxImageData, maskKeep, MODEL_INPUT_SIZE, 'float32');
      results = await session.run(feedsFloat);
    }
    const outputName = session.outputNames?.[0];
    const outputTensor = outputName ? results[outputName] : Object.values(results)[0];
    if (!outputTensor) return null;
    console.info('[MI-GAN] Applied ONNX inpainting on artwork patch');

    const outImageData = decodeOutputToImageData(outputTensor, MODEL_INPUT_SIZE);
    imgCtx.putImageData(outImageData, 0, 0);

    // 4. Composite back to exact tight patch size using original mask alpha
    const outCanvas = document.createElement('canvas');
    outCanvas.width = maskImg.naturalWidth || maskImg.width || pw;
    outCanvas.height = maskImg.naturalHeight || maskImg.height || ph;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return null;

    outCtx.drawImage(imgCanvas, relX, relY, relW, relH, 0, 0, outCanvas.width, outCanvas.height);
    outCtx.globalCompositeOperation = 'destination-in';
    outCtx.drawImage(maskImg, 0, 0, outCanvas.width, outCanvas.height);
    outCtx.globalCompositeOperation = 'source-over';

    return outCanvas.toDataURL('image/png');
  } catch (err) {
    console.warn('[onnxInpaintService] Inference failed, falling back to classical cleaner:', err);
    return null;
  }
}
