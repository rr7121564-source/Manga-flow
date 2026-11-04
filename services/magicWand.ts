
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