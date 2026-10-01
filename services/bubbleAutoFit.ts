import { PenStroke, PlacedDialogue, TextAlign, BackgroundColor } from '../types';

export interface BubbleAutoFitSettings {
  enabled: boolean;
  autoUseNextDialogue: boolean;
  autoConfirmBubble: boolean;
  bubblePaddingPct: number; // 5% - 20%, default 8
  minFontSize: number;      // default 1.2
  maxFontSize: number;      // default 8.0
  textColorSetting: 'auto' | 'black' | 'white' | string; // default 'auto'
  bubbleFillSetting: 'auto' | 'white' | 'black' | 'transparent' | string; // default 'auto'
  textAlignSetting: TextAlign; // 'left' | 'center' | 'right', default 'center'
  detectionTolerance: number; // 20 - 180, default 85
  maxBubbleAreaPct: number;  // 5% - 60%, default 40
}

export const DEFAULT_BUBBLE_AUTOFIT_SETTINGS: BubbleAutoFitSettings = {
  enabled: false,
  autoUseNextDialogue: true,
  autoConfirmBubble: true,
  bubblePaddingPct: 8,
  minFontSize: 1.2,
  maxFontSize: 8.0,
  textColorSetting: 'auto',
  bubbleFillSetting: 'auto',
  textAlignSetting: 'center',
  detectionTolerance: 85,
  maxBubbleAreaPct: 40,
};

export interface DetectedBubbleResult {
  centerX: number; // Percentage (0-100)
  centerY: number; // Percentage (0-100)
  widthPct: number; // Percentage (0-100)
  heightPct: number; // Percentage (0-100)
  polygonPoints: { x: number; y: number }[]; // Array of percentage points (0-100)
  sampledColor: string; // RGB or Hex string
  isDark: boolean;
  autoTextColor: string; // '#000000' or '#FFFFFF'
  autoFillColor: string; // 'white', 'black', or exact rgb/hex
  textPlacement: {
    fontSize: number;
    width: number;
    height: number;
    lineWrap: number | 'auto';
    linesForCalc: number;
  };
}

const getBrightness = (r: number, g: number, b: number) => (r * 299 + g * 587 + b * 114) / 1000;

const rgbToHex = (r: number, g: number, b: number) =>
  '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('');

/**
 * Perform client-side adaptive flood fill and contour analysis to detect speech bubble region.
 */
export const detectAndFitBubble = async (
  imageUrl: string,
  clickXPercent: number,
  clickYPercent: number,
  textToFit: string,
  settings: BubbleAutoFitSettings
): Promise<DetectedBubbleResult | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    // Do NOT set crossOrigin on blob: or data: URLs to prevent tainted canvas / CORS load errors
    if (!imageUrl.startsWith('blob:') && !imageUrl.startsWith('data:')) {
      img.crossOrigin = 'Anonymous';
    }
    img.src = imageUrl;

    img.onload = () => {
      const origW = img.width;
      const origH = img.height;

      if (!origW || !origH) {
        resolve(null);
        return;
      }

      // Downscale for fast & efficient image processing without freezing UI
      const MAX_PROC_DIM = 900;
      let procW = origW;
      let procH = origH;
      if (procW > MAX_PROC_DIM || procH > MAX_PROC_DIM) {
        if (procW >= procH) {
          procH = Math.round((procH * MAX_PROC_DIM) / procW);
          procW = MAX_PROC_DIM;
        } else {
          procW = Math.round((procW * MAX_PROC_DIM) / procH);
          procH = MAX_PROC_DIM;
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = procW;
      canvas.height = procH;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        resolve(null);
        return;
      }

      ctx.drawImage(img, 0, 0, procW, procH);
      const imageData = ctx.getImageData(0, 0, procW, procH);
      const data = imageData.data;

      let startX = Math.floor((clickXPercent / 100) * procW);
      let startY = Math.floor((clickYPercent / 100) * procH);

      startX = Math.max(0, Math.min(procW - 1, startX));
      startY = Math.max(0, Math.min(procH - 1, startY));

      const startIdx = (startY * procW + startX) * 4;
      let sR = data[startIdx];
      let sG = data[startIdx + 1];
      let sB = data[startIdx + 2];

      const isLikelyDarkText = (r: number, g: number, b: number) => getBrightness(r, g, b) < 110;

      // If user clicked directly on dark text inside a light speech bubble, systematic concentric search around tap point
      if (isLikelyDarkText(sR, sG, sB)) {
        let found = false;
        const maxSearchR = Math.round(procW * 0.08); // 8% of image width
        for (let r = 1; r <= maxSearchR; r++) {
          for (let dy = -r; dy <= r; dy++) {
            for (let dx = -r; dx <= r; dx++) {
              if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue; // perimeter ring
              const testX = Math.max(0, Math.min(procW - 1, startX + dx));
              const testY = Math.max(0, Math.min(procH - 1, startY + dy));
              const tIdx = (testY * procW + testX) * 4;
              const tr = data[tIdx];
              const tg = data[tIdx + 1];
              const tb = data[tIdx + 2];
              if (!isLikelyDarkText(tr, tg, tb)) {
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

      // Sample 5x5 average color around start point for super stable background color
      let sumR = 0, sumG = 0, sumB = 0, sampleCount = 0;
      for (let sy = -2; sy <= 2; sy++) {
        for (let sx = -2; sx <= 2; sx++) {
          const px = Math.max(0, Math.min(procW - 1, startX + sx));
          const py = Math.max(0, Math.min(procH - 1, startY + sy));
          const pIdx = (py * procW + px) * 4;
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

      const sampledColor = rgbToHex(avgR, avgG, avgB);
      const autoTextColor = isDark ? '#FFFFFF' : '#000000';
      const autoFillColor = isDark ? 'black' : (brightness > 220 ? 'white' : sampledColor);

      const baseTolerance = settings.detectionTolerance || 85;

      // Candidate tolerances to prevent leaking or under-filling
      const tolerancesToTry = [
        baseTolerance,
        Math.round(baseTolerance * 0.65),
        Math.round(baseTolerance * 0.40),
        Math.round(baseTolerance * 1.3),
      ];

      let selectedRegion: {
        minX: number;
        maxX: number;
        minY: number;
        maxY: number;
        pixelWidth: number;
        pixelHeight: number;
        visited: Uint8Array;
      } | null = null;

      const maxAllowedPixels = Math.round(procW * procH * ((settings.maxBubbleAreaPct || 40) / 100));

      for (const currentTol of tolerancesToTry) {
        let minX = procW, maxX = 0, minY = procH, maxY = 0;
        const stack: [number, number][] = [[startX, startY]];
        const visited = new Uint8Array(procW * procH);

        let pixelCount = 0;
        let touchedCanvasEdge = false;

        while (stack.length > 0) {
          const [cx, cy] = stack.pop()!;
          const idxKey = cy * procW + cx;

          if (visited[idxKey]) continue;
          visited[idxKey] = 1;

          // If region touches canvas extreme border, it leaked into page background
          if (cx <= 1 || cx >= procW - 2 || cy <= 1 || cy >= procH - 2) {
            touchedCanvasEdge = true;
          }

          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          pixelCount++;
          if (pixelCount > maxAllowedPixels) {
            break; // Exceeded max bubble size limit
          }

          const neighbors: [number, number][] = [
            [cx + 1, cy],
            [cx - 1, cy],
            [cx, cy + 1],
            [cx, cy - 1],
            [cx + 1, cy + 1],
            [cx - 1, cy - 1],
            [cx + 1, cy - 1],
            [cx - 1, cy + 1],
          ];

          for (const [nx, ny] of neighbors) {
            if (nx >= 0 && nx < procW && ny >= 0 && ny < procH) {
              const nIdxKey = ny * procW + nx;
              if (!visited[nIdxKey]) {
                const pIdx = nIdxKey * 4;
                const r = data[pIdx];
                const g = data[pIdx + 1];
                const b = data[pIdx + 2];
                const dist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);

                let isMatch = false;
                if (!isDark) {
                  // Light bubble: interior is light (brightness >= 120) and close to sampled color
                  const br = getBrightness(r, g, b);
                  if (br >= 120 && dist <= Math.max(35, currentTol)) {
                    isMatch = true;
                  }
                } else {
                  // Dark bubble: interior is dark (brightness <= 140) and close to sampled color
                  const br = getBrightness(r, g, b);
                  if (br <= 140 && dist <= Math.max(35, currentTol)) {
                    isMatch = true;
                  }
                }

                if (isMatch) {
                  stack.push([nx, ny]);
                }
              }
            }
          }
        }

        if (touchedCanvasEdge || pixelCount > maxAllowedPixels) {
          continue; // Leaked to page background, try tighter tolerance
        }

        if (pixelCount >= 20 && minX < maxX && minY < maxY) {
          const pW = maxX - minX;
          const pH = maxY - minY;

          // Rejection check: spanning almost whole width/height of page
          if (pW / procW <= 0.85 && pH / procH <= 0.85) {
            selectedRegion = {
              minX,
              maxX,
              minY,
              maxY,
              pixelWidth: pW,
              pixelHeight: pH,
              visited,
            };
            break; // Found valid speech bubble region!
          }
        }
      }

      // --- FALLBACK: Raycast Radial Contour Tracing if Flood Fill leaked or failed ---
      let centerX = 0;
      let centerY = 0;
      let pixelWidth = 0;
      let pixelHeight = 0;
      const polygonPoints: { x: number; y: number }[] = [];

      if (selectedRegion) {
        pixelWidth = selectedRegion.pixelWidth;
        pixelHeight = selectedRegion.pixelHeight;
        centerX = selectedRegion.minX + pixelWidth / 2;
        centerY = selectedRegion.minY + pixelHeight / 2;

        const numAngles = 48;
        for (let i = 0; i < numAngles; i++) {
          const angle = (i / numAngles) * 2 * Math.PI;
          const dirX = Math.cos(angle);
          const dirY = Math.sin(angle);

          let lastInX = centerX;
          let lastInY = centerY;
          const maxStep = Math.max(pixelWidth, pixelHeight);

          for (let step = 1; step <= maxStep; step += 1.5) {
            const testX = Math.round(centerX + dirX * step);
            const testY = Math.round(centerY + dirY * step);

            if (testX < 0 || testX >= procW || testY < 0 || testY >= procH) break;

            const key = testY * procW + testX;
            if (selectedRegion.visited[key]) {
              lastInX = testX;
              lastInY = testY;
            } else {
              break;
            }
          }

          const rMax = Math.sqrt(Math.pow(lastInX - centerX, 2) + Math.pow(lastInY - centerY, 2));
          const rInset = Math.max(0, rMax * 0.94 - 1.5);

          const insetX = centerX + dirX * rInset;
          const insetY = centerY + dirY * rInset;

          polygonPoints.push({
            x: Math.max(0, Math.min(100, (insetX / procW) * 100)),
            y: Math.max(0, Math.min(100, (insetY / procH) * 100)),
          });
        }
      } else {
        // Fallback Raycasting from tap location
        centerX = startX;
        centerY = startY;

        const numAngles = 48;
        const maxRayDist = Math.min(procW, procH) * 0.35;
        let minX = procW, maxX = 0, minY = procH, maxY = 0;

        for (let i = 0; i < numAngles; i++) {
          const angle = (i / numAngles) * 2 * Math.PI;
          const dirX = Math.cos(angle);
          const dirY = Math.sin(angle);

          let hitX = startX;
          let hitY = startY;

          for (let step = 1; step <= maxRayDist; step += 1.5) {
            const testX = Math.round(startX + dirX * step);
            const testY = Math.round(startY + dirY * step);

            if (testX < 0 || testX >= procW || testY < 0 || testY >= procH) break;

            const idx = (testY * procW + testX) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const br = getBrightness(r, g, b);
            const dist = Math.abs(r - avgR) + Math.abs(g - avgG) + Math.abs(b - avgB);

            let isWall = false;
            if (!isDark) {
              if (br < 120 || dist > Math.max(45, baseTolerance)) isWall = true;
            } else {
              if (br > 140 || dist > Math.max(45, baseTolerance)) isWall = true;
            }

            if (isWall) {
              hitX = testX;
              hitY = testY;
              break;
            } else {
              hitX = testX;
              hitY = testY;
            }
          }

          if (hitX < minX) minX = hitX;
          if (hitX > maxX) maxX = hitX;
          if (hitY < minY) minY = hitY;
          if (hitY > maxY) maxY = hitY;

          const rMax = Math.sqrt(Math.pow(hitX - startX, 2) + Math.pow(hitY - startY, 2));
          const rInset = Math.max(0, rMax * 0.94 - 1.5);

          const insetX = startX + dirX * rInset;
          const insetY = startY + dirY * rInset;

          polygonPoints.push({
            x: Math.max(0, Math.min(100, (insetX / procW) * 100)),
            y: Math.max(0, Math.min(100, (insetY / procH) * 100)),
          });
        }

        pixelWidth = Math.max(20, maxX - minX);
        pixelHeight = Math.max(20, maxY - minY);
        centerX = minX + pixelWidth / 2;
        centerY = minY + pixelHeight / 2;
      }

      // Convert dimensions to relative percentages (0-100)
      const centerXPercent = (centerX / procW) * 100;
      const centerYPercent = (centerY / procH) * 100;
      const widthPct = Math.max(4, (pixelWidth / procW) * 100);
      const heightPct = Math.max(3, (pixelHeight / procH) * 100);

      // --- TEXT FITTING CALCULATION ---
      const paddingFactor = (settings.bubblePaddingPct || 8) / 100;
      const usableWidthPct = Math.max(5, widthPct * (1 - 2 * paddingFactor));
      const usableHeightPct = Math.max(5, heightPct * (1 - 2 * paddingFactor));

      const cleanText = textToFit.trim();
      const wordCount = cleanText.split(/\s+/).length;

      let lineWrap = 4;
      if (wordCount <= 3) lineWrap = 1;
      else if (wordCount <= 8) lineWrap = 2;
      else if (wordCount <= 15) lineWrap = 3;
      else lineWrap = 4;

      const linesForCalc = lineWrap;

      // Calculate initial font size to fit inside bubble usable height and width
      let computedFontSize = settings.maxFontSize;

      const fontFactor = 0.65;
      const estimatedWidthAtMax = (cleanText.length * settings.maxFontSize * fontFactor) / linesForCalc;

      if (estimatedWidthAtMax > usableWidthPct) {
        computedFontSize = (usableWidthPct * linesForCalc) / (cleanText.length * fontFactor);
      }

      const heightFactor = 1.3;
      const heightAtComputed = linesForCalc * computedFontSize * heightFactor;
      if (heightAtComputed > usableHeightPct) {
        computedFontSize = usableHeightPct / (linesForCalc * heightFactor);
      }

      // Clamp between min and max font size settings
      computedFontSize = Math.max(settings.minFontSize || 1.2, Math.min(settings.maxFontSize || 8.0, computedFontSize));

      resolve({
        centerX: centerXPercent,
        centerY: centerYPercent,
        widthPct,
        heightPct,
        polygonPoints,
        sampledColor,
        isDark,
        autoTextColor,
        autoFillColor,
        textPlacement: {
          fontSize: computedFontSize,
          width: usableWidthPct,
          height: usableHeightPct,
          lineWrap,
          linesForCalc,
        },
      });
    };

    img.onerror = () => resolve(null);
  });
};
