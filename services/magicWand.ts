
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

            // 4. Inpainting Algorithm (Fast Marching / Diffusion approximation)
            const imgData = ctx.getImageData(0, 0, patchW, patchH);
            const maskData = mCtx.getImageData(0, 0, patchW, patchH);
            const pixels = imgData.data; // R,G,B,A
            const maskPixels = maskData.data; // R,G,B,A (Red = mask)

            // Identify boundary pixels
            // Queue format: index (pixel index / 4)
            let queue: number[] = [];
            const width = patchW;
            const height = patchH;

            const isMasked = (idx: number) => maskPixels[idx * 4] > 128; // Check Red channel

            // Initialize: find pixels that are masked but touch unmasked pixels
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const idx = y * width + x;
                    if (isMasked(idx)) {
                        // Check neighbors
                        let hasUnmaskedNeighbor = false;
                        const neighbors = [[x+1, y], [x-1, y], [x, y+1], [x, y-1]];
                        for (const [nx, ny] of neighbors) {
                            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                                const nIdx = ny * width + nx;
                                if (!isMasked(nIdx)) {
                                    hasUnmaskedNeighbor = true;
                                    break;
                                }
                            }
                        }
                        if (hasUnmaskedNeighbor) {
                            queue.push(idx);
                        }
                    }
                }
            }

            // Simple diffusion loop
            // To prevent infinite loops or slow perf, limit iterations
            const MAX_ITERATIONS = patchW * patchH; 
            let iterations = 0;
            let head = 0;

            // Using array as queue, head pointer avoids shift() cost
            while (head < queue.length && iterations < MAX_ITERATIONS) {
                const idx = queue[head++];
                const x = idx % width;
                const y = Math.floor(idx / width);

                iterations++;

                // Calculate average of valid (unmasked or already healed) neighbors
                let rSum = 0, gSum = 0, bSum = 0, count = 0;
                const neighbors = [
                    [x+1, y], [x-1, y], [x, y+1], [x, y-1],
                    [x+1, y+1], [x-1, y-1], [x+1, y-1], [x-1, y+1] // Include diagonals for smoother fill
                ];

                for (const [nx, ny] of neighbors) {
                    if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                        const nIdx = ny * width + nx;
                        // If neighbor is NOT masked (original image or already healed)
                        if (!isMasked(nIdx)) {
                            const pOffset = nIdx * 4;
                            rSum += pixels[pOffset];
                            gSum += pixels[pOffset + 1];
                            bSum += pixels[pOffset + 2];
                            count++;
                        }
                    }
                }

                if (count > 0) {
                    // Update current pixel
                    const offset = idx * 4;
                    pixels[offset] = rSum / count;
                    pixels[offset + 1] = gSum / count;
                    pixels[offset + 2] = bSum / count;
                    pixels[offset + 3] = 255; // Ensure alpha is full

                    // Mark as unmasked (healed) so it can contribute to neighbors
                    maskPixels[idx * 4] = 0; 

                    // Add masked neighbors to queue
                    for (const [nx, ny] of neighbors) {
                        // Only strictly adjacent for propagation direction, but we used diagonals for color
                        // Stick to 4-way for propagation to keep it tighter
                        if ((Math.abs(nx-x) + Math.abs(ny-y)) === 1) { 
                            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                                const nIdx = ny * width + nx;
                                if (isMasked(nIdx)) {
                                    // Check if it's already in queue? 
                                    // For simple speed, we just push. Duplicates handled by isMasked check on processing.
                                    queue.push(nIdx);
                                }
                            }
                        }
                    }
                } else {
                    // If no neighbors yet, push back to end of queue to retry later
                    queue.push(idx);
                }
            }
            
            ctx.putImageData(imgData, 0, 0);

            // Apply a slight blur to mask edges to blend seams (Optional, using simple box blur on edges)
            // ... (Skipping complex blur for performance, diffusion is usually smooth enough for manga)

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

export interface CleanedBubblePatch {
  patchDataUrl: string;
  rect: { x: number; y: number; w: number; h: number };
  sampledColor: string;
  isDark: boolean;
  cleanType: 'bubble' | 'text-cluster';
}

/**
 * God-Level 1-Tap Bubble Text Cleaner
 * - Tap ANYWHERE inside a bubble (blank space, near edge, or directly on text).
 * - Preserves 100% of bubble outlines, spikes, tails, gradients, and connected-bubble waists
 *   by drawing ONLY over the detected text glyphs (alpha = 0 everywhere else).
 * - Uses native-res ROI crop + boundary-aware flood fill (respects thin 1px dividing lines
 *   in 2 connected bubbles) + topological hole extraction + 1px border shield + 3px rounded
 *   dilation + BFS local background color interpolation.
 * - Automatically falls back to pixel-exact local ink-cluster patching for borderless/open text.
 */
export const cleanBubbleAtPoint = async (
  imageUrl: string,
  clickXPercent: number,
  clickYPercent: number
): Promise<CleanedBubblePatch | null> => {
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
          resolve(null);
          return;
        }

        const tapNatX = Math.max(0, Math.min(natW - 1, (clickXPercent / 100) * natW));
        const tapNatY = Math.max(0, Math.min(natH - 1, (clickYPercent / 100) * natH));

        // Generous ROI crop at native resolution so 1px bubble dividing lines stay razor-sharp
        const roiHalfW = Math.min(natW, Math.max(520, Math.round(natW * 0.55)));
        const roiHalfH = Math.min(natH, Math.max(760, Math.round(natW * 1.05)));

        const patchX = Math.max(0, Math.floor(tapNatX - roiHalfW));
        const patchY = Math.max(0, Math.floor(tapNatY - roiHalfH));
        const patchW = Math.min(natW - patchX, roiHalfW * 2);
        const patchH = Math.min(natH - patchY, roiHalfH * 2);

        if (patchW < 16 || patchH < 16) {
          resolve(null);
          return;
        }

        // Keep 1:1 native scale for normal pages (<= 1400px); cap ultra-large 4K raw scans
        const analysisScale = patchW > 1400 ? 1400 / patchW : 1;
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
        const getPixelAt = (x: number, y: number) => {
          const i = (y * canvasW + x) * 4;
          return [data[i], data[i + 1], data[i + 2]] as const;
        };

        const isUniformLocalPatch = (cx: number, cy: number) => {
          const [r0, g0, b0] = getPixelAt(cx, cy);
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = Math.max(0, Math.min(canvasW - 1, cx + dx));
              const ny = Math.max(0, Math.min(canvasH - 1, cy + dy));
              const [nr, ng, nb] = getPixelAt(nx, ny);
              if (Math.abs(nr - r0) + Math.abs(ng - g0) + Math.abs(nb - b0) > 40) {
                return false;
              }
            }
          }
          return true;
        };

        // 1. Collect clean background seed candidates around tap (handles taps on text or inside letter holes)
        const candidateSeeds: { x: number; y: number }[] = [];
        const secondaryDarkSeeds: { x: number; y: number }[] = [];
        const addSeedIfNew = (list: { x: number; y: number }[], sx: number, sy: number) => {
          if (sx < 0 || sx >= canvasW || sy < 0 || sy >= canvasH) return;
          if (!list.some((s) => Math.abs(s.x - sx) < 5 && Math.abs(s.y - sy) < 5)) {
            list.push({ x: sx, y: sy });
          }
        };

        const [tapR, tapG, tapB] = getPixelAt(localTapX, localTapY);
        const tapLum = getLum(tapR, tapG, tapB);
        if (isUniformLocalPatch(localTapX, localTapY)) {
          addSeedIfNew(candidateSeeds, localTapX, localTapY);
        }

        for (let r = 4; r <= 56 && (candidateSeeds.length < 10 || secondaryDarkSeeds.length < 4); r += 6) {
          for (let a = 0; a < 8 && (candidateSeeds.length < 10 || secondaryDarkSeeds.length < 4); a++) {
            const ang = (a / 8) * Math.PI * 2;
            const sx = Math.max(0, Math.min(canvasW - 1, Math.round(localTapX + Math.cos(ang) * r)));
            const sy = Math.max(0, Math.min(canvasH - 1, Math.round(localTapY + Math.sin(ang) * r)));
            if (!isUniformLocalPatch(sx, sy)) continue;
            const [sr, sg, sb] = getPixelAt(sx, sy);
            const lum = getLum(sr, sg, sb);
            if (lum >= 115 || Math.abs(lum - tapLum) < 35) {
              if (candidateSeeds.length < 10) addSeedIfNew(candidateSeeds, sx, sy);
            } else if (secondaryDarkSeeds.length < 4) {
              addSeedIfNew(secondaryDarkSeeds, sx, sy);
            }
          }
        }
        for (const ds of secondaryDarkSeeds) {
          if (candidateSeeds.length >= 12) break;
          addSeedIfNew(candidateSeeds, ds.x, ds.y);
        }
        if (candidateSeeds.length === 0) {
          addSeedIfNew(candidateSeeds, localTapX, localTapY);
        }

        const roiAtLeftPageEdge = patchX === 0;
        const roiAtTopPageEdge = patchY === 0;
        const roiAtRightPageEdge = patchX + patchW >= natW;
        const roiAtBottomPageEdge = patchY + patchH >= natH;

        // 2. Boundary-aware flood fill (stops cleanly at thin 1px borders / dividing lines, handles page-cut bubbles)
        const runFloodFill = (seedX: number, seedY: number) => {
          let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const px = Math.max(0, Math.min(canvasW - 1, seedX + dx));
              const py = Math.max(0, Math.min(canvasH - 1, seedY + dy));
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

          const maxPixels = Math.floor(canvasW * canvasH * 0.44);
          const visited = new Uint8Array(canvasW * canvasH);
          const stackX = new Int32Array(maxPixels + 4);
          const stackY = new Int32Array(maxPixels + 4);
          let sp = 0;

          const seedIdx = seedY * canvasW + seedX;
          visited[seedIdx] = 1;
          stackX[sp] = seedX;
          stackY[sp] = seedY;
          sp++;

          let minX = seedX, maxX = seedX, minY = seedY, maxY = seedY;
          let pixelCount = 0;
          let internalRoiEdgeTouches = 0;
          let touchesLeftPageEdge = false;
          let touchesRightPageEdge = false;
          let touchesTopPageEdge = false;
          let touchesBottomPageEdge = false;

          while (sp > 0) {
            sp--;
            const cx = stackX[sp];
            const cy = stackY[sp];
            const cOff = (cy * canvasW + cx) * 4;
            const cLum = getLum(data[cOff], data[cOff + 1], data[cOff + 2]);

            pixelCount++;
            if (cx < minX) minX = cx;
            if (cx > maxX) maxX = cx;
            if (cy < minY) minY = cy;
            if (cy > maxY) maxY = cy;

            if (cx === 0) {
              if (roiAtLeftPageEdge) touchesLeftPageEdge = true;
              else internalRoiEdgeTouches++;
            } else if (cx === canvasW - 1) {
              if (roiAtRightPageEdge) touchesRightPageEdge = true;
              else internalRoiEdgeTouches++;
            }
            if (cy === 0) {
              if (roiAtTopPageEdge) touchesTopPageEdge = true;
              else internalRoiEdgeTouches++;
            } else if (cy === canvasH - 1) {
              if (roiAtBottomPageEdge) touchesBottomPageEdge = true;
              else internalRoiEdgeTouches++;
            }
            if (pixelCount >= maxPixels) break;

            const dirs = [
              [cx + 1, cy],
              [cx - 1, cy],
              [cx, cy + 1],
              [cx, cy - 1],
            ];
            for (let d = 0; d < 4; d++) {
              const nx = dirs[d][0];
              const ny = dirs[d][1];
              if (nx < 0 || nx >= canvasW || ny < 0 || ny >= canvasH) continue;
              const nIdx = ny * canvasW + nx;
              if (visited[nIdx]) continue;

              const pOff = nIdx * 4;
              const r = data[pOff];
              const g = data[pOff + 1];
              const b = data[pOff + 2];
              const dist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);
              const lum = getLum(r, g, b);
              const stepDiff = Math.abs(lum - cLum);

              let matches = false;
              if (!isDark) {
                const hitBorderEdge = lum < baseLum - 42 || (stepDiff > 28 && lum < baseLum - 22);
                matches = !hitBorderEdge && (dist < 56 || (baseLum > 205 && lum > 188 && dist < 82));
              } else {
                const hitBorderEdge = lum > baseLum + 42 || (stepDiff > 28 && lum > baseLum + 22);
                matches = !hitBorderEdge && (dist < 56 || (baseLum < 55 && lum < 75 && dist < 82));
              }

              if (matches) {
                visited[nIdx] = 1;
                if (sp < stackX.length) {
                  stackX[sp] = nx;
                  stackY[sp] = ny;
                  sp++;
                }
              }
            }
          }

          return {
            visited,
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
          };
        };

        let bestFill = runFloodFill(candidateSeeds[0].x, candidateSeeds[0].y);
        for (let i = 1; i < candidateSeeds.length && bestFill.pixelCount < 550; i++) {
          const nextFill = runFloodFill(candidateSeeds[i].x, candidateSeeds[i].y);
          if (nextFill.pixelCount > bestFill.pixelCount) {
            bestFill = nextFill;
          }
        }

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
          cleanType: 'bubble' | 'text-cluster'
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

          // Rich 24px context window for seamless artwork & gradient texture reconstruction
          const padCtx = 24;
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

          let paperSumLum = 0;
          let paperSumLumSq = 0;
          let paperSamples = 0;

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
                  ctxR[cIdx] = r;
                  ctxG[cIdx] = g;
                  ctxB[cIdx] = b;
                  isRealPaper[cIdx] = 1;
                  isFilled[cIdx] = 1;
                  distField[cIdx] = 0;
                  const lum = (r * 299 + g * 587 + b * 114) / 1000;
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

          // Pass 1: Distance-ordered 5x5 harmonic weighted fill (2.5x weight for real surrounding art)
          for (let k = 0; k < orderedMasked.length; k++) {
            const idx = orderedMasked[k];
            const cx = idx % ctxW;
            const cy = (idx / ctxW) | 0;

            let wSum = 0;
            let rSum = 0;
            let gSum = 0;
            let bSum = 0;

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
                rSum += ctxR[nIdx] * weight;
                gSum += ctxG[nIdx] * weight;
                bSum += ctxB[nIdx] * weight;
              }
            }

            if (wSum > 0) {
              ctxR[idx] = Math.round(rSum / wSum);
              ctxG[idx] = Math.round(gSum / wSum);
              ctxB[idx] = Math.round(bSum / wSum);
            } else {
              ctxR[idx] = fallbackR;
              ctxG[idx] = fallbackG;
              ctxB[idx] = fallbackB;
            }
            isFilled[idx] = 1;
          }

          // Check surrounding background variance to decide if Pass 2 texture synthesis is needed
          const meanLum = paperSamples > 0 ? paperSumLum / paperSamples : 0;
          const lumVariance =
            paperSamples > 10 ? Math.max(0, paperSumLumSq / paperSamples - meanLum * meanLum) : 0;

          if (lumVariance >= 64 && orderedMasked.length > 0 && paperSamples >= 30) {
            const bestDx = new Int16Array(totalCtx);
            const bestDy = new Int16Array(totalCtx);
            const hasShift = new Uint8Array(totalCtx);

            const radialDirs = [
              [1, 0], [-1, 0], [0, 1], [0, -1],
              [1, 1], [-1, 1], [1, -1], [-1, -1],
            ];

            const isCleanSourceCenter = (sx: number, sy: number) => {
              if (sx < 1 || sx >= ctxW - 1 || sy < 1 || sy >= ctxH - 1) return false;
              const sIdx = sy * ctxW + sx;
              if (!isRealPaper[sIdx]) return false;
              return (
                isRealPaper[sIdx - 1] &&
                isRealPaper[sIdx + 1] &&
                isRealPaper[sIdx - ctxW] &&
                isRealPaper[sIdx + ctxW]
              );
            };

            const scorePatchMatch = (tx: number, ty: number, sx: number, sy: number) => {
              const tIdx = ty * ctxW + tx;
              const sIdx = sy * ctxW + sx;
              let err =
                Math.abs(ctxR[tIdx] - ctxR[sIdx]) +
                Math.abs(ctxG[tIdx] - ctxG[sIdx]) +
                Math.abs(ctxB[tIdx] - ctxB[sIdx]);
              const offsets = [-1, 1, -ctxW, ctxW];
              for (let i = 0; i < 4; i++) {
                const tn = tIdx + offsets[i];
                const sn = sIdx + offsets[i];
                const w = isRealPaper[tn] ? 1.8 : 0.85;
                err +=
                  w *
                  (Math.abs(ctxR[tn] - ctxR[sn]) +
                    Math.abs(ctxG[tn] - ctxG[sn]) +
                    Math.abs(ctxB[tn] - ctxB[sn]));
              }
              return err;
            };

            // Pass 2: Coherent local patch-offset texture synthesis (reconstructs hair, folds, screentones, grain)
            for (let k = 0; k < orderedMasked.length; k++) {
              const idx = orderedMasked[k];
              const cx = idx % ctxW;
              const cy = (idx / ctxW) | 0;
              const d = Math.max(1, distField[idx]);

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

              // 1. Coherence propagation from already-matched neighbors
              if (cx > 0 && hasShift[idx - 1]) tryCandidate(bestDx[idx - 1], bestDy[idx - 1], 0.82);
              if (cy > 0 && hasShift[idx - ctxW]) tryCandidate(bestDx[idx - ctxW], bestDy[idx - ctxW], 0.82);
              if (cx < ctxW - 1 && hasShift[idx + 1]) tryCandidate(bestDx[idx + 1], bestDy[idx + 1], 0.85);
              if (cy < ctxH - 1 && hasShift[idx + ctxW]) tryCandidate(bestDx[idx + ctxW], bestDy[idx + ctxW], 0.85);

              // 2. Multi-ring radial artwork probes around (cx, cy)
              const radii = [d + 2, d + 5, d + 10, d + 16];
              for (let ri = 0; ri < radii.length; ri++) {
                const r = radii[ri];
                if (r > 23) continue;
                for (let di = 0; di < radialDirs.length; di++) {
                  const cdx = Math.round(radialDirs[di][0] * (di >= 4 ? r * 0.71 : r));
                  const cdy = Math.round(radialDirs[di][1] * (di >= 4 ? r * 0.71 : r));
                  tryCandidate(cdx, cdy, 1.0);
                }
              }

              if (foundMatch) {
                bestDx[idx] = winDx;
                bestDy[idx] = winDy;
                hasShift[idx] = 1;
                const sIdx = (cy + winDy) * ctxW + (cx + winDx);
                // Blend 76% matched real texture + 24% harmonic structure base
                ctxR[idx] = Math.round(ctxR[sIdx] * 0.76 + ctxR[idx] * 0.24);
                ctxG[idx] = Math.round(ctxG[sIdx] * 0.76 + ctxG[idx] * 0.24);
                ctxB[idx] = Math.round(ctxB[sIdx] * 0.76 + ctxB[idx] * 0.24);
              }
            }
          }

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
              pBuf[pOff + 3] = isRim ? 205 : 255;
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
            isDark,
            cleanType,
          };
        };

        // 3. CASE A: Closed Bubble, 2 Connected Bubbles, OR Half/Cut Bubble on Page Edge -> Topological Hole Extraction
        if (!escapedToOpenBackground && bestFill.pixelCount >= 160 && boxW >= 10 && boxH >= 10) {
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

          const dilatedMask = new Uint8Array(subSize);
          const dilateR = Math.max(2, Math.min(4, Math.round(2.6 * analysisScale)));
          const dilateRSq = dilateR * dilateR + 1;

          if (textPixelCount >= 4) {
            for (let sy = 1; sy <= subH - 2; sy++) {
              for (let sx = 1; sx <= subW - 2; sx++) {
                if (!rawTextMask[sy * subW + sx]) continue;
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
              resolve(patch);
              return;
            }
          }
        }

        // 4. CASE B: Smart Artwork & Open Dialogue Remover (SFX, Narration, Floating Text over Gradients/Art)
        // Uses 22x22 tile trimmed-median local background estimation + connected-component glyph filtering +
        // outline/halo auto-expansion + hybrid texture-synthesized inpainting.
        const winHalfW = Math.round(Math.min(canvasW * 0.44, 340));
        const winHalfH = Math.round(Math.min(canvasH * 0.34, 280));
        const wMinX = Math.max(0, localTapX - winHalfW);
        const wMaxX = Math.min(canvasW - 1, localTapX + winHalfW);
        const wMinY = Math.max(0, localTapY - winHalfH);
        const wMaxY = Math.min(canvasH - 1, localTapY + winHalfH);
        const winW = wMaxX - wMinX + 1;
        const winH = wMaxY - wMinY + 1;
        const winSize = winW * winH;

        // B1. Build fast local artwork background field via 22x22 tile trimmed median + 3x3 smoothing
        const tileSize = 22;
        const tilesX = Math.max(1, Math.ceil(winW / tileSize));
        const tilesY = Math.max(1, Math.ceil(winH / tileSize));
        const tileR = new Float32Array(tilesX * tilesY);
        const tileG = new Float32Array(tilesX * tilesY);
        const tileB = new Float32Array(tilesX * tilesY);

        for (let ty = 0; ty < tilesY; ty++) {
          const yStart = ty * tileSize;
          const yEnd = Math.min(winH, yStart + tileSize);
          for (let tx = 0; tx < tilesX; tx++) {
            const xStart = tx * tileSize;
            const xEnd = Math.min(winW, xStart + tileSize);
            const samples: { lum: number; r: number; g: number; b: number }[] = [];

            for (let wy = yStart; wy < yEnd; wy += 2) {
              const py = wMinY + wy;
              for (let wx = xStart; wx < xEnd; wx += 2) {
                const px = wMinX + wx;
                const pOff = (py * canvasW + px) * 4;
                const r = data[pOff];
                const g = data[pOff + 1];
                const b = data[pOff + 2];
                samples.push({ lum: getLum(r, g, b), r, g, b });
              }
            }

            samples.sort((a, b) => a.lum - b.lum);
            const midStart = Math.floor(samples.length * 0.35);
            const midEnd = Math.max(midStart + 1, Math.ceil(samples.length * 0.65));
            let sR = 0, sG = 0, sB = 0, sCnt = 0;
            for (let i = midStart; i < midEnd; i++) {
              sR += samples[i].r;
              sG += samples[i].g;
              sB += samples[i].b;
              sCnt++;
            }
            const tIdx = ty * tilesX + tx;
            tileR[tIdx] = sR / (sCnt || 1);
            tileG[tIdx] = sG / (sCnt || 1);
            tileB[tIdx] = sB / (sCnt || 1);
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

        // B2. Locate nearest high-contrast dialogue ink stroke & polarity near tap
        let seedInkWx = -1;
        let seedInkWy = -1;
        let bestSeedScore = -1;

        for (let r = 0; r <= 72; r += 2) {
          const step = r <= 12 ? 1 : 2;
          for (let dy = -r; dy <= r; dy += step) {
            for (let dx = -r; dx <= r; dx += step) {
              const wx = localTapWx + dx;
              const wy = localTapWy + dy;
              if (wx < 0 || wx >= winW || wy < 0 || wy >= winH) continue;
              const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
              const pr = data[pOff];
              const pg = data[pOff + 1];
              const pb = data[pOff + 2];
              const pLum = getLum(pr, pg, pb);
              const [bR, bG, bB, bLum] = getLocalArtBg(wx, wy);
              const diff = Math.abs(pr - bR) + Math.abs(pg - bG) + Math.abs(pb - bB);
              const lumDiff = Math.abs(pLum - bLum);

              if (diff > 48 || lumDiff > 28) {
                const distPenalty = Math.hypot(dx, dy) * 2.2;
                const score = diff + lumDiff - distPenalty;
                if (score > bestSeedScore) {
                  bestSeedScore = score;
                  seedInkWx = wx;
                  seedInkWy = wy;
                }
              }
            }
          }
          if (seedInkWx !== -1 && r >= 14) break;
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
        const [, , , seedBgLum] = getLocalArtBg(seedInkWx, seedInkWy);
        const targetSign = inkLum > seedBgLum + 20 ? 1 : inkLum < seedBgLum - 20 ? -1 : 0;

        // B3. Segment candidate text pixels using local artwork background & ink polarity
        const candidateInkMask = new Uint8Array(winSize);
        const allContrastMask = new Uint8Array(winSize);

        for (let wy = 0; wy < winH; wy++) {
          const py = wMinY + wy;
          for (let wx = 0; wx < winW; wx++) {
            const px = wMinX + wx;
            const pOff = (py * canvasW + px) * 4;
            const r = data[pOff];
            const g = data[pOff + 1];
            const b = data[pOff + 2];
            const lum = getLum(r, g, b);
            const [bR, bG, bB, bLum] = getLocalArtBg(wx, wy);

            const diff = Math.abs(r - bR) + Math.abs(g - bG) + Math.abs(b - bB);
            const lumDiff = lum - bLum;
            const wIdx = wy * winW + wx;

            if (diff > 48 || Math.abs(lumDiff) > 28) {
              allContrastMask[wIdx] = 1;
              const samePolarity =
                targetSign === 1 ? lumDiff > 24 :
                targetSign === -1 ? lumDiff < -24 :
                diff > 46;
              const matchesInkColor =
                Math.abs(r - inkR) + Math.abs(g - inkG) + Math.abs(b - inkB) < 130;

              if (samePolarity || matchesInkColor) {
                candidateInkMask[wIdx] = 1;
              }
            }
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
          pixels: number[];
        }

        const compIdMap = new Int32Array(winSize);
        const validComps: GlyphComp[] = [];
        const ccQ = new Int32Array(winSize);
        let nextCompId = 1;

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
            const pixels: number[] = [];

            while (qh < qt) {
              const cur = ccQ[qh++];
              pixels.push(cur);
              const cx = cur % winW;
              const cy = (cur / winW) | 0;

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

            // Keep compact text glyphs / connected cursive words; reject huge art shapes or border frames
            if (!touchesEdge && area >= 2 && cW <= 210 && cH <= 185 && area <= 7500) {
              validComps.push({ id: cid, minX: cMinX, maxX: cMaxX, minY: cMinY, maxY: cMaxY, w: cW, h: cH, area, pixels });
            }
          }
        }

        if (validComps.length === 0) {
          resolve(null);
          return;
        }

        // Find anchor glyph component closest to seedInk / tap
        const compDistToPoint = (c: GlyphComp, px: number, py: number) => {
          const dx = px < c.minX ? c.minX - px : px > c.maxX ? px - c.maxX : 0;
          const dy = py < c.minY ? c.minY - py : py > c.maxY ? py - c.maxY : 0;
          return Math.hypot(dx, dy);
        };

        let anchorIdx = -1;
        let bestAnchorDist = Infinity;
        for (let i = 0; i < validComps.length; i++) {
          const d = compDistToPoint(validComps[i], seedInkWx, seedInkWy);
          if (d < bestAnchorDist) {
            bestAnchorDist = d;
            anchorIdx = i;
          }
        }

        if (anchorIdx === -1 || bestAnchorDist > 45) {
          resolve(null);
          return;
        }

        // Expand across nearby word & line components belonging to this dialogue block
        const selectedFlag = new Uint8Array(validComps.length);
        selectedFlag[anchorIdx] = 1;
        const compQueue: number[] = [anchorIdx];
        const anchorH = Math.max(10, validComps[anchorIdx].h);

        const maxGapX = Math.max(22, Math.round(anchorH * 1.55));
        const maxGapY = Math.max(18, Math.round(anchorH * 1.35));

        while (compQueue.length > 0) {
          const curIdx = compQueue.pop()!;
          const A = validComps[curIdx];

          for (let j = 0; j < validComps.length; j++) {
            if (selectedFlag[j]) continue;
            const B = validComps[j];

            // Reject massive non-letter blobs much taller than the tapped dialogue line
            if (B.h > Math.max(anchorH * 2.8, 72)) continue;

            const gapX = Math.max(0, Math.max(B.minX - A.maxX, A.minX - B.maxX));
            const gapY = Math.max(0, Math.max(B.minY - A.maxY, A.minY - B.maxY));

            if (gapX <= maxGapX && gapY <= maxGapY) {
              selectedFlag[j] = 1;
              compQueue.push(j);
            }
          }
        }

        const rawClusterMask = new Uint8Array(winSize);
        let selectedGlyphPixels = 0;
        for (let i = 0; i < validComps.length; i++) {
          if (!selectedFlag[i]) continue;
          const pix = validComps[i].pixels;
          for (let k = 0; k < pix.length; k++) {
            rawClusterMask[pix[k]] = 1;
            selectedGlyphPixels++;
          }
        }

        if (selectedGlyphPixels < 4) {
          resolve(null);
          return;
        }

        // B4. Detect text outline / white halo / dark rim around selected letters so halo also cleans seamlessly
        let rimBrightCount = 0;
        let rimDarkCount = 0;
        let rimTotal = 0;
        let outerLumSum = 0;
        let outerCount = 0;

        for (let wy = 2; wy < winH - 2; wy++) {
          for (let wx = 2; wx < winW - 2; wx++) {
            const idx = wy * winW + wx;
            if (rawClusterMask[idx]) continue;

            const touchesLetter =
              rawClusterMask[idx - 1] || rawClusterMask[idx + 1] ||
              rawClusterMask[idx - winW] || rawClusterMask[idx + winW] ||
              rawClusterMask[idx - 2] || rawClusterMask[idx + 2] ||
              rawClusterMask[idx - winW * 2] || rawClusterMask[idx + winW * 2];

            const pOff = ((wMinY + wy) * canvasW + (wMinX + wx)) * 4;
            const lum = getLum(data[pOff], data[pOff + 1], data[pOff + 2]);

            if (touchesLetter) {
              rimTotal++;
              if (lum > 212) rimBrightCount++;
              if (lum < 68) rimDarkCount++;
            } else if (wx % 4 === 0 && wy % 4 === 0 && !allContrastMask[idx]) {
              outerLumSum += lum;
              outerCount++;
            }
          }
        }

        const avgOuterArtLum = outerCount > 0 ? outerLumSum / outerCount : seedBgLum;
        const hasBrightHalo = targetSign <= 0 && rimTotal > 0 && rimBrightCount / rimTotal > 0.35 && avgOuterArtLum < 195;
        const hasDarkOutline = targetSign >= 0 && rimTotal > 0 && rimDarkCount / rimTotal > 0.35 && avgOuterArtLum > 75;

        const baseDilateR = Math.max(3, Math.round(2.8 * analysisScale));
        const dR = hasBrightHalo || hasDarkOutline ? Math.min(6, baseDilateR + 2) : baseDilateR;
        const dRSq = dR * dR + 1;

        const dilatedClusterMask = new Uint8Array(winSize);
        for (let wy = 0; wy < winH; wy++) {
          for (let wx = 0; wx < winW; wx++) {
            if (!rawClusterMask[wy * winW + wx]) continue;
            for (let dy = -dR; dy <= dR; dy++) {
              const ny = wy + dy;
              if (ny < 0 || ny >= winH) continue;
              for (let dx = -dR; dx <= dR; dx++) {
                if (dx * dx + dy * dy > dRSq) continue;
                const nx = wx + dx;
                if (nx < 0 || nx >= winW) continue;
                const nIdx = ny * winW + nx;

                if (hasBrightHalo || hasDarkOutline) {
                  const pOff = ((wMinY + ny) * canvasW + (wMinX + nx)) * 4;
                  const nLum = getLum(data[pOff], data[pOff + 1], data[pOff + 2]);
                  const insideCoreR = dx * dx + dy * dy <= baseDilateR * baseDilateR + 1;
                  if (insideCoreR) {
                    dilatedClusterMask[nIdx] = 1;
                  } else if (hasBrightHalo && nLum > Math.max(175, avgOuterArtLum + 18)) {
                    dilatedClusterMask[nIdx] = 1;
                  } else if (hasDarkOutline && nLum < Math.min(115, avgOuterArtLum - 18)) {
                    dilatedClusterMask[nIdx] = 1;
                  }
                } else {
                  dilatedClusterMask[nIdx] = 1;
                }
              }
            }
          }
        }

        // Paper mask excludes dilated mask, other high-contrast letter strokes, and 1px outline rim fringes
        const winPaperMask = new Uint8Array(winSize);
        const excludeRimFringe = hasBrightHalo || hasDarkOutline;
        for (let wy = 0; wy < winH; wy++) {
          for (let wx = 0; wx < winW; wx++) {
            const i = wy * winW + wx;
            if (dilatedClusterMask[i] || candidateInkMask[i]) continue;
            if (excludeRimFringe && allContrastMask[i]) {
              const nearMask =
                (wx > 0 && dilatedClusterMask[i - 1]) ||
                (wx < winW - 1 && dilatedClusterMask[i + 1]) ||
                (wy > 0 && dilatedClusterMask[i - winW]) ||
                (wy < winH - 1 && dilatedClusterMask[i + winW]);
              if (nearMask) continue;
            }
            winPaperMask[i] = 1;
          }
        }

        const avgArtR = Math.round(bestFill.avgR);
        const avgArtG = Math.round(bestFill.avgG);
        const avgArtB = Math.round(bestFill.avgB);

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
          avgOuterArtLum < 128,
          bestFill.sampledColor,
          'text-cluster'
        );

        resolve(fallbackPatch);
      } catch (err) {
        console.warn('cleanBubbleAtPoint failed:', err);
        resolve(null);
      }
    };

    img.onerror = () => resolve(null);
  });
};