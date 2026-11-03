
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

export {
    floodFill,
    tracePolygon,
    simplifyRDP,
    insetPolygon,
    detectNecksAndSplit,
    sortMangaReadingOrder,
    fitTextInPolygon,
    executeSmartPaste,
    floodFillBubble,
    traceBubbleContour,
    safeInsetPolygon,
    smartSplitConnectedBubbles,
    fitTextInBubble
} from './smartPasteService';