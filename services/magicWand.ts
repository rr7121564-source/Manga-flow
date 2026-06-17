
export interface BubbleBounds {
  x: number; // Center X %
  y: number; // Center Y %
  width: number; // Width %
  height: number; // Height %
}

// --- MAGIC WAND (Auto Selection) ---

export const detectBubbleArea = async (
  imageUrl: string,
  clickXPercent: number,
  clickYPercent: number
): Promise<BubbleBounds | null> => {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "Anonymous";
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

      const startX = Math.floor((clickXPercent / 100) * w);
      const startY = Math.floor((clickYPercent / 100) * h);

      let minX = w, maxX = 0, minY = h, maxY = 0;
      
      const stack = [[startX, startY]];
      const visited = new Set<string>();
      const width = w;
      const height = h;

      const isBubbleColor = (x: number, y: number) => {
        const index = (y * width + x) * 4;
        const r = data[index];
        const g = data[index + 1];
        const b = data[index + 2];
        const brightness = (r + g + b) / 3;
        return brightness > 180; 
      };

      if (!isBubbleColor(startX, startY)) {
        resolve(null);
        return;
      }

      let pixelCount = 0;
      const maxPixels = w * h * 0.5;

      while (stack.length > 0) {
        const [cx, cy] = stack.pop()!;
        const key = `${cx},${cy}`;

        if (visited.has(key)) continue;
        visited.add(key);

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        pixelCount++;
        if (pixelCount > maxPixels) break;

        const neighbors = [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]];

        for (const [nx, ny] of neighbors) {
          if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
             if (!visited.has(`${nx},${ny}`) && isBubbleColor(nx, ny)) {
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

      const result: BubbleBounds = {
        x: (centerX / w) * 100,
        y: (centerY / h) * 100,
        width: (pixelWidth / w) * 100,
        height: (pixelHeight / h) * 100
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