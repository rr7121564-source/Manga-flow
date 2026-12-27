
import { tryOnnxInpaintOnCanvasPatch } from './onnxInpaintService';

export interface BubbleBounds {
  x: number; // Center X %
  y: number; // Center Y %
  width: number; // Width %
  height: number; // Height %
  polygonPoints?: { x: number; y: number }[];
  sampledColor?: string; // Exact RGB color sampled at tap location
  isDark?: boolean;
  autoTextColor?: string; // '#000000' or '#FFFFFF'
}

// --- MAGIC WAND (Auto Selection) ---

export const detectBubbleArea = async (
  imageUrl: string,
  clickXPercent: number,
  clickYPercent: number
): Promise<BubbleBounds | null> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
      img.crossOrigin = "Anonymous";
    }
    img.src = imageUrl;

    img.onload = () => {
      const canvas = document.createElement('canvas');
      const w = img.width;
      const h = img.height;
      canvas.width = w;
      canvas.height = h;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject("Could not get canvas context");
        return;
      }

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      let startX = Math.floor((clickXPercent / 100) * w);
      let startY = Math.floor((clickYPercent / 100) * h);

      const width = w;
      const height = h;

      // Sample starting pixel RGB
      let startIdx = (startY * width + startX) * 4;
      let sR = data[startIdx];
      let sG = data[startIdx + 1];
      let sB = data[startIdx + 2];

      const getBrightness = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

      // Check if pixel is likely bubble background or if we tapped directly on a dark character in a light bubble
      const isLikelyLetter = (r: number, g: number, b: number) => {
        // If high contrast against surrounding background
        return getBrightness(r, g, b) < 90;
      };

      if (isLikelyLetter(sR, sG, sB)) {
        // Spiral search up to 25px around tap point to find bubble background
        let found = false;
        for (let r = 1; r <= 25; r += 2) {
          for (let dx = -r; dx <= r; dx += r) {
            for (let dy = -r; dy <= r; dy += r) {
              const testX = Math.max(0, Math.min(w - 1, startX + dx));
              const testY = Math.max(0, Math.min(h - 1, startY + dy));
              const tIdx = (testY * width + testX) * 4;
              const tr = data[tIdx];
              const tg = data[tIdx + 1];
              const tb = data[tIdx + 2];
              if (!isLikelyLetter(tr, tg, tb)) {
                startX = testX;
                startY = testY;
                sR = tr;
                sG = tg;
                sB = tb;
                found = true;
                break;
              }
            }
            if (found) break;
          }
          if (found) break;
        }
      }

      // Sample average color in 5x5 box around start pixel for super stable background color detection
      let sumR = 0, sumG = 0, sumB = 0, sampleCount = 0;
      for (let sy = -2; sy <= 2; sy++) {
        for (let sx = -2; sx <= 2; sx++) {
          const px = Math.max(0, Math.min(w - 1, startX + sx));
          const py = Math.max(0, Math.min(h - 1, startY + sy));
          const pIdx = (py * width + px) * 4;
          sumR += data[pIdx];
          sumG += data[pIdx + 1];
          sumB += data[pIdx + 2];
          sampleCount++;
        }
      }

      const avgR = Math.round(sumR / sampleCount);
      const avgG = Math.round(sumG / sampleCount);
      const avgB = Math.round(sumB / sampleCount);
      const brightness = getBrightness(avgR, avgG, avgB);
      const isDark = brightness < 128;

      const sampledColor = `rgb(${avgR}, ${avgG}, ${avgB})`;
      const autoTextColor = isDark ? '#FFFFFF' : '#000000';

      const isBubbleColor = (x: number, y: number) => {
        const index = (y * width + x) * 4;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        const dist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
        return dist < 85 || (brightness > 180 && getBrightness(r, g, b) > 165);
      };

      let minX = w, maxX = 0, minY = h, maxY = 0;
      const stack = [[startX, startY]];
      const visited = new Set<number>();

      let pixelCount = 0;
      const maxPixels = w * h * 0.5;

      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        const indexKey = cy * width + cx;

        if (visited.has(indexKey)) continue;
        visited.add(indexKey);

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        pixelCount++;
        if (pixelCount > maxPixels) break;

        const neighbors = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];

        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
             const nIdx = ny * width + nx;
             if (!visited.has(nIdx) && isBubbleColor(nx, ny)) {
                stack.push([nx, ny]);
             }
          }
        }
      }

      if (minX > maxX || minY > maxY) {
        resolve(null);
        return;
      }

      const pixelWidth = maxX - minX;
      const pixelHeight = maxY - minY;
      const centerX = minX + (pixelWidth / 2);
      const centerY = minY + (pixelHeight / 2);

      // Radial Contour Tracing (48 directions) to get 100% exact matching contracted bubble shape
      const numAngles = 48;
      const polygonPoints: { x: number; y: number }[] = [];

      for (let i = 0; i < numAngles; i++) {
        const angle = (i / numAngles) * 2 * Math.PI;
        const dirX = Math.cos(angle);
        const dirY = Math.sin(angle);

        // Raycast from center outwards
        let lastInX = centerX;
        let lastInY = centerY;
        const maxStep = Math.max(pixelWidth, pixelHeight);

        for (let step = 1; step <= maxStep; step += 1.5) {
          const testX = Math.round(centerX + dirX * step);
          const testY = Math.round(centerY + dirY * step);

          if (testX < 0 || testX >= width || testY < 0 || testY >= height) break;

          const key = testY * width + testX;
          if (visited.has(key)) {
            lastInX = testX;
            lastInY = testY;
          } else {
            break; // Hit the bubble border!
          }
        }

        // Contract 8% inward from outer border so the white fill stays slightly smaller than the outer bubble line
        const rMax = Math.sqrt(Math.pow(lastInX - centerX, 2) + Math.pow(lastInY - centerY, 2));
        const rInset = Math.max(0, rMax * 0.92 - 2); // 92% distance, minus 2px safety margin

        const insetX = centerX + dirX * rInset;
        const insetY = centerY + dirY * rInset;

        polygonPoints.push({
          x: Math.max(0, Math.min(100, (insetX / w) * 100)),
          y: Math.max(0, Math.min(100, (insetY / h) * 100))
        });
      }

      const result: BubbleBounds = {
        x: (centerX / w) * 100,
        y: (centerY / h) * 100,
        width: (pixelWidth / w) * 100,
        height: (pixelHeight / h) * 100,
        polygonPoints,
        sampledColor,
        isDark,
        autoTextColor
      };

      resolve(result);
    };

    img.onerror = (e) => reject(e);
  });
};

// --- CONTENT AWARE FILL (Inpainting) ---

export const performInpainting = async (
    imageUrl: string,
    lassoPoints: {x: number, y: number}[], // Percentages
    pageWidth: number,
    pageHeight: number
): Promise<{ blobUrl: string, x: number, y: number, width: number, height: number } | null> => {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = "Anonymous";
        img.src = imageUrl;
        
        img.onload = async () => {
            // 1. Calculate Bounding Box of the Lasso
            let minX = 100, maxX = 0, minY = 100, maxY = 0;
            lassoPoints.forEach(p => {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
            });

            // Add slight padding to context to allow sampling from outside
            const pad = 2; // percent
            minX = Math.max(0, minX - pad);
            maxX = Math.min(100, maxX + pad);
            minY = Math.max(0, minY - pad);
            maxY = Math.min(100, maxY + pad);

            const patchW = Math.ceil(((maxX - minX) / 100) * img.naturalWidth);
            const patchH = Math.ceil(((maxY - minY) / 100) * img.naturalHeight);
            
            if (patchW <= 0 || patchH <= 0) {
                resolve(null);
                return;
            }

            // 2. Setup Canvas
            const canvas = document.createElement('canvas');
            canvas.width = patchW;
            canvas.height = patchH;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) { resolve(null); return; }

            const sourceX = (minX / 100) * img.naturalWidth;
            const sourceY = (minY / 100) * img.naturalHeight;

            // Draw the specific image chunk
            ctx.drawImage(img, -sourceX, -sourceY);

            // 3. Create Mask
            const maskCanvas = document.createElement('canvas');
            maskCanvas.width = patchW;
            maskCanvas.height = patchH;
            const mCtx = maskCanvas.getContext('2d');
            if(!mCtx) { resolve(null); return; }

            // Draw Lasso Shape relative to this patch
            mCtx.beginPath();
            if (lassoPoints.length > 0) {
                const startX = ((lassoPoints[0].x - minX) / (maxX - minX)) * patchW;
                const startY = ((lassoPoints[0].y - minY) / (maxY - minY)) * patchH;
                mCtx.moveTo(startX, startY);
                
                for(let i=1; i<lassoPoints.length; i++) {
                    const px = ((lassoPoints[i].x - minX) / (maxX - minX)) * patchW;
                    const py = ((lassoPoints[i].y - minY) / (maxY - minY)) * patchH;
                    mCtx.lineTo(px, py);
                }
            }
            mCtx.closePath();
            mCtx.fillStyle = '#FF0000';
            mCtx.fill();

            // 4. Hybrid Inpainting: Optional MI-GAN ONNX model first, upgraded multi-pass weighted harmonic fill fallback
            const imgData = ctx.getImageData(0, 0, patchW, patchH);
            const maskData = mCtx.getImageData(0, 0, patchW, patchH);
            const pixels = imgData.data; // R,G,B,A
            const maskPixels = maskData.data; // R,G,B,A (Red = mask)
            const width = patchW;
            const height = patchH;

            // Preserve original binary mask for optional ONNX call and post-smoothing
            const originalMask = new Uint8Array(width * height);
            for (let i = 0; i < width * height; i++) {
                originalMask[i] = maskPixels[i * 4] > 128 ? 1 : 0;
            }

            let onnxApplied = false;
            try {
                const onnxMaskDataUrl = maskCanvas.toDataURL('image/png');
                const onnxResultUrl = await tryOnnxInpaintOnCanvasPatch({
                    sourceImg: img,
                    patchRect: {
                        x: minX,
                        y: minY,
                        w: maxX - minX,
                        h: maxY - minY,
                    },
                    maskPatchDataUrl: onnxMaskDataUrl,
                });
                if (onnxResultUrl) {
                    const onnxImg = await new Promise<HTMLImageElement | null>((resImg) => {
                        const im = new Image();
                        im.onload = () => resImg(im);
                        im.onerror = () => resImg(null);
                        im.src = onnxResultUrl;
                    });
                    if (onnxImg) {
                        ctx.drawImage(onnxImg, 0, 0, patchW, patchH);
                        onnxApplied = true;
                    }
                }
            } catch {
                // Fall back silently to classical harmonic fill
            }

            if (!onnxApplied) {
                const isMasked = (idx: number) => maskPixels[idx * 4] > 128;
                const isRealBorder = new Uint8Array(width * height);
                for (let i = 0; i < width * height; i++) {
                    if (!originalMask[i]) isRealBorder[i] = 1;
                }

                // Initialize boundary queue (4-way adjacent to unmasked pixels)
                const queue: number[] = [];
                const queued = new Uint8Array(width * height);
                for (let y = 0; y < height; y++) {
                    for (let x = 0; x < width; x++) {
                        const idx = y * width + x;
                        if (isMasked(idx)) {
                            const touchesValid =
                                (x > 0 && !isMasked(idx - 1)) ||
                                (x < width - 1 && !isMasked(idx + 1)) ||
                                (y > 0 && !isMasked(idx - width)) ||
                                (y < height - 1 && !isMasked(idx + width));
                            if (touchesValid) {
                                queue.push(idx);
                                queued[idx] = 1;
                            }
                        }
                    }
                }

                // Pass 1: Boundary-weighted 5x5 harmonic propagation (gives 2.5x weight to real artwork pixels)
                let head = 0;
                const MAX_ITERATIONS = patchW * patchH * 2;
                let iterations = 0;
                while (head < queue.length && iterations < MAX_ITERATIONS) {
                    const idx = queue[head++];
                    if (!isMasked(idx)) continue;
                    iterations++;

                    const x = idx % width;
                    const y = (idx / width) | 0;
                    let rSum = 0, gSum = 0, bSum = 0, wSum = 0;

                    for (let dy = -2; dy <= 2; dy++) {
                        const ny = y + dy;
                        if (ny < 0 || ny >= height) continue;
                        const rowOff = ny * width;
                        for (let dx = -2; dx <= 2; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = x + dx;
                            if (nx < 0 || nx >= width) continue;
                            const nIdx = rowOff + nx;
                            if (!isMasked(nIdx)) {
                                const distSq = dx * dx + dy * dy;
                                const weight = (1 / distSq) * (isRealBorder[nIdx] ? 2.5 : 1.0);
                                const pOff = nIdx * 4;
                                rSum += pixels[pOff] * weight;
                                gSum += pixels[pOff + 1] * weight;
                                bSum += pixels[pOff + 2] * weight;
                                wSum += weight;
                            }
                        }
                    }

                    if (wSum > 0) {
                        const offset = idx * 4;
                        pixels[offset] = Math.round(rSum / wSum);
                        pixels[offset + 1] = Math.round(gSum / wSum);
                        pixels[offset + 2] = Math.round(bSum / wSum);
                        pixels[offset + 3] = 255;
                        maskPixels[offset] = 0;

                        const n4 = [
                            x > 0 ? idx - 1 : -1,
                            x < width - 1 ? idx + 1 : -1,
                            y > 0 ? idx - width : -1,
                            y < height - 1 ? idx + width : -1,
                        ];
                        for (const nIdx of n4) {
                            if (nIdx >= 0 && isMasked(nIdx) && !queued[nIdx]) {
                                queued[nIdx] = 1;
                                queue.push(nIdx);
                            }
                        }
                    }
                }

                // Pass 2: Iterative Laplace smoothing inside masked region only to eliminate directional seams
                const smoothPasses = Math.min(8, Math.max(3, Math.round(Math.min(width, height) / 36)));
                const tmp = new Uint8ClampedArray(pixels.length);
                for (let pass = 0; pass < smoothPasses; pass++) {
                    tmp.set(pixels);
                    for (let y = 1; y < height - 1; y++) {
                        const rowOff = y * width;
                        for (let x = 1; x < width - 1; x++) {
                            const idx = rowOff + x;
                            if (!originalMask[idx]) continue;
                            const nLeft = (idx - 1) * 4;
                            const nRight = (idx + 1) * 4;
                            const nUp = (idx - width) * 4;
                            const nDown = (idx + width) * 4;
                            const pOff = idx * 4;
                            tmp[pOff] = (pixels[nLeft] + pixels[nRight] + pixels[nUp] + pixels[nDown]) >> 2;
                            tmp[pOff + 1] = (pixels[nLeft + 1] + pixels[nRight + 1] + pixels[nUp + 1] + pixels[nDown + 1]) >> 2;
                            tmp[pOff + 2] = (pixels[nLeft + 2] + pixels[nRight + 2] + pixels[nUp + 2] + pixels[nDown + 2]) >> 2;
                        }
                    }
                    pixels.set(tmp);
                }

                ctx.putImageData(imgData, 0, 0);
            }

                    canvas.toBlob((blob) => {
                if (blob) {
                    const url = URL.createObjectURL(blob);
                    resolve({
                        blobUrl: url,
                        x: minX,
                        y: minY,
                        width: maxX - minX,
                        height: maxY - minY
                    });
                } else {
                    resolve(null);
                }
            }, 'image/png');
        };
        img.onerror = () => resolve(null);
    });
};

export interface DetectedBubbleCandidate {
    x: number; // Center X %
    y: number; // Center Y %
    width: number; // Width %
    height: number; // Height %
    isDark: boolean;
}

/**
 * Offline Long-Page Virtual Sliding-Window Speech Bubble Detector
 * Scans Webtoon/Manga pages of any height (including 10,000px - 25,000px strips)
 * by evaluating enclosed bright/dark regions that contain high-contrast text strokes inside their core.
 */
export const autoDetectPageBubbles = async (imageUrl: string): Promise<DetectedBubbleCandidate[]> => {
    return new Promise((resolve) => {
        const img = new Image();
        if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
            img.crossOrigin = 'Anonymous';
        }
        img.src = imageUrl;

        img.onload = () => {
            try {
                const natW = img.naturalWidth || img.width;
                const natH = img.naturalHeight || img.height;
                if (!natW || !natH) {
                    resolve([]);
                    return;
                }

                // Scale width to fixed 500px for ultra-fast, consistent morphological scanning across long strips
                const targetW = Math.min(520, natW);
                const scaleFactor = targetW / natW;
                const targetH = Math.max(1, Math.round(natH * scaleFactor));

                const canvas = document.createElement('canvas');
                canvas.width = targetW;
                canvas.height = targetH;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                if (!ctx) {
                    resolve([]);
                    return;
                }

                ctx.drawImage(img, 0, 0, targetW, targetH);

                // Process in virtual chunks of up to 1400px height with 220px overlap so long webtoons never lose accuracy
                const chunkHeight = 1400;
                const overlap = 220;
                const rawCandidates: DetectedBubbleCandidate[] = [];

                for (let chunkTop = 0; chunkTop < targetH; chunkTop += (chunkHeight - overlap)) {
                    const currentChunkH = Math.min(chunkHeight, targetH - chunkTop);
                    if (currentChunkH < 40) break;

                    const imgData = ctx.getImageData(0, chunkTop, targetW, currentChunkH);
                    const data = imgData.data;

                    // Precompute luminance & saturation map for this chunk
                    const lum = new Uint8Array(targetW * currentChunkH);
                    const lowSat = new Uint8Array(targetW * currentChunkH);

                    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
                        const r = data[i];
                        const g = data[i + 1];
                        const b = data[i + 2];
                        lum[p] = (r * 299 + g * 587 + b * 114) / 1000;
                        const maxC = Math.max(r, g, b);
                        const minC = Math.min(r, g, b);
                        lowSat[p] = (maxC - minC) < 28 ? 1 : 0;
                    }

                    const visited = new Uint8Array(targetW * currentChunkH);
                    const stepX = Math.max(4, Math.floor(targetW / 48));
                    const stepY = Math.max(4, Math.floor(targetW / 48));

                    // Reusable BFS queue
                    const queueX = new Int32Array(targetW * currentChunkH);
                    const queueY = new Int32Array(targetW * currentChunkH);

                    for (let sy = 10; sy < currentChunkH - 10; sy += stepY) {
                        for (let sx = 12; sx < targetW - 12; sx += stepX) {
                            const startIdx = sy * targetW + sx;
                            if (visited[startIdx]) continue;

                            // Must be a clean neutral bright white bubble pixel (lum >= 238, low saturation)
                            if (lum[startIdx] < 238 || !lowSat[startIdx]) continue;

                            let head = 0;
                            let tail = 0;
                            queueX[tail] = sx;
                            queueY[tail] = sy;
                            tail++;
                            visited[startIdx] = 1;

                            let minX = sx, maxX = sx, minY = sy, maxY = sy;
                            let touchesLeftRight = false;
                            let touchesChunkTopBottom = false;
                            const maxBubblePixels = Math.floor(targetW * targetW * 0.55);

                            while (head < tail) {
                                const cx = queueX[head];
                                const cy = queueY[head];
                                head++;

                                if (cx < minX) minX = cx;
                                if (cx > maxX) maxX = cx;
                                if (cy < minY) minY = cy;
                                if (cy > maxY) maxY = cy;

                                if (cx <= 2 || cx >= targetW - 3) touchesLeftRight = true;
                                if ((chunkTop === 0 && cy <= 2) || (chunkTop + currentChunkH >= targetH && cy >= currentChunkH - 3)) {
                                    touchesChunkTopBottom = true;
                                }

                                if (tail >= maxBubblePixels) break;

                                // 4-connected neighbors
                                const nCoords = [
                                    cx + 1, cy,
                                    cx - 1, cy,
                                    cx, cy + 1,
                                    cx, cy - 1
                                ];
                                for (let k = 0; k < 8; k += 2) {
                                    const nx = nCoords[k];
                                    const ny = nCoords[k + 1];
                                    if (nx >= 0 && nx < targetW && ny >= 0 && ny < currentChunkH) {
                                        const nIdx = ny * targetW + nx;
                                        if (!visited[nIdx] && lum[nIdx] >= 232 && lowSat[nIdx]) {
                                            visited[nIdx] = 1;
                                            queueX[tail] = nx;
                                            queueY[tail] = ny;
                                            tail++;
                                        }
                                    }
                                }
                            }

                            const pixelCount = tail;
                            const bw = maxX - minX + 1;
                            const bh = maxY - minY + 1;

                            // Filter out background gutters / full-width panels / tiny specks
                            if (touchesLeftRight || touchesChunkTopBottom) continue;
                            if (pixelCount >= maxBubblePixels) continue;

                            const widthPct = (bw / targetW) * 100;
                            const heightRelativeToWidth = (bh / targetW) * 100;

                            // Speech bubble width is typically 9% to 78% of page width, and height 4.5% to 75% of page width
                            if (widthPct < 9 || widthPct > 78) continue;
                            if (heightRelativeToWidth < 4.5 || heightRelativeToWidth > 75) continue;

                            const aspect = bw / bh;
                            if (aspect < 0.25 || aspect > 5.2) continue;

                            const bboxArea = bw * bh;
                            const fillRatio = pixelCount / bboxArea;
                            // A bubble + internal text holes has fillRatio between 0.38 and 0.96
                            if (fillRatio < 0.38 || fillRatio > 0.97) continue;

                            // Rule 2: Verify high-contrast text characters inside the core (inner 64% box)
                            const coreX0 = Math.floor(minX + bw * 0.18);
                            const coreX1 = Math.ceil(maxX - bw * 0.18);
                            const coreY0 = Math.floor(minY + bh * 0.20);
                            const coreY1 = Math.ceil(maxY - bh * 0.20);

                            let darkTextPixels = 0;
                            let brightCorePixels = 0;
                            let horizontalTransitions = 0;
                            const coreArea = Math.max(1, (coreX1 - coreX0) * (coreY1 - coreY0));

                            for (let y = coreY0; y <= coreY1; y++) {
                                let prevIsDark = false;
                                for (let x = coreX0; x <= coreX1; x++) {
                                    const idx = y * targetW + x;
                                    const l = lum[idx];
                                    const isDarkPx = l < 135;
                                    if (isDarkPx) {
                                        darkTextPixels++;
                                    } else if (l >= 225) {
                                        brightCorePixels++;
                                    }
                                    if (isDarkPx !== prevIsDark) {
                                        horizontalTransitions++;
                                        prevIsDark = isDarkPx;
                                    }
                                }
                            }

                            const darkRatio = darkTextPixels / coreArea;
                            const brightRatio = brightCorePixels / coreArea;
                            const transitionDensity = horizontalTransitions / coreArea;

                            // Real text inside a speech bubble has 1.2% to 42% dark ink strokes, surrounded by bright paper, with frequent stroke transitions
                            if (darkRatio < 0.012 || darkRatio > 0.42) continue;
                            if (brightRatio < 0.42) continue;
                            if (transitionDensity < 0.035) continue;

                            // Rule 3: Verify enclosed border / contrast around perimeter
                            let borderCheckCount = 0;
                            let enclosedBorderHits = 0;
                            const numPerimeterSamples = 24;
                            const centerX = (minX + maxX) / 2;
                            const centerY = (minY + maxY) / 2;
                            const rx = bw / 2 + 4;
                            const ry = bh / 2 + 4;

                            for (let a = 0; a < numPerimeterSamples; a++) {
                                const angle = (a / numPerimeterSamples) * Math.PI * 2;
                                const px = Math.round(centerX + Math.cos(angle) * rx);
                                const py = Math.round(centerY + Math.sin(angle) * ry);
                                if (px >= 0 && px < targetW && py >= 0 && py < currentChunkH) {
                                    borderCheckCount++;
                                    const pIdx = py * targetW + px;
                                    // Either dark outline or non-white artwork outside the bubble
                                    if (lum[pIdx] < 225 || !lowSat[pIdx]) {
                                        enclosedBorderHits++;
                                    }
                                }
                            }

                            if (borderCheckCount > 0 && (enclosedBorderHits / borderCheckCount) < 0.45) {
                                continue;
                            }

                            const globalCenterY = chunkTop + centerY;
                            rawCandidates.push({
                                x: (centerX / targetW) * 100,
                                y: (globalCenterY / targetH) * 100,
                                width: (bw / targetW) * 100,
                                height: (bh / targetH) * 100,
                                isDark: false
                            });
                        }
                    }

                    if (chunkTop + currentChunkH >= targetH) break;
                }

                // Deduplicate candidates from overlapping chunks or multi-seed hits
                const merged: DetectedBubbleCandidate[] = [];
                for (const cand of rawCandidates) {
                    const duplicate = merged.find(existing => {
                        const dxPx = Math.abs(existing.x - cand.x);
                        const dyPx = Math.abs(existing.y - cand.y) * (targetH / targetW);
                        return dxPx < Math.max(8, (existing.width + cand.width) * 0.35) &&
                               dyPx < Math.max(8, ((existing.height + cand.height) * (targetH / targetW)) * 0.35);
                    });
                    if (!duplicate) {
                        merged.push(cand);
                    }
                }

                // Sort in natural Webtoon/Manga reading order (top-to-bottom, then left-to-right for same row)
                merged.sort((a, b) => {
                    const dyScaled = (a.y - b.y) * (targetH / targetW);
                    if (Math.abs(dyScaled) > 10) {
                        return a.y - b.y;
                    }
                    return a.x - b.x;
                });

                resolve(merged);
            } catch (err) {
                console.error('autoDetectPageBubbles error:', err);
                resolve([]);
            }
        };

        img.onerror = () => resolve([]);
    });
};

export interface BubbleContourResult {
  contourPoints: { x: number; y: number }[];
  hasSolidBorder: boolean;
  visualCenter: { x: number; y: number };
  bounds: { minX: number; maxX: number; minY: number; maxY: number; width: number; height: number };
  sampledColor: string;
  isDark: boolean;
}

function createFallbackEllipse(box: { x: number; y: number; width: number; height: number; isDarkBg?: boolean }): BubbleContourResult {
  const numPts = 48;
  const rx = box.width * 0.48;
  const ry = box.height * 0.48;
  const pts: { x: number; y: number }[] = [];

  for (let i = 0; i < numPts; i++) {
    const a = (i / numPts) * Math.PI * 2;
    pts.push({
      x: Number((box.x + Math.cos(a) * rx).toFixed(2)),
      y: Number((box.y + Math.sin(a) * ry).toFixed(2))
    });
  }

  return {
    contourPoints: pts,
    hasSolidBorder: false,
    visualCenter: { x: box.x, y: box.y },
    bounds: {
      minX: box.x - rx,
      maxX: box.x + rx,
      minY: box.y - ry,
      maxY: box.y + ry,
      width: box.width,
      height: box.height
    },
    sampledColor: box.isDarkBg ? '#000000' : '#FFFFFF',
    isDark: !!box.isDarkBg
  };
}

/**
 * Smart Contour-Aware Bubble Extractor
 * Raycasts outward from inside the speech bubble in 72 directions.
 * Accurately bypasses internal letter characters (like "JA!!N" and text glyphs) using lookahead,
 * and halts 1.5 - 2px inside the dark bubble outline.
 * 100% preserves spiky borders and black outlines while completely cleaning original dialogue.
 */
export function extractBubbleContourFromImage(
  img: HTMLImageElement,
  box: { x: number; y: number; width: number; height: number; isDarkBg?: boolean }
): BubbleContourResult {
  const natW = img.naturalWidth || img.width;
  const natH = img.naturalHeight || img.height;
  if (!natW || !natH) {
    return createFallbackEllipse(box);
  }

  const cx = (box.x / 100) * natW;
  const cy = (box.y / 100) * natH;
  const bw = Math.max(16, (box.width / 100) * natW);
  const bh = Math.max(16, (box.height / 100) * natH);

  // Ample patch margin to capture outer bubble boundaries and spikes
  const marginX = Math.max(bw * 0.65, 55);
  const marginY = Math.max(bh * 0.65, 55);

  const patchX = Math.max(0, Math.floor(cx - bw / 2 - marginX));
  const patchY = Math.max(0, Math.floor(cy - bh / 2 - marginY));
  const patchW = Math.min(natW - patchX, Math.ceil(bw + marginX * 2));
  const patchH = Math.min(natH - patchY, Math.ceil(bh + marginY * 2));

  if (patchW <= 10 || patchH <= 10) {
    return createFallbackEllipse(box);
  }

  const canvas = document.createElement('canvas');
  canvas.width = patchW;
  canvas.height = patchH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return createFallbackEllipse(box);

  ctx.drawImage(img, patchX, patchY, patchW, patchH, 0, 0, patchW, patchH);
  const imgData = ctx.getImageData(0, 0, patchW, patchH);
  const data = imgData.data;

  const localCx = cx - patchX;
  const localCy = cy - patchY;

  const getLum = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

  // 1. Locate clean bubble paper background seed
  let seedX = Math.round(localCx);
  let seedY = Math.round(localCy);
  let bestLum = box.isDarkBg ? 255 : 0;
  let foundSeed = false;

  for (let r = 0; r <= 50; r += 2) {
    for (let dx = -r; dx <= r; dx += (r === 0 ? 1 : r * 2)) {
      for (let dy = -r; dy <= r; dy += (r === 0 ? 1 : r * 2)) {
        const sx = Math.max(0, Math.min(patchW - 1, Math.round(localCx + dx)));
        const sy = Math.max(0, Math.min(patchH - 1, Math.round(localCy + dy)));
        const idx = (sy * patchW + sx) * 4;
        const l = getLum(data[idx], data[idx + 1], data[idx + 2]);
        const sat = Math.max(data[idx], data[idx + 1], data[idx + 2]) - Math.min(data[idx], data[idx + 1], data[idx + 2]);

        if (!box.isDarkBg) {
          if (l >= 210 && sat < 35) {
            seedX = sx;
            seedY = sy;
            foundSeed = true;
            break;
          }
          if (l > bestLum) {
            bestLum = l;
            seedX = sx;
            seedY = sy;
          }
        } else {
          if (l <= 75) {
            seedX = sx;
            seedY = sy;
            foundSeed = true;
            break;
          }
          if (l < bestLum) {
            bestLum = l;
            seedX = sx;
            seedY = sy;
          }
        }
      }
      if (foundSeed) break;
    }
    if (foundSeed) break;
  }

  // Sample average background color around seed
  let sumR = 0, sumG = 0, sumB = 0, sampleCount = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const px = Math.max(0, Math.min(patchW - 1, seedX + dx));
      const py = Math.max(0, Math.min(patchH - 1, seedY + dy));
      const pIdx = (py * patchW + px) * 4;
      sumR += data[pIdx];
      sumG += data[pIdx + 1];
      sumB += data[pIdx + 2];
      sampleCount++;
    }
  }
  const avgR = Math.round(sumR / Math.max(1, sampleCount));
  const avgG = Math.round(sumG / Math.max(1, sampleCount));
  const avgB = Math.round(sumB / Math.max(1, sampleCount));
  const baseLum = getLum(avgR, avgG, avgB);
  const isDark = baseLum < 128;

  // 2. Cast 72 radial rays outward
  const numRays = 72;
  const rawPoints: { x: number; y: number }[] = [];
  let solidBorderHits = 0;
  const maxDist = Math.max(bw * 1.25, bh * 1.25, 70);
  const minTextSafeDist = Math.min(bw, bh) * 0.16;

  for (let i = 0; i < numRays; i++) {
    const angle = (i / numRays) * Math.PI * 2;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);

    let borderDist = maxDist * 0.55;
    let hitBorder = false;

    // March outward
    for (let step = 1; step <= maxDist; step += 1.0) {
      const px = Math.round(localCx + dirX * step);
      const py = Math.round(localCy + dirY * step);

      if (px <= 1 || px >= patchW - 2 || py <= 1 || py >= patchH - 2) {
        borderDist = step;
        hitBorder = true;
        break;
      }

      const pIdx = (py * patchW + px) * 4;
      const r = data[pIdx];
      const g = data[pIdx + 1];
      const b = data[pIdx + 2];
      const l = getLum(r, g, b);
      const colDist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);

      // Check if dark border stroke or contrast boundary
      const isStroke = !isDark ? (l < 115 || (baseLum - l > 80)) : (l > 140 || (l - baseLum > 80));

      if (isStroke && step > minTextSafeDist) {
        // Lookahead test: is this an internal letter or outer bubble boundary?
        // Sample 6 to 22 pixels ahead along ray
        let foundPaperAhead = false;
        let whiteStreak = 0;

        for (let fStep = step + 3; fStep <= Math.min(maxDist, step + 22); fStep += 1.5) {
          const fx = Math.round(localCx + dirX * fStep);
          const fy = Math.round(localCy + dirY * fStep);
          if (fx < 0 || fx >= patchW || fy < 0 || fy >= patchH) break;

          const fIdx = (fy * patchW + fx) * 4;
          const fl = getLum(data[fIdx], data[fIdx + 1], data[fIdx + 2]);
          const fSat = Math.max(data[fIdx], data[fIdx + 1], data[fIdx + 2]) - Math.min(data[fIdx], data[fIdx + 1], data[fIdx + 2]);
          const fColDist = Math.abs(data[fIdx] - avgR) + Math.abs(data[fIdx + 1] - avgG) + Math.abs(data[fIdx + 2] - avgB);

          const isPaper = !isDark ? (fl >= 205 && fSat < 38) : (fl <= 80);
          if (isPaper && fColDist < 65) {
            whiteStreak++;
            if (whiteStreak >= 3) {
              foundPaperAhead = true;
              break;
            }
          } else {
            whiteStreak = 0;
          }
        }

        if (foundPaperAhead) {
          // Internal letter character inside the bubble (e.g. JA!!N) - continue marching past it!
          continue;
        }

        // Confirmed outer bubble outline! Stop here.
        hitBorder = true;
        solidBorderHits++;
        borderDist = step;
        break;
      } else if (colDist > 90 && step > minTextSafeDist) {
        // Color transition into outside artwork
        hitBorder = true;
        borderDist = step;
        break;
      }
    }

    // Inset 1.5px - 2px inward from black border line so black outline and spikes remain 100% crisp and intact
    const cleanDist = Math.max(minTextSafeDist * 0.8, borderDist - 2.0);
    const hitPx = localCx + dirX * cleanDist;
    const hitPy = localCy + dirY * cleanDist;

    // Convert back to full image percentage coordinates
    const globalX = Math.max(0, Math.min(100, ((patchX + hitPx) / natW) * 100));
    const globalY = Math.max(0, Math.min(100, ((patchY + hitPy) / natH) * 100));
    rawPoints.push({ x: globalX, y: globalY });
  }

  const hasSolidBorder = (solidBorderHits / numRays) >= 0.38;

  // 3. Smooth rawPoints with 3-tap moving average
  const smoothedPoints: { x: number; y: number }[] = [];
  const pLen = rawPoints.length;
  for (let i = 0; i < pLen; i++) {
    const prev = rawPoints[(i - 1 + pLen) % pLen];
    const curr = rawPoints[i];
    const next = rawPoints[(i + 1) % pLen];
    smoothedPoints.push({
      x: Number((prev.x * 0.25 + curr.x * 0.5 + next.x * 0.25).toFixed(2)),
      y: Number((prev.y * 0.25 + curr.y * 0.5 + next.y * 0.25).toFixed(2)),
    });
  }

  // 4. Calculate visual centroid & bounding box
  let minX = 100, maxX = 0, minY = 100, maxY = 0;
  let sumX = 0, sumY = 0;
  smoothedPoints.forEach(p => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    sumX += p.x;
    sumY += p.y;
  });

  const visualCenter = {
    x: Number((sumX / pLen).toFixed(2)),
    y: Number((sumY / pLen).toFixed(2))
  };

  const bounds = {
    minX,
    maxX,
    minY,
    maxY,
    width: maxX - minX,
    height: maxY - minY
  };

  return {
    contourPoints: smoothedPoints,
    hasSolidBorder,
    visualCenter,
    bounds,
    sampledColor: `rgb(${avgR}, ${avgG}, ${avgB})`,
    isDark
  };
}

export interface CleanKnownRegion {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isInsideBubble?: boolean;
  lineBoxes?: Array<{ x: number; y: number; width: number; height: number }>;
  clipRect?: { x: number; y: number; w: number; h: number };
}

export interface CleanedBubblePatch {
  patchDataUrl: string;
  rect: { x: number; y: number; w: number; h: number };
  sampledColor: string;
  isDark: boolean;
  cleanType: 'bubble' | 'text-cluster';
  hasTexturedArtBg?: boolean;
  pageAspectRatio: number;
  bubbleInterior?: {
    centerX: number;
    centerY: number;
    widthPct: number;
    heightPct: number;
  };
}

/**
 * God-Level 1-Tap & Auto-Clean Bubble/Art Text Cleaner
 * - Tap ANYWHERE inside a bubble (blank space, near edge, or directly on text), or pass OCR `knownRegion` + `lineBoxes`.
 * - Preserves 100% of bubble outlines, spikes, tails, gradients, and connected-bubble waists
 *   by drawing ONLY over the detected text glyphs + outlines (alpha = 0 everywhere else).
 * - Uses native-res ROI crop + boundary-aware flood fill (respects thin 1px dividing lines
 *   in 2 connected bubbles) + connected-lobe waist isolation + topological hole extraction +
 *   multi-scale texture-synthesized inpainting for seamless artwork removal.
 * - Automatically handles borderless/open/artwork dialogues with thick halos or outlines.
 */
const cleanImageCache = new Map<string, HTMLImageElement>();

function loadCleanSourceImage(imageUrl: string): Promise<HTMLImageElement | null> {
  const cached = cleanImageCache.get(imageUrl);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  return new Promise((resolve) => {
    const img = new Image();
    if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
      img.crossOrigin = 'Anonymous';
    }
    img.onload = () => {
      if (cleanImageCache.size >= 8) {
        const oldestKey = cleanImageCache.keys().next().value;
        if (oldestKey !== undefined) cleanImageCache.delete(oldestKey);
      }
      cleanImageCache.set(imageUrl, img);
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}

const clipCleanedPatchToRect = async (
  patch: CleanedBubblePatch | null,
  clipRect?: { x: number; y: number; w: number; h: number }
): Promise<CleanedBubblePatch | null> => {
  if (!patch || !clipRect) return patch;
  const cx0 = Math.max(0, Math.min(100, clipRect.x));
  const cy0 = Math.max(0, Math.min(100, clipRect.y));
  const cx1 = Math.max(cx0, Math.min(100, clipRect.x + clipRect.w));
  const cy1 = Math.max(cy0, Math.min(100, clipRect.y + clipRect.h));
  if (cx1 - cx0 < 0.2 || cy1 - cy0 < 0.1) return null;

  const px0 = patch.rect.x;
  const py0 = patch.rect.y;
  const px1 = patch.rect.x + patch.rect.w;
  const py1 = patch.rect.y + patch.rect.h;

  const ix0 = Math.max(px0, cx0);
  const iy0 = Math.max(py0, cy0);
  const ix1 = Math.min(px1, cx1);
  const iy1 = Math.min(py1, cy1);
  if (ix1 <= ix0 || iy1 <= iy0) return null;

  const clampInterior = (p: CleanedBubblePatch): CleanedBubblePatch => {
    if (!p.bubbleInterior) return p;
    const midX = (cx0 + cx1) * 0.5;
    const midY = (cy0 + cy1) * 0.5;
    const rw = cx1 - cx0;
    const rh = cy1 - cy0;
    const biX = Math.max(cx0 + rw * 0.12, Math.min(cx1 - rw * 0.12, p.bubbleInterior.centerX));
    const biY = Math.max(cy0 + rh * 0.12, Math.min(cy1 - rh * 0.12, p.bubbleInterior.centerY));
    return {
      ...p,
      bubbleInterior: {
        centerX: Number((Number.isFinite(biX) ? biX : midX).toFixed(4)),
        centerY: Number((Number.isFinite(biY) ? biY : midY).toFixed(4)),
        widthPct: Number(Math.max(4, Math.min(rw * 0.94, p.bubbleInterior.widthPct)).toFixed(4)),
        heightPct: Number(Math.max(2, Math.min(rh * 0.94, p.bubbleInterior.heightPct)).toFixed(4)),
      },
    };
  };

  // Already fully inside clipRect
  if (px0 >= cx0 - 0.05 && py0 >= cy0 - 0.05 && px1 <= cx1 + 0.05 && py1 <= cy1 + 0.05) {
    return clampInterior(patch);
  }

  const patchImg = await new Promise<HTMLImageElement | null>((resolve) => {
    const pImg = new Image();
    pImg.onload = () => resolve(pImg);
    pImg.onerror = () => resolve(null);
    pImg.src = patch.patchDataUrl;
  });
  if (!patchImg || !patchImg.naturalWidth || !patchImg.naturalHeight) {
    return clampInterior(patch);
  }

  const iw = patchImg.naturalWidth;
  const ih = patchImg.naturalHeight;
  const sx = Math.max(0, Math.floor(((ix0 - px0) / Math.max(0.0001, patch.rect.w)) * iw));
  const sy = Math.max(0, Math.floor(((iy0 - py0) / Math.max(0.0001, patch.rect.h)) * ih));
  const sx1 = Math.min(iw, Math.ceil(((ix1 - px0) / Math.max(0.0001, patch.rect.w)) * iw));
  const sy1 = Math.min(ih, Math.ceil(((iy1 - py0) / Math.max(0.0001, patch.rect.h)) * ih));
  const sw = sx1 - sx;
  const sh = sy1 - sy;
  if (sw < 2 || sh < 2) return null;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw;
  outCanvas.height = sh;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return clampInterior(patch);
  outCtx.drawImage(patchImg, sx, sy, sw, sh, 0, 0, sw, sh);

  return clampInterior({
    ...patch,
    patchDataUrl: outCanvas.toDataURL('image/png'),
    rect: {
      x: ix0,
      y: iy0,
      w: ix1 - ix0,
      h: iy1 - iy0,
    },
  });
};

export const cleanBubbleAtPoint = async (
  imageUrl: string,
  clickXPercent: number,
  clickYPercent: number,
  knownRegion?: CleanKnownRegion,
  preloadedImg?: HTMLImageElement | null
): Promise<CleanedBubblePatch | null> => {
  const canReuseLiveImg =
    preloadedImg &&
    preloadedImg.complete &&
    preloadedImg.naturalWidth > 0 &&
    (imageUrl.startsWith('blob:') ||
      imageUrl.startsWith('data:') ||
      Boolean(preloadedImg.crossOrigin));
  const img = canReuseLiveImg ? preloadedImg : await loadCleanSourceImage(imageUrl);
  if (!img) return null;

  const clipRect = knownRegion?.clipRect;
  const rawResult = await new Promise<CleanedBubblePatch | null>((resolve) => {
    {
      try {
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        if (!natW || !natH) {
          resolve(null);
          return;
        }

        const tapNatX = Math.max(0, Math.min(natW - 1, (clickXPercent / 100) * natW));
        const tapNatY = Math.max(0, Math.min(natH - 1, (clickYPercent / 100) * natH));

        const clipNatW = clipRect ? (clipRect.w / 100) * natW : 0;
        const clipNatH = clipRect ? (clipRect.h / 100) * natH : 0;
        const knownNatW = Math.max(knownRegion?.width ? (knownRegion.width / 100) * natW : 0, clipNatW);
        const knownNatH = Math.max(knownRegion?.height ? (knownRegion.height / 100) * natH : 0, clipNatH);

        const isManualTap = !knownRegion || (Boolean(clipRect) && !knownRegion.lineBoxes?.length);
        // Generous ROI so tapping anywhere inside a large/tall bubble (or near its edge) captures the entire bubble in 1 click,
        // while keeping resolution sharp enough to detect thin dividing lines between connected bubbles and fine text strokes.
        const roiHalfW = isManualTap && !clipRect
          ? Math.min(natW, Math.max(460, Math.round(natW * 0.62)))
          : Math.min(natW, Math.max(440, Math.round(natW * 0.46), Math.round(knownNatW * 0.68 + 120)));
        const roiHalfH = isManualTap && !clipRect
          ? Math.min(natH, Math.max(520, Math.round(natW * 0.68)))
          : Math.min(natH, Math.max(380, Math.round(natW * 0.34), Math.round(knownNatH * 0.90 + 200)));

        const rectPad = clipRect ? Math.max(48, Math.min(120, Math.round(natW * 0.10))) : 0;
        const patchX = clipRect
          ? Math.max(0, Math.floor((clipRect.x / 100) * natW) - rectPad)
          : Math.max(0, Math.floor(tapNatX - roiHalfW));
        const patchY = clipRect
          ? Math.max(0, Math.floor((clipRect.y / 100) * natH) - rectPad)
          : Math.max(0, Math.floor(tapNatY - roiHalfH));
        const patchW = clipRect
          ? Math.min(natW - patchX, Math.ceil(((clipRect.x + clipRect.w) / 100) * natW) + rectPad - patchX)
          : Math.min(natW - patchX, roiHalfW * 2);
        const patchH = clipRect
          ? Math.min(natH - patchY, Math.ceil(((clipRect.y + clipRect.h) / 100) * natH) + rectPad - patchY)
          : Math.min(natH - patchY, roiHalfH * 2);

        if (patchW < 16 || patchH < 16) {
          resolve(null);
          return;
        }

        // Keep sharp native/near-native scale so manual 1-tap catches fine strokes & thin connected-bubble waists cleanly
        const maxPatchDim = Math.max(patchW, patchH);
        const analysisCap = isManualTap && !clipRect ? 1200 : 1400;
        const analysisScale = maxPatchDim > analysisCap ? analysisCap / maxPatchDim : 1;
        const canvasW = Math.max(16, Math.round(patchW * analysisScale));
        const canvasH = Math.max(16, Math.round(patchH * analysisScale));

        const canvas = document.createElement('canvas');
        canvas.width = canvasW;
        canvas.height = canvasH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }

        ctx.drawImage(img, patchX, patchY, patchW, patchH, 0, 0, canvasW, canvasH);
        const data = ctx.getImageData(0, 0, canvasW, canvasH).data;

        const localTapX = Math.max(0, Math.min(canvasW - 1, Math.round((tapNatX - patchX) * analysisScale)));
        const localTapY = Math.max(0, Math.min(canvasH - 1, Math.round((tapNatY - patchY) * analysisScale)));

        const getLum = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

        // Strict-Rectangle Full Cleaner (Mark Rectangle Mode):
        // Erases EVERY non-border text/glyph pixel strictly inside clipRect (no reliance on partial OCR lineBoxes)
        // while preserving bubble outlines, tails, panel borders, and overlapping artwork that extend outside clipRect.
        if (clipRect && !knownRegion?.lineBoxes?.length) {
          const cx0 = Math.max(0, Math.min(100, clipRect.x));
          const cy0 = Math.max(0, Math.min(100, clipRect.y));
          const cx1 = Math.max(cx0, Math.min(100, clipRect.x + clipRect.w));
          const cy1 = Math.max(cy0, Math.min(100, clipRect.y + clipRect.h));
          const rx0 = Math.max(0, Math.min(canvasW - 1, Math.floor((((cx0 / 100) * natW) - patchX) * analysisScale)));
          const ry0 = Math.max(0, Math.min(canvasH - 1, Math.floor((((cy0 / 100) * natH) - patchY) * analysisScale)));
          const rx1 = Math.max(rx0, Math.min(canvasW - 1, Math.ceil((((cx1 / 100) * natW) - patchX) * analysisScale) - 1));
          const ry1 = Math.max(ry0, Math.min(canvasH - 1, Math.ceil((((cy1 / 100) * natH) - patchY) * analysisScale) - 1));
          const rw = rx1 - rx0 + 1;
          const rh = ry1 - ry0 + 1;
          const rectArea = rw * rh;

          if (rw >= 6 && rh >= 6 && rectArea >= 36) {
            // Find dominant background color inside clipRect via 5-bit quantized RGB histogram
            const hist = new Int32Array(32768);
            const sampleStep = rectArea > 160000 ? 2 : 1;
            let bestKey = 0;
            let bestCount = 0;
            for (let y = ry0; y <= ry1; y += sampleStep) {
              const rowOff = y * canvasW;
              for (let x = rx0; x <= rx1; x += sampleStep) {
                const i = (rowOff + x) * 4;
                const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
                const c = hist[key] + 1;
                hist[key] = c;
                if (c > bestCount) {
                  bestCount = c;
                  bestKey = key;
                }
              }
            }

            const qR = ((bestKey >> 10) & 31) * 8 + 4;
            const qG = ((bestKey >> 5) & 31) * 8 + 4;
            const qB = (bestKey & 31) * 8 + 4;

            let sumR = 0;
            let sumG = 0;
            let sumB = 0;
            let meanCnt = 0;
            for (let y = ry0; y <= ry1; y += sampleStep) {
              const rowOff = y * canvasW;
              for (let x = rx0; x <= rx1; x += sampleStep) {
                const i = (rowOff + x) * 4;
                const r = data[i];
                const g = data[i + 1];
                const b = data[i + 2];
                if (Math.abs(r - qR) + Math.abs(g - qG) + Math.abs(b - qB) <= 28) {
                  sumR += r;
                  sumG += g;
                  sumB += b;
                  meanCnt++;
                }
              }
            }

            const bgR = meanCnt > 0 ? Math.round(sumR / meanCnt) : qR;
            const bgG = meanCnt > 0 ? Math.round(sumG / meanCnt) : qG;
            const bgB = meanCnt > 0 ? Math.round(sumB / meanCnt) : qB;
            const bgLum = getLum(bgR, bgG, bgB);

            // Check uniformity and verify top/bottom halves share the same flat color (let strong gradients use Case B)
            const midY = (ry0 + ry1) >> 1;
            let bgCount = 0;
            let totalSampled = 0;
            let topSumR = 0, topSumG = 0, topSumB = 0, topCnt = 0;
            let botSumR = 0, botSumG = 0, botSumB = 0, botCnt = 0;
            const topHist = new Int32Array(32768);
            const botHist = new Int32Array(32768);
            let topBestKey = bestKey, topBestCnt = 0;
            let botBestKey = bestKey, botBestCnt = 0;

            for (let y = ry0; y <= ry1; y += sampleStep) {
              const rowOff = y * canvasW;
              const isTop = y <= midY;
              for (let x = rx0; x <= rx1; x += sampleStep) {
                const i = (rowOff + x) * 4;
                const r = data[i];
                const g = data[i + 1];
                const b = data[i + 2];
                totalSampled++;
                const dr = Math.abs(r - bgR);
                const dg = Math.abs(g - bgG);
                const db = Math.abs(b - bgB);
                if (dr + dg + db <= 42 && Math.max(dr, dg, db) <= 22) {
                  bgCount++;
                }
                const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
                if (isTop) {
                  const tc = topHist[key] + 1;
                  topHist[key] = tc;
                  if (tc > topBestCnt) { topBestCnt = tc; topBestKey = key; }
                  if (dr + dg + db <= 72) { topSumR += r; topSumG += g; topSumB += b; topCnt++; }
                } else {
                  const bc = botHist[key] + 1;
                  botHist[key] = bc;
                  if (bc > botBestCnt) { botBestCnt = bc; botBestKey = key; }
                  if (dr + dg + db <= 72) { botSumR += r; botSumG += g; botSumB += b; botCnt++; }
                }
              }
            }

            const bgCoverage = totalSampled > 0 ? bgCount / totalSampled : 0;
            const topDomR = ((topBestKey >> 10) & 31) * 8 + 4;
            const topDomG = ((topBestKey >> 5) & 31) * 8 + 4;
            const topDomB = (topBestKey & 31) * 8 + 4;
            const botDomR = ((botBestKey >> 10) & 31) * 8 + 4;
            const botDomG = ((botBestKey >> 5) & 31) * 8 + 4;
            const botDomB = (botBestKey & 31) * 8 + 4;
            const halfDomDiff = Math.abs(topDomR - botDomR) + Math.abs(topDomG - botDomG) + Math.abs(topDomB - botDomB);
            const halfMeanDiff =
              topCnt > 0 && botCnt > 0
                ? Math.abs(topSumR / topCnt - botSumR / botCnt) +
                  Math.abs(topSumG / topCnt - botSumG / botCnt) +
                  Math.abs(topSumB / topCnt - botSumB / botCnt)
                : 0;

            const bgSat = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);
            const isLikelyFlatSolidBubble =
              ((bgSat <= 34 && bgCoverage >= 0.48) || bgCoverage >= 0.66) &&
              halfDomDiff <= 26 &&
              halfMeanDiff <= 24;

            if (isLikelyFlatSolidBubble) {
              const extMargin = 24;
              const mx0 = Math.max(0, rx0 - extMargin);
              const my0 = Math.max(0, ry0 - extMargin);
              const mx1 = Math.min(canvasW - 1, rx1 + extMargin);
              const my1 = Math.min(canvasH - 1, ry1 + extMargin);
              const mw = mx1 - mx0 + 1;
              const mh = my1 - my0 + 1;
              const mSize = mw * mh;

              const isExtremeSolid = bgLum >= 230 || bgLum <= 25;
              const coreThresh = isExtremeSolid ? 28 : 34;
              const maxChThresh = isExtremeSolid ? 14 : 18;
              const haloThresh = isExtremeSolid ? 16 : 22;
              const haloChThresh = isExtremeSolid ? 8 : 11;

              const nonBgMask = new Uint8Array(mSize);
              for (let y = my0; y <= my1; y++) {
                const cRowOff = y * canvasW;
                const mRowOff = (y - my0) * mw;
                for (let x = mx0; x <= mx1; x++) {
                  const i = (cRowOff + x) * 4;
                  const dr = Math.abs(data[i] - bgR);
                  const dg = Math.abs(data[i + 1] - bgG);
                  const db = Math.abs(data[i + 2] - bgB);
                  if (dr + dg + db >= coreThresh || Math.max(dr, dg, db) >= maxChThresh) {
                    nonBgMask[mRowOff + (x - mx0)] = 1;
                  }
                }
              }

              const visited = new Uint8Array(mSize);
              const eraseMask = new Uint8Array(rectArea);
              const protectedMask = new Uint8Array(rectArea);
              const bfsQ = new Int32Array(mSize);
              let eraseCoreCount = 0;

              for (let my = ry0 - my0; my <= ry1 - my0; my++) {
                const mRowOff = my * mw;
                for (let mx = rx0 - mx0; mx <= rx1 - mx0; mx++) {
                  const startIdx = mRowOff + mx;
                  if (!nonBgMask[startIdx] || visited[startIdx]) continue;

                  let head = 0;
                  let tail = 0;
                  visited[startIdx] = 1;
                  bfsQ[tail++] = startIdx;

                  let outsideCount = 0;
                  let maxOutsideDist = 0;
                  let touchesWindowEdge = false;
                  let cMinX = mx1;
                  let cMaxX = mx0;
                  let cMinY = my1;
                  let cMaxY = my0;
                  let compPixels = 0;
                  const insideLocalIdxs: number[] = [];

                  while (head < tail) {
                    const cur = bfsQ[head++];
                    const cyLocal = Math.floor(cur / mw);
                    const cxLocal = cur - cyLocal * mw;
                    const gx = mx0 + cxLocal;
                    const gy = my0 + cyLocal;
                    compPixels++;
                    if (gx < cMinX) cMinX = gx;
                    if (gx > cMaxX) cMaxX = gx;
                    if (gy < cMinY) cMinY = gy;
                    if (gy > cMaxY) cMaxY = gy;

                    if (gx === mx0 || gx === mx1 || gy === my0 || gy === my1) {
                      touchesWindowEdge = true;
                    }
                    if (gx >= rx0 && gx <= rx1 && gy >= ry0 && gy <= ry1) {
                      insideLocalIdxs.push((gy - ry0) * rw + (gx - rx0));
                    } else {
                      outsideCount++;
                      const dOut = Math.max(
                        gx < rx0 ? rx0 - gx : gx > rx1 ? gx - rx1 : 0,
                        gy < ry0 ? ry0 - gy : gy > ry1 ? gy - ry1 : 0
                      );
                      if (dOut > maxOutsideDist) maxOutsideDist = dOut;
                    }

                    for (let ny = Math.max(0, cyLocal - 1); ny <= Math.min(mh - 1, cyLocal + 1); ny++) {
                      const nRowOff = ny * mw;
                      for (let nx = Math.max(0, cxLocal - 1); nx <= Math.min(mw - 1, cxLocal + 1); nx++) {
                        const nIdx = nRowOff + nx;
                        if (nonBgMask[nIdx] && !visited[nIdx]) {
                          visited[nIdx] = 1;
                          bfsQ[tail++] = nIdx;
                        }
                      }
                    }
                  }

                  // Protect bubble outlines, panel borders & artwork BOTH when they cross outside clipRect
                  // AND when a large clipRect fully encloses a thin hollow speech-bubble outline loop.
                  const compW = cMaxX - cMinX + 1;
                  const compH = cMaxY - cMinY + 1;
                  const compBboxArea = Math.max(1, compW * compH);
                  const compFillRatio = compPixels / compBboxArea;
                  const isEnclosedBubbleOutline =
                    compPixels >= Math.max(60, Math.round(rectArea * 0.008)) &&
                    compFillRatio <= 0.34 &&
                    ((compW >= rw * 0.50 && compH >= rh * 0.36) ||
                      compW >= rw * 0.72 ||
                      compH >= rh * 0.72);
                  const isBorderOrArt =
                    touchesWindowEdge ||
                    maxOutsideDist >= 7 ||
                    outsideCount >= 35 ||
                    isEnclosedBubbleOutline;
                  if (isBorderOrArt) {
                    for (let k = 0; k < insideLocalIdxs.length; k++) {
                      protectedMask[insideLocalIdxs[k]] = 1;
                    }
                  } else {
                    for (let k = 0; k < insideLocalIdxs.length; k++) {
                      eraseMask[insideLocalIdxs[k]] = 1;
                      eraseCoreCount++;
                    }
                  }
                }
              }

              // Keep a 1px safety ring around every protected bubble outline so dilation never eats anti-aliased borders
              const guardedProtectedMask = new Uint8Array(protectedMask);
              for (let ly = 0; ly < rh; ly++) {
                const lRowOff = ly * rw;
                for (let lx = 0; lx < rw; lx++) {
                  if (!protectedMask[lRowOff + lx]) continue;
                  for (let ny = Math.max(0, ly - 1); ny <= Math.min(rh - 1, ly + 1); ny++) {
                    const nRowOff = ny * rw;
                    for (let nx = Math.max(0, lx - 1); nx <= Math.min(rw - 1, lx + 1); nx++) {
                      guardedProtectedMask[nRowOff + nx] = 1;
                    }
                  }
                }
              }

              if (eraseCoreCount >= 6 && eraseCoreCount / rectArea <= 0.75) {
                // Include subtle anti-aliased fringe pixels adjacent to erased text strokes (strictly inside clipRect & off borders)
                const withHalo = new Uint8Array(eraseMask);
                for (let ly = 0; ly < rh; ly++) {
                  const gRowOff = (ry0 + ly) * canvasW;
                  const lRowOff = ly * rw;
                  for (let lx = 0; lx < rw; lx++) {
                    const lIdx = lRowOff + lx;
                    if (withHalo[lIdx] || guardedProtectedMask[lIdx]) continue;
                    const i = (gRowOff + rx0 + lx) * 4;
                    const dr = Math.abs(data[i] - bgR);
                    const dg = Math.abs(data[i + 1] - bgG);
                    const db = Math.abs(data[i + 2] - bgB);
                    if (dr + dg + db < haloThresh && Math.max(dr, dg, db) < haloChThresh) continue;
                    let touchesErase = false;
                    for (let ny = Math.max(0, ly - 1); ny <= Math.min(rh - 1, ly + 1) && !touchesErase; ny++) {
                      const nRow = ny * rw;
                      for (let nx = Math.max(0, lx - 1); nx <= Math.min(rw - 1, lx + 1); nx++) {
                        if (eraseMask[nRow + nx]) { touchesErase = true; break; }
                      }
                    }
                    if (touchesErase) withHalo[lIdx] = 1;
                  }
                }

                // Dilate cleanly inside clipRect without touching protected borders
                const dilatePasses = Math.max(2, Math.min(4, Math.round(analysisScale * 3.0)));
                let curMask = withHalo;
                let outerRingMask = new Uint8Array(rectArea);
                for (let pass = 0; pass < dilatePasses; pass++) {
                  const nextMask = new Uint8Array(curMask);
                  const nextOuter = new Uint8Array(rectArea);
                  for (let ly = 0; ly < rh; ly++) {
                    const lRowOff = ly * rw;
                    for (let lx = 0; lx < rw; lx++) {
                      const lIdx = lRowOff + lx;
                      if (curMask[lIdx] || guardedProtectedMask[lIdx]) continue;
                      let adj = false;
                      for (let ny = Math.max(0, ly - 1); ny <= Math.min(rh - 1, ly + 1) && !adj; ny++) {
                        const nRow = ny * rw;
                        for (let nx = Math.max(0, lx - 1); nx <= Math.min(rw - 1, lx + 1); nx++) {
                          if (curMask[nRow + nx]) { adj = true; break; }
                        }
                      }
                      if (adj) {
                        nextMask[lIdx] = 1;
                        nextOuter[lIdx] = 1;
                      }
                    }
                  }
                  curMask = nextMask;
                  outerRingMask = nextOuter;
                }

                const outCanvas = document.createElement('canvas');
                outCanvas.width = rw;
                outCanvas.height = rh;
                const outCtx = outCanvas.getContext('2d');
                if (outCtx) {
                  const outImg = outCtx.createImageData(rw, rh);
                  const od = outImg.data;
                  for (let lIdx = 0; lIdx < rectArea; lIdx++) {
                    if (!curMask[lIdx]) continue;
                    const o = lIdx * 4;
                    od[o] = bgR;
                    od[o + 1] = bgG;
                    od[o + 2] = bgB;
                    od[o + 3] = outerRingMask[lIdx] ? 215 : 255;
                  }
                  outCtx.putImageData(outImg, 0, 0);

                  const toHex = (n: number) => n.toString(16).padStart(2, '0');
                  const sampledHex = `#${toHex(bgR)}${toHex(bgG)}${toHex(bgB)}`;
                  const patchRectX = Math.max(cx0, Math.min(cx1, ((patchX + rx0 / analysisScale) / natW) * 100));
                  const patchRectY = Math.max(cy0, Math.min(cy1, ((patchY + ry0 / analysisScale) / natH) * 100));
                  const patchRectX1 = Math.max(patchRectX, Math.min(cx1, ((patchX + (rx1 + 1) / analysisScale) / natW) * 100));
                  const patchRectY1 = Math.max(patchRectY, Math.min(cy1, ((patchY + (ry1 + 1) / analysisScale) / natH) * 100));

                  // Measure real inner clearance from detected bubble outline (protectedMask) with a safe breathing gap
                  // across the central band so oval/curved bubble outlines are NEVER touched or crossed.
                  const padEdgeX = Math.max(6, Math.round(rw * 0.08));
                  const padEdgeY = Math.max(5, Math.round(rh * 0.08));
                  // Anchor wall-ray scans at the erased ORIGINAL TEXT centroid (guaranteed inside the speech bubble!)
                  // instead of blind rectangle midpoint `(rw/2, rh/2)` which can land outside an oval bubble border
                  // and cause the pasted dialogue to sit right on the bottom/side outline!
                  let tSumX = 0;
                  let tSumY = 0;
                  let tCnt = 0;
                  let tMinX = rw - 1;
                  let tMaxX = 0;
                  let tMinY = rh - 1;
                  let tMaxY = 0;
                  for (let ly = 0; ly < rh; ly++) {
                    const rowOff = ly * rw;
                    for (let lx = 0; lx < rw; lx++) {
                      if (eraseMask[rowOff + lx]) {
                        tSumX += lx;
                        tSumY += ly;
                        tCnt++;
                        if (lx < tMinX) tMinX = lx;
                        if (lx > tMaxX) tMaxX = lx;
                        if (ly < tMinY) tMinY = ly;
                        if (ly > tMaxY) tMaxY = ly;
                      }
                    }
                  }
                  const midLx = tCnt >= 6 ? Math.max(1, Math.min(rw - 2, Math.round(tSumX / tCnt))) : (rw >> 1);
                  const midLy = tCnt >= 6 ? Math.max(1, Math.min(rh - 2, Math.round(tSumY / tCnt))) : (rh >> 1);
                  let safeLeft = padEdgeX;
                  let safeRight = rw - 1 - padEdgeX;
                  let safeTop = padEdgeY;
                  let safeBot = rh - 1 - padEdgeY;

                  // Scan rows centered around the original text height for left/right bubble wall pixels
                  const rowLefts: number[] = [];
                  const rowRights: number[] = [];
                  const yScan0 = tCnt >= 6
                    ? Math.max(0, Math.min(midLy - 1, tMinY - Math.max(4, Math.round((tMaxY - tMinY) * 0.15))))
                    : Math.max(0, Math.floor(rh * 0.22));
                  const yScan1 = tCnt >= 6
                    ? Math.min(rh - 1, Math.max(midLy + 1, tMaxY + Math.max(4, Math.round((tMaxY - tMinY) * 0.15))))
                    : Math.min(rh - 1, Math.ceil(rh * 0.78));
                  const yScanStep = Math.max(1, Math.floor((yScan1 - yScan0) / 14));
                  for (let ly = yScan0; ly <= yScan1; ly += yScanStep) {
                    const rowOff = ly * rw;
                    let lwBound = 0;
                    for (let lx = midLx; lx >= 0; lx--) {
                      if (protectedMask[rowOff + lx]) {
                        lwBound = lx + 1;
                        break;
                      }
                    }
                    let rwBound = rw - 1;
                    for (let lx = midLx; lx < rw; lx++) {
                      if (protectedMask[rowOff + lx]) {
                        rwBound = lx - 1;
                        break;
                      }
                    }
                    if (rwBound > lwBound + 8) {
                      rowLefts.push(lwBound);
                      rowRights.push(rwBound);
                    }
                  }
                  if (rowLefts.length >= 3) {
                    rowLefts.sort((a, b) => a - b);
                    rowRights.sort((a, b) => a - b);
                    const p80Idx = Math.min(rowLefts.length - 1, Math.floor(rowLefts.length * 0.75));
                    const p20Idx = Math.max(0, Math.floor(rowRights.length * 0.25));
                    safeLeft = Math.max(safeLeft, rowLefts[p80Idx] + Math.max(7, Math.round(rw * 0.04)));
                    safeRight = Math.min(safeRight, rowRights[p20Idx] - Math.max(7, Math.round(rw * 0.04)));
                  }

                  // Scan cols centered around the original text width for top/bottom bubble wall pixels
                  const colTops: number[] = [];
                  const colBots: number[] = [];
                  const xScan0 = tCnt >= 6
                    ? Math.max(0, Math.min(midLx - 1, tMinX - Math.max(4, Math.round((tMaxX - tMinX) * 0.15))))
                    : Math.max(0, Math.floor(rw * 0.22));
                  const xScan1 = tCnt >= 6
                    ? Math.min(rw - 1, Math.max(midLx + 1, tMaxX + Math.max(4, Math.round((tMaxX - tMinX) * 0.15))))
                    : Math.min(rw - 1, Math.ceil(rw * 0.78));
                  const xScanStep = Math.max(1, Math.floor((xScan1 - xScan0) / 14));
                  for (let lx = xScan0; lx <= xScan1; lx += xScanStep) {
                    let twBound = 0;
                    for (let ly = midLy; ly >= 0; ly--) {
                      if (protectedMask[ly * rw + lx]) {
                        twBound = ly + 1;
                        break;
                      }
                    }
                    let bwBound = rh - 1;
                    for (let ly = midLy; ly < rh; ly++) {
                      if (protectedMask[ly * rw + lx]) {
                        bwBound = ly - 1;
                        break;
                      }
                    }
                    if (bwBound > twBound + 6) {
                      colTops.push(twBound);
                      colBots.push(bwBound);
                    }
                  }
                  if (colTops.length >= 3) {
                    colTops.sort((a, b) => a - b);
                    colBots.sort((a, b) => a - b);
                    const p80Idx = Math.min(colTops.length - 1, Math.floor(colTops.length * 0.75));
                    const p20Idx = Math.max(0, Math.floor(colBots.length * 0.25));
                    safeTop = Math.max(safeTop, colTops[p80Idx] + Math.max(5, Math.round(rh * 0.04)));
                    safeBot = Math.min(safeBot, colBots[p20Idx] - Math.max(5, Math.round(rh * 0.04)));
                  }

                  const hasValidInner = safeRight > safeLeft + 8 && safeBot > safeTop + 6;
                  const innerCxPx = hasValidInner ? (safeLeft + safeRight) * 0.5 : rw * 0.5;
                  const innerCyPx = hasValidInner ? (safeTop + safeBot) * 0.5 : rh * 0.5;
                  const innerWPx = hasValidInner ? safeRight - safeLeft + 1 : rw * 0.80;
                  const innerHPx = hasValidInner ? safeBot - safeTop + 1 : rh * 0.76;

                  const biCenterX = ((patchX + (rx0 + innerCxPx) / analysisScale) / natW) * 100;
                  const biCenterY = ((patchY + (ry0 + innerCyPx) / analysisScale) / natH) * 100;
                  const pageAspect = Math.max(0.5, natH / Math.max(1, natW));
                  // Scale minimum bubbleInterior height floor by page aspect ratio (~2.0% on normal manga, ~0.55-0.75% on tall webtoon strips)
                  const minBiHeightPct = Math.max(0.55, Math.min(2.0, 2.8 / pageAspect));
                  const biWidthPct = Math.max(4, Math.min((cx1 - cx0) * 0.82, ((innerWPx / analysisScale) / natW) * 100));
                  const biHeightPct = Math.max(minBiHeightPct, Math.min((cy1 - cy0) * 0.78, ((innerHPx / analysisScale) / natH) * 100));

                  resolve({
                    patchDataUrl: outCanvas.toDataURL('image/png'),
                    rect: {
                      x: Number(patchRectX.toFixed(4)),
                      y: Number(patchRectY.toFixed(4)),
                      w: Number(Math.max(0.2, patchRectX1 - patchRectX).toFixed(4)),
                      h: Number(Math.max(0.1, patchRectY1 - patchRectY).toFixed(4)),
                    },
                    sampledColor: sampledHex,
                    isDark: bgLum < 128,
                    cleanType: 'bubble',
                    hasTexturedArtBg: false,
                    pageAspectRatio: natH / natW,
                    bubbleInterior: {
                      centerX: Number(Math.max(cx0 + (cx1 - cx0) * 0.14, Math.min(cx1 - (cx1 - cx0) * 0.14, biCenterX)).toFixed(4)),
                      centerY: Number(Math.max(cy0 + (cy1 - cy0) * 0.14, Math.min(cy1 - (cy1 - cy0) * 0.14, biCenterY)).toFixed(4)),
                      widthPct: Number(biWidthPct.toFixed(4)),
                      heightPct: Number(biHeightPct.toFixed(4)),
                    },
                  });
                  return;
                }
              }
            }
          }
        }
        const getPixelAt = (x: number, y: number) => {
          const i = (y * canvasW + x) * 4;
          return [data[i], data[i + 1], data[i + 2]] as const;
        };

        const isUniformLocalPatch = (cx: number, cy: number, radius = 2) => {
          const [r0, g0, b0] = getPixelAt(cx, cy);
          for (let dy = -radius; dy <= radius; dy++) {
            const ny = Math.max(0, Math.min(canvasH - 1, cy + dy));
            for (let dx = -radius; dx <= radius; dx++) {
              const nx = Math.max(0, Math.min(canvasW - 1, cx + dx));
              const [nr, ng, nb] = getPixelAt(nx, ny);
              if (Math.abs(nr - r0) + Math.abs(ng - g0) + Math.abs(nb - b0) > 34) {
                return false;
              }
            }
          }
          return true;
        };

        // 1. Collect clean background seed candidates around tap (prioritizes wide 5x5 uniform margins
        // so tapping DEAD-CENTER on dense black text finds the clean side margin inside the same bubble!)
        const candidateSeeds: { x: number; y: number }[] = [];
        const fallbackTightSeeds: { x: number; y: number }[] = [];
        const secondaryDarkSeeds: { x: number; y: number }[] = [];
        const addSeedIfNew = (list: { x: number; y: number }[], sx: number, sy: number, minDist = 12) => {
          if (sx < 0 || sx >= canvasW || sy < 0 || sy >= canvasH) return;
          if (!list.some((s) => Math.abs(s.x - sx) < minDist && Math.abs(s.y - sy) < minDist)) {
            list.push({ x: sx, y: sy });
          }
        };

        const [tapR, tapG, tapB] = getPixelAt(localTapX, localTapY);
        const tapLum = getLum(tapR, tapG, tapB);

        // If user/auto-mark clicked directly on clean whitespace (e.g. side or open gap), try it first
        if (isUniformLocalPatch(localTapX, localTapY, 2)) {
          addSeedIfNew(candidateSeeds, localTapX, localTapY, 8);
        } else if (isUniformLocalPatch(localTapX, localTapY, 1)) {
          addSeedIfNew(fallbackTightSeeds, localTapX, localTapY, 8);
        }

        // Probe SAFE INTERIOR points of knownRegion FIRST (avoids outer oval corners that land in white gutter & escape!)
        const outerProbeSeeds: { x: number; y: number }[] = [];
        if (knownRegion?.width && knownRegion?.height) {
          const kCx = ((knownRegion.x ?? clickXPercent) / 100) * natW;
          const kCy = ((knownRegion.y ?? clickYPercent) / 100) * natH;
          const kHalfW = knownNatW / 2;
          const kHalfH = knownNatH / 2;
          const innerOffsets = [
            [-kHalfW * 0.28, 0],
            [kHalfW * 0.28, 0],
            [0, -kHalfH * 0.28],
            [0, kHalfH * 0.28],
            [-kHalfW * 0.34, -kHalfH * 0.24],
            [kHalfW * 0.34, kHalfH * 0.24],
            [-kHalfW * 0.34, kHalfH * 0.24],
            [kHalfW * 0.34, -kHalfH * 0.24],
          ];
          for (const [ox, oy] of innerOffsets) {
            if (candidateSeeds.length >= 5) break;
            const sx = Math.max(0, Math.min(canvasW - 1, Math.round((kCx + ox - patchX) * analysisScale)));
            const sy = Math.max(0, Math.min(canvasH - 1, Math.round((kCy + oy - patchY) * analysisScale)));
            if (isUniformLocalPatch(sx, sy, 2)) {
              addSeedIfNew(candidateSeeds, sx, sy, 12);
            }
          }
          // Save wider perimeter probes ONLY as fallback in case the entire inner core is packed with bold text
          const outerOffsets = [
            [-kHalfW * 0.60, 0],
            [kHalfW * 0.60, 0],
            [0, -kHalfH * 0.60],
            [0, kHalfH * 0.60],
          ];
          for (const [ox, oy] of outerOffsets) {
            const sx = Math.max(0, Math.min(canvasW - 1, Math.round((kCx + ox - patchX) * analysisScale)));
            const sy = Math.max(0, Math.min(canvasH - 1, Math.round((kCy + oy - patchY) * analysisScale)));
            if (isUniformLocalPatch(sx, sy, 2)) {
              addSeedIfNew(outerProbeSeeds, sx, sy, 14);
            }
          }
        }

        // Radial sweep from tight to wide (up to 160px) to escape dense multi-line text at bubble center
        const radii = [14, 28, 44, 64, 88, 118, 152];
        for (let ri = 0; ri < radii.length && candidateSeeds.length < 7; ri++) {
          const r = radii[ri];
          for (let a = 0; a < 8 && candidateSeeds.length < 7; a++) {
            const ang = (a / 8) * Math.PI * 2;
            const sx = Math.max(0, Math.min(canvasW - 1, Math.round(localTapX + Math.cos(ang) * r)));
            const sy = Math.max(0, Math.min(canvasH - 1, Math.round(localTapY + Math.sin(ang) * r)));
            if (!isUniformLocalPatch(sx, sy, 2)) {
              if (r <= 44 && fallbackTightSeeds.length < 3 && isUniformLocalPatch(sx, sy, 1)) {
                addSeedIfNew(fallbackTightSeeds, sx, sy, 12);
              }
              continue;
            }
            const [sr, sg, sb] = getPixelAt(sx, sy);
            const lum = getLum(sr, sg, sb);
            // Strongly prefer bright/paper interior seeds over dark ink strokes
            if (lum >= 120) {
              addSeedIfNew(candidateSeeds, sx, sy, 18);
            } else if (lum >= 85 && Math.abs(lum - tapLum) < 35) {
              addSeedIfNew(fallbackTightSeeds, sx, sy, 18);
            } else if (secondaryDarkSeeds.length < 3) {
              addSeedIfNew(secondaryDarkSeeds, sx, sy, 18);
            }
          }
        }

        for (const os of outerProbeSeeds) {
          if (candidateSeeds.length >= 8) break;
          addSeedIfNew(candidateSeeds, os.x, os.y, 14);
        }

        for (const fs of fallbackTightSeeds) {
          if (candidateSeeds.length >= 8) break;
          addSeedIfNew(candidateSeeds, fs.x, fs.y, 12);
        }
        for (const ds of secondaryDarkSeeds) {
          if (candidateSeeds.length >= 8) break;
          addSeedIfNew(candidateSeeds, ds.x, ds.y, 14);
        }
        if (candidateSeeds.length === 0) {
          addSeedIfNew(candidateSeeds, localTapX, localTapY, 0);
        }

        const roiAtLeftPageEdge = patchX === 0;
        const roiAtTopPageEdge = patchY === 0;
        const roiAtRightPageEdge = patchX + patchW >= natW;
        const roiAtBottomPageEdge = patchY + patchH >= natH;

        // Reusable zero-allocation flood-fill buffers (eliminates GC lag on mobile taps!)
        const totalRoiPx = canvasW * canvasH;
        const maxPixels = Math.floor(totalRoiPx * 0.44);
        const sharedVisited = new Uint8Array(totalRoiPx);
        const sharedStack = new Int32Array(maxPixels + 4);
        const dirtyVisited = new Int32Array(maxPixels + 4);
        const bestSnapshotBuf = new Uint8Array(totalRoiPx);
        const bestDirtyList = new Int32Array(maxPixels + 4);
        let bestDirtyCount = 0;
        const commitBestSnapshot = (count: number) => {
          for (let k = 0; k < bestDirtyCount; k++) {
            bestSnapshotBuf[bestDirtyList[k]] = 0;
          }
          for (let k = 0; k < count; k++) {
            const pIdx = dirtyVisited[k];
            bestSnapshotBuf[pIdx] = 1;
            bestDirtyList[k] = pIdx;
          }
          bestDirtyCount = count;
        };

        // 2. Fast boundary-aware flood fill (unrolled 4-neighbors, zero per-pixel heap allocations!)
        const runFloodFill = (seedX: number, seedY: number) => {
          let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            const py = Math.max(0, Math.min(canvasH - 1, seedY + dy));
            for (let dx = -2; dx <= 2; dx++) {
              const px = Math.max(0, Math.min(canvasW - 1, seedX + dx));
              const [pr, pg, pb] = getPixelAt(px, py);
              sumR += pr;
              sumG += pg;
              sumB += pb;
              cnt++;
            }
          }
          const avgR = Math.round(sumR / cnt);
          const avgG = Math.round(sumG / cnt);
          const avgB = Math.round(sumB / cnt);
          const baseLum = getLum(avgR, avgG, avgB);
          const isDark = baseLum < 128;

          let sp = 0;
          let dirtyCount = 0;

          const seedIdx = seedY * canvasW + seedX;
          sharedVisited[seedIdx] = 1;
          dirtyVisited[dirtyCount++] = seedIdx;
          sharedStack[sp++] = seedIdx;

          let minX = seedX, maxX = seedX, minY = seedY, maxY = seedY;
          let pixelCount = 0;
          let internalRoiEdgeTouches = 0;
          let touchesLeftPageEdge = false;
          let touchesRightPageEdge = false;
          let touchesTopPageEdge = false;
          let touchesBottomPageEdge = false;

          const maxXIdx = canvasW - 1;
          const maxYIdx = canvasH - 1;
          const isLightWide = !isDark && baseLum > 195;
          const isDarkWide = isDark && baseLum < 60;

          while (sp > 0) {
            const cIdx = sharedStack[--sp];
            const cy = (cIdx / canvasW) | 0;
            const cx = cIdx - cy * canvasW;
            const cOff = cIdx * 4;
            const cLum = (data[cOff] * 299 + data[cOff + 1] * 587 + data[cOff + 2] * 114) / 1000;

            pixelCount++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            if (cx === 0) {
              if (roiAtLeftPageEdge) touchesLeftPageEdge = true;
              else internalRoiEdgeTouches++;
            } else if (cx === maxXIdx) {
              if (roiAtRightPageEdge) touchesRightPageEdge = true;
              else internalRoiEdgeTouches++;
            }
            if (cy === 0) {
              if (roiAtTopPageEdge) touchesTopPageEdge = true;
              else internalRoiEdgeTouches++;
            } else if (cy === maxYIdx) {
              if (roiAtBottomPageEdge) touchesBottomPageEdge = true;
              else internalRoiEdgeTouches++;
            }
            // Abort escaped gutter/background flood-fills immediately instead of wasting 300k+ pixel visits!
            if (internalRoiEdgeTouches > 36 || pixelCount >= maxPixels) break;

            const tryNeighbor = (nIdx: number) => {
              if (sharedVisited[nIdx]) return;
              const pOff = nIdx * 4;
              const r = data[pOff];
              const g = data[pOff + 1];
              const b = data[pOff + 2];
              const dist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
              const lum = (r * 299 + g * 587 + b * 114) / 1000;
              const stepDiff = Math.abs(lum - cLum);

              let matches = false;
              if (!isDark) {
                const isBrightWhite = baseLum > 240;
                const hitBorderEdge =
                  lum < baseLum - (isBrightWhite ? 48 : 46) ||
                  (stepDiff > (isBrightWhite ? 16 : 30) && lum < baseLum - (isBrightWhite ? 18 : 25));
                matches = !hitBorderEdge && (dist < 64 || (isLightWide && lum > 178 && dist < 88));
              } else {
                const hitBorderEdge = lum > baseLum + 46 || (stepDiff > 30 && lum > baseLum + 25);
                matches = !hitBorderEdge && (dist < 64 || (isDarkWide && lum < 78 && dist < 88));
              }

              if (matches) {
                sharedVisited[nIdx] = 1;
                dirtyVisited[dirtyCount++] = nIdx;
                if (sp < maxPixels) {
                  sharedStack[sp++] = nIdx;
                }
              }
            };

            if (cx < maxXIdx) tryNeighbor(cIdx + 1);
            if (cx > 0) tryNeighbor(cIdx - 1);
            if (cy < maxYIdx) tryNeighbor(cIdx + canvasW);
            if (cy > 0) tryNeighbor(cIdx - canvasW);
          }

          const result = {
            pixelCount,
            maxPixels,
            minX,
            maxX,
            minY,
            maxY,
            internalRoiEdgeTouches,
            touchesLeftPageEdge,
            touchesRightPageEdge,
            touchesTopPageEdge,
            touchesBottomPageEdge,
            avgR,
            avgG,
            avgB,
            isDark,
            sampledColor: `rgb(${avgR}, ${avgG}, ${avgB})`,
            dirtyCount,
            saveSnapshot: () => {
              commitBestSnapshot(dirtyCount);
              return bestSnapshotBuf;
            },
          };

          // Clear dirty marks cleanly in O(pixelCount) before next seed runs
          for (let k = 0; k < dirtyCount; k++) {
            sharedVisited[dirtyVisited[k]] = 0;
          }

          return result;
        };

        const knownScaledW = knownNatW * analysisScale;
        const knownScaledH = knownNatH * analysisScale;
        const skipCaseA = knownRegion?.isInsideBubble === false;

        let bestFillMeta = runFloodFill(candidateSeeds[0].x, candidateSeeds[0].y);
        bestFillMeta.saveSnapshot();

        if (!skipCaseA) {
          let escapedAttempts =
            bestFillMeta.pixelCount >= bestFillMeta.maxPixels * 0.85 || bestFillMeta.internalRoiEdgeTouches > 28 ? 1 : 0;
          for (let i = 1; i < candidateSeeds.length; i++) {
            const curW = bestFillMeta.maxX - bestFillMeta.minX + 1;
            const curH = bestFillMeta.maxY - bestFillMeta.minY + 1;
            const curEscaped = bestFillMeta.pixelCount >= bestFillMeta.maxPixels * 0.85 || bestFillMeta.internalRoiEdgeTouches > 28;
            const tapInBest =
              localTapX >= bestFillMeta.minX &&
              localTapX <= bestFillMeta.maxX &&
              localTapY >= bestFillMeta.minY &&
              localTapY <= bestFillMeta.maxY;
            const coversKnown =
              knownScaledW <= 0 ||
              (tapInBest && curW >= knownScaledW * 0.62 && curH >= knownScaledH * 0.55);
            if (!curEscaped && bestFillMeta.pixelCount >= 1600 && coversKnown) break;
            // Allow up to 4 escaped attempts before giving up on Case A so valid interior seeds are never skipped!
            if (curEscaped && escapedAttempts >= 4) break;

            // O(1) skip if this candidate seed already lies inside the best bubble fill we found!
            const s = candidateSeeds[i];
            if (!curEscaped && bestSnapshotBuf[s.y * canvasW + s.x]) continue;

            const nextFillMeta = runFloodFill(s.x, s.y);
            const nextEscaped = nextFillMeta.pixelCount >= nextFillMeta.maxPixels * 0.85 || nextFillMeta.internalRoiEdgeTouches > 28;
            if (nextEscaped) escapedAttempts++;
            if (
              (curEscaped && !nextEscaped && nextFillMeta.pixelCount >= 400) ||
              (!nextEscaped && nextFillMeta.pixelCount > bestFillMeta.pixelCount)
            ) {
              bestFillMeta = nextFillMeta;
              bestFillMeta.saveSnapshot();
            }
          }
        }

        const bestFill = {
          ...bestFillMeta,
          visited: bestSnapshotBuf,
        };

        const boxW = bestFill.maxX - bestFill.minX + 1;
        const boxH = bestFill.maxY - bestFill.minY + 1;

        const escapedToOpenBackground =
          bestFill.pixelCount >= bestFill.maxPixels * 0.85 ||
          bestFill.internalRoiEdgeTouches > 28 ||
          (boxW > canvasW * 0.90 && boxH > canvasH * 0.80) ||
          (bestFill.touchesLeftPageEdge && bestFill.touchesRightPageEdge && boxW > canvasW * 0.94) ||
          (bestFill.touchesTopPageEdge && bestFill.touchesBottomPageEdge && boxH > canvasH * 0.94 && bestFill.pixelCount > canvasW * canvasH * 0.30);

        /**
         * Helper: Hybrid Structure + Coherent Texture Synthesis Inpainter
         * - Samples a generous 24px context halo of verified clean background pixels (`paperMask`).
         * - Pass 1: Distance-ordered 5x5 harmonic gradient fill (weighted 2.5x toward real border pixels).
         * - Pass 2 (when surrounding area is textured artwork / gradients / hair / fabric):
         *   Coherent patch-offset texture synthesis reconstructs real surrounding details so it
         *   looks like nothing was ever there!
         * - Exports ONLY the tight text bounding box (`padExport = 2`) with feathered alpha rim.
         */
        const buildTextPatchFromMask = (
          dilatedMask: Uint8Array,
          paperMask: Uint8Array,
          subOriginX: number,
          subOriginY: number,
          subW: number,
          subH: number,
          fallbackR: number,
          fallbackG: number,
          fallbackB: number,
          isDark: boolean,
          sampledColor: string,
          cleanType: 'bubble' | 'text-cluster',
          flatFillRgb?: [number, number, number] | null
        ): CleanedBubblePatch | null => {
          let tMinX = subW, tMaxX = -1, tMinY = subH, tMaxY = -1;
          let count = 0;
          for (let sy = 0; sy < subH; sy++) {
            const rowOff = sy * subW;
            for (let sx = 0; sx < subW; sx++) {
              if (dilatedMask[rowOff + sx]) {
                count++;
                if (sx < tMinX) tMinX = sx;
                if (sx > tMaxX) tMaxX = sx;
                if (sy < tMinY) tMinY = sy;
                if (sy > tMaxY) tMaxY = sy;
              }
            }
          }
          if (count < 4 || tMaxX < tMinX || tMaxY < tMinY) {
            return null;
          }

          const padExport = 2;
          const eMinX = Math.max(0, tMinX - padExport);
          const eMaxX = Math.min(subW - 1, tMaxX + padExport);
          const eMinY = Math.max(0, tMinY - padExport);
          const eMaxY = Math.min(subH - 1, tMaxY + padExport);
          const outW = eMaxX - eMinX + 1;
          const outH = eMaxY - eMinY + 1;

          // Focused context halo: 40px only for large uniform bubbles, tighter 24px for art/text-cluster to prevent far-away color bleed & speed up 3x
          const padCtx = cleanType === 'text-cluster' ? 24 : 32;
          const cMinX = Math.max(0, tMinX - padCtx);
          const cMaxX = Math.min(subW - 1, tMaxX + padCtx);
          const cMinY = Math.max(0, tMinY - padCtx);
          const cMaxY = Math.min(subH - 1, tMaxY + padCtx);
          const ctxW = cMaxX - cMinX + 1;
          const ctxH = cMaxY - cMinY + 1;
          const totalCtx = ctxW * ctxH;

          const ctxR = new Uint8Array(totalCtx);
          const ctxG = new Uint8Array(totalCtx);
          const ctxB = new Uint8Array(totalCtx);
          const isRealPaper = new Uint8Array(totalCtx);
          const isMasked = new Uint8Array(totalCtx);
          const isFilled = new Uint8Array(totalCtx);
          const distField = new Int16Array(totalCtx);
          distField.fill(-1);

          // Fast, zero-ghost exact fill when surrounding background is verified flat/uniform (e.g. white page, open white bubble, solid black narration)
          if (flatFillRgb) {
            const [fR, fG, fB] = flatFillRgb;
            const resolvedIsDark = getLum(fR, fG, fB) < 128;

            const patchCanvas = document.createElement('canvas');
            patchCanvas.width = outW;
            patchCanvas.height = outH;
            const pCtx = patchCanvas.getContext('2d');
            if (!pCtx) return null;

            const patchImgData = pCtx.createImageData(outW, outH);
            const pBuf = patchImgData.data;

            for (let oy = 0; oy < outH; oy++) {
              const sy = eMinY + oy;
              const sRow = sy * subW;
              const oRow = oy * outW;

              for (let ox = 0; ox < outW; ox++) {
                const sx = eMinX + ox;
                const sIdx = sRow + sx;
                const pOff = (oRow + ox) * 4;

                if (!dilatedMask[sIdx]) {
                  pBuf[pOff + 3] = 0;
                  continue;
                }

                pBuf[pOff] = fR;
                pBuf[pOff + 1] = fG;
                pBuf[pOff + 2] = fB;

                const isRim =
                  (sx > 0 && !dilatedMask[sIdx - 1]) ||
                  (sx < subW - 1 && !dilatedMask[sIdx + 1]) ||
                  (sy > 0 && !dilatedMask[sIdx - subW]) ||
                  (sy < subH - 1 && !dilatedMask[sIdx + subW]);
                pBuf[pOff + 3] = isRim ? 232 : 255;
              }
            }

            pCtx.putImageData(patchImgData, 0, 0);
            const patchDataUrl = patchCanvas.toDataURL('image/png');

            const globalX = ((patchX + (subOriginX + eMinX) / analysisScale) / natW) * 100;
            const globalY = ((patchY + (subOriginY + eMinY) / analysisScale) / natH) * 100;
            const globalW = ((outW / analysisScale) / natW) * 100;
            const globalH = ((outH / analysisScale) / natH) * 100;

            return {
              patchDataUrl,
              rect: {
                x: Number(Math.max(0, globalX).toFixed(4)),
                y: Number(Math.max(0, globalY).toFixed(4)),
                w: Number(Math.min(100, globalW).toFixed(4)),
                h: Number(Math.min(100, globalH).toFixed(4)),
              },
              sampledColor: `rgb(${fR}, ${fG}, ${fB})`,
              isDark: resolvedIsDark,
              cleanType,
              hasTexturedArtBg: false,
              pageAspectRatio: Number((natH / Math.max(1, natW)).toFixed(4)),
            };
          }

          let paperSumLum = 0;
          let paperSumLumSq = 0;
          let paperSamples = 0;
          const fallbackLum = getLum(fallbackR, fallbackG, fallbackB);
          const rejectDarkOutlier = !isDark && fallbackLum > 175;
          const rejectBrightOutlier = isDark && fallbackLum < 80;

          for (let cy = 0; cy < ctxH; cy++) {
            const sy = cMinY + cy;
            const gy = subOriginY + sy;
            const ctxRow = cy * ctxW;
            const subRow = sy * subW;

            for (let cx = 0; cx < ctxW; cx++) {
              const sx = cMinX + cx;
              const cIdx = ctxRow + cx;
              const sIdx = subRow + sx;

              if (dilatedMask[sIdx]) {
                isMasked[cIdx] = 1;
              } else if (paperMask[sIdx]) {
                const gx = subOriginX + sx;
                if (gx >= 0 && gx < canvasW && gy >= 0 && gy < canvasH) {
                  const pOff = (gy * canvasW + gx) * 4;
                  const r = data[pOff];
                  const g = data[pOff + 1];
                  const b = data[pOff + 2];
                  const lum = (r * 299 + g * 587 + b * 114) / 1000;
                  // Prevent unmasked dark/light ink or spike edges from ever contaminating light/dark paper fill
                  if ((rejectDarkOutlier && lum < Math.max(165, fallbackLum - 40)) || (rejectBrightOutlier && lum > Math.min(90, fallbackLum + 40))) {
                    continue;
                  }
                  ctxR[cIdx] = r;
                  ctxG[cIdx] = g;
                  ctxB[cIdx] = b;
                  isRealPaper[cIdx] = 1;
                  isFilled[cIdx] = 1;
                  distField[cIdx] = 0;
                  paperSumLum += lum;
                  paperSumLumSq += lum * lum;
                  paperSamples++;
                }
              }
            }
          }

          // BFS distance transform inside masked pixels (starting from untouched real paper)
          const bfsQ = new Int32Array(totalCtx);
          let bHead = 0;
          let bTail = 0;
          for (let i = 0; i < totalCtx; i++) {
            if (isRealPaper[i]) {
              bfsQ[bTail++] = i;
            }
          }

          let maxDist = 0;
          while (bHead < bTail) {
            const idx = bfsQ[bHead++];
            const nextD = distField[idx] + 1;
            const cx = idx % ctxW;
            const cy = (idx / ctxW) | 0;

            const pushIfMask = (nIdx: number) => {
              if (isMasked[nIdx] && distField[nIdx] === -1) {
                distField[nIdx] = nextD;
                if (nextD > maxDist) maxDist = nextD;
                bfsQ[bTail++] = nIdx;
              }
            };
            if (cx > 0) pushIfMask(idx - 1);
            if (cx < ctxW - 1) pushIfMask(idx + 1);
            if (cy > 0) pushIfMask(idx - ctxW);
            if (cy < ctxH - 1) pushIfMask(idx + ctxW);
          }

          // Handle rare edge case where no paper pixel directly touched mask
          const orderedMasked: number[] = [];
          const buckets: number[][] = Array.from({ length: maxDist + 2 }, () => []);
          for (let i = 0; i < totalCtx; i++) {
            if (!isMasked[i]) continue;
            const d = distField[i] > 0 ? distField[i] : maxDist + 1;
            buckets[d].push(i);
          }
          for (let d = 1; d < buckets.length; d++) {
            const list = buckets[d];
            for (let j = 0; j < list.length; j++) {
              orderedMasked.push(list[j]);
            }
          }

          // Pass 1A: Distance-ordered 5x5 harmonic weighted fill (2.5x weight for real surrounding art)
          // Also track local clean perimeter color bounds [localMin..localMax] so alien colors can NEVER bleed in.
          const workR = new Float32Array(totalCtx);
          const workG = new Float32Array(totalCtx);
          const workB = new Float32Array(totalCtx);
          const localMinR = new Uint8Array(totalCtx);
          const localMaxR = new Uint8Array(totalCtx);
          const localMinG = new Uint8Array(totalCtx);
          const localMaxG = new Uint8Array(totalCtx);
          const localMinB = new Uint8Array(totalCtx);
          const localMaxB = new Uint8Array(totalCtx);
          localMinR.fill(255);
          localMinG.fill(255);
          localMinB.fill(255);

          for (let i = 0; i < totalCtx; i++) {
            if (isRealPaper[i]) {
              workR[i] = ctxR[i];
              workG[i] = ctxG[i];
              workB[i] = ctxB[i];
              localMinR[i] = localMaxR[i] = ctxR[i];
              localMinG[i] = localMaxG[i] = ctxG[i];
              localMinB[i] = localMaxB[i] = ctxB[i];
            }
          }

          for (let k = 0; k < orderedMasked.length; k++) {
            const idx = orderedMasked[k];
            const cx = idx % ctxW;
            const cy = (idx / ctxW) | 0;

            let wSum = 0;
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;
            let minR = 255, maxR = 0;
            let minG = 255, maxG = 0;
            let minB = 255, maxB = 0;
            let hasRange = false;

            for (let dy = -2; dy <= 2; dy++) {
              const ny = cy + dy;
              if (ny < 0 || ny >= ctxH) continue;
              for (let dx = -2; dx <= 2; dx++) {
                if (dx === 0 && dy === 0) continue;
                const nx = cx + dx;
                if (nx < 0 || nx >= ctxW) continue;
                const nIdx = ny * ctxW + nx;
                if (!isFilled[nIdx]) continue;
                const weight = (isRealPaper[nIdx] ? 2.5 : 1.0) / (dx * dx + dy * dy);
                wSum += weight;
                rSum += workR[nIdx] * weight;
                gSum += workG[nIdx] * weight;
                bSum += workB[nIdx] * weight;
                if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) {
                  hasRange = true;
                  if (localMinR[nIdx] < minR) minR = localMinR[nIdx];
                  if (localMaxR[nIdx] > maxR) maxR = localMaxR[nIdx];
                  if (localMinG[nIdx] < minG) minG = localMinG[nIdx];
                  if (localMaxG[nIdx] > maxG) maxG = localMaxG[nIdx];
                  if (localMinB[nIdx] < minB) minB = localMinB[nIdx];
                  if (localMaxB[nIdx] > maxB) maxB = localMaxB[nIdx];
                }
              }
            }

            if (wSum > 0) {
              workR[idx] = rSum / wSum;
              workG[idx] = gSum / wSum;
              workB[idx] = bSum / wSum;
            } else {
              workR[idx] = fallbackR;
              workG[idx] = fallbackG;
              workB[idx] = fallbackB;
            }
            if (hasRange) {
              localMinR[idx] = minR;
              localMaxR[idx] = maxR;
              localMinG[idx] = minG;
              localMaxG[idx] = maxG;
              localMinB[idx] = minB;
              localMaxB[idx] = maxB;
            } else {
              const vr = Math.max(0, Math.min(255, Math.round(workR[idx])));
              const vg = Math.max(0, Math.min(255, Math.round(workG[idx])));
              const vb = Math.max(0, Math.min(255, Math.round(workB[idx])));
              localMinR[idx] = localMaxR[idx] = vr;
              localMinG[idx] = localMaxG[idx] = vg;
              localMinB[idx] = localMaxB[idx] = vb;
            }
            isFilled[idx] = 1;
          }

          // Pass 1B: Gauss-Seidel Harmonic Diffusion (produces silky C1-smooth skin/art gradients without blotches)
          const sweepCount = orderedMasked.length > 16000 ? 12 : orderedMasked.length > 8000 ? 16 : 24;
          for (let sweep = 0; sweep < sweepCount; sweep++) {
            for (let k = 0; k < orderedMasked.length; k++) {
              const idx = orderedMasked[k];
              const cx = idx % ctxW;
              const cy = (idx / ctxW) | 0;
              let wSum = 0;
              let rSum = 0;
              let gSum = 0;
              let bSum = 0;

              const accum = (nIdx: number, w: number) => {
                if (!isFilled[nIdx]) return;
                const fw = isRealPaper[nIdx] ? w * 1.35 : w;
                wSum += fw;
                rSum += workR[nIdx] * fw;
                gSum += workG[nIdx] * fw;
                bSum += workB[nIdx] * fw;
              };

              if (cx > 0) accum(idx - 1, 1.0);
              if (cx < ctxW - 1) accum(idx + 1, 1.0);
              if (cy > 0) accum(idx - ctxW, 1.0);
              if (cy < ctxH - 1) accum(idx + ctxW, 1.0);
              if (cx > 0 && cy > 0) accum(idx - ctxW - 1, 0.35);
              if (cx < ctxW - 1 && cy > 0) accum(idx - ctxW + 1, 0.35);
              if (cx > 0 && cy < ctxH - 1) accum(idx + ctxW - 1, 0.35);
              if (cx < ctxW - 1 && cy < ctxH - 1) accum(idx + ctxW + 1, 0.35);

              if (wSum > 0) {
                workR[idx] = rSum / wSum;
                workG[idx] = gSum / wSum;
                workB[idx] = bSum / wSum;
              }
            }
          }

          for (let k = 0; k < orderedMasked.length; k++) {
            const idx = orderedMasked[k];
            const minR = Math.max(0, localMinR[idx] - 8);
            const maxR = Math.min(255, localMaxR[idx] + 8);
            const minG = Math.max(0, localMinG[idx] - 8);
            const maxG = Math.min(255, localMaxG[idx] + 8);
            const minB = Math.max(0, localMinB[idx] - 8);
            const maxB = Math.min(255, localMaxB[idx] + 8);
            ctxR[idx] = Math.max(minR, Math.min(maxR, Math.round(workR[idx])));
            ctxG[idx] = Math.max(minG, Math.min(maxG, Math.round(workG[idx])));
            ctxB[idx] = Math.max(minB, Math.min(maxB, Math.round(workB[idx])));
          }

          // Check surrounding background variance to decide if Pass 2 micro-texture transfer is helpful
          const meanLum = paperSamples > 0 ? paperSumLum / paperSamples : 0;
          const lumVariance =
            paperSamples > 10 ? Math.max(0, paperSumLumSq / paperSamples - meanLum * meanLum) : 0;
          const hasTexturedArtBg = lumVariance >= 16;

          if (hasTexturedArtBg && orderedMasked.length > 0 && paperSamples >= 32) {
            const bestDx = new Int16Array(totalCtx);
            const bestDy = new Int16Array(totalCtx);
            const hasShift = new Uint8Array(totalCtx);

            const radialDirs = [
              [1, 0], [-1, 0], [0, 1], [0, -1],
              [1, 1], [-1, 1], [1, -1], [-1, -1],
            ];

            // Require strict 3x3 clean center + >= 21/25 clean 5x5 block so unmasked ink/halos are NEVER copied
            const isCleanSourceCenter = (sx: number, sy: number) => {
              if (sx < 2 || sx >= ctxW - 2 || sy < 2 || sy >= ctxH - 2) return false;
              const sIdx = sy * ctxW + sx;
              if (
                !isRealPaper[sIdx] ||
                !isRealPaper[sIdx - 1] ||
                !isRealPaper[sIdx + 1] ||
                !isRealPaper[sIdx - ctxW] ||
                !isRealPaper[sIdx + ctxW] ||
                !isRealPaper[sIdx - ctxW - 1] ||
                !isRealPaper[sIdx - ctxW + 1] ||
                !isRealPaper[sIdx + ctxW - 1] ||
                !isRealPaper[sIdx + ctxW + 1]
              ) {
                return false;
              }
              let outerClean = 0;
              for (let dy = -2; dy <= 2; dy++) {
                const row = (sy + dy) * ctxW;
                for (let dx = -2; dx <= 2; dx++) {
                  if (isRealPaper[row + sx + dx]) outerClean++;
                }
              }
              return outerClean >= 21;
            };

            const patchOffsets = [
              0, -1, 1, -ctxW, ctxW,
              -ctxW - 1, -ctxW + 1, ctxW - 1, ctxW + 1,
              -2, 2, -2 * ctxW, 2 * ctxW,
            ];

            const scorePatchMatch = (tx: number, ty: number, sx: number, sy: number) => {
              if (tx < 2 || tx >= ctxW - 2 || ty < 2 || ty >= ctxH - 2) return 1e9;
              const tIdx = ty * ctxW + tx;
              const sIdx = sy * ctxW + sx;
              let err = 0;
              let wTotal = 0;

              for (let i = 0; i < patchOffsets.length; i++) {
                const off = patchOffsets[i];
                const tn = tIdx + off;
                const sn = sIdx + off;
                if (!isFilled[tn]) continue;
                const w = isRealPaper[tn] ? 2.2 : (i < 5 ? 1.15 : 0.65);
                wTotal += w;
                err +=
                  w *
                  (Math.abs(workR[tn] - ctxR[sn]) +
                    Math.abs(workG[tn] - ctxG[sn]) +
                    Math.abs(workB[tn] - ctxB[sn]));
              }
              return wTotal > 0 ? err / wTotal : 1e9;
            };

            // Measure dominant local artwork gradient orientation (detects vertical speedlines / horizontal bands!)
            let gradXSum = 0;
            let gradYSum = 0;
            let gradSamples = 0;
            for (let sy = 2; sy < ctxH - 2; sy += 2) {
              const rOff = sy * ctxW;
              for (let sx = 2; sx < ctxW - 2; sx += 2) {
                const sIdx = rOff + sx;
                if (!isRealPaper[sIdx] || !isRealPaper[sIdx + 1] || !isRealPaper[sIdx - 1] || !isRealPaper[sIdx + ctxW] || !isRealPaper[sIdx - ctxW]) continue;
                const gx = Math.abs(ctxR[sIdx + 1] - ctxR[sIdx - 1]) + Math.abs(ctxG[sIdx + 1] - ctxG[sIdx - 1]) + Math.abs(ctxB[sIdx + 1] - ctxB[sIdx - 1]);
                const gy = Math.abs(ctxR[sIdx + ctxW] - ctxR[sIdx - ctxW]) + Math.abs(ctxG[sIdx + ctxW] - ctxG[sIdx - ctxW]) + Math.abs(ctxB[sIdx + ctxW] - ctxB[sIdx - ctxW]);
                gradXSum += gx;
                gradYSum += gy;
                gradSamples++;
              }
            }
            const isVerticalStreaks = gradSamples > 24 && gradXSum > gradYSum * 1.45;
            const isHorizontalStreaks = gradSamples > 24 && gradYSum > gradXSum * 1.45;

            // Pass 2: Structure-aware exemplar texture reconstruction (continues vertical/horizontal speedlines & skin grain seamlessly!)
            for (let k = 0; k < orderedMasked.length; k++) {
              const idx = orderedMasked[k];
              const cx = idx % ctxW;
              const cy = (idx / ctxW) | 0;
              const d = Math.max(1, distField[idx]);

              // Direct directional streak interpolation across tall/wide holes (preserves crisp 1-2px white speedlines!)
              if (isVerticalStreaks || isHorizontalStreaks) {
                let negIdx = -1;
                let negDist = 0;
                let posIdx = -1;
                let posDist = 0;
                const maxStreakSearch = Math.min(72, d + 48);
                for (let step = 1; step <= maxStreakSearch; step++) {
                  if (negIdx === -1) {
                    const nx = isVerticalStreaks ? cx : cx - step;
                    const ny = isVerticalStreaks ? cy - step : cy;
                    if (nx >= 1 && nx < ctxW - 1 && ny >= 1 && ny < ctxH - 1) {
                      const cand = ny * ctxW + nx;
                      if (isRealPaper[cand]) {
                        negIdx = cand;
                        negDist = step;
                      }
                    }
                  }
                  if (posIdx === -1) {
                    const px = isVerticalStreaks ? cx : cx + step;
                    const py = isVerticalStreaks ? cy + step : cy;
                    if (px >= 1 && px < ctxW - 1 && py >= 1 && py < ctxH - 1) {
                      const cand = py * ctxW + px;
                      if (isRealPaper[cand]) {
                        posIdx = cand;
                        posDist = step;
                      }
                    }
                  }
                  if (negIdx !== -1 && posIdx !== -1) break;
                }
                if (negIdx !== -1 && posIdx !== -1) {
                  const t = negDist / Math.max(1, negDist + posDist);
                  const agree =
                    Math.abs(ctxR[negIdx] - ctxR[posIdx]) +
                    Math.abs(ctxG[negIdx] - ctxG[posIdx]) +
                    Math.abs(ctxB[negIdx] - ctxB[posIdx]);
                  if (agree <= 110) {
                    const interpR = ctxR[negIdx] * (1 - t) + ctxR[posIdx] * t;
                    const interpG = ctxG[negIdx] * (1 - t) + ctxG[posIdx] * t;
                    const interpB = ctxB[negIdx] * (1 - t) + ctxB[posIdx] * t;
                    const blend = agree <= 54 ? 0.90 : 0.68;
                    ctxR[idx] = Math.max(0, Math.min(255, Math.round(workR[idx] * (1 - blend) + interpR * blend)));
                    ctxG[idx] = Math.max(0, Math.min(255, Math.round(workG[idx] * (1 - blend) + interpG * blend)));
                    ctxB[idx] = Math.max(0, Math.min(255, Math.round(workB[idx] * (1 - blend) + interpB * blend)));
                    continue;
                  }
                } else if (negIdx !== -1 || posIdx !== -1) {
                  const sIdx = negIdx !== -1 ? negIdx : posIdx;
                  const sDist = negIdx !== -1 ? negDist : posDist;
                  if (sDist <= 42) {
                    const blend = sDist <= 18 ? 0.80 : 0.56;
                    ctxR[idx] = Math.max(0, Math.min(255, Math.round(workR[idx] * (1 - blend) + ctxR[sIdx] * blend)));
                    ctxG[idx] = Math.max(0, Math.min(255, Math.round(workG[idx] * (1 - blend) + ctxG[sIdx] * blend)));
                    ctxB[idx] = Math.max(0, Math.min(255, Math.round(workB[idx] * (1 - blend) + ctxB[sIdx] * blend)));
                    continue;
                  }
                }
              }

              let bestErr = Infinity;
              let winDx = 0;
              let winDy = 0;
              let foundMatch = false;

              const tryCandidate = (cdx: number, cdy: number, coherenceBonus: number) => {
                const sx = cx + cdx;
                const sy = cy + cdy;
                if (!isCleanSourceCenter(sx, sy)) return;
                const err = scorePatchMatch(cx, cy, sx, sy) * coherenceBonus;
                if (err < bestErr) {
                  bestErr = err;
                  winDx = cdx;
                  winDy = cdy;
                  foundMatch = true;
                }
              };

              if (cx > 0 && hasShift[idx - 1]) tryCandidate(bestDx[idx - 1], bestDy[idx - 1], 0.85);
              if (cy > 0 && hasShift[idx - ctxW]) tryCandidate(bestDx[idx - ctxW], bestDy[idx - ctxW], 0.85);
              if (cx < ctxW - 1 && hasShift[idx + 1]) tryCandidate(bestDx[idx + 1], bestDy[idx + 1], 0.88);
              if (cy < ctxH - 1 && hasShift[idx + ctxW]) tryCandidate(bestDx[idx + ctxW], bestDy[idx + ctxW], 0.88);

              if (isVerticalStreaks) {
                for (let step = d + 1; step <= Math.min(68, d + 42); step += 2) {
                  tryCandidate(0, -step, 0.88);
                  tryCandidate(0, step, 0.88);
                }
              } else if (isHorizontalStreaks) {
                for (let step = d + 1; step <= Math.min(68, d + 42); step += 2) {
                  tryCandidate(-step, 0, 0.88);
                  tryCandidate(step, 0, 0.88);
                }
              }

              const maxR = Math.min(22, d + 12);
              const radii = [d + 1, d + 3, d + 6, d + 10, d + 15];
              for (let ri = 0; ri < radii.length; ri++) {
                const r = radii[ri];
                if (r > maxR) continue;
                for (let di = 0; di < radialDirs.length; di++) {
                  const cdx = Math.round(radialDirs[di][0] * (di >= 4 ? r * 0.71 : r));
                  const cdy = Math.round(radialDirs[di][1] * (di >= 4 ? r * 0.71 : r));
                  tryCandidate(cdx, cdy, 1.0);
                }
              }

              // Transfer directional streak pixels directly when match is strong, else blend clean micro-texture onto harmonic base
              if (foundMatch && bestErr < 60) {
                bestDx[idx] = winDx;
                bestDy[idx] = winDy;
                hasShift[idx] = 1;
                const sx = cx + winDx;
                const sy = cy + winDy;
                const sIdx = sy * ctxW + sx;

                const isAlignedStreak =
                  (isVerticalStreaks && Math.abs(winDx) <= 1) ||
                  (isHorizontalStreaks && Math.abs(winDy) <= 1);
                if (isAlignedStreak && bestErr < 48) {
                  const blend = 0.88;
                  ctxR[idx] = Math.max(0, Math.min(255, Math.round(workR[idx] * (1 - blend) + ctxR[sIdx] * blend)));
                  ctxG[idx] = Math.max(0, Math.min(255, Math.round(workG[idx] * (1 - blend) + ctxG[sIdx] * blend)));
                  ctxB[idx] = Math.max(0, Math.min(255, Math.round(workB[idx] * (1 - blend) + ctxB[sIdx] * blend)));
                } else {
                  const minR = Math.max(0, localMinR[idx] - 10);
                  const maxR = Math.min(255, localMaxR[idx] + 10);
                  const minG = Math.max(0, localMinG[idx] - 10);
                  const maxG = Math.min(255, localMaxG[idx] + 10);
                  const minB = Math.max(0, localMinB[idx] - 10);
                  const maxB = Math.min(255, localMaxB[idx] + 10);

                  let mR = 0, mG = 0, mB = 0;
                  for (let dy = -1; dy <= 1; dy++) {
                    const rOff = (sy + dy) * ctxW;
                    for (let dx = -1; dx <= 1; dx++) {
                      const n = rOff + sx + dx;
                      mR += ctxR[n];
                      mG += ctxG[n];
                      mB += ctxB[n];
                    }
                  }
                  const hfR = Math.max(-22, Math.min(22, ctxR[sIdx] - mR / 9));
                  const hfG = Math.max(-22, Math.min(22, ctxG[sIdx] - mG / 9));
                  const hfB = Math.max(-22, Math.min(22, ctxB[sIdx] - mB / 9));

                  ctxR[idx] = Math.max(minR, Math.min(maxR, Math.round(workR[idx] + hfR * 0.85)));
                  ctxG[idx] = Math.max(minG, Math.min(maxG, Math.round(workG[idx] + hfG * 0.85)));
                  ctxB[idx] = Math.max(minB, Math.min(maxB, Math.round(workB[idx] + hfB * 0.85)));
                }
              }
            }
          }

          // Re-evaluate true contrast behind the text (especially accurate on artwork/gradients)
          let maskLumSum = 0;
          for (let k = 0; k < orderedMasked.length; k++) {
            const idx = orderedMasked[k];
            maskLumSum += (ctxR[idx] * 299 + ctxG[idx] * 587 + ctxB[idx] * 114) / 1000;
          }
          const avgFilledLum = orderedMasked.length > 0 ? maskLumSum / orderedMasked.length : (isDark ? 30 : 240);
          const resolvedIsDark = orderedMasked.length > 0 ? avgFilledLum < 128 : isDark;

          // Render tightly cropped transparent PNG (`eMinX..eMaxX, eMinY..eMaxY`)
          const patchCanvas = document.createElement('canvas');
          patchCanvas.width = outW;
          patchCanvas.height = outH;
          const pCtx = patchCanvas.getContext('2d');
          if (!pCtx) return null;

          const patchImgData = pCtx.createImageData(outW, outH);
          const pBuf = patchImgData.data;

          for (let oy = 0; oy < outH; oy++) {
            const cy = (eMinY - cMinY) + oy;
            const cRow = cy * ctxW;
            const oRow = oy * outW;

            for (let ox = 0; ox < outW; ox++) {
              const cx = (eMinX - cMinX) + ox;
              const cIdx = cRow + cx;
              const pOff = (oRow + ox) * 4;

              if (!isMasked[cIdx]) {
                pBuf[pOff + 3] = 0;
                continue;
              }

              pBuf[pOff] = ctxR[cIdx];
              pBuf[pOff + 1] = ctxG[cIdx];
              pBuf[pOff + 2] = ctxB[cIdx];

              const isRim =
                (cx > 0 && !isMasked[cIdx - 1]) ||
                (cx < ctxW - 1 && !isMasked[cIdx + 1]) ||
                (cy > 0 && !isMasked[cIdx - ctxW]) ||
                (cy < ctxH - 1 && !isMasked[cIdx + ctxW]);
              pBuf[pOff + 3] = isRim ? 222 : 255;
            }
          }

          pCtx.putImageData(patchImgData, 0, 0);
          const patchDataUrl = patchCanvas.toDataURL('image/png');

          const globalX = ((patchX + (subOriginX + eMinX) / analysisScale) / natW) * 100;
          const globalY = ((patchY + (subOriginY + eMinY) / analysisScale) / natH) * 100;
          const globalW = ((outW / analysisScale) / natW) * 100;
          const globalH = ((outH / analysisScale) / natH) * 100;

          return {
            patchDataUrl,
            rect: {
              x: Number(Math.max(0, globalX).toFixed(4)),
              y: Number(Math.max(0, globalY).toFixed(4)),
              w: Number(Math.min(100, globalW).toFixed(4)),
              h: Number(Math.min(100, globalH).toFixed(4)),
            },
            sampledColor,
            isDark: resolvedIsDark,
            cleanType,
            hasTexturedArtBg,
            pageAspectRatio: Number((natH / Math.max(1, natW)).toFixed(4)),
          };
        };

        // Guard against Case A trapping inside a tiny letter loop OR firing accidentally on open artwork!
        const trappedInsideTinyLetterHole =
          knownScaledW > 24 &&
          knownScaledH > 18 &&
          boxW < knownScaledW * 0.45 &&
          boxH < knownScaledH * 0.45 &&
          bestFill.pixelCount < 1400;
        const partialArtPatchMismatch =
          knownScaledW > 18 &&
          knownScaledH > 14 &&
          knownRegion?.isInsideBubble !== true &&
          (boxW < knownScaledW * 0.48 || boxH < knownScaledH * 0.48);

        const tapInsideFill =
          localTapX >= bestFill.minX &&
          localTapX <= bestFill.maxX &&
          localTapY >= bestFill.minY &&
          localTapY <= bestFill.maxY;
        const partialBubblePocketMismatch =
          knownScaledW > 20 &&
          knownScaledH > 16 &&
          (!tapInsideFill || boxW < knownScaledW * 0.62 || boxH < knownScaledH * 0.55);

        const leakedThroughPanelGutter =
          (roiAtTopPageEdge && bestFill.minY === 0 || roiAtBottomPageEdge && bestFill.maxY === canvasH - 1) &&
          knownScaledW > 12 &&
          boxW > knownScaledW * 1.9 &&
          boxW > canvasW * 0.65;

        // 3. CASE A: Closed Bubble, 2 Connected Bubbles, OR Half/Cut Bubble on Page Edge -> Topological Hole Extraction
        if (
          !skipCaseA &&
          !escapedToOpenBackground &&
          !leakedThroughPanelGutter &&
          !trappedInsideTinyLetterHole &&
          !partialArtPatchMismatch &&
          !partialBubblePocketMismatch &&
          bestFill.pixelCount >= 110 &&
          boxW >= 10 &&
          boxH >= 10
        ) {
          const { visited, minX, maxX, minY, maxY, avgR, avgG, avgB, isDark, sampledColor } = bestFill;

          const subOriginX = minX - 1;
          const subOriginY = minY - 1;
          const subW = boxW + 2;
          const subH = boxH + 2;
          const subSize = subW * subH;

          const subVisited = new Uint8Array(subSize);
          for (let y = minY; y <= maxY; y++) {
            const sy = y - subOriginY;
            const cRow = y * canvasW;
            const sRow = sy * subW;
            for (let x = minX; x <= maxX; x++) {
              if (visited[cRow + x]) {
                subVisited[sRow + (x - subOriginX)] = 1;
              }
            }
          }

          // Detect if this bubble is cut in half along an actual page seam (top/bottom/left/right)
          const onRealTopEdge = roiAtTopPageEdge && minY === 0;
          const onRealBottomEdge = roiAtBottomPageEdge && maxY === canvasH - 1;
          const onRealLeftEdge = roiAtLeftPageEdge && minX === 0;
          const onRealRightEdge = roiAtRightPageEdge && maxX === canvasW - 1;

          // Virtually seal cut page edges across the bubble mouth (+ any sliced letters on the cut edge!)
          // so exterior flood doesn't leak into letters touched/sliced by the page boundary.
          const cutSeamBlocked = new Uint8Array(subSize);
          const isCutEdgePad = new Uint8Array(subSize);

          const sealHorizontalCutEdge = (realSy: number, padSy: number, maxBridgeGap: number) => {
            let lastVisitedSx = -1;
            for (let sx = 1; sx <= subW - 2; sx++) {
              if (subVisited[realSy * subW + sx]) {
                const padIdx = padSy * subW + sx;
                cutSeamBlocked[padIdx] = 1;
                isCutEdgePad[padIdx] = 1;
                if (lastVisitedSx !== -1 && sx - lastVisitedSx > 1 && sx - lastVisitedSx - 1 <= maxBridgeGap) {
                  for (let bx = lastVisitedSx + 1; bx < sx; bx++) {
                    const bPadIdx = padSy * subW + bx;
                    cutSeamBlocked[bPadIdx] = 1;
                    isCutEdgePad[bPadIdx] = 1;
                  }
                }
                lastVisitedSx = sx;
              }
            }
          };

          const sealVerticalCutEdge = (realSx: number, padSx: number, maxBridgeGap: number) => {
            let lastVisitedSy = -1;
            for (let sy = 1; sy <= subH - 2; sy++) {
              if (subVisited[sy * subW + realSx]) {
                const padIdx = sy * subW + padSx;
                cutSeamBlocked[padIdx] = 1;
                isCutEdgePad[padIdx] = 1;
                if (lastVisitedSy !== -1 && sy - lastVisitedSy > 1 && sy - lastVisitedSy - 1 <= maxBridgeGap) {
                  for (let by = lastVisitedSy + 1; by < sy; by++) {
                    const bPadIdx = by * subW + padSx;
                    cutSeamBlocked[bPadIdx] = 1;
                    isCutEdgePad[bPadIdx] = 1;
                  }
                }
                lastVisitedSy = sy;
              }
            }
          };

          if (onRealTopEdge) sealHorizontalCutEdge(1, 0, Math.max(95, Math.round(boxW * 0.55)));
          if (onRealBottomEdge) sealHorizontalCutEdge(subH - 2, subH - 1, Math.max(95, Math.round(boxW * 0.55)));
          if (onRealLeftEdge) sealVerticalCutEdge(1, 0, Math.max(95, Math.round(boxH * 0.55)));
          if (onRealRightEdge) sealVerticalCutEdge(subW - 2, subW - 1, Math.max(95, Math.round(boxH * 0.55)));

          // Flood-fill EXTERIOR around the padded perimeter
          const subOutside = new Uint8Array(subSize);
          const outStack = new Int32Array(subSize);
          let osp = 0;
          const seedPerimeter = (pIdx: number) => {
            if (!subOutside[pIdx] && !subVisited[pIdx] && !cutSeamBlocked[pIdx]) {
              subOutside[pIdx] = 1;
              outStack[osp++] = pIdx;
            }
          };
          for (let sx = 0; sx < subW; sx++) {
            seedPerimeter(sx);
            seedPerimeter((subH - 1) * subW + sx);
          }
          for (let sy = 0; sy < subH; sy++) {
            seedPerimeter(sy * subW);
            seedPerimeter(sy * subW + (subW - 1));
          }

          while (osp > 0) {
            const idx = outStack[--osp];
            const sx = idx % subW;
            const sy = (idx / subW) | 0;

            if (sx > 0) {
              const n = idx - 1;
              if (!subOutside[n] && !subVisited[n] && !cutSeamBlocked[n]) { subOutside[n] = 1; outStack[osp++] = n; }
            }
            if (sx < subW - 1) {
              const n = idx + 1;
              if (!subOutside[n] && !subVisited[n] && !cutSeamBlocked[n]) { subOutside[n] = 1; outStack[osp++] = n; }
            }
            if (sy > 0) {
              const n = idx - subW;
              if (!subOutside[n] && !subVisited[n] && !cutSeamBlocked[n]) { subOutside[n] = 1; outStack[osp++] = n; }
            }
            if (sy < subH - 1) {
              const n = idx + subW;
              if (!subOutside[n] && !subVisited[n] && !cutSeamBlocked[n]) { subOutside[n] = 1; outStack[osp++] = n; }
            }
          }

          // Enclosed islands inside real image area (1..subW-2, 1..subH-2) = exact dialogue glyphs!
          const rawTextMask = new Uint8Array(subSize);
          let textPixelCount = 0;
          for (let sy = 1; sy <= subH - 2; sy++) {
            const rowOff = sy * subW;
            for (let sx = 1; sx <= subW - 2; sx++) {
              const i = rowOff + sx;
              if (!subVisited[i] && !subOutside[i]) {
                rawTextMask[i] = 1;
                textPixelCount++;
              }
            }
          }

          // Rescue dialogue strokes that kiss/touch the bubble outline inside known OCR lineBoxes
          // (Without this, `subOutside` flows from the black bubble wall into touching letters and skips them!)
          // A real letter stroke has `subVisited` paper on BOTH opposite sides within a thin glyph width,
          // whereas the outer bubble outline always faces exterior page/panel art on one side.
          if (knownRegion?.lineBoxes?.length) {
            const maxStrokeHalf = Math.max(4, Math.min(8, Math.round(6 * analysisScale)));
            for (const lb of knownRegion.lineBoxes) {
              const lbCx = ((lb.x / 100) * natW - patchX) * analysisScale - subOriginX;
              const lbCy = ((lb.y / 100) * natH - patchY) * analysisScale - subOriginY;
              const lbHalfW = (((lb.width / 100) * natW) * analysisScale) * 0.5 + 3;
              const lbHalfH = (((lb.height / 100) * natH) * analysisScale) * 0.5 + 3;
              const x0 = Math.max(2, Math.floor(lbCx - lbHalfW));
              const x1 = Math.min(subW - 3, Math.ceil(lbCx + lbHalfW));
              const y0 = Math.max(2, Math.floor(lbCy - lbHalfH));
              const y1 = Math.min(subH - 3, Math.ceil(lbCy + lbHalfH));
              for (let sy = y0; sy <= y1; sy++) {
                const rowOff = sy * subW;
                for (let sx = x0; sx <= x1; sx++) {
                  const i = rowOff + sx;
                  if (rawTextMask[i] || subVisited[i] || !subOutside[i] || isCutEdgePad[i]) continue;
                  const gx = subOriginX + sx;
                  const gy = subOriginY + sy;
                  if (gx < 0 || gx >= canvasW || gy < 0 || gy >= canvasH) continue;
                  const pOff = (gy * canvasW + gx) * 4;
                  const cDiff =
                    Math.abs(data[pOff] - avgR) +
                    Math.abs(data[pOff + 1] - avgG) +
                    Math.abs(data[pOff + 2] - avgB);
                  if (cDiff <= 28) continue;

                  let vL = false, vR = false, vU = false, vD = false;
                  for (let r = 1; r <= maxStrokeHalf; r++) {
                    if (!vL && sx - r >= 1 && subVisited[rowOff + sx - r]) vL = true;
                    if (!vR && sx + r <= subW - 2 && subVisited[rowOff + sx + r]) vR = true;
                    if (vL && vR) break;
                  }
                  if (!(vL && vR)) {
                    for (let r = 1; r <= maxStrokeHalf; r++) {
                      if (!vU && sy - r >= 1 && subVisited[(sy - r) * subW + sx]) vU = true;
                      if (!vD && sy + r <= subH - 2 && subVisited[(sy + r) * subW + sx]) vD = true;
                      if (vU && vD) break;
                    }
                  }
                  if ((vL && vR) || (vU && vD)) {
                    rawTextMask[i] = 1;
                    textPixelCount++;
                  }
                }
              }
            }
          }

          // 1px safety buffer around real exterior/outline (excluding virtual cut-edge padding so sliced text cleans to edge!)
          const borderProtected = new Uint8Array(subSize);
          for (let sy = 0; sy < subH; sy++) {
            for (let sx = 0; sx < subW; sx++) {
              const i = sy * subW + sx;
              if (!subOutside[i] || isCutEdgePad[i]) continue;
              const isVirtualCutEdgeBorder =
                (onRealTopEdge && sy === 0) ||
                (onRealBottomEdge && sy === subH - 1) ||
                (onRealLeftEdge && sx === 0) ||
                (onRealRightEdge && sx === subW - 1);
              if (isVirtualCutEdgeBorder) continue;

              for (let dy = -1; dy <= 1; dy++) {
                const ny = sy + dy;
                if (ny < 0 || ny >= subH) continue;
                for (let dx = -1; dx <= 1; dx++) {
                  const nx = sx + dx;
                  if (nx < 0 || nx >= subW) continue;
                  borderProtected[ny * subW + nx] = 1;
                }
              }
            }
          }

          // 2-pass anti-aliasing & soft shadow fringe cleanup: absorb soft letter edges that contrast against bubble paper
          const aaExtendedMask = new Uint8Array(rawTextMask);
          if (textPixelCount >= 4) {
            const aaPass1 = new Uint8Array(rawTextMask);
            for (let sy = 1; sy <= subH - 2; sy++) {
              for (let sx = 1; sx <= subW - 2; sx++) {
                const i = sy * subW + sx;
                if (rawTextMask[i] || borderProtected[i]) continue;
                const nearGlyph =
                  rawTextMask[i - 1] || rawTextMask[i + 1] ||
                  rawTextMask[i - subW] || rawTextMask[i + subW] ||
                  rawTextMask[i - subW - 1] || rawTextMask[i - subW + 1] ||
                  rawTextMask[i + subW - 1] || rawTextMask[i + subW + 1];
                if (!nearGlyph) continue;
                const gx = subOriginX + sx;
                const gy = subOriginY + sy;
                if (gx >= 0 && gx < canvasW && gy >= 0 && gy < canvasH) {
                  const pOff = (gy * canvasW + gx) * 4;
                  const cDiff =
                    Math.abs(data[pOff] - avgR) +
                    Math.abs(data[pOff + 1] - avgG) +
                    Math.abs(data[pOff + 2] - avgB);
                  if (cDiff > 15) {
                    aaPass1[i] = 1;
                    aaExtendedMask[i] = 1;
                  }
                }
              }
            }
            for (let sy = 2; sy <= subH - 3; sy++) {
              for (let sx = 2; sx <= subW - 3; sx++) {
                const i = sy * subW + sx;
                if (aaPass1[i] || borderProtected[i]) continue;
                const nearGlyph =
                  aaPass1[i - 1] || aaPass1[i + 1] ||
                  aaPass1[i - subW] || aaPass1[i + subW] ||
                  aaPass1[i - subW - 1] || aaPass1[i - subW + 1] ||
                  aaPass1[i + subW - 1] || aaPass1[i + subW + 1];
                if (!nearGlyph) continue;
                const gx = subOriginX + sx;
                const gy = subOriginY + sy;
                if (gx >= 0 && gx < canvasW && gy >= 0 && gy < canvasH) {
                  const pOff = (gy * canvasW + gx) * 4;
                  const cDiff =
                    Math.abs(data[pOff] - avgR) +
                    Math.abs(data[pOff + 1] - avgG) +
                    Math.abs(data[pOff + 2] - avgB);
                  if (cDiff > 20) {
                    aaExtendedMask[i] = 1;
                  }
                }
              }
            }
          }

          // Locate interior usable lobe around tap/target (separates vertical, horizontal & diagonal connected bubbles!)
          const tapSubX = Math.max(1, Math.min(subW - 2, localTapX - subOriginX));
          const tapSubY = Math.max(1, Math.min(subH - 2, localTapY - subOriginY));

          // Find nearest interior pixel (!subOutside) if user tapped right on a thin line/stroke
          let seedInX = tapSubX;
          let seedInY = tapSubY;
          if (subOutside[seedInY * subW + seedInX]) {
            outerSeedLoop: for (let r = 1; r <= Math.max(18, Math.round(Math.min(subW, subH) * 0.25)); r++) {
              for (let dy = -r; dy <= r; dy++) {
                const ny = tapSubY + dy;
                if (ny < 1 || ny > subH - 2) continue;
                for (let dx = -r; dx <= r; dx++) {
                  if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
                  const nx = tapSubX + dx;
                  if (nx < 1 || nx > subW - 2) continue;
                  if (!subOutside[ny * subW + nx]) {
                    seedInX = nx;
                    seedInY = ny;
                    break outerSeedLoop;
                  }
                }
              }
            }
          }

          const isSubInside = (x: number, y: number): boolean => {
            const ix = Math.round(x);
            const iy = Math.round(y);
            if (ix < 1 || ix > subW - 2 || iy < 1 || iy > subH - 2) return false;
            return !subOutside[iy * subW + ix];
          };

          interface LobeHalfPlaneCut {
            nx: number;
            ny: number;
            ax: number; // unit vector pointing toward the OTHER lobe
            ay: number;
          }

          // Trace perpendicular chord width along axis direction (dx, dy) from (seedInX, seedInY).
          // A TRUE connected-bubble neck dips below ~72% of peak width AND rebounds sustainably into a 2nd lobe.
          // Normal single oval/spiky/tapered bubbles taper monotonically toward their edge and are never cut.
          const maxAxisDist = Math.ceil(Math.hypot(subW, subH));
          const findPinchCutAlongDir = (dx: number, dy: number): LobeHalfPlaneCut | null => {
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            // Perpendicular unit vector
            const px = -uy;
            const py = ux;

            const measureChord = (cx: number, cy: number): { left: number; right: number; width: number; midX: number; midY: number } | null => {
              let sx = cx;
              let sy = cy;
              if (!isSubInside(sx, sy)) {
                let found = false;
                const maxSearch = Math.max(12, Math.round(Math.min(subW, subH) * 0.22));
                for (let off = 1; off <= maxSearch; off++) {
                  if (isSubInside(cx + px * off, cy + py * off)) {
                    sx = cx + px * off;
                    sy = cy + py * off;
                    found = true;
                    break;
                  }
                  if (isSubInside(cx - px * off, cy - py * off)) {
                    sx = cx - px * off;
                    sy = cy - py * off;
                    found = true;
                    break;
                  }
                }
                if (!found) return null;
              }

              let lStep = 0;
              while (lStep < maxAxisDist && isSubInside(sx - px * (lStep + 1), sy - py * (lStep + 1))) {
                lStep++;
              }
              let rStep = 0;
              while (rStep < maxAxisDist && isSubInside(sx + px * (rStep + 1), sy + py * (rStep + 1))) {
                rStep++;
              }
              const midShift = (rStep - lStep) * 0.5;
              return {
                left: -lStep,
                right: rStep,
                width: lStep + rStep + 1,
                midX: sx + px * midShift,
                midY: sy + py * midShift,
              };
            };

            const startChord = measureChord(seedInX, seedInY);
            if (!startChord) return null;

            let curMidX = startChord.midX;
            let curMidY = startChord.midY;
            let maxSeen = startChord.width;
            let trackingNeck = false;
            let neckW = Infinity;
            let neckX = curMidX;
            let neckY = curMidY;
            let neckT = -1;
            let sustainReexpand = 0;

            for (let t = 1; t <= maxAxisDist; t++) {
              const nextX = curMidX + ux;
              const nextY = curMidY + uy;
              if (nextX < 1 || nextX > subW - 2 || nextY < 1 || nextY > subH - 2) break;
              const ch = measureChord(nextX, nextY);
              if (!ch) break;

              if (ch.width > maxSeen && !trackingNeck) {
                maxSeen = ch.width;
              }

              // Detect tight necks (< 76%) AND wider connected-bubble waists (< 84% with strong sustained rebound)
              // so clicking one lobe of a connected bubble cleans ONLY that lobe while avoiding false cuts on clouds/tapered bubbles.
              if (!trackingNeck && maxSeen >= 26 && t >= 4 && ch.width < maxSeen * 0.84) {
                trackingNeck = true;
                neckW = ch.width;
                neckX = ch.midX;
                neckY = ch.midY;
                neckT = t;
                sustainReexpand = 0;
              } else if (trackingNeck) {
                if (ch.width < neckW) {
                  neckW = ch.width;
                  neckX = ch.midX;
                  neckY = ch.midY;
                  neckT = t;
                  sustainReexpand = 0;
                } else {
                  const gain = ch.width - neckW;
                  const isTightNeck = neckW <= maxSeen * 0.76;
                  const ratioOk = isTightNeck ? ch.width >= neckW * 1.18 : ch.width >= neckW * 1.14;
                  const strongRebound =
                    isTightNeck &&
                    ch.width >= Math.max(neckW * 1.26, 30) &&
                    gain >= 12 &&
                    ch.width >= maxSeen * 0.48;
                  const wideNeckRebound =
                    !isTightNeck &&
                    ch.width >= maxSeen * 0.80 &&
                    gain >= 10 &&
                    sustainReexpand >= 5 &&
                    t > neckT + 4;
                  if (gain >= 6 && ch.width >= neckW * 1.12 && ch.width >= maxSeen * 0.42) {
                    sustainReexpand++;
                  } else {
                    sustainReexpand = 0;
                  }

                  if (
                    strongRebound ||
                    wideNeckRebound ||
                    (isTightNeck && ratioOk && gain >= Math.max(10, neckW * 0.14) && sustainReexpand >= 4 && t > neckT + 3)
                  ) {
                    return { nx: neckX, ny: neckY, ax: ux, ay: uy };
                  }
                }
              }

              curMidX = ch.midX;
              curMidY = ch.midY;
            }
            return null;
          };

          const lobeCuts: LobeHalfPlaneCut[] = [];
          const axes: Array<[number, number]> = [
            [0, -1], [0, 1],     // Vertical connected bubbles (top / bottom)
            [-1, 0], [1, 0],     // Horizontal connected bubbles (left / right)
            [-1, -1], [1, 1],    // Diagonal connected bubbles (top-left / bottom-right)
            [1, -1], [-1, 1],    // Anti-diagonal connected bubbles (top-right / bottom-left)
          ];
          for (const [dx, dy] of axes) {
            const cut = findPinchCutAlongDir(dx, dy);
            if (cut) lobeCuts.push(cut);
          }

          const isPixelInTappedLobe = (sx: number, sy: number): boolean => {
            for (let ci = 0; ci < lobeCuts.length; ci++) {
              const c = lobeCuts[ci];
              if ((sx - c.nx) * c.ax + (sy - c.ny) * c.ay > 1.5) {
                return false;
              }
            }
            return true;
          };

          // Keep cleaning mask strict (never slice a glyph edge belonging to this bubble)
          // while allowing bubbleInterior centering to stay strictly in the tapped lobe whenever lineBox centers agree
          let canRestrictToLobe = lobeCuts.length > 0;
          let canRestrictInteriorToLobe = lobeCuts.length > 0;
          if (lobeCuts.length > 0 && knownRegion?.lineBoxes?.length) {
            for (const lb of knownRegion.lineBoxes) {
              const lbCx = ((lb.x / 100) * natW - patchX) * analysisScale - subOriginX;
              const lbCy = ((lb.y / 100) * natH - patchY) * analysisScale - subOriginY;
              const lbHalfW = (((lb.width / 100) * natW) * analysisScale) * 0.44;
              const lbHalfH = (((lb.height / 100) * natH) * analysisScale) * 0.42;
              if (!isPixelInTappedLobe(lbCx, lbCy)) {
                canRestrictInteriorToLobe = false;
                canRestrictToLobe = false;
                break;
              }
              if (
                !isPixelInTappedLobe(lbCx - lbHalfW, lbCy) ||
                !isPixelInTappedLobe(lbCx + lbHalfW, lbCy) ||
                !isPixelInTappedLobe(lbCx, lbCy - lbHalfH) ||
                !isPixelInTappedLobe(lbCx, lbCy + lbHalfH)
              ) {
                canRestrictToLobe = false;
              }
            }
          }

          const restrictToLobe = canRestrictToLobe;
          const restrictInteriorToLobe = canRestrictInteriorToLobe;
          let lobeFilteredCount = 0;

          const dilatedMask = new Uint8Array(subSize);
          const dilateR = Math.max(4, Math.min(6, Math.round(4.0 * analysisScale)));
          const dilateRSq = dilateR * dilateR + 1;

          if (textPixelCount >= 4) {
            for (let sy = 1; sy <= subH - 2; sy++) {
              for (let sx = 1; sx <= subW - 2; sx++) {
                const sIdx = sy * subW + sx;
                if (!aaExtendedMask[sIdx]) continue;
                if (restrictToLobe && !isPixelInTappedLobe(sx, sy)) continue;
                lobeFilteredCount++;
                // Always erase verified glyph pixels (including rescued wall-touching strokes inside lineBoxes)
                if (rawTextMask[sIdx]) {
                  dilatedMask[sIdx] = 1;
                }
                for (let dy = -dilateR; dy <= dilateR; dy++) {
                  const ny = sy + dy;
                  if (ny < 1 || ny > subH - 2) continue;
                  for (let dx = -dilateR; dx <= dilateR; dx++) {
                    if (dx * dx + dy * dy > dilateRSq) continue;
                    const nx = sx + dx;
                    if (nx < 1 || nx > subW - 2) continue;
                    const nIdx = ny * subW + nx;
                    if (!borderProtected[nIdx]) {
                      dilatedMask[nIdx] = 1;
                    }
                  }
                }
              }
            }

            if (lobeFilteredCount >= 4) {
              const patch = buildTextPatchFromMask(
                dilatedMask,
                subVisited,
                subOriginX,
                subOriginY,
                subW,
                subH,
                avgR,
                avgG,
                avgB,
                isDark,
                sampledColor,
                'bubble'
              );
              if (patch) {
                let bMinX = subW, bMaxX = -1, bMinY = subH, bMaxY = -1;
                for (let sy = 1; sy <= subH - 2; sy++) {
                  const rowOff = sy * subW;
                  for (let sx = 1; sx <= subW - 2; sx++) {
                    if (dilatedMask[rowOff + sx]) {
                      if (sx < bMinX) bMinX = sx;
                      if (sx > bMaxX) bMaxX = sx;
                      if (sy < bMinY) bMinY = sy;
                      if (sy > bMaxY) bMaxY = sy;
                    }
                  }
                }

                // Measure usable interior STRICTLY inside the tapped lobe so text stays centered & properly sized
                const lobeRows: Array<{ sy: number; left: number; right: number; width: number }> = [];
                for (let sy = 1; sy <= subH - 2; sy++) {
                  const rowOff = sy * subW;
                  let lx = -1;
                  let rx = -1;
                  let bestRunW = 0;
                  let curRunStart = -1;
                  for (let sx = 1; sx <= subW - 2; sx++) {
                    const ok = !subOutside[rowOff + sx] && (!restrictInteriorToLobe || isPixelInTappedLobe(sx, sy));
                    if (ok) {
                      if (curRunStart === -1) curRunStart = sx;
                    } else if (curRunStart !== -1) {
                      const runW = sx - curRunStart;
                      if (runW > bestRunW) {
                        bestRunW = runW;
                        lx = curRunStart;
                        rx = sx - 1;
                      }
                      curRunStart = -1;
                    }
                  }
                  if (curRunStart !== -1) {
                    const runW = (subW - 1) - curRunStart;
                    if (runW > bestRunW) {
                      bestRunW = runW;
                      lx = curRunStart;
                      rx = subW - 2;
                    }
                  }
                  if (bestRunW >= 8) {
                    lobeRows.push({ sy, left: lx, right: rx, width: bestRunW });
                  }
                }

                if (bMaxX >= bMinX && bMaxY >= bMinY && lobeRows.length >= 4) {
                  const peakW = lobeRows.reduce((mx, r) => (r.width > mx ? r.width : mx), 0);
                  // Exclude pointing tails, side spikes, cloud puffs & extreme rounded tips for rock-solid optical centering
                  const bodyThresholdW = Math.max(16, peakW * 0.52);
                  const bodyRows = lobeRows.filter((r) => r.width >= bodyThresholdW);
                  const effectiveRows = bodyRows.length >= 4 ? bodyRows : lobeRows;

                  const firstSy = effectiveRows[0].sy;
                  const lastSy = effectiveRows[effectiveRows.length - 1].sy;
                  const bodyH = lastSy - firstSy + 1;
                  const centralBand = effectiveRows.filter(
                    (r) => r.sy >= firstSy + bodyH * 0.20 && r.sy <= lastSy - bodyH * 0.20
                  );
                  const sampleRows = centralBand.length >= 2 ? centralBand : effectiveRows;
                  const sortedWidths = sampleRows.map((r) => r.width).sort((a, b) => a - b);
                  const p25Width = sortedWidths[Math.floor(sortedWidths.length * 0.25)] || peakW;
                  const p50Width = sortedWidths[Math.floor(sortedWidths.length * 0.5)] || peakW;

                  // Detect spiky/starburst bubbles via width oscillation & low body solidity
                  let widthJitterSum = 0;
                  let totalRowArea = 0;
                  for (let ri = 0; ri < lobeRows.length; ri++) {
                    totalRowArea += lobeRows[ri].width;
                    if (ri > 0) widthJitterSum += Math.abs(lobeRows[ri].width - lobeRows[ri - 1].width);
                  }
                  const avgRowStep = lobeRows.length > 1 ? widthJitterSum / (lobeRows.length - 1) : 0;
                  const bodySolidity = totalRowArea / Math.max(1, peakW * Math.max(1, lobeRows.length));
                  const isSpikyBubble =
                    (p50Width > 10 && avgRowStep / p50Width > 0.10) ||
                    (peakW > 24 && p50Width / peakW < 0.80) ||
                    (bodySolidity < 0.64 && peakW > 32);

                  // Median X of central body rows resists side-tail / spike pull on asymmetric bubbles
                  const sortedMidXs = sampleRows.map((r) => (r.left + r.right) * 0.5).sort((a, b) => a - b);
                  const medianCenterX = sortedMidXs[Math.floor(sortedMidXs.length / 2)];
                  const midBodyY = (firstSy + lastSy) * 0.5;

                  // Fast 2-pass Chamfer distance transform to find the deepest inscribed interior point (pole of inaccessibility)
                  const dt = new Int32Array(subSize);
                  const INF = 100000;
                  for (let sy = 1; sy <= subH - 2; sy++) {
                    const rowOff = sy * subW;
                    for (let sx = 1; sx <= subW - 2; sx++) {
                      const idx = rowOff + sx;
                      const ok = !subOutside[idx] && (!restrictInteriorToLobe || isPixelInTappedLobe(sx, sy));
                      if (!ok) continue;
                      let d = INF;
                      const up = dt[idx - subW] + 3;
                      const lf = dt[idx - 1] + 3;
                      const ul = dt[idx - subW - 1] + 4;
                      const ur = dt[idx - subW + 1] + 4;
                      if (up < d) d = up;
                      if (lf < d) d = lf;
                      if (ul < d) d = ul;
                      if (ur < d) d = ur;
                      dt[idx] = d;
                    }
                  }
                  let maxDt = 0;
                  for (let sy = subH - 2; sy >= 1; sy--) {
                    const rowOff = sy * subW;
                    for (let sx = subW - 2; sx >= 1; sx--) {
                      const idx = rowOff + sx;
                      let d = dt[idx];
                      if (d === 0) continue;
                      const dn = dt[idx + subW] + 3;
                      const rt = dt[idx + 1] + 3;
                      const dl = dt[idx + subW - 1] + 4;
                      const dr = dt[idx + subW + 1] + 4;
                      if (dn < d) d = dn;
                      if (rt < d) d = rt;
                      if (dl < d) d = dl;
                      if (dr < d) d = dr;
                      dt[idx] = d;
                      if (d > maxDt) maxDt = d;
                    }
                  }
                  let clearX = medianCenterX;
                  let clearY = midBodyY;
                  let clearCount = 0;
                  if (maxDt >= 9) {
                    const thresh = Math.floor(maxDt * 0.90);
                    let sumCx = 0;
                    let sumCy = 0;
                    for (let sy = 1; sy <= subH - 2; sy++) {
                      const rowOff = sy * subW;
                      for (let sx = 1; sx <= subW - 2; sx++) {
                        if (dt[rowOff + sx] >= thresh) {
                          sumCx += sx;
                          sumCy += sy;
                          clearCount++;
                        }
                      }
                    }
                    if (clearCount > 0) {
                      clearX = sumCx / clearCount;
                      clearY = sumCy / clearCount;
                    }
                  }

                  let finalCenterX = clearCount > 0 ? medianCenterX * 0.5 + clearX * 0.5 : medianCenterX;
                  let finalCenterY = clearCount > 0 ? midBodyY * 0.5 + clearY * 0.5 : midBodyY;
                  const fcIx = Math.max(1, Math.min(subW - 2, Math.round(finalCenterX)));
                  const fcIy = Math.max(1, Math.min(subH - 2, Math.round(finalCenterY)));
                  if (subOutside[fcIy * subW + fcIx]) {
                    finalCenterX = clearX;
                    finalCenterY = clearY;
                  }

                  // Measure exact wall clearance via rays across central bands from finalCenter so text ALWAYS stays strictly inside outlines & spikes
                  const cRx = Math.max(1, Math.min(subW - 2, Math.round(finalCenterX)));
                  const cRy = Math.max(1, Math.min(subH - 2, Math.round(finalCenterY)));
                  const isOk = (sx: number, sy: number) =>
                    sx >= 1 && sx <= subW - 2 && sy >= 1 && sy <= subH - 2 &&
                    !subOutside[sy * subW + sx] && (!restrictInteriorToLobe || isPixelInTappedLobe(sx, sy));

                  const yOffsets = [Math.round(-bodyH * 0.18), 0, Math.round(bodyH * 0.18)];
                  let minHorzSpan = Infinity;
                  for (const yo of yOffsets) {
                    const ry = Math.max(1, Math.min(subH - 2, cRy + yo));
                    let ld = 0;
                    while (isOk(cRx - ld, ry)) ld++;
                    let rd = 0;
                    while (isOk(cRx + rd, ry)) rd++;
                    const span = Math.min(ld, rd) * 2;
                    if (span > 12 && span < minHorzSpan) minHorzSpan = span;
                  }
                  const xOffsets = [Math.round(-p50Width * 0.18), 0, Math.round(p50Width * 0.18)];
                  let minVertSpan = Infinity;
                  for (const xo of xOffsets) {
                    const rx = Math.max(1, Math.min(subW - 2, cRx + xo));
                    let td = 0;
                    while (isOk(rx, cRy - td)) td++;
                    let bd = 0;
                    while (isOk(rx, cRy + bd)) bd++;
                    const span = Math.min(td, bd) * 2;
                    if (span > 10 && span < minVertSpan) minVertSpan = span;
                  }

                  const inscribedR = maxDt > 0 ? maxDt / 3.0 : Math.min(p50Width, bodyH) * 0.42;
                  const rayW = minHorzSpan < Infinity ? minHorzSpan : p25Width;
                  const rayH = minVertSpan < Infinity ? minVertSpan : bodyH;
                  let usableW: number;
                  let usableH: number;
                  if (isSpikyBubble) {
                    // Spiky starburst bubble: stay strictly inside the calm central eye with a visible gap from every inward spike!
                    usableW = Math.min(rayW * 0.76, p25Width * 0.74, p50Width * 0.68, inscribedR * 2.15);
                    usableH = Math.min(rayH * 0.74, bodyH * 0.60, inscribedR * 2.00);
                  } else {
                    // Normal oval/round/cloud/rect bubble: comfortable breathing gap inside curved walls
                    usableW = Math.min(rayW * 0.84, p25Width * 0.84, p50Width * 0.80, inscribedR * 2.95);
                    usableH = Math.min(rayH * 0.82, bodyH * 0.74, inscribedR * 2.65);
                  }
                  usableW = Math.max(Math.min(p50Width * 0.55, 24), usableW);
                  usableH = Math.max(Math.min(bodyH * 0.50, 18), usableH);

                  patch.bubbleInterior = {
                    centerX: Number(
                      Math.max(1, Math.min(99, ((patchX + (subOriginX + finalCenterX) / analysisScale) / natW) * 100)).toFixed(4)
                    ),
                    centerY: Number(
                      Math.max(1, Math.min(99, ((patchY + (subOriginY + finalCenterY) / analysisScale) / natH) * 100)).toFixed(4)
                    ),
                    widthPct: Number(Math.max(4, Math.min(82, ((usableW / analysisScale) / natW) * 100)).toFixed(4)),
                    heightPct: Number(Math.max(2, Math.min(68, ((usableH / analysisScale) / natH) * 100)).toFixed(4)),
                  };
                }

                resolve(patch);
                return;
              }
            }
          }
        }

        // 4. CASE B: Smart Artwork & Open Dialogue Remover (SFX, Narration, Floating Text over Gradients/Art)
        // Handles full `knownRegion` wide lines, thick outlines/halos/drop shadows, and multi-scale artwork reconstruction.
        const krCenterXCanvas = knownRegion?.x !== undefined ? ((knownRegion.x / 100) * natW - patchX) * analysisScale : localTapX;
        const krCenterYCanvas = knownRegion?.y !== undefined ? ((knownRegion.y / 100) * natH - patchY) * analysisScale : localTapY;
        // Tighter Case B window cuts runtime from ~8-11s down to ~200-700ms while preserving generous context
        const krHalfWCanvas = knownScaledW > 0 ? Math.round(knownScaledW * 0.62 + 52) : 0;
        const krHalfHCanvas = knownScaledH > 0 ? Math.round(knownScaledH * 0.68 + 48) : 0;

        const winHalfW = Math.round(
          Math.max(
            isManualTap && !clipRect ? Math.min(canvasW * 0.54, 480) : Math.min(canvasW * 0.42, 360),
            krHalfWCanvas
          )
        );
        const winHalfH = Math.round(Math.max(Math.min(canvasH * 0.32, 260), krHalfHCanvas));
        const anchorCenterX = Math.max(0, Math.min(canvasW - 1, Math.round(krCenterXCanvas)));
        const anchorCenterY = Math.max(0, Math.min(canvasH - 1, Math.round(krCenterYCanvas)));

        const wMinX = Math.max(0, anchorCenterX - winHalfW);
        const wMaxX = Math.min(canvasW - 1, anchorCenterX + winHalfW);
        const wMinY = Math.max(0, anchorCenterY - winHalfH);
        const wMaxY = Math.min(canvasH - 1, anchorCenterY + winHalfH);
        const winW = wMaxX - wMinX + 1;
        const winH = wMaxY - wMinY + 1;
        const winSize = winW * winH;

        // Precompute knownRegion bounds & per-line boxes in window coordinates
        const hasKnownRegion = Boolean(knownRegion && knownScaledW > 6 && knownScaledH > 6);
        const krWMinX = clipRect
          ? Math.max(1, Math.floor((((clipRect.x / 100) * natW) - patchX) * analysisScale - wMinX))
          : hasKnownRegion
          ? Math.max(1, Math.floor(krCenterXCanvas - knownScaledW * 0.54 - 12 - wMinX))
          : -1;
        const krWMaxX = clipRect
          ? Math.min(winW - 2, Math.ceil(((((clipRect.x + clipRect.w) / 100) * natW) - patchX) * analysisScale - wMinX))
          : hasKnownRegion
          ? Math.min(winW - 2, Math.ceil(krCenterXCanvas + knownScaledW * 0.54 + 12 - wMinX))
          : -1;
        const krWMinY = clipRect
          ? Math.max(1, Math.floor((((clipRect.y / 100) * natH) - patchY) * analysisScale - wMinY))
          : hasKnownRegion
          ? Math.max(1, Math.floor(krCenterYCanvas - knownScaledH * 0.54 - 10 - wMinY))
          : -1;
        const krWMaxY = clipRect
          ? Math.min(winH - 2, Math.ceil(((((clipRect.y + clipRect.h) / 100) * natH) - patchY) * analysisScale - wMinY))
          : hasKnownRegion
          ? Math.min(winH - 2, Math.ceil(krCenterYCanvas + knownScaledH * 0.54 + 10 - wMinY))
          : -1;

        const krLineRects = (knownRegion?.lineBoxes || []).map((lb) => {
          const lx = ((lb.x / 100) * natW - patchX) * analysisScale - wMinX;
          const ly = ((lb.y / 100) * natH - patchY) * analysisScale - wMinY;
          const lw = ((lb.width / 100) * natW) * analysisScale;
          const lh = ((lb.height / 100) * natH) * analysisScale;
          return {
            strictMinX: Math.max(1, Math.floor(lx - lw * 0.5 - 4)),
            strictMaxX: Math.min(winW - 2, Math.ceil(lx + lw * 0.5 + 4)),
            strictMinY: Math.max(1, Math.floor(ly - lh * 0.5 - 3)),
            strictMaxY: Math.min(winH - 2, Math.ceil(ly + lh * 0.5 + 3)),
            minX: Math.max(1, Math.floor(lx - lw * 0.5 - 15)),
            maxX: Math.min(winW - 2, Math.ceil(lx + lw * 0.5 + 15)),
            minY: Math.max(1, Math.floor(ly - lh * 0.5 - 13)),
            maxY: Math.min(winH - 2, Math.ceil(ly + lh * 0.5 + 13)),
            h: lh,
            cx: lx,
            cy: ly,
          };
        });

        let hasLineBoxes = krLineRects.length > 0;
        const maxKnownLineH = hasLineBoxes
          ? krLineRects.reduce((mx, r) => (r.h > mx ? r.h : mx), 16)
          : Math.max(18, knownScaledH * 0.5);

        const inStrictLineMask = new Uint8Array(winSize);
        const inHaloZoneMask = new Uint8Array(winSize);
        if (hasLineBoxes) {
          for (const lr of krLineRects) {
            for (let wy = lr.strictMinY; wy <= lr.strictMaxY; wy++) {
              const rowOff = wy * winW;
              for (let wx = lr.strictMinX; wx <= lr.strictMaxX; wx++) {
                inStrictLineMask[rowOff + wx] = 1;
              }
            }
            for (let wy = lr.minY; wy <= lr.maxY; wy++) {
              const rowOff = wy * winW;
              for (let wx = lr.minX; wx <= lr.maxX; wx++) {
                inHaloZoneMask[rowOff + wx] = 1;
              }
            }
          }
        } else if (hasKnownRegion) {
          for (let wy = Math.max(1, krWMinY); wy <= Math.min(winH - 2, krWMaxY); wy++) {
            const rowOff = wy * winW;
            for (let wx = Math.max(1, krWMinX); wx <= Math.min(winW - 2, krWMaxX); wx++) {
              inHaloZoneMask[rowOff + wx] = 1;
            }
          }
        }

        // B1. Build text-aware local artwork background field (prefers clean pixels outside line boxes!)
        const tileSize = 24;
        const tilesX = Math.max(1, Math.ceil(winW / tileSize));
        const tilesY = Math.max(1, Math.ceil(winH / tileSize));
        const tileR = new Float32Array(tilesX * tilesY);
        const tileG = new Float32Array(tilesX * tilesY);
        const tileB = new Float32Array(tilesX * tilesY);
        const tileHasCleanOutside = new Uint8Array(tilesX * tilesY);

        for (let ty = 0; ty < tilesY; ty++) {
          const yStart = ty * tileSize;
          const yEnd = Math.min(winH, yStart + tileSize);
          for (let tx = 0; tx < tilesX; tx++) {
            const xStart = tx * tileSize;
            const xEnd = Math.min(winW, xStart + tileSize);
            const outsideSamples: { lum: number; sat: number; r: number; g: number; b: number }[] = [];
            const allSamples: { lum: number; sat: number; r: number; g: number; b: number }[] = [];

            for (let wy = yStart; wy < yEnd; wy += 2) {
              const py = wMinY + wy;
              const rowOff = wy * winW;
              for (let wx = xStart; wx < xEnd; wx += 2) {
                const px = wMinX + wx;
                const pOff = (py * canvasW + px) * 4;
                const r = data[pOff];
                const g = data[pOff + 1];
                const b = data[pOff + 2];
                const pxSat = Math.max(r, g, b) - Math.min(r, g, b);
                const item = { lum: getLum(r, g, b), sat: pxSat, r, g, b };
                allSamples.push(item);
                const skipLikelyGlyph =
                  !hasLineBoxes &&
                  ((item.lum > 236 && pxSat < 32) || (item.lum < 26 && pxSat < 32));
                if ((!hasLineBoxes || !inStrictLineMask[rowOff + wx]) && !skipLikelyGlyph) {
                  outsideSamples.push(item);
                }
              }
            }

            let chosen = outsideSamples.length >= 6 ? outsideSamples : allSamples;
            // Avoid letting saturated red/pink text glow bias local skin/art tile backgrounds
            if (!hasLineBoxes && chosen.length >= 10) {
              const bySat = chosen.slice().sort((a, b) => a.sat - b.sat);
              const satSpread = bySat[bySat.length - 1].sat - bySat[0].sat;
              if (satSpread >= 24) {
                const lowSatSlice = bySat.slice(0, Math.max(6, Math.ceil(bySat.length * 0.58)));
                chosen = lowSatSlice;
              }
            }
            chosen.sort((a, b) => a.lum - b.lum);
            const midStart = Math.floor(chosen.length * 0.30);
            const midEnd = Math.max(midStart + 1, Math.ceil(chosen.length * 0.70));
            let sR = 0, sG = 0, sB = 0, sCnt = 0;
            for (let i = midStart; i < midEnd; i++) {
              sR += chosen[i].r;
              sG += chosen[i].g;
              sB += chosen[i].b;
              sCnt++;
            }
            const tIdx = ty * tilesX + tx;
            tileR[tIdx] = sR / (sCnt || 1);
            tileG[tIdx] = sG / (sCnt || 1);
            tileB[tIdx] = sB / (sCnt || 1);
            tileHasCleanOutside[tIdx] = outsideSamples.length >= 6 ? 1 : 0;
          }
        }

        // Diffuse background from clean outside tiles into tiles fully covered by bold text lines
        if (hasLineBoxes) {
          for (let pass = 0; pass < 4; pass++) {
            for (let ty = 0; ty < tilesY; ty++) {
              for (let tx = 0; tx < tilesX; tx++) {
                const tIdx = ty * tilesX + tx;
                if (tileHasCleanOutside[tIdx]) continue;
                let sr = 0, sg = 0, sb = 0, cnt = 0;
                for (let dy = -1; dy <= 1; dy++) {
                  const ny = ty + dy;
                  if (ny < 0 || ny >= tilesY) continue;
                  for (let dx = -1; dx <= 1; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const nx = tx + dx;
                    if (nx < 0 || nx >= tilesX) continue;
                    const nIdx = ny * tilesX + nx;
                    if (tileHasCleanOutside[nIdx] || pass > 0) {
                      const w = tileHasCleanOutside[nIdx] ? 2 : 1;
                      sr += tileR[nIdx] * w;
                      sg += tileG[nIdx] * w;
                      sb += tileB[nIdx] * w;
                      cnt += w;
                    }
                  }
                }
                if (cnt > 0) {
                  tileR[tIdx] = sr / cnt;
                  tileG[tIdx] = sg / cnt;
                  tileB[tIdx] = sb / cnt;
                }
              }
            }
          }
        }

        // Smooth tiles 3x3 once so gradients blend cleanly without tile steps
        const smoothTileR = new Float32Array(tilesX * tilesY);
        const smoothTileG = new Float32Array(tilesX * tilesY);
        const smoothTileB = new Float32Array(tilesX * tilesY);
        for (let ty = 0; ty < tilesY; ty++) {
          for (let tx = 0; tx < tilesX; tx++) {
            let sr = 0, sg = 0, sb = 0, cnt = 0;
            for (let dy = -1; dy <= 1; dy++) {
              const ny = ty + dy;
              if (ny < 0 || ny >= tilesY) continue;
              for (let dx = -1; dx <= 1; dx++) {
                const nx = tx + dx;
                if (nx < 0 || nx >= tilesX) continue;
                const w = dx === 0 && dy === 0 ? 2 : 1;
                const nIdx = ny * tilesX + nx;
                sr += tileR[nIdx] * w;
                sg += tileG[nIdx] * w;
                sb += tileB[nIdx] * w;
                cnt += w;
              }
            }
            const tIdx = ty * tilesX + tx;
            smoothTileR[tIdx] = sr / cnt;
            smoothTileG[tIdx] = sg / cnt;
            smoothTileB[tIdx] = sb / cnt;
          }
        }

        const getLocalArtBg = (wx: number, wy: number) => {
          const fx = Math.max(0, Math.min(tilesX - 1, (wx + 0.5) / tileSize - 0.5));
          const fy = Math.max(0, Math.min(tilesY - 1, (wy + 0.5) / tileSize - 0.5));
          const x0 = Math.floor(fx);
          const y0 = Math.floor(fy);
          const x1 = Math.min(tilesX - 1, x0 + 1);
          const y1 = Math.min(tilesY - 1, y0 + 1);
          const tx = fx - x0;
          const ty = fy - y0;

          const i00 = y0 * tilesX + x0;
          const i10 = y0 * tilesX + x1;
          const i01 = y1 * tilesX + x0;
          const i11 = y1 * tilesX + x1;

          const bR =
            (smoothTileR[i00] * (1 - tx) + smoothTileR[i10] * tx) * (1 - ty) +
            (smoothTileR[i01] * (1 - tx) + smoothTileR[i11] * tx) * ty;
          const bG =
            (smoothTileG[i00] * (1 - tx) + smoothTileG[i10] * tx) * (1 - ty) +
            (smoothTileG[i01] * (1 - tx) + smoothTileG[i11] * tx) * ty;
          const bB =
            (smoothTileB[i00] * (1 - tx) + smoothTileB[i10] * tx) * (1 - ty) +
            (smoothTileB[i01] * (1 - tx) + smoothTileB[i11] * tx) * ty;
          return [bR, bG, bB, getLum(bR, bG, bB)] as const;
        };

        const localTapWx = Math.max(0, Math.min(winW - 1, localTapX - wMinX));
        const localTapWy = Math.max(0, Math.min(winH - 1, localTapY - wMinY));

        // B1b. Detect whether the local dialogue background is flat/uniform (pure white page, open white bubble, solid black/tinted bubble)
        // Sampling the padded area around knownRegion/tap avoids getting fooled by adjacent SFX/art outside the bubble.
        const flatSampleMinX = hasKnownRegion ? Math.max(0, krWMinX - 28) : Math.max(0, localTapWx - 90);
        const flatSampleMaxX = hasKnownRegion ? Math.min(winW - 1, krWMaxX + 28) : Math.min(winW - 1, localTapWx + 90);
        const flatSampleMinY = hasKnownRegion ? Math.max(0, krWMinY - 28) : Math.max(0, localTapWy - 90);
        const flatSampleMaxY = hasKnownRegion ? Math.min(winH - 1, krWMaxY + 28) : Math.min(winH - 1, localTapWy + 90);

        const bgBuckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
        let flatTotalSamples = 0;
        const flatStepX = Math.max(2, Math.floor((flatSampleMaxX - flatSampleMinX) / 48));
        const flatStepY = Math.max(2, Math.floor((flatSampleMaxY - flatSampleMinY) / 48));
        for (let wy = flatSampleMinY; wy <= flatSampleMaxY; wy += flatStepY) {
          const py = wMinY + wy;
          for (let wx = flatSampleMinX; wx <= flatSampleMaxX; wx += flatStepX) {
            const px = wMinX + wx;
            const pOff = (py * canvasW + px) * 4;
            const r = data[pOff];
            const g = data[pOff + 1];
            const b = data[pOff + 2];
            const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
            let bucket = bgBuckets.get(key);
            if (!bucket) {
              bucket = { count: 0, rSum: 0, gSum: 0, bSum: 0 };
              bgBuckets.set(key, bucket);
            }
            bucket.count++;
            bucket.rSum += r;
            bucket.gSum += g;
            bucket.bSum += b;
            flatTotalSamples++;
          }
        }

        let dominantBgBucket: { count: number; rSum: number; gSum: number; bSum: number } | null = null;
        bgBuckets.forEach((b) => {
          if (!dominantBgBucket || b.count > dominantBgBucket.count) {
            dominantBgBucket = b;
          }
        });

        let isFlatUniformBg = false;
        let dominantBgRgb: [number, number, number] = [255, 255, 255];
        let dominantBgLum = 255;

        if (dominantBgBucket && flatTotalSamples >= 24) {
          const dR = Math.round(dominantBgBucket.rSum / dominantBgBucket.count);
          const dG = Math.round(dominantBgBucket.gSum / dominantBgBucket.count);
          const dB = Math.round(dominantBgBucket.bSum / dominantBgBucket.count);
          // Count pixels close to the dominant color (allowing tiny JPEG noise)
          let matchCount = 0;
          let exactRSum = 0, exactGSum = 0, exactBSum = 0;
          for (let wy = flatSampleMinY; wy <= flatSampleMaxY; wy += flatStepY) {
            const py = wMinY + wy;
            for (let wx = flatSampleMinX; wx <= flatSampleMaxX; wx += flatStepX) {
              const px = wMinX + wx;
              const pOff = (py * canvasW + px) * 4;
              const r = data[pOff];
              const g = data[pOff + 1];
              const b = data[pOff + 2];
              const dist = Math.abs(r - dR) + Math.abs(g - dG) + Math.abs(b - dB);
              if (dist <= 24) {
                matchCount++;
                exactRSum += r;
                exactGSum += g;
                exactBSum += b;
              }
            }
          }
          const coverage = matchCount / flatTotalSamples;
          if (coverage >= 0.62 && matchCount >= 16) {
            let finalR = Math.round(exactRSum / matchCount);
            let finalG = Math.round(exactGSum / matchCount);
            let finalB = Math.round(exactBSum / matchCount);
            // Snap near-pure white/black to exact white/black so patches blend invisibly
            if (finalR >= 248 && finalG >= 248 && finalB >= 248) {
              finalR = 255; finalG = 255; finalB = 255;
            } else if (finalR <= 8 && finalG <= 8 && finalB <= 8) {
              finalR = 0; finalG = 0; finalB = 0;
            }
            dominantBgRgb = [finalR, finalG, finalB];
            dominantBgLum = getLum(finalR, finalG, finalB);
            // Extra check: ensure this dominant color truly surrounds the dialogue edges (not just a solid character block)
            let edgeMatches = 0;
            let edgeTotal = 0;
            for (let wx = flatSampleMinX; wx <= flatSampleMaxX; wx += flatStepX) {
              for (const wy of [flatSampleMinY, flatSampleMaxY]) {
                const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
                const dist =
                  Math.abs(data[pOff] - finalR) +
                  Math.abs(data[pOff + 1] - finalG) +
                  Math.abs(data[pOff + 2] - finalB);
                edgeTotal++;
                if (dist <= 24) edgeMatches++;
              }
            }
            for (let wy = flatSampleMinY; wy <= flatSampleMaxY; wy += flatStepY) {
              for (const wx of [flatSampleMinX, flatSampleMaxX]) {
                const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
                const dist =
                  Math.abs(data[pOff] - finalR) +
                  Math.abs(data[pOff + 1] - finalG) +
                  Math.abs(data[pOff + 2] - finalB);
                edgeTotal++;
                if (dist <= 24) edgeMatches++;
              }
            }
            const edgeCoverage = edgeTotal > 0 ? edgeMatches / edgeTotal : 0;
            if (coverage >= 0.72 || edgeCoverage >= 0.45) {
              isFlatUniformBg = true;
            }
          }
        }

        // B1c. Core-only fallback for spiky shout bubbles / bubbles crossing panel lines:
        // When the outer +28px box captures black spikes or panel borders, check strictly INSIDE the dialogue core.
        if (!isFlatUniformBg && hasKnownRegion) {
          const insetX = Math.max(4, Math.round((krWMaxX - krWMinX) * 0.14));
          const insetY = Math.max(4, Math.round((krWMaxY - krWMinY) * 0.14));
          const coreMinX = Math.max(0, krWMinX + insetX);
          const coreMaxX = Math.min(winW - 1, krWMaxX - insetX);
          const coreMinY = Math.max(0, krWMinY + insetY);
          const coreMaxY = Math.min(winH - 1, krWMaxY - insetY);
          if (coreMaxX > coreMinX + 12 && coreMaxY > coreMinY + 12) {
            const coreBuckets = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
            let coreTotal = 0;
            const cStepX = Math.max(2, Math.floor((coreMaxX - coreMinX) / 36));
            const cStepY = Math.max(2, Math.floor((coreMaxY - coreMinY) / 36));
            for (let wy = coreMinY; wy <= coreMaxY; wy += cStepY) {
              const py = wMinY + wy;
              for (let wx = coreMinX; wx <= coreMaxX; wx += cStepX) {
                const pOff = (py * canvasW + (wMinX + wx)) * 4;
                const r = data[pOff], g = data[pOff + 1], b = data[pOff + 2];
                const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
                let bucket = coreBuckets.get(key);
                if (!bucket) { bucket = { count: 0, rSum: 0, gSum: 0, bSum: 0 }; coreBuckets.set(key, bucket); }
                bucket.count++; bucket.rSum += r; bucket.gSum += g; bucket.bSum += b;
                coreTotal++;
              }
            }
            let domCore: { count: number; rSum: number; gSum: number; bSum: number } | null = null;
            coreBuckets.forEach((b) => { if (!domCore || b.count > domCore.count) domCore = b; });
            if (domCore && coreTotal >= 20) {
              const dR = Math.round(domCore.rSum / domCore.count);
              const dG = Math.round(domCore.gSum / domCore.count);
              const dB = Math.round(domCore.bSum / domCore.count);
              const dLum = getLum(dR, dG, dB);
              const dSat = Math.max(dR, dG, dB) - Math.min(dR, dG, dB);
              const isPaperCore = (dLum >= 235 || dLum <= 28) && dSat < 18;
              if (isPaperCore) {
                let matchCnt = 0, exR = 0, exG = 0, exB = 0;
                for (let wy = coreMinY; wy <= coreMaxY; wy += cStepY) {
                  const py = wMinY + wy;
                  for (let wx = coreMinX; wx <= coreMaxX; wx += cStepX) {
                    const pOff = (py * canvasW + (wMinX + wx)) * 4;
                    const r = data[pOff], g = data[pOff + 1], b = data[pOff + 2];
                    if (Math.abs(r - dR) + Math.abs(g - dG) + Math.abs(b - dB) <= 24) {
                      matchCnt++; exR += r; exG += g; exB += b;
                    }
                  }
                }
                if (matchCnt / coreTotal >= 0.50 && matchCnt >= 16) {
                  let finalR = Math.round(exR / matchCnt);
                  let finalG = Math.round(exG / matchCnt);
                  let finalB = Math.round(exB / matchCnt);
                  if (finalR >= 244 && finalG >= 244 && finalB >= 244) { finalR = 255; finalG = 255; finalB = 255; }
                  else if (finalR <= 10 && finalG <= 10 && finalB <= 10) { finalR = 0; finalG = 0; finalB = 0; }
                  dominantBgRgb = [finalR, finalG, finalB];
                  dominantBgLum = getLum(finalR, finalG, finalB);
                  isFlatUniformBg = true;
                }
              }
            }
          }
        }

        // On flat/uniform backgrounds (like pure white pages or large open speech bubbles),
        // do NOT clip strictly to tight OCR lineBoxes — let cluster expansion grab ALL sibling words/lines & soft grey shadows!
        const useStrictLineBoxes = hasLineBoxes && !isFlatUniformBg;
        if (isFlatUniformBg) {
          hasLineBoxes = false;
        }

        // B2. Locate high-contrast dialogue ink stroke & polarity (preferring OCR line centers when known)
        let seedInkWx = -1;
        let seedInkWy = -1;
        let bestSeedScore = -1;

        const searchPts: Array<{ x: number; y: number }> = [];
        for (const lr of krLineRects) {
          searchPts.push({ x: Math.round(lr.cx), y: Math.round(lr.cy) });
        }
        searchPts.push({ x: localTapWx, y: localTapWy });

        for (const pt of searchPts) {
          const maxR = useStrictLineBoxes ? 18 : 76;
          for (let r = 0; r <= maxR; r += 2) {
            const step = r <= 10 ? 1 : 2;
            for (let dy = -r; dy <= r; dy += step) {
              for (let dx = -r; dx <= r; dx += step) {
                const wx = pt.x + dx;
                const wy = pt.y + dy;
                if (wx < 0 || wx >= winW || wy < 0 || wy >= winH) continue;
                // On artwork with known lineBoxes, keep seed strictly inside the text line rectangle so arm/desk outlines are NEVER seeded!
                if (useStrictLineBoxes && !inStrictLineMask[wy * winW + wx]) continue;
                const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
                const pr = data[pOff];
                const pg = data[pOff + 1];
                const pb = data[pOff + 2];
                const pLum = getLum(pr, pg, pb);
                const pSat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
                const [bR, bG, bB, bLum] = isFlatUniformBg
                  ? [dominantBgRgb[0], dominantBgRgb[1], dominantBgRgb[2], dominantBgLum]
                  : getLocalArtBg(wx, wy);
                const diff = Math.abs(pr - bR) + Math.abs(pg - bG) + Math.abs(pb - bB);
                const lumDiff = Math.abs(pLum - bLum);

                if (diff > 30 || lumDiff > 18) {
                  // Strongly reward crisp white/black glyph cores on artwork over mid-tone art edges
                  const coreBonus = !isFlatUniformBg && pSat < 45 && (pLum > 225 || pLum < 32) ? 95 : 0;
                  const distPenalty = Math.hypot(dx, dy) * 2.0;
                  const score = diff + lumDiff + coreBonus - distPenalty;
                  if (score > bestSeedScore) {
                    bestSeedScore = score;
                    seedInkWx = wx;
                    seedInkWy = wy;
                  }
                }
              }
            }
            if (seedInkWx !== -1 && r >= 10) break;
          }
          if (seedInkWx !== -1) break;
        }

        if (seedInkWx === -1 && hasKnownRegion) {
          for (let wy = krWMinY; wy <= krWMaxY; wy += 2) {
            for (let wx = krWMinX; wx <= krWMaxX; wx += 2) {
              const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
              const pr = data[pOff];
              const pg = data[pOff + 1];
              const pb = data[pOff + 2];
              const pLum = getLum(pr, pg, pb);
              const [bR, bG, bB, bLum] = isFlatUniformBg
                ? [dominantBgRgb[0], dominantBgRgb[1], dominantBgRgb[2], dominantBgLum]
                : getLocalArtBg(wx, wy);
              const diff = Math.abs(pr - bR) + Math.abs(pg - bG) + Math.abs(pb - bB);
              const lumDiff = Math.abs(pLum - bLum);
              if (diff > 24 || lumDiff > 15) {
                seedInkWx = wx;
                seedInkWy = wy;
                bestSeedScore = diff + lumDiff;
                break;
              }
            }
            if (seedInkWx !== -1) break;
          }
        }

        if (seedInkWx === -1) {
          resolve(null);
          return;
        }

        const seedPOff = ((wMinY + seedInkWy) * canvasW + (wMinX + seedInkWx)) * 4;
        const inkR = data[seedPOff];
        const inkG = data[seedPOff + 1];
        const inkB = data[seedPOff + 2];
        const inkLum = getLum(inkR, inkG, inkB);
        const [, , , seedBgLum] = isFlatUniformBg
          ? [dominantBgRgb[0], dominantBgRgb[1], dominantBgRgb[2], dominantBgLum]
          : getLocalArtBg(seedInkWx, seedInkWy);
        const targetSign = inkLum > seedBgLum + 18 ? 1 : inkLum < seedBgLum - 18 ? -1 : 0;

        // B3. Segment candidate text pixels using local background & ink polarity
        const candidateInkMask = new Uint8Array(winSize);
        const allContrastMask = new Uint8Array(winSize);
        const inkSat = Math.max(inkR, inkG, inkB) - Math.min(inkR, inkG, inkB);
        const seedIsNeutralInk = inkSat < 45;

        for (let wy = 0; wy < winH; wy++) {
          const py = wMinY + wy;
          const rowOff = wy * winW;
          for (let wx = 0; wx < winW; wx++) {
            const px = wMinX + wx;
            const pOff = (py * canvasW + px) * 4;
            const r = data[pOff];
            const g = data[pOff + 1];
            const b = data[pOff + 2];
            const lum = getLum(r, g, b);
            const wIdx = rowOff + wx;

            if (isFlatUniformBg) {
              const distBg =
                Math.abs(r - dominantBgRgb[0]) +
                Math.abs(g - dominantBgRgb[1]) +
                Math.abs(b - dominantBgRgb[2]);
              const lumDiff = lum - dominantBgLum;
              // On uniform white/dark/flat paper, grab ALL ink, anti-aliasing, and soft grey shadows/echoes!
              if (distBg > 16 || Math.abs(lumDiff) > 9) {
                allContrastMask[wIdx] = 1;
                const pxSat = Math.max(r, g, b) - Math.min(r, g, b);
                // Keep neutral/grey/dark dialogue text away from vivid colored SFX like pink "SQUELCH"
                const samePolarity =
                  targetSign === 1 ? lumDiff > 9 :
                  targetSign === -1 ? lumDiff < -9 :
                  distBg > 18;
                if (samePolarity && (!seedIsNeutralInk || pxSat < 95)) {
                  candidateInkMask[wIdx] = 1;
                }
              }
            } else {
              const [bR, bG, bB, bLum] = getLocalArtBg(wx, wy);
              const diff = Math.abs(r - bR) + Math.abs(g - bG) + Math.abs(b - bB);
              const lumDiff = lum - bLum;
              const inTextZone = hasLineBoxes ? inHaloZoneMask[wIdx] === 1 : false;

              if (diff > 22 || Math.abs(lumDiff) > 13) {
                allContrastMask[wIdx] = 1;
                const pxSat = Math.max(r, g, b) - Math.min(r, g, b);
                const inKnownBox =
                  hasKnownRegion &&
                  wx >= krWMinX &&
                  wx <= krWMaxX &&
                  wy >= krWMinY &&
                  wy <= krWMaxY;
                // White text straddling a dark panel border into a pure white gutter keeps dark/grey outlines
                // so bottom-half outlined letters are captured while long panel borders remain protected by touchesEdge!
                const isDarkOutlineOnBrightBg =
                  (inTextZone || inKnownBox) &&
                  targetSign === 1 &&
                  bLum >= 205 &&
                  lumDiff < -28 &&
                  lum < 175 &&
                  pxSat < 65;
                if (hasLineBoxes) {
                  if (inTextZone && (diff > 22 || Math.abs(lumDiff) > 14)) {
                    const matchesPolarity =
                      targetSign === 1
                        ? (lumDiff > 14 || (lum > 210 && pxSat < 55) || isDarkOutlineOnBrightBg)
                        : targetSign === -1
                        ? (lumDiff < -14 || (lum < 52 && pxSat < 55))
                        : (diff > 26);
                    if (matchesPolarity) {
                      candidateInkMask[wIdx] = 1;
                    }
                  }
                } else {
                  const samePolarity =
                    targetSign === 1
                      ? (lumDiff > 16 || isDarkOutlineOnBrightBg)
                      : targetSign === -1
                      ? lumDiff < -16
                      : diff > 28;
                  const isBrightGlyphCore =
                    inKnownBox &&
                    targetSign === 1 &&
                    lum > 236 &&
                    pxSat < 28 &&
                    diff > 14;
                  if (samePolarity || isBrightGlyphCore) {
                    candidateInkMask[wIdx] = 1;
                  }
                }
              }
            }
          }
        }

        // If tight lineBoxes missed all text pixels inside a known dialogue region, widen mask to full knownRegion!
        if (hasLineBoxes && hasKnownRegion) {
          let inLineHits = 0;
          for (let i = 0; i < winSize; i++) {
            if (candidateInkMask[i]) { inLineHits++; if (inLineHits >= 6) break; }
          }
          if (inLineHits < 6) {
            hasLineBoxes = false;
            for (let wy = Math.max(1, krWMinY); wy <= Math.min(winH - 2, krWMaxY); wy++) {
              const rowOff = wy * winW;
              for (let wx = Math.max(1, krWMinX); wx <= Math.min(winW - 2, krWMaxX); wx++) {
                const wIdx = rowOff + wx;
                inHaloZoneMask[wIdx] = 1;
                if (allContrastMask[wIdx]) {
                  candidateInkMask[wIdx] = 1;
                }
              }
            }
          }
        }

        // Peel thin continuous bright vertical speedlines out of candidateInkMask on artwork before CC labeling
        // so letters crossing speedlines stay isolated, words don't get cut off, and speedlines stay intact for Pass 2 redraw!
        if (!isFlatUniformBg && targetSign === 1) {
          const speedlineRunMask = new Uint8Array(winSize);
          const minRunLen = Math.max(38, Math.round(winH * 0.18));
          for (let wx = 0; wx < winW; wx++) {
            let runStart = -1;
            let thinCount = 0;
            let runLen = 0;
            for (let wy = 0; wy <= winH; wy++) {
              const active = wy < winH && candidateInkMask[wy * winW + wx] === 1;
              if (active) {
                if (runStart === -1) {
                  runStart = wy;
                  thinCount = 0;
                  runLen = 0;
                }
                runLen++;
                // Check local horizontal stroke width (speedlines are 1-4px wide)
                let lx = wx;
                while (lx > 0 && wx - lx < 4 && candidateInkMask[wy * winW + lx - 1]) lx--;
                let rx = wx;
                while (rx < winW - 1 && rx - wx < 4 && candidateInkMask[wy * winW + rx + 1]) rx++;
                if (rx - lx + 1 <= 4) thinCount++;
              } else if (runStart !== -1) {
                if (runLen >= minRunLen && thinCount / runLen >= 0.45) {
                  for (let y = runStart; y < wy; y++) {
                    const idx = y * winW + wx;
                    // Only peel pure thin speedline segments (keep thick horizontal glyph intersections!)
                    let lx = wx;
                    while (lx > 0 && wx - lx < 4 && candidateInkMask[y * winW + lx - 1]) lx--;
                    let rx = wx;
                    while (rx < winW - 1 && rx - wx < 4 && candidateInkMask[y * winW + rx + 1]) rx++;
                    if (rx - lx + 1 <= 3) {
                      speedlineRunMask[idx] = 1;
                    }
                  }
                }
                runStart = -1;
              }
            }
          }
          for (let i = 0; i < winSize; i++) {
            if (speedlineRunMask[i]) candidateInkMask[i] = 0;
          }
        }

        // Connected-component labeling to reject huge artwork blobs / hair / clothing / panel borders
        interface GlyphComp {
          id: number;
          minX: number;
          maxX: number;
          minY: number;
          maxY: number;
          w: number;
          h: number;
          area: number;
          meanLum: number;
          inZoneCount: number;
          pixels: number[];
        }

        const compIdMap = new Int32Array(winSize);
        const validComps: GlyphComp[] = [];
        const rejectedBorderPixels: number[] = [];
        const ccQ = new Int32Array(winSize);
        let nextCompId = 1;

        const maxAllowedW = isFlatUniformBg
          ? Math.max(420, Math.round(winW * 0.92))
          : hasKnownRegion
          ? Math.max(300, Math.round(winW * 0.90))
          : 220;
        const maxAllowedH = hasLineBoxes
          ? Math.max(92, Math.round(maxKnownLineH * 2.6))
          : isFlatUniformBg
          ? Math.max(260, Math.round(winH * 0.72))
          : hasKnownRegion
          ? Math.max(220, Math.round(winH * 0.70))
          : 180;
        const maxAllowedArea = isFlatUniformBg ? 36000 : hasKnownRegion ? 26000 : 10000;

        for (let wy = 0; wy < winH; wy++) {
          for (let wx = 0; wx < winW; wx++) {
            const startIdx = wy * winW + wx;
            if (!candidateInkMask[startIdx] || compIdMap[startIdx] !== 0) continue;

            const cid = nextCompId++;
            compIdMap[startIdx] = cid;
            let qh = 0, qt = 0;
            ccQ[qt++] = startIdx;

            let cMinX = wx, cMaxX = wx, cMinY = wy, cMaxY = wy;
            let touchesEdge = false;
            let lumSum = 0;
            let inZoneCount = 0;
            const pixels: number[] = [];

            while (qh < qt) {
              const cur = ccQ[qh++];
              pixels.push(cur);
              const cx = cur % winW;
              const cy = (cur / winW) | 0;
              if (inHaloZoneMask[cur]) inZoneCount++;
              const cPOff = ((wMinY + cy) * canvasW + (wMinX + cx)) * 4;
              lumSum += getLum(data[cPOff], data[cPOff + 1], data[cPOff + 2]);

              if (cx < cMinX) cMinX = cx;
              if (cx > cMaxX) cMaxX = cx;
              if (cy < cMinY) cMinY = cy;
              if (cy > cMaxY) cMaxY = cy;
              if (cx === 0 || cx === winW - 1 || cy === 0 || cy === winH - 1) touchesEdge = true;

              const tryN = (n: number) => {
                if (candidateInkMask[n] && compIdMap[n] === 0) {
                  compIdMap[n] = cid;
                  ccQ[qt++] = n;
                }
              };
              if (cx > 0) tryN(cur - 1);
              if (cx < winW - 1) tryN(cur + 1);
              if (cy > 0) tryN(cur - winW);
              if (cy < winH - 1) tryN(cur + winW);
            }

            const cW = cMaxX - cMinX + 1;
            const cH = cMaxY - cMinY + 1;
            const area = pixels.length;

            if (!touchesEdge && area >= 2 && cW <= maxAllowedW && cH <= maxAllowedH && area <= maxAllowedArea) {
              validComps.push({
                id: cid,
                minX: cMinX,
                maxX: cMaxX,
                minY: cMinY,
                maxY: cMaxY,
                w: cW,
                h: cH,
                area,
                meanLum: lumSum / area,
                inZoneCount,
                pixels,
              });
            } else if (
              area >= 120 &&
              (touchesEdge || area > maxAllowedArea || cW > maxAllowedW || cH > maxAllowedH)
            ) {
              // Giant/edge-touching connected components are panel borders, spiky shout bubble rings, or hair/frame outlines:
              // ALWAYS protect their pixels so dilation/halo growth NEVER erases or smears them —
              // EXCEPT bright narrow speedline streaks behind white artwork text (so they never block sibling word expansion!).
              const isBrightSpeedlineOnArt =
                !isFlatUniformBg &&
                targetSign === 1 &&
                lumSum / area > seedBgLum + 18 &&
                (cW <= Math.max(10, Math.round(winW * 0.03)) || cH <= Math.max(10, Math.round(winH * 0.03)));
              const extendsOutsideCore =
                !hasKnownRegion ||
                cMinX < krWMinX - 8 ||
                cMaxX > krWMaxX + 8 ||
                cMinY < krWMinY - 8 ||
                cMaxY > krWMaxY + 8;
              if (!isBrightSpeedlineOnArt && (extendsOutsideCore || area > maxAllowedArea)) {
                for (let k = 0; k < pixels.length; k++) {
                  rejectedBorderPixels.push(pixels[k]);
                }
              }
            }
          }
        }

        if (validComps.length === 0) {
          resolve(null);
          return;
        }

        const compDistToPoint = (c: GlyphComp, px: number, py: number) => {
          const dx = px < c.minX ? c.minX - px : px > c.maxX ? px - c.maxX : 0;
          const dy = py < c.minY ? c.minY - py : py > c.maxY ? py - c.maxY : 0;
          return Math.hypot(dx, dy);
        };

        // Detect straight panel borders, curved/oval hollow speech bubble outlines & enclosing frames
        // so Case B NEVER erases a speech bubble outline!
        const isBubbleOutlineOrBorderComp = (c: GlyphComp, refAnchorH: number): boolean => {
          const fillRatio = c.area / Math.max(1, c.w * c.h);
          const diag = Math.hypot(c.w, c.h);
          const minLineH = Math.max(refAnchorH, 14);

          // 1. Long thin horizontal or vertical border line
          if (c.h > Math.max(minLineH * 3.2, 85) && c.w < 18) return true;
          if (c.w > Math.max(minLineH * 5.2, 150) && c.h < 16) return true;

          // 2. Hollow curved/oval/spiky speech bubble outline (large bbox, very low fill density)
          if (c.w >= Math.max(minLineH * 3.8, 76) && c.h >= Math.max(minLineH * 2.8, 56) && fillRatio < 0.20) {
            return true;
          }
          if (diag > Math.max(minLineH * 5.6, 132) && fillRatio < 0.19) {
            return true;
          }

          // 3. Component whose bounding box wraps around the tap/dialogue region (surrounding bubble wall!)
          if (
            hasKnownRegion &&
            fillRatio < 0.28 &&
            c.w > 56 &&
            c.h > 44 &&
            c.minX <= krWMinX + 10 &&
            c.maxX >= krWMaxX - 10 &&
            c.minY <= krWMinY + 10 &&
            c.maxY >= krWMaxY - 10
          ) {
            return true;
          }
          if (
            !hasKnownRegion &&
            c.w > 64 &&
            c.h > 48 &&
            fillRatio < 0.26 &&
            c.minX < localTapWx - 10 &&
            c.maxX > localTapWx + 10 &&
            c.minY < localTapWy - 10 &&
            c.maxY > localTapWy + 10
          ) {
            return true;
          }

          return false;
        };

        // Pre-estimate anchor text height from compact components near the target before outline rejection
        const estAnchorH = (() => {
          const compactHeights = validComps
            .filter((c) => c.h >= 6 && c.h <= 56 && c.area / Math.max(1, c.w * c.h) >= 0.14)
            .filter((c) =>
              hasKnownRegion
                ? c.maxX >= krWMinX && c.minX <= krWMaxX && c.maxY >= krWMinY && c.minY <= krWMaxY
                : compDistToPoint(c, seedInkWx, seedInkWy) < 90
            )
            .map((c) => c.h)
            .sort((a, b) => a - b);
          return compactHeights.length > 0 ? compactHeights[Math.floor(compactHeights.length / 2)] : 18;
        })();

        // Mark all pixels of rejected bubble outlines/borders (+ giant/edge-touching spike rings) in a protected mask so dilation/AA NEVER touches them
        const protectedBorderMask = new Uint8Array(winSize);
        const markProtected = (pIdx: number) => {
          protectedBorderMask[pIdx] = 1;
          if (pIdx > 0) protectedBorderMask[pIdx - 1] = 1;
          if (pIdx < winSize - 1) protectedBorderMask[pIdx + 1] = 1;
          if (pIdx >= winW) protectedBorderMask[pIdx - winW] = 1;
          if (pIdx < winSize - winW) protectedBorderMask[pIdx + winW] = 1;
        };
        for (let k = 0; k < rejectedBorderPixels.length; k++) {
          markProtected(rejectedBorderPixels[k]);
        }
        const isCompProtectedBorder = new Uint8Array(validComps.length);
        for (let i = 0; i < validComps.length; i++) {
          const c = validComps[i];
          if (isBubbleOutlineOrBorderComp(c, estAnchorH)) {
            isCompProtectedBorder[i] = 1;
            const pix = c.pixels;
            for (let k = 0; k < pix.length; k++) {
              markProtected(pix[k]);
            }
          }
        }

        // Also protect disconnected spiky/halo debris sitting right inside the giant border/spike ring
        // (i.e. radial fragments touching or within 2px of protectedBorderMask and outside the central letter box)
        if (rejectedBorderPixels.length > 0 && hasKnownRegion) {
          for (let i = 0; i < validComps.length; i++) {
            if (isCompProtectedBorder[i]) continue;
            const c = validComps[i];
            const centerX = (c.minX + c.maxX) * 0.5;
            const centerY = (c.minY + c.maxY) * 0.5;
            const nearProtected = (() => {
              const pix = c.pixels;
              for (let k = 0; k < pix.length; k += Math.max(1, Math.floor(pix.length / 24))) {
                const pIdx = pix[k];
                const px = pIdx % winW;
                const py = (pIdx / winW) | 0;
                for (let dy = -2; dy <= 2; dy++) {
                  const ny = py + dy;
                  if (ny < 0 || ny >= winH) continue;
                  for (let dx = -2; dx <= 2; dx++) {
                    const nx = px + dx;
                    if (nx < 0 || nx >= winW) continue;
                    if (protectedBorderMask[ny * winW + nx]) return true;
                  }
                }
              }
              return false;
            })();
            const fillRatio = c.area / Math.max(1, c.w * c.h);
            const looksLikeSpikeOrBorder =
              c.h > estAnchorH * 1.9 || (c.w > estAnchorH * 2.2 && fillRatio < 0.25);
            const outsideTightCenter =
              centerX < krWMinX + 4 || centerX > krWMaxX - 4 ||
              centerY < krWMinY + 4 || centerY > krWMaxY - 4;
            if (nearProtected && looksLikeSpikeOrBorder && (outsideTightCenter || c.h > estAnchorH * 2.2)) {
              isCompProtectedBorder[i] = 1;
              const pix = c.pixels;
              for (let k = 0; k < pix.length; k++) {
                markProtected(pix[k]);
              }
            }
          }
        }

        const selectedFlag = new Uint8Array(validComps.length);
        const compQueue: number[] = [];

        if (hasKnownRegion) {
          for (let i = 0; i < validComps.length; i++) {
            if (isCompProtectedBorder[i]) continue;
            const c = validComps[i];

            if (hasLineBoxes) {
              const cx = Math.round((c.minX + c.maxX) / 2);
              const cy = Math.round((c.minY + c.maxY) / 2);
              const centerInZone =
                cx >= 0 && cx < winW && cy >= 0 && cy < winH && inHaloZoneMask[cy * winW + cx] === 1;
              const overlapRatio = c.inZoneCount / Math.max(1, c.area);
              if (centerInZone || overlapRatio >= 0.28) {
                selectedFlag[i] = 1;
                compQueue.push(i);
              }
            } else {
              const insideMainBox =
                c.maxX >= krWMinX &&
                c.minX <= krWMaxX &&
                c.maxY >= krWMinY &&
                c.minY <= krWMaxY;
              if (insideMainBox) {
                selectedFlag[i] = 1;
                compQueue.push(i);
              }
            }
          }
        }

        if (compQueue.length === 0) {
          let anchorIdx = -1;
          let bestAnchorDist = Infinity;
          for (let i = 0; i < validComps.length; i++) {
            if (isCompProtectedBorder[i]) continue;
            const d = compDistToPoint(validComps[i], seedInkWx, seedInkWy);
            if (d < bestAnchorDist) {
              bestAnchorDist = d;
              anchorIdx = i;
            }
          }

          if (anchorIdx === -1 || (!hasKnownRegion && bestAnchorDist > 64)) {
            resolve(null);
            return;
          }
          selectedFlag[anchorIdx] = 1;
          compQueue.push(anchorIdx);
        }

        // Expand cleanly to all neighboring letter/punctuation strokes inside the same dialogue block
        const seededHeights = compQueue.map((idx) => validComps[idx].h).sort((a, b) => a - b);
        let anchorH = Math.max(10, seededHeights[Math.floor(seededHeights.length / 2)] || 18);
        // If manual tap landed on tiny punctuation (., !, i-dot, '), borrow real letter height from nearby components
        // so expansion gaps don't collapse and leave the rest of the bubble uncleaned!
        if (isManualTap && !hasLineBoxes && anchorH < 16 && compQueue.length === 1) {
          const tappedComp = validComps[compQueue[0]];
          const tCx = (tappedComp.minX + tappedComp.maxX) * 0.5;
          const tCy = (tappedComp.minY + tappedComp.maxY) * 0.5;
          const nearbyHeights: number[] = [];
          for (let i = 0; i < validComps.length; i++) {
            if (isCompProtectedBorder[i]) continue;
            const c = validComps[i];
            if (c.h < 10 || c.h > 68) continue;
            if (compDistToPoint(c, tCx, tCy) <= 68) nearbyHeights.push(c.h);
          }
          if (nearbyHeights.length >= 2) {
            nearbyHeights.sort((a, b) => a - b);
            anchorH = Math.max(anchorH, nearbyHeights[Math.floor(nearbyHeights.length / 2)]);
          }
        }
        const seededLums = compQueue.map((idx) => validComps[idx].meanLum).sort((a, b) => a - b);
        const anchorMeanLum = seededLums[Math.floor(seededLums.length / 2)] ?? inkLum;

        const maxGapX = hasLineBoxes
          ? Math.max(18, Math.round(anchorH * 1.45))
          : isFlatUniformBg
          ? Math.min(88, Math.max(42, Math.round(anchorH * (isManualTap ? 3.1 : 2.2))))
          : Math.min(88, Math.max(36, Math.round(anchorH * (isManualTap ? 2.9 : 2.3))));
        const maxGapY = hasLineBoxes
          ? Math.max(13, Math.round(anchorH * 1.0))
          : isFlatUniformBg
          ? Math.min(72, Math.max(34, Math.round(anchorH * (isManualTap ? 2.3 : 1.55))))
          : Math.min(54, Math.max(22, Math.round(anchorH * (isManualTap ? 1.9 : 1.4))));

        // Fast Y-sorted neighbor expansion (avoids O(C²) scan lag on dense pages!)
        const sortedOrder = validComps.map((_, idx) => idx).sort((a, b) => validComps[a].minY - validComps[b].minY);
        const sortedMinY = sortedOrder.map((idx) => validComps[idx].minY);

        while (compQueue.length > 0) {
          const curIdx = compQueue.pop()!;
          const A = validComps[curIdx];
          const maxBMinY = A.maxY + maxGapY;

          // Binary search for first component with minY >= A.minY - maxGapY - 120 (safe lower bound for tall glyphs)
          let lo = 0, hi = sortedMinY.length;
          const searchLow = A.minY - maxGapY - maxAllowedH;
          while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (sortedMinY[mid] < searchLow) lo = mid + 1;
            else hi = mid;
          }

          for (let si = lo; si < sortedOrder.length; si++) {
            const j = sortedOrder[si];
            if (validComps[j].minY > maxBMinY) break;
            if (selectedFlag[j] || isCompProtectedBorder[j]) continue;
            const B = validComps[j];

            if (isBubbleOutlineOrBorderComp(B, anchorH)) {
              isCompProtectedBorder[j] = 1;
              continue;
            }
            if (B.h > Math.max(anchorH * (isFlatUniformBg ? 2.8 : 2.4), isFlatUniformBg ? 92 : 72)) continue;
            if (!hasLineBoxes && B.w > Math.max(anchorH * (isFlatUniformBg ? 6.8 : 4.8), isFlatUniformBg ? 200 : 120) && B.h > anchorH * (isFlatUniformBg ? 2.2 : 2.0)) continue;

            // When OCR lineBoxes exist on artwork, allow slightly overhanging ascenders/descenders/punctuation
            if (hasLineBoxes && B.inZoneCount / Math.max(1, B.area) < 0.22) continue;

            // On flat uniform pages with knownRegion (e.g. spiky starburst bubbles), stay within a safe margin of knownRegion so we NEVER eat bubble outlines!
            if (isFlatUniformBg && hasKnownRegion) {
              const safeMarginX = rejectedBorderPixels.length > 0 ? 12 : 36;
              const safeMarginY = rejectedBorderPixels.length > 0 ? 12 : 38;
              if (
                B.maxX < krWMinX - safeMarginX ||
                B.minX > krWMaxX + safeMarginX ||
                B.maxY < krWMinY - safeMarginY ||
                B.minY > krWMaxY + safeMarginY
              ) {
                continue;
              }
            }

            const gapX = Math.max(0, Math.max(B.minX - A.maxX, A.minX - B.maxX));
            const gapY = Math.max(0, Math.max(B.minY - A.maxY, A.minY - B.maxY));
            if (gapX > maxGapX || gapY > maxGapY) continue;

            // Never jump across a detected bubble outline or panel divider between 2 touching bubbles
            if (isManualTap && !hasLineBoxes && (gapX > 2 || gapY > 2)) {
              const ax = (A.minX + A.maxX) * 0.5;
              const ay = (A.minY + A.maxY) * 0.5;
              const bx = (B.minX + B.maxX) * 0.5;
              const by = (B.minY + B.maxY) * 0.5;
              let crossedBorder = false;
              const samples = 7;
              for (let s = 1; s < samples; s++) {
                const t = s / samples;
                const sx = Math.round(ax + (bx - ax) * t);
                const sy = Math.round(ay + (by - ay) * t);
                if (sx >= 0 && sx < winW && sy >= 0 && sy < winH && protectedBorderMask[sy * winW + sx]) {
                  crossedBorder = true;
                  break;
                }
              }
              if (crossedBorder) continue;
            }

            // Allow softer grey shadows/echoes/thin punctuation & dual-polarity outlines inside knownRegion
            const bothInKnownBox =
              hasKnownRegion &&
              A.maxX >= krWMinX && A.minX <= krWMaxX && A.maxY >= krWMinY && A.minY <= krWMaxY &&
              B.maxX >= krWMinX && B.minX <= krWMaxX && B.maxY >= krWMinY && B.minY <= krWMaxY;
            if (!hasLineBoxes && !isFlatUniformBg && !bothInKnownBox && Math.max(gapX, gapY) > 3 && Math.abs(B.meanLum - anchorMeanLum) > (isManualTap ? 105 : 78)) {
              continue;
            }

            selectedFlag[j] = 1;
            compQueue.push(j);
          }
        }

        const rawClusterMask = new Uint8Array(winSize);
        let selectedGlyphPixels = 0;
        for (let i = 0; i < validComps.length; i++) {
          if (!selectedFlag[i]) continue;
          const pix = validComps[i].pixels;
          for (let k = 0; k < pix.length; k++) {
            const pIdx = pix[k];
            if (protectedBorderMask[pIdx]) continue;
            rawClusterMask[pIdx] = 1;
            selectedGlyphPixels++;
          }
        }

        if (selectedGlyphPixels < 4) {
          resolve(null);
          return;
        }

        // B4. Crisp outline / halo / drop-shadow / wide vector-aligned colored-glow expansion around selected letters
        let rimBrightCount = 0;
        let rimDarkCount = 0;
        let rimColorCount = 0;
        let rimTotal = 0;
        let outerLumSum = 0;
        let outerCount = 0;
        let glowDeltaRSum = 0;
        let glowDeltaGSum = 0;
        let glowDeltaBSum = 0;
        let glowSamples = 0;

        for (let wy = 3; wy < winH - 3; wy++) {
          const rowOff = wy * winW;
          for (let wx = 3; wx < winW - 3; wx++) {
            const idx = rowOff + wx;
            if (rawClusterMask[idx]) continue;

            const touchesLetter =
              rawClusterMask[idx - 1] || rawClusterMask[idx + 1] ||
              rawClusterMask[idx - winW] || rawClusterMask[idx + winW] ||
              rawClusterMask[idx - 2] || rawClusterMask[idx + 2] ||
              rawClusterMask[idx - winW * 2] || rawClusterMask[idx + winW * 2] ||
              rawClusterMask[idx - 3] || rawClusterMask[idx + 3] ||
              rawClusterMask[idx - winW * 3] || rawClusterMask[idx + winW * 3];

            const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
            const pr = data[pOff];
            const pg = data[pOff + 1];
            const pb = data[pOff + 2];
            const lum = getLum(pr, pg, pb);

            if (touchesLetter) {
              const [bR, bG, bB, bLum] = getLocalArtBg(wx, wy);
              const bgSat = Math.max(bR, bG, bB) - Math.min(bR, bG, bB);
              const prSat = Math.max(pr, pg, pb) - Math.min(pr, pg, pb);
              const dR = pr - bR;
              const dG = pg - bG;
              const dB = pb - bB;
              const cDiff = Math.abs(dR) + Math.abs(dG) + Math.abs(dB);
              rimTotal++;
              if (lum > bLum + 24 || lum > 205) rimBrightCount++;
              if (lum < bLum - 24 || lum < 75) rimDarkCount++;
              if (cDiff > 28 && prSat - bgSat >= 8) {
                rimColorCount++;
                glowDeltaRSum += dR;
                glowDeltaGSum += dG;
                glowDeltaBSum += dB;
                glowSamples++;
              }
            } else if (wx % 4 === 0 && wy % 4 === 0 && !allContrastMask[idx] && (!hasLineBoxes || !inStrictLineMask[idx])) {
              outerLumSum += lum;
              outerCount++;
            }
          }
        }

        const avgOuterArtLum = outerCount > 0 ? outerLumSum / outerCount : seedBgLum;
        const hasBrightHalo = rimTotal > 0 && rimBrightCount / rimTotal > 0.22 && avgOuterArtLum < 210;
        const hasDarkOutline = rimTotal > 0 && rimDarkCount / rimTotal > 0.20 && avgOuterArtLum > 55;
        const hasColorGlow = rimTotal > 0 && glowSamples >= 6 && rimColorCount / rimTotal > 0.20;

        // Unit color direction vector of the measured glow (e.g. pink/red neon halo around white italic text)
        const gVecR = glowSamples > 0 ? glowDeltaRSum / glowSamples : 0;
        const gVecG = glowSamples > 0 ? glowDeltaGSum / glowSamples : 0;
        const gVecB = glowSamples > 0 ? glowDeltaBSum / glowSamples : 0;
        const gVecLen = Math.hypot(gVecR, gVecG, gVecB) || 1;
        const gUnitR = gVecR / gVecLen;
        const gUnitG = gVecG / gVecLen;
        const gUnitB = gVecB / gVecLen;

        // Grow connected halo / outline / drop shadow / wide vector-aligned colored glow cleanly (never spills onto normal skin/hair!)
        const expandedGlyphAndHalo = new Uint8Array(rawClusterMask);
        if (hasBrightHalo || hasDarkOutline || hasColorGlow) {
          const haloQ = new Int32Array(winSize);
          const haloDist = new Int16Array(winSize);
          haloDist.fill(-1);
          let hHead = 0, hTail = 0;
          for (let i = 0; i < winSize; i++) {
            if (rawClusterMask[i]) {
              haloDist[i] = 0;
              haloQ[hTail++] = i;
            }
          }
          const maxHaloSteps = isFlatUniformBg
            ? Math.max(5, Math.min(9, Math.round(7.2 * analysisScale)))
            : hasColorGlow
            ? Math.max(10, Math.min(18, Math.round(14 * analysisScale)))
            : Math.max(3, Math.min(6, Math.round(4.5 * analysisScale)));
          while (hHead < hTail) {
            const cur = haloQ[hHead++];
            const nextD = haloDist[cur] + 1;
            if (nextD > maxHaloSteps) continue;
            const cx = cur % winW;
            const cy = (cur / winW) | 0;
            const tryGrow = (nIdx: number, nx: number, ny: number) => {
              if (haloDist[nIdx] !== -1 || protectedBorderMask[nIdx]) return;
              if (hasLineBoxes && !inHaloZoneMask[nIdx]) return;
              if (!hasLineBoxes && hasKnownRegion && (nx < krWMinX - 10 || nx > krWMaxX + 10 || ny < krWMinY - 10 || ny > krWMaxY + 10)) return;
              const pOff = ((wMinY + ny) * canvasW + (wMinX + nx)) * 4;
              const nr = data[pOff];
              const ng = data[pOff + 1];
              const nb = data[pOff + 2];
              const nLum = getLum(nr, ng, nb);
              const nSat = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
              const [bR, bG, bB, localBgLum] = getLocalArtBg(nx, ny);
              const localBgSat = Math.max(bR, bG, bB) - Math.min(bR, bG, bB);
              const dR = nr - bR;
              const dG = ng - bG;
              const dB = nb - bB;
              const cDiff = Math.abs(dR) + Math.abs(dG) + Math.abs(dB);
              const isBrightOutlinePx = hasBrightHalo && nextD <= 5 && (isFlatUniformBg ? nLum > Math.max(168, localBgLum + 18) : nLum > 192 && nSat < 60);
              const isDarkOutlinePx = hasDarkOutline && nextD <= 5 && (isFlatUniformBg ? nLum < Math.min(118, localBgLum - 18) : nLum < 88 && nSat < 68);
              let isColorGlowPx = false;
              if (hasColorGlow && cDiff > 18 && nSat >= localBgSat + 4) {
                const dLen = Math.hypot(dR, dG, dB) || 1;
                const proj = dR * gUnitR + dG * gUnitG + dB * gUnitB;
                const cosSim = proj / dLen;
                // Wide neon glow must align with measured glow hue vector so normal skin/hair is never eaten
                isColorGlowPx = cosSim >= 0.50 && proj >= 10;
              }
              if (isBrightOutlinePx || isDarkOutlinePx || isColorGlowPx) {
                haloDist[nIdx] = nextD;
                expandedGlyphAndHalo[nIdx] = 1;
                haloQ[hTail++] = nIdx;
              }
            };
            if (cx > 0) tryGrow(cur - 1, cx - 1, cy);
            if (cx < winW - 1) tryGrow(cur + 1, cx + 1, cy);
            if (cy > 0) tryGrow(cur - winW, cx, cy - 1);
            if (cy < winH - 1) tryGrow(cur + winW, cx, cy + 1);
          }

          // Also clear isolated soft glow haze pockets trapped between letters/lines inside the tight text bbox
          if (hasColorGlow && !hasLineBoxes) {
            let tMinX = winW, tMaxX = 0, tMinY = winH, tMaxY = 0;
            for (let wy = 0; wy < winH; wy++) {
              const rowOff = wy * winW;
              for (let wx = 0; wx < winW; wx++) {
                if (rawClusterMask[rowOff + wx]) {
                  if (wx < tMinX) tMinX = wx;
                  if (wx > tMaxX) tMaxX = wx;
                  if (wy < tMinY) tMinY = wy;
                  if (wy > tMaxY) tMaxY = wy;
                }
              }
            }
            const padX = Math.min(14, Math.round(10 * analysisScale));
            const padY = Math.min(14, Math.round(10 * analysisScale));
            const bx0 = Math.max(0, tMinX - padX);
            const bx1 = Math.min(winW - 1, tMaxX + padX);
            const by0 = Math.max(0, tMinY - padY);
            const by1 = Math.min(winH - 1, tMaxY + padY);
            for (let wy = by0; wy <= by1; wy++) {
              const rowOff = wy * winW;
              for (let wx = bx0; wx <= bx1; wx++) {
                const idx = rowOff + wx;
                if (expandedGlyphAndHalo[idx] || protectedBorderMask[idx]) continue;
                const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
                const nr = data[pOff];
                const ng = data[pOff + 1];
                const nb = data[pOff + 2];
                const nSat = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
                const [bR, bG, bB] = getLocalArtBg(wx, wy);
                const localBgSat = Math.max(bR, bG, bB) - Math.min(bR, bG, bB);
                const dR = nr - bR;
                const dG = ng - bG;
                const dB = nb - bB;
                const dLen = Math.hypot(dR, dG, dB) || 1;
                const proj = dR * gUnitR + dG * gUnitG + dB * gUnitB;
                if (nSat >= localBgSat + 7 && proj >= 16 && proj / dLen >= 0.62) {
                  expandedGlyphAndHalo[idx] = 1;
                }
              }
            }
          }
        }

        // 2-pass anti-aliasing rim cleanup right outside glyph/halo before dilation
        const aaExpandedMask = new Uint8Array(expandedGlyphAndHalo);
        const aaPass1Mask = new Uint8Array(expandedGlyphAndHalo);
        for (let wy = 1; wy < winH - 1; wy++) {
          const rowOff = wy * winW;
          for (let wx = 1; wx < winW - 1; wx++) {
            const idx = rowOff + wx;
            if (expandedGlyphAndHalo[idx] || protectedBorderMask[idx]) continue;
            if (hasLineBoxes && !inHaloZoneMask[idx]) continue;
            const nearMask =
              expandedGlyphAndHalo[idx - 1] || expandedGlyphAndHalo[idx + 1] ||
              expandedGlyphAndHalo[idx - winW] || expandedGlyphAndHalo[idx + winW];
            if (!nearMask) continue;
            const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
            const [bR, bG, bB] = getLocalArtBg(wx, wy);
            const cDiff =
              Math.abs(data[pOff] - bR) +
              Math.abs(data[pOff + 1] - bG) +
              Math.abs(data[pOff + 2] - bB);
            if (cDiff > 15) {
              aaPass1Mask[idx] = 1;
              aaExpandedMask[idx] = 1;
            }
          }
        }
        for (let wy = 1; wy < winH - 1; wy++) {
          const rowOff = wy * winW;
          for (let wx = 1; wx < winW - 1; wx++) {
            const idx = rowOff + wx;
            if (aaPass1Mask[idx] || protectedBorderMask[idx]) continue;
            if (hasLineBoxes && !inHaloZoneMask[idx]) continue;
            const nearMask =
              aaPass1Mask[idx - 1] || aaPass1Mask[idx + 1] ||
              aaPass1Mask[idx - winW] || aaPass1Mask[idx + winW];
            if (!nearMask) continue;
            const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
            const [bR, bG, bB] = getLocalArtBg(wx, wy);
            const cDiff =
              Math.abs(data[pOff] - bR) +
              Math.abs(data[pOff + 1] - bG) +
              Math.abs(data[pOff + 2] - bB);
            if (cDiff > 20) {
              aaExpandedMask[idx] = 1;
            }
          }
        }

        const baseDilateR = isFlatUniformBg
          ? Math.max(4, Math.min(5, Math.round(3.8 * analysisScale)))
          : Math.max(1, Math.min(2, Math.round(1.6 * analysisScale)));
        const dRSq = baseDilateR * baseDilateR + 1;

        const dilatedClusterMask = new Uint8Array(winSize);
        for (let wy = 0; wy < winH; wy++) {
          for (let wx = 0; wx < winW; wx++) {
            if (!aaExpandedMask[wy * winW + wx]) continue;
            for (let dy = -baseDilateR; dy <= baseDilateR; dy++) {
              const ny = wy + dy;
              if (ny < 0 || ny >= winH) continue;
              for (let dx = -baseDilateR; dx <= baseDilateR; dx++) {
                if (dx * dx + dy * dy > dRSq) continue;
                const nx = wx + dx;
                if (nx < 0 || nx >= winW) continue;
                const nIdx = ny * winW + nx;
                if (!protectedBorderMask[nIdx]) {
                  dilatedClusterMask[nIdx] = 1;
                }
              }
            }
          }
        }

        // Clean paper mask strictly excludes dilated mask, any ink strokes, in-zone contrast fringes, and rim fringes
        const winPaperMask = new Uint8Array(winSize);
        for (let wy = 0; wy < winH; wy++) {
          const rowOff = wy * winW;
          for (let wx = 0; wx < winW; wx++) {
            const i = rowOff + wx;
            if (dilatedClusterMask[i] || candidateInkMask[i]) continue;
            if (allContrastMask[i]) {
              if (hasLineBoxes && inHaloZoneMask[i]) continue;
              const nearMask =
                (wx > 0 && dilatedClusterMask[i - 1]) ||
                (wx < winW - 1 && dilatedClusterMask[i + 1]) ||
                (wy > 0 && dilatedClusterMask[i - winW]) ||
                (wy < winH - 1 && dilatedClusterMask[i + winW]) ||
                (wx > 1 && dilatedClusterMask[i - 2]) ||
                (wx < winW - 2 && dilatedClusterMask[i + 2]) ||
                (wy > 1 && dilatedClusterMask[i - winW * 2]) ||
                (wy < winH - 2 && dilatedClusterMask[i + winW * 2]);
              if (nearMask) continue;
            }
            if (hasColorGlow) {
              const nearMask =
                (wx > 1 && dilatedClusterMask[i - 2]) ||
                (wx < winW - 2 && dilatedClusterMask[i + 2]) ||
                (wy > 1 && dilatedClusterMask[i - winW * 2]) ||
                (wy < winH - 2 && dilatedClusterMask[i + winW * 2]) ||
                (wx > 3 && dilatedClusterMask[i - 4]) ||
                (wx < winW - 4 && dilatedClusterMask[i + 4]) ||
                (wy > 3 && dilatedClusterMask[i - winW * 4]) ||
                (wy < winH - 4 && dilatedClusterMask[i + winW * 4]);
              if (nearMask) {
                const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
                const [bR, bG, bB] = getLocalArtBg(wx, wy);
                const bgSat = Math.max(bR, bG, bB) - Math.min(bR, bG, bB);
                const pxSat = Math.max(data[pOff], data[pOff + 1], data[pOff + 2]) - Math.min(data[pOff], data[pOff + 1], data[pOff + 2]);
                const dR = data[pOff] - bR;
                const dG = data[pOff + 1] - bG;
                const dB = data[pOff + 2] - bB;
                const dLen = Math.hypot(dR, dG, dB) || 1;
                const proj = dR * gUnitR + dG * gUnitG + dB * gUnitB;
                if (pxSat - bgSat >= 5 && proj >= 10 && proj / dLen >= 0.50) continue;
              }
            }
            winPaperMask[i] = 1;
          }
        }

        const [bgRefR, bgRefG, bgRefB] = isFlatUniformBg
          ? dominantBgRgb
          : getLocalArtBg(
              Math.max(0, Math.min(winW - 1, anchorCenterX - wMinX)),
              Math.max(0, Math.min(winH - 1, anchorCenterY - wMinY))
            );
        const avgArtR = Math.round(bgRefR);
        const avgArtG = Math.round(bgRefG);
        const avgArtB = Math.round(bgRefB);

        const fallbackPatch = buildTextPatchFromMask(
          dilatedClusterMask,
          winPaperMask,
          wMinX,
          wMinY,
          winW,
          winH,
          avgArtR,
          avgArtG,
          avgArtB,
          isFlatUniformBg ? dominantBgLum < 128 : avgOuterArtLum < 128,
          `rgb(${avgArtR}, ${avgArtG}, ${avgArtB})`,
          'text-cluster',
          isFlatUniformBg ? dominantBgRgb : null
        );

        if (fallbackPatch) {
          // Compute true optical center in Case B too (bounded Chamfer+median interior on spiky/shout/narration bubbles,
          // or exact cleaned glyph bbox center on borderless/open artwork dialogues!)
          let gMinX = winW, gMaxX = -1, gMinY = winH, gMaxY = -1;
          for (let wy = 0; wy < winH; wy++) {
            const rowOff = wy * winW;
            for (let wx = 0; wx < winW; wx++) {
              if (rawClusterMask[rowOff + wx]) {
                if (wx < gMinX) gMinX = wx;
                if (wx > gMaxX) gMaxX = wx;
                if (wy < gMinY) gMinY = wy;
                if (wy > gMaxY) gMaxY = wy;
              }
            }
          }
          if (gMaxX >= gMinX && gMaxY >= gMinY) {
            const gCx = (gMinX + gMaxX) * 0.5;
            const gCy = (gMinY + gMaxY) * 0.5;
            const gW = gMaxX - gMinX + 1;
            const gH = gMaxY - gMinY + 1;

            let biCenterX = gCx;
            let biCenterY = gCy;
            let biWidth = gW * 1.12;
            let biHeight = gH * 1.18;

            if (isFlatUniformBg) {
              const bVisited = new Uint8Array(winSize);
              const bQueue = new Int32Array(winSize);
              const sIx = Math.max(1, Math.min(winW - 2, Math.round(gCx)));
              const sIy = Math.max(1, Math.min(winH - 2, Math.round(gCy)));
              let bHead = 0, bTail = 0;
              let touchesWinEdge = false;
              const startIdx = sIy * winW + sIx;
              bVisited[startIdx] = 1;
              bQueue[bTail++] = startIdx;
              while (bHead < bTail) {
                const cur = bQueue[bHead++];
                const cx = cur % winW;
                const cy = (cur / winW) | 0;
                if (cx === 0 || cx === winW - 1 || cy === 0 || cy === winH - 1) {
                  touchesWinEdge = true;
                  break;
                }
                const tryOpen = (nIdx: number, nx: number, ny: number) => {
                  if (bVisited[nIdx] || protectedBorderMask[nIdx]) return;
                  if (dilatedClusterMask[nIdx] || rawClusterMask[nIdx]) {
                    bVisited[nIdx] = 1;
                    bQueue[bTail++] = nIdx;
                    return;
                  }
                  const pOff = ((wMinY + ny) * canvasW + (wMinX + nx)) * 4;
                  const dist =
                    Math.abs(data[pOff] - dominantBgRgb[0]) +
                    Math.abs(data[pOff + 1] - dominantBgRgb[1]) +
                    Math.abs(data[pOff + 2] - dominantBgRgb[2]);
                  if (dist <= 34) {
                    bVisited[nIdx] = 1;
                    bQueue[bTail++] = nIdx;
                  }
                };
                tryOpen(cur - 1, cx - 1, cy);
                tryOpen(cur + 1, cx + 1, cy);
                tryOpen(cur - winW, cx, cy - 1);
                tryOpen(cur + winW, cx, cy + 1);
              }

              if (!touchesWinEdge && bTail >= 200) {
                const bRows: Array<{ wy: number; left: number; right: number; width: number }> = [];
                let peakBW = 0;
                for (let wy = 1; wy <= winH - 2; wy++) {
                  const rowOff = wy * winW;
                  let lx = -1, rx = -1, bestRunW = 0, curStart = -1;
                  for (let wx = 1; wx <= winW - 2; wx++) {
                    if (bVisited[rowOff + wx]) {
                      if (curStart === -1) curStart = wx;
                    } else if (curStart !== -1) {
                      const runW = wx - curStart;
                      if (runW > bestRunW) { bestRunW = runW; lx = curStart; rx = wx - 1; }
                      curStart = -1;
                    }
                  }
                  if (curStart !== -1) {
                    const runW = (winW - 1) - curStart;
                    if (runW > bestRunW) { bestRunW = runW; lx = curStart; rx = winW - 2; }
                  }
                  if (bestRunW >= 8) {
                    bRows.push({ wy, left: lx, right: rx, width: bestRunW });
                    if (bestRunW > peakBW) peakBW = bestRunW;
                  }
                }
                if (bRows.length >= 4 && peakBW >= 24) {
                  const threshW = Math.max(16, peakBW * 0.52);
                  const effRows = bRows.filter((r) => r.width >= threshW);
                  const useRows = effRows.length >= 4 ? effRows : bRows;
                  const fY = useRows[0].wy;
                  const lY = useRows[useRows.length - 1].wy;
                  const bH = lY - fY + 1;
                  const cBand = useRows.filter((r) => r.wy >= fY + bH * 0.20 && r.wy <= lY - bH * 0.20);
                  const sRows = cBand.length >= 2 ? cBand : useRows;
                  const mids = sRows.map((r) => (r.left + r.right) * 0.5).sort((a, b) => a - b);
                  const medX = mids[Math.floor(mids.length / 2)];
                  const midY = (fY + lY) * 0.5;
                  const sWidths = sRows.map((r) => r.width).sort((a, b) => a - b);
                  const p25W = sWidths[Math.floor(sWidths.length * 0.25)] || peakBW;
                  const p50W = sWidths[Math.floor(sWidths.length * 0.5)] || peakBW;

                  // 2-pass Chamfer distance transform inside the enclosed Case B bubble
                  const bDt = new Int32Array(winSize);
                  const B_INF = 100000;
                  for (let wy = 1; wy <= winH - 2; wy++) {
                    const rowOff = wy * winW;
                    for (let wx = 1; wx <= winW - 2; wx++) {
                      const idx = rowOff + wx;
                      if (!bVisited[idx]) continue;
                      let d = B_INF;
                      const up = bDt[idx - winW] + 3;
                      const lf = bDt[idx - 1] + 3;
                      const ul = bDt[idx - winW - 1] + 4;
                      const ur = bDt[idx - winW + 1] + 4;
                      if (up < d) d = up;
                      if (lf < d) d = lf;
                      if (ul < d) d = ul;
                      if (ur < d) d = ur;
                      bDt[idx] = d;
                    }
                  }
                  let maxBDt = 0;
                  for (let wy = winH - 2; wy >= 1; wy--) {
                    const rowOff = wy * winW;
                    for (let wx = winW - 2; wx >= 1; wx--) {
                      const idx = rowOff + wx;
                      let d = bDt[idx];
                      if (d === 0) continue;
                      const dn = bDt[idx + winW] + 3;
                      const rt = bDt[idx + 1] + 3;
                      const dl = bDt[idx + winW - 1] + 4;
                      const dr = bDt[idx + winW + 1] + 4;
                      if (dn < d) d = dn;
                      if (rt < d) d = rt;
                      if (dl < d) d = dl;
                      if (dr < d) d = dr;
                      bDt[idx] = d;
                      if (d > maxBDt) maxBDt = d;
                    }
                  }
                  let bClearX = medX;
                  let bClearY = midY;
                  let bClearCnt = 0;
                  if (maxBDt >= 9) {
                    const bThresh = Math.floor(maxBDt * 0.90);
                    let scX = 0, scY = 0;
                    for (let wy = 1; wy <= winH - 2; wy++) {
                      const rowOff = wy * winW;
                      for (let wx = 1; wx <= winW - 2; wx++) {
                        if (bDt[rowOff + wx] >= bThresh) { scX += wx; scY += wy; bClearCnt++; }
                      }
                    }
                    if (bClearCnt > 0) { bClearX = scX / bClearCnt; bClearY = scY / bClearCnt; }
                  }

                  biCenterX = bClearCnt > 0 ? medX * 0.5 + bClearX * 0.5 : medX;
                  biCenterY = bClearCnt > 0 ? midY * 0.5 + bClearY * 0.5 : midY;
                  const bxI = Math.max(1, Math.min(winW - 2, Math.round(biCenterX)));
                  const byI = Math.max(1, Math.min(winH - 2, Math.round(biCenterY)));
                  if (!bVisited[byI * winW + bxI]) {
                    biCenterX = bClearX;
                    biCenterY = bClearY;
                  }
                  // Detect spiky/starburst Case B bubbles & compute strict ray-clamped safe inner box
                  let bJitterSum = 0;
                  let bTotalArea = 0;
                  for (let ri = 0; ri < bRows.length; ri++) {
                    bTotalArea += bRows[ri].width;
                    if (ri > 0) bJitterSum += Math.abs(bRows[ri].width - bRows[ri - 1].width);
                  }
                  const bAvgStep = bRows.length > 1 ? bJitterSum / (bRows.length - 1) : 0;
                  const bSolidity = bTotalArea / Math.max(1, peakBW * Math.max(1, bRows.length));
                  const bIsSpiky =
                    (p50W > 10 && bAvgStep / p50W > 0.10) ||
                    (peakBW > 24 && p50W / peakBW < 0.80) ||
                    (bSolidity < 0.64 && peakBW > 32);

                  const bYOffsets = [Math.round(-bH * 0.18), 0, Math.round(bH * 0.18)];
                  let bMinHSpan = Infinity;
                  for (const yo of bYOffsets) {
                    const ry = Math.max(1, Math.min(winH - 2, byI + yo));
                    let ld = 0;
                    while (bxI - ld >= 1 && bVisited[ry * winW + (bxI - ld)]) ld++;
                    let rd = 0;
                    while (bxI + rd <= winW - 2 && bVisited[ry * winW + (bxI + rd)]) rd++;
                    const span = Math.min(ld, rd) * 2;
                    if (span > 12 && span < bMinHSpan) bMinHSpan = span;
                  }
                  const bXOffsets = [Math.round(-p50W * 0.18), 0, Math.round(p50W * 0.18)];
                  let bMinVSpan = Infinity;
                  for (const xo of bXOffsets) {
                    const rx = Math.max(1, Math.min(winW - 2, bxI + xo));
                    let td = 0;
                    while (byI - td >= 1 && bVisited[(byI - td) * winW + rx]) td++;
                    let bd = 0;
                    while (byI + bd <= winH - 2 && bVisited[(byI + bd) * winW + rx]) bd++;
                    const span = Math.min(td, bd) * 2;
                    if (span > 10 && span < bMinVSpan) bMinVSpan = span;
                  }

                  const bInscribedR = maxBDt > 0 ? maxBDt / 3.0 : Math.min(p50W, bH) * 0.42;
                  const bRayW = bMinHSpan < Infinity ? bMinHSpan : p25W;
                  const bRayH = bMinVSpan < Infinity ? bMinVSpan : bH;
                  if (bIsSpiky) {
                    biWidth = Math.min(bRayW * 0.74, p25W * 0.72, p50W * 0.66, bInscribedR * 2.10);
                    biHeight = Math.min(bRayH * 0.72, bH * 0.58, bInscribedR * 1.95);
                  } else {
                    biWidth = Math.min(bRayW * 0.84, p25W * 0.84, p50W * 0.80, bInscribedR * 2.95);
                    biHeight = Math.min(bRayH * 0.82, bH * 0.74, bInscribedR * 2.65);
                  }
                  biWidth = Math.max(Math.min(p50W * 0.55, 24), biWidth);
                  biHeight = Math.max(Math.min(bH * 0.50, 18), biHeight);
                }
              }
            }

            fallbackPatch.bubbleInterior = {
              centerX: Number(
                Math.max(1, Math.min(99, ((patchX + (wMinX + biCenterX) / analysisScale) / natW) * 100)).toFixed(4)
              ),
              centerY: Number(
                Math.max(1, Math.min(99, ((patchY + (wMinY + biCenterY) / analysisScale) / natH) * 100)).toFixed(4)
              ),
              widthPct: Number(Math.max(4, Math.min(84, ((biWidth / analysisScale) / natW) * 100)).toFixed(4)),
              heightPct: Number(Math.max(2, Math.min(72, ((biHeight / analysisScale) / natH) * 100)).toFixed(4)),
            };
          }
        }

        resolve(fallbackPatch);
      } catch (err) {
        console.warn('cleanBubbleAtPoint failed:', err);
        resolve(null);
      }
    }
  });

  const finalResult = clipRect && rawResult
    ? await clipCleanedPatchToRect(rawResult, clipRect)
    : rawResult;

  // Smart Hybrid Upgrade:
  // Solid white/black/flat bubbles keep the fast classical patch (~0.05s).
  // Textured artwork / gradient / screentone patches automatically upgrade to
  // MI-GAN ONNX inpainting when `/models/migan.onnx` (or custom URL) is available.
  if (finalResult && (finalResult.hasTexturedArtBg || finalResult.cleanType === 'text-cluster') && finalResult.patchDataUrl) {
    const onnxPatchUrl = await tryOnnxInpaintOnCanvasPatch({
      sourceImg: img,
      patchRect: finalResult.rect,
      maskPatchDataUrl: finalResult.patchDataUrl,
    });
    if (onnxPatchUrl) {
      return {
        ...finalResult,
        patchDataUrl: onnxPatchUrl,
      };
    }
  }

  return finalResult;
};