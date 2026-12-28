import JSZip from 'jszip';
import { PlacedDialogue, PenStroke, ScriptLine, ScriptFile } from '../types';
import { parseScript, parseScriptContent, convertHomoglyphs, parseChapterName } from '../utils';
import { applyWatermark, getCustomWatermarkText } from './watermarkService';
import { formatFontFamilyCSS, ensureFontLoaded } from './fontService';

const zipCache = new WeakMap<File, Promise<JSZip>>();

const patchImageCache = new Map<string, HTMLImageElement>();
const patchLoadPromises = new Map<string, Promise<HTMLImageElement | null>>();

export const getCachedPatchImage = (dataUrl: string): HTMLImageElement | undefined => {
  return patchImageCache.get(dataUrl);
};

export const preloadPatchImage = (dataUrl: string): Promise<HTMLImageElement | null> => {
  const existing = patchImageCache.get(dataUrl);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return Promise.resolve(existing);
  }
  const inFlight = patchLoadPromises.get(dataUrl);
  if (inFlight) return inFlight;

  const promise = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      patchImageCache.set(dataUrl, img);
      patchLoadPromises.delete(dataUrl);
      resolve(img);
    };
    img.onerror = () => {
      patchLoadPromises.delete(dataUrl);
      resolve(null);
    };
    img.src = dataUrl;
  });
  patchLoadPromises.set(dataUrl, promise);
  return promise;
};

export const preloadDrawingPatches = async (drawings: Record<string, PenStroke[]>): Promise<void> => {
  const urls = new Set<string>();
  for (const strokes of Object.values(drawings)) {
    if (!Array.isArray(strokes)) continue;
    for (const stroke of strokes) {
      if (stroke?.isImagePatch && stroke.patchDataUrl) {
        urls.add(stroke.patchDataUrl);
      }
    }
  }
  if (urls.size === 0) return;
  await Promise.all(Array.from(urls).map((url) => preloadPatchImage(url)));
};

export const getZipInstance = (file: File): Promise<JSZip> => {
  let promise = zipCache.get(file);
  if (!promise) {
    promise = JSZip.loadAsync(file);
    zipCache.set(file, promise);
  }
  return promise;
};

export const getZipFileNames = async (file: File): Promise<string[]> => {
  try {
    const zip = await getZipInstance(file);
    const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tiff'];
    
    const files = Object.keys(zip.files).filter(filename => {
      if (zip.files[filename].dir) return false;
      if (filename.includes('__MACOSX')) return false;
      const parts = filename.split('/');
      const basename = parts[parts.length - 1];
      if (basename.startsWith('.')) return false;
      const lowerName = filename.toLowerCase();
      return validExtensions.some(ext => lowerName.endsWith(ext));
    });
    return files;
  } catch (error) {
    console.error("Error reading zip:", error);
    return [];
  }
};

export const getImageBlob = async (zipFile: File, imageName: string): Promise<string | null> => {
  try {
    const zip = await getZipInstance(zipFile);
    let file = zip.file(imageName);
    if (!file) {
      const lowerTarget = imageName.toLowerCase();
      const matchingKey = Object.keys(zip.files).find(
        k => k.toLowerCase() === lowerTarget || k.toLowerCase().endsWith('/' + lowerTarget)
      );
      if (matchingKey) {
        file = zip.file(matchingKey);
      }
    }
    if (!file) return null;
    const blob = await file.async('blob');
    return URL.createObjectURL(blob);
  } catch (error) {
    console.error("Error extracting image blob for:", imageName, error);
    return null;
  }
};

export const getZipImageBase64 = async (
  zipFile: File,
  imageName: string
): Promise<{ base64: string; mimeType: string } | null> => {
  try {
    const zip = await getZipInstance(zipFile);
    let file = zip.file(imageName);
    if (!file) {
      const lowerTarget = imageName.toLowerCase();
      const matchingKey = Object.keys(zip.files).find(
        k => k.toLowerCase() === lowerTarget || k.toLowerCase().endsWith('/' + lowerTarget)
      );
      if (matchingKey) {
        file = zip.file(matchingKey);
      }
    }
    if (!file) return null;

    const base64 = await file.async('base64');
    let mimeType = 'image/jpeg';
    const lower = imageName.toLowerCase();
    if (lower.endsWith('.png')) mimeType = 'image/png';
    else if (lower.endsWith('.webp')) mimeType = 'image/webp';
    else if (lower.endsWith('.gif')) mimeType = 'image/gif';
    else if (lower.endsWith('.avif')) mimeType = 'image/avif';
    else if (lower.endsWith('.bmp')) mimeType = 'image/bmp';

    return { base64, mimeType };
  } catch (error) {
    console.error("Error extracting image base64 for:", imageName, error);
    return null;
  }
};

const wrapTextAndMeasure = (ctx: CanvasRenderingContext2D, text: string, maxWidth: number) => {
  // Support manual line breaks from textarea
  const paragraphs = text.split('\n');
  let allLines: string[] = [];
  let maxLineWidth = 0;

  paragraphs.forEach(paragraph => {
      const rawWords = paragraph.split(' ');
      let atomicWords: string[] = [];

      rawWords.forEach(w => {
        if (w.includes('-') && w.length > 1) {
            const parts = w.split('-'); 
            parts.forEach((p, idx) => {
                if (idx < parts.length - 1) atomicWords.push(p + '-');
                else if (p.length > 0) atomicWords.push(p);
            });
        } else {
            atomicWords.push(w);
        }
      });

      let currentLine = atomicWords[0] || "";
      let currentLineWidth = ctx.measureText(currentLine).width;
      if (currentLineWidth > maxLineWidth) maxLineWidth = currentLineWidth;

      for (let i = 1; i < atomicWords.length; i++) {
        const word = atomicWords[i];
        const prev = currentLine;
        const separator = prev.endsWith('-') ? '' : ' ';
        const testLine = prev + separator + word;
        const testWidth = ctx.measureText(testLine).width;
        
        if (testWidth <= maxWidth) {
          currentLine = testLine;
          if (testWidth > maxLineWidth) maxLineWidth = testWidth;
        } else {
          allLines.push(currentLine);
          currentLine = word;
          const wordWidth = ctx.measureText(word).width;
          if (wordWidth > maxLineWidth) maxLineWidth = wordWidth;
        }
      }
      if(currentLine) allLines.push(currentLine);
  });
  
  return { lines: allLines, actualWidth: maxLineWidth };
};

const roundRect = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, stroke: boolean) => {
  if (w < 2 * r) r = w / 2;
  if (h < 2 * r) r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fill();
  if (stroke) ctx.stroke();
};

const drawEllipse = (ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, stroke: boolean) => {
  ctx.beginPath();
  const centerX = x + w / 2;
  const centerY = y + h / 2;
  const radiusX = w / 2;
  const radiusY = h / 2;
  ctx.ellipse(centerX, centerY, radiusX, radiusY, 0, 0, 2 * Math.PI);
  ctx.fill();
  if (stroke) ctx.stroke();
}

const drawCustomSvgShape = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  shape: string,
  stroke: boolean
) => {
  let d = "";
  if (shape === 'cloud') {
    d = "M 25 15 A 12 12 0 0 1 45 12 A 15 15 0 0 1 70 12 A 12 12 0 0 1 85 20 A 12 12 0 0 1 92 40 A 12 12 0 0 1 90 65 A 12 12 0 0 1 75 85 A 18 18 0 0 1 45 88 A 15 15 0 0 1 20 82 A 12 12 0 0 1 8 60 A 12 12 0 0 1 10 35 A 12 12 0 0 1 25 15 Z";
  } else if (shape === 'spiky') {
    d = "M 50 2 L 53 20 L 68 10 L 65 28 L 85 20 L 76 38 L 98 35 L 83 48 L 98 62 L 80 62 L 90 80 L 72 72 L 77 92 L 60 80 L 58 98 L 48 80 L 38 95 L 38 78 L 20 88 L 26 70 L 2 72 L 18 58 L 2 45 L 20 42 L 8 25 L 28 30 L 22 10 L 38 22 L 42 2 L 50 15 Z";
  } else if (shape === 'burst') {
    d = "M 50 10 L 53 30 L 75 12 L 68 36 L 92 25 L 78 45 L 98 48 L 80 54 L 95 68 L 74 65 L 85 85 L 67 74 L 72 95 L 56 80 L 50 98 L 44 80 L 28 95 L 33 74 L 15 85 L 26 65 L 5 68 L 20 54 L 2 48 L 22 45 L 8 25 L 32 36 L 25 12 L 47 30 Z";
  } else if (shape === 'speech-left') {
    d = "M 50 10 C 75 10, 92 25, 92 45 C 92 65, 75 80, 50 80 C 42 80, 35 78, 28 75 L 12 88 L 18 70 C 10 65, 8 55, 8 45 C 8 25, 25 10, 50 10 Z";
  } else if (shape === 'speech-right') {
    d = "M 50 10 C 75 10, 92 25, 92 45 C 92 55, 90 65, 82 70 L 88 88 L 72 75 C 65 78, 58 80, 50 80 C 25 80, 8 65, 8 45 C 8 25, 25 10, 50 10 Z";
  } else if (shape === 'electric') {
    d = "M 10 10 L 20 12 L 30 8 L 40 12 L 50 8 L 60 12 L 70 8 L 80 12 L 90 10 L 88 20 L 92 35 L 88 50 L 92 65 L 88 80 L 90 90 L 80 88 L 70 92 L 60 88 L 50 92 L 40 88 L 30 92 L 20 88 L 10 90 L 12 80 L 8 65 L 12 50 L 8 35 L 12 20 Z";
  }

  if (!d) return;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / 100, h / 100);
  const p = new Path2D(d);
  ctx.fill(p);
  if (stroke) {
    ctx.stroke(p);
  }
  ctx.restore();
}

const getActualStrokeColor = (c: string) => {
    if (c === 'black') return '#000000';
    if (c === 'white' || c === 'transparent') return '#FFFFFF';
    return c;
};

const drawSmoothClosedPath = (ctx: CanvasRenderingContext2D, sPts: { x: number, y: number }[], canvasWidth: number, canvasHeight: number) => {
    const sLen = sPts.length;
    if (sLen < 2) return;
    ctx.beginPath();
    ctx.moveTo((sPts[0].x / 100) * canvasWidth, (sPts[0].y / 100) * canvasHeight);
    for (let i = 1; i < sLen - 1; i++) {
        const p1 = sPts[i];
        const p2 = sPts[i + 1];
        const p1x = (p1.x / 100) * canvasWidth;
        const p1y = (p1.y / 100) * canvasHeight;
        const p2x = (p2.x / 100) * canvasWidth;
        const p2y = (p2.y / 100) * canvasHeight;
        ctx.quadraticCurveTo(p1x, p1y, (p1x + p2x) * 0.5, (p1y + p2y) * 0.5);
    }
    const last = sPts[sLen - 1];
    ctx.lineTo((last.x / 100) * canvasWidth, (last.y / 100) * canvasHeight);
    ctx.closePath();
};

// Function to render strokes onto canvas
export const renderDrawings = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  drawings: PenStroke[]
) => {
    if (!drawings || drawings.length === 0) return;

    drawings.forEach(stroke => {
        if (stroke.isImagePatch && stroke.patchDataUrl && stroke.rect) {
            const cachedImg = patchImageCache.get(stroke.patchDataUrl);
            if (cachedImg && cachedImg.complete && cachedImg.naturalWidth > 0) {
                const r = stroke.rect;
                ctx.globalCompositeOperation = 'source-over';
                ctx.drawImage(
                    cachedImg,
                    (r.x / 100) * canvasWidth,
                    (r.y / 100) * canvasHeight,
                    (r.w / 100) * canvasWidth,
                    (r.h / 100) * canvasHeight
                );
            }
            return;
        }
        if (stroke.isRect && stroke.rect) {
            const r = stroke.rect;
            ctx.globalCompositeOperation = stroke.isEraser ? 'destination-out' : 'source-over';
            ctx.fillStyle = getActualStrokeColor(stroke.color);
            ctx.fillRect(
                (r.x / 100) * canvasWidth,
                (r.y / 100) * canvasHeight,
                (r.w / 100) * canvasWidth,
                (r.h / 100) * canvasHeight
            );
            ctx.globalCompositeOperation = 'source-over';
            return;
        }
        if (stroke.points.length < 2) return;

        if (stroke.isLasso) {
            ctx.globalCompositeOperation = stroke.isEraser ? 'destination-out' : 'source-over';
            ctx.fillStyle = getActualStrokeColor(stroke.color);
            drawSmoothClosedPath(ctx, stroke.points, canvasWidth, canvasHeight);
            ctx.fill();
            ctx.globalCompositeOperation = 'source-over';
            return;
        }

        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        
        // Convert relative size to pixel size
        ctx.lineWidth = (stroke.size / 1000) * canvasWidth;

        if (stroke.isEraser) {
            ctx.globalCompositeOperation = 'destination-out';
        } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = getActualStrokeColor(stroke.color);
        }

        const first = stroke.points[0];
        ctx.moveTo((first.x / 100) * canvasWidth, (first.y / 100) * canvasHeight);

        for (let i = 1; i < stroke.points.length; i++) {
            const p = stroke.points[i];
            ctx.lineTo((p.x / 100) * canvasWidth, (p.y / 100) * canvasHeight);
        }
        
        ctx.stroke();
    });
    
    // Reset Composite
    ctx.globalCompositeOperation = 'source-over';
};

const sampleCanvasColor = (
  ctx: CanvasRenderingContext2D,
  xPercent: number,
  yPercent: number,
  canvasWidth: number,
  canvasHeight: number
) => {
  try {
    const px = Math.min(canvasWidth - 1, Math.max(0, Math.round((xPercent / 100) * canvasWidth)));
    const py = Math.min(canvasHeight - 1, Math.max(0, Math.round((yPercent / 100) * canvasHeight)));
    
    // Sample a 10x10 area around the center to get an average (similar to editor)
    const sampleSize = 10;
    const startX = Math.max(0, px - Math.floor(sampleSize / 2));
    const startY = Math.max(0, py - Math.floor(sampleSize / 2));
    const actualW = Math.min(canvasWidth - startX, sampleSize);
    const actualH = Math.min(canvasHeight - startY, sampleSize);
    
    if (actualW > 0 && actualH > 0) {
      const data = ctx.getImageData(startX, startY, actualW, actualH).data;
      let r = 0, g = 0, b = 0, count = 0;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i+1];
        b += data[i+2];
        count++;
      }
      if (count > 0) {
        r = Math.round(r / count);
        g = Math.round(g / count);
        b = Math.round(b / count);
        const brightness = (r * 299 + g * 587 + b * 114) / 1000;
        return {
          bg: `rgb(${r},${g},${b})`,
          isDark: brightness < 128
        };
      }
    }
  } catch (e) {
    console.warn("Failed to sample background color from canvas", e);
  }
  return { bg: '#FFFFFF', isDark: false };
};

export const renderTextOnCanvas = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  text: PlacedDialogue,
  offsetY: number = 0
) => {
    const scale = text.scale || 1.0;
    const baseFontSize = (text.fontSize / 100) * canvasWidth;

    const fontStyle = text.fontStyle === 'italic' ? 'italic' : 'normal';
    const fontWeight = text.fontWeight || 'normal';
    // Ensure exact same font stack as CSS
    const fontFamily = formatFontFamilyCSS(text.fontFamily);
    
    // Set the unscaled font size for wrapping and text rendering (it will be scaled visually via context scale!)
    ctx.font = `${fontStyle} ${fontWeight} ${Math.max(1, baseFontSize)}px ${fontFamily}`;
    
    // Switch to 'top' baseline to better match HTML div block flow
    ctx.textBaseline = 'top'; 
    
    const basePadding = canvasWidth * 0.005;
    const paddingUnit = canvasWidth * 0.001;

    // Unscaled padding
    const rawExtraPadX = (text.paddingX || 0) * paddingUnit;
    const rawExtraPadY = (text.paddingY || 0) * paddingUnit;

    const totalPadX = basePadding + rawExtraPadX;
    const totalPadY = basePadding + rawExtraPadY;
    
    // Unscaled width for wrapping
    const textWidthVal = text.width !== undefined ? text.width : 25;
    const unscaledContainerWidth = (textWidthVal / 100) * canvasWidth;
    const wrapLimit = Math.max(unscaledContainerWidth, baseFontSize) + 1; 
    
    const { lines } = wrapTextAndMeasure(ctx, text.text, wrapLimit);
    
    const unscaledRectW = unscaledContainerWidth + (totalPadX * 2); 
    
    // Line Height logic: match CSS exactly (unscaled!)
    const lhMap = text.lineHeight || 0;
    const lineHeight = baseFontSize * (1.2 + (lhMap * 0.1)); 

    // To prevent custom fonts with tall descenders or unique ascender offsets from overflowing
    // and to match browser's auto height centering, we add a safe vertical buffer.
    const safetyBuffer = baseFontSize * 0.15;
    const totalTextHeight = lines.length * lineHeight + safetyBuffer;
    const unscaledRectH = totalTextHeight + (totalPadY * 2);
    
    const x = (text.x / 100) * canvasWidth;
    const y = ((text.y / 100) * canvasHeight) + offsetY; 
    
    // START ROTATION & SCALING CONTEXT
    ctx.save();
    
    // Move to center of where the text box should be
    ctx.translate(x, y);
    
    // Apply Rotation
    if (text.rotation) {
        ctx.rotate((text.rotation * Math.PI) / 180);
    }
    
    // Apply Scale (like CSS transform: scale(scale))
    if (scale !== 1.0) {
        ctx.scale(scale, scale);
    }
    
    // Draw relative to new center (0,0 is now the center of the text box)
    // Coords for top-left of the box relative to center (unscaled!)
    const rectX = -(unscaledRectW / 2);
    const rectY = -(unscaledRectH / 2);

    // Determine background color and its brightness
    const isAuto = text.backgroundColor === 'auto';
    let bgColor = '#FFFFFF';
    let isDarkBg = false;

    if (isAuto) {
        const sampled = sampleCanvasColor(ctx, text.x, text.y, canvasWidth, canvasHeight);
        bgColor = sampled.bg;
        isDarkBg = sampled.isDark;
    } else {
        const bg = text.backgroundColor || 'white';
        if (bg === 'white') {
            bgColor = '#FFFFFF';
            isDarkBg = false;
        } else if (bg === 'black') {
            bgColor = '#000000';
            isDarkBg = true;
        } else if (bg === 'transparent') {
            bgColor = 'transparent';
            isDarkBg = false;
        } else {
            bgColor = bg;
            if (bg.startsWith('#')) {
                const hex = bg.replace('#', '');
                const r = parseInt(hex.substring(0, 2), 16) || 0;
                const g = parseInt(hex.substring(2, 4), 16) || 0;
                const b = parseInt(hex.substring(4, 6), 16) || 0;
                const brightness = (r * 299 + g * 587 + b * 114) / 1000;
                isDarkBg = brightness < 128;
            } else if (bg.startsWith('rgb')) {
                const matches = bg.match(/\d+/g);
                if (matches && matches.length >= 3) {
                    const r = parseInt(matches[0]);
                    const g = parseInt(matches[1]);
                    const b = parseInt(matches[2]);
                    const brightness = (r * 299 + g * 587 + b * 114) / 1000;
                    isDarkBg = brightness < 128;
                }
            }
        }
    }

    // Determine text color and border stroke color
    let strokeColor = isDarkBg ? '#FFFFFF' : '#000000';
    let textColor = isDarkBg ? '#FFFFFF' : '#000000';

    if (text.textColor && text.textColor !== 'auto') {
        if (text.textColor === 'black') {
            textColor = '#000000';
            strokeColor = '#FFFFFF';
        } else if (text.textColor === 'white') {
            textColor = '#FFFFFF';
            strokeColor = '#000000';
        } else if (text.textColor === 'red') {
            textColor = '#FF0000';
            strokeColor = '#FFFFFF';
        } else {
            textColor = text.textColor;
            strokeColor = textColor === '#FFFFFF' ? '#000000' : '#FFFFFF';
        }
    }

    ctx.fillStyle = bgColor;
    
    const strokeWidthInput = text.strokeWidth || 0;
    const shouldStroke = strokeWidthInput > 0;
    
    if (shouldStroke) {
        // Line width is unscaled since context scale handles the scaling!
        ctx.lineWidth = canvasWidth * 0.0015 * strokeWidthInput;
        ctx.strokeStyle = strokeColor;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.miterLimit = 2;
    }

    const customShapes = ['cloud', 'spiky', 'burst', 'speech-left', 'speech-right', 'electric'];

    const isTransparentBox =
        bgColor === 'transparent' ||
        bgColor === 'rgba(0,0,0,0)' ||
        text.backgroundColor === 'transparent';

    if (unscaledRectW > 0 && unscaledRectH > 0) {
        if (!isTransparentBox) {
            if (text.shape && customShapes.includes(text.shape)) {
                drawCustomSvgShape(ctx, rectX, rectY, unscaledRectW, unscaledRectH, text.shape, shouldStroke);
            } else if (text.shape === 'ellipse') {
                drawEllipse(ctx, rectX, rectY, unscaledRectW, unscaledRectH, shouldStroke);
            } else if (text.shape === 'rounded') {
                const radius = canvasWidth * 0.02; // unscaled!
                roundRect(ctx, rectX, rectY, unscaledRectW, unscaledRectH, radius, shouldStroke);
            } else {
                const radius = canvasWidth * 0.005; // unscaled!
                roundRect(ctx, rectX, rectY, unscaledRectW, unscaledRectH, radius, shouldStroke);
            }
        } else if (shouldStroke) {
             // If transparent but has stroke, we still draw the shape stroke
             if (text.shape && customShapes.includes(text.shape)) {
                drawCustomSvgShape(ctx, rectX, rectY, unscaledRectW, unscaledRectH, text.shape, shouldStroke);
            } else if (text.shape === 'ellipse') {
                drawEllipse(ctx, rectX, rectY, unscaledRectW, unscaledRectH, shouldStroke);
            } else if (text.shape === 'rounded') {
                const radius = canvasWidth * 0.02; // unscaled!
                roundRect(ctx, rectX, rectY, unscaledRectW, unscaledRectH, radius, shouldStroke);
            } else {
                const radius = canvasWidth * 0.005; // unscaled!
                roundRect(ctx, rectX, rectY, unscaledRectW, unscaledRectH, radius, shouldStroke);
            }
        }
    }

    ctx.fillStyle = textColor;
    
    const textAlign = text.textAlign || 'center';
    ctx.textAlign = textAlign;
    
    let textDrawX = 0; // Relative to center
    if (textAlign === 'left') {
        textDrawX = rectX + totalPadX;
    } else if (textAlign === 'right') {
        textDrawX = (unscaledRectW / 2) - totalPadX;
    }

    // Adjust starting Y for text to be inside padding
    // We compute the physical vertical span of the text line em-boxes:
    const totalTextSpan = (lines.length - 1) * lineHeight + baseFontSize;
    
    // Distribute any extra space (lineHeight padding / safetyBuffer) symmetrically at top and bottom
    const offsetToCenter = (totalTextHeight - totalTextSpan) / 2;
    const textStartY = rectY + totalPadY + offsetToCenter;

    const isTransparentText = isTransparentBox;
    lines.forEach((line, i) => {
        // Add vertical centering adjustment for 'middle' logic or just stack them for 'top' logic
        // Using Top baseline makes manual line stacking easier
        const lineY = textStartY + (i * lineHeight);
        if (isTransparentText && shouldStroke) {
            ctx.save();
            ctx.lineJoin = 'round';
            ctx.lineCap = 'round';
            ctx.miterLimit = 2;
            ctx.lineWidth = canvasWidth * 0.0015 * strokeWidthInput * 2;
            ctx.strokeStyle = strokeColor;
            ctx.strokeText(line, textDrawX, lineY);
            ctx.restore();
        }
        ctx.fillText(line, textDrawX, lineY);
    });
    
    // RESTORE CONTEXT (Undo rotation/translation/scaling)
    ctx.restore();
};

export const getSeamBleedingDrawings = (
  strokes: PenStroke[] | undefined,
  edge: 'top' | 'bottom'
): PenStroke[] => {
  if (!Array.isArray(strokes) || strokes.length === 0) return [];
  return strokes.filter((s) => {
    if (!s || s.isEraser) return false;
    if ((s.isImagePatch || s.isRect) && s.rect) {
      return edge === 'bottom' ? s.rect.y + s.rect.h >= 94 : s.rect.y <= 6;
    }
    if (Array.isArray(s.points) && s.points.length > 0) {
      return edge === 'bottom'
        ? s.points.some((p) => p.y >= 94)
        : s.points.some((p) => p.y <= 6);
    }
    return false;
  });
};

export const generateEditedZip = async (
  originalFile: File, 
  placedTexts: Record<string, PlacedDialogue[]>,
  drawings: Record<string, PenStroke[]>,
  onProgress: (percent: number) => void
): Promise<Blob | null> => {
  try {
    const originalZip = await JSZip.loadAsync(originalFile);
    const newZip = new JSZip();
    const files = Object.keys(originalZip.files).filter(name => !originalZip.files[name].dir && !name.startsWith('.') && !name.includes('__MACOSX'));
    const sortedFiles = files.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    // Ensure all fonts used in dialogues are loaded (from IndexedDB offline cache or online) before drawing on canvas
    const usedExportFonts = new Set<string>();
    for (const pageDialogues of Object.values(placedTexts)) {
      if (!Array.isArray(pageDialogues)) continue;
      for (const item of pageDialogues) {
        if (item?.fontFamily && item.fontFamily.trim()) {
          usedExportFonts.add(item.fontFamily.trim());
        }
      }
    }
    if (usedExportFonts.size > 0) {
      await Promise.all(
        Array.from(usedExportFonts).map((font) => ensureFontLoaded(font, { cacheOffline: true }))
      );
    }
    await preloadDrawingPatches(drawings);
    
    let processedCount = 0;
    const totalFiles = sortedFiles.length;

    for (let i = 0; i < totalFiles; i++) {
      const filename = sortedFiles[i];
      const prevFilename = i > 0 ? sortedFiles[i - 1] : null;
      const nextFilename = i < totalFiles - 1 ? sortedFiles[i + 1] : null;

      const fileEntry = originalZip.files[filename];
      const currentTexts = placedTexts[filename] || [];
      const currentDrawings = drawings[filename] || [];
      const prevTexts = prevFilename ? (placedTexts[prevFilename] || []) : [];
      const nextTexts = nextFilename ? (placedTexts[nextFilename] || []) : [];

      const prevDrawings = prevFilename ? (drawings[prevFilename] || []) : [];
      const nextDrawings = nextFilename ? (drawings[nextFilename] || []) : [];
      const seamPrevDrawings = getSeamBleedingDrawings(prevDrawings, 'bottom');
      const seamNextDrawings = getSeamBleedingDrawings(nextDrawings, 'top');
      const potentialBleedFromPrev = prevTexts.some(t => t.y > 50);
      const potentialBleedFromNext = nextTexts.some(t => t.y < 50);

      const needsRendering =
        currentTexts.length > 0 ||
        currentDrawings.length > 0 ||
        seamPrevDrawings.length > 0 ||
        seamNextDrawings.length > 0 ||
        potentialBleedFromPrev ||
        potentialBleedFromNext;

      try {
        const blob = await fileEntry.async('blob');
        const bitmap = await createImageBitmap(blob);
        
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d');

        if (!ctx) throw new Error("Could not create canvas context");

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0);

        if (needsRendering) {
          // 1. Draw Brush Strokes / Manual Drawings (Bottom Layer)
          if (currentDrawings.length > 0) {
              renderDrawings(ctx, canvas.width, canvas.height, currentDrawings);
          }

          // 2. Draw Bleeding Texts from previous/next page using exact neighbor-height offset
          // so split-seam dialogues sit at the EXACT same position in export as in edit!
          if (potentialBleedFromPrev) {
              prevTexts.forEach(text => {
                  if (text.y > 50) {
                      renderTextOnCanvas(ctx, canvas.width, canvas.height, text, -canvas.height);
                  }
              });
          }

          // 3. Draw Current Texts
          currentTexts.forEach(text => {
              renderTextOnCanvas(ctx, canvas.width, canvas.height, text, 0);
          });

          if (potentialBleedFromNext) {
              nextTexts.forEach(text => {
                  if (text.y < 50) {
                      renderTextOnCanvas(ctx, canvas.width, canvas.height, text, canvas.height);
                  }
              });
          }

          // 4. Draw ALL bleeding clean patches / lasso / rect / brush strokes from neighbor page seams
          if (seamPrevDrawings.length > 0) {
              ctx.save();
              ctx.translate(0, -canvas.height);
              renderDrawings(ctx, canvas.width, canvas.height, seamPrevDrawings);
              ctx.restore();
          }
          if (seamNextDrawings.length > 0) {
              ctx.save();
              ctx.translate(0, canvas.height);
              renderDrawings(ctx, canvas.width, canvas.height, seamNextDrawings);
              ctx.restore();
          }
        }

        // 4. Apply Watermark on every page (uses custom user watermark or default)
        applyWatermark(ctx, canvas.width, canvas.height, 'text', null, getCustomWatermarkText(), 0.15, -45);

        const newBlob = await new Promise<Blob | null>(resolve => 
            canvas.toBlob(resolve, 'image/jpeg', 0.95)
        );
        
        if (newBlob) newZip.file(filename, newBlob);
        else throw new Error("Canvas toBlob failed");

      } catch (renderErr) {
        console.warn(`Error rendering ${filename}, falling back to original:`, renderErr);
        const content = await fileEntry.async('arraybuffer');
        newZip.file(filename, content);
      }

      processedCount++;
      if (processedCount % 5 === 0 || processedCount === totalFiles) {
          onProgress(Math.round((processedCount / totalFiles) * 100));
          await new Promise(r => setTimeout(r, 0)); 
      }
    }

    const finalZipBlob = await newZip.generateAsync({ type: 'blob' });
    return finalZipBlob;

  } catch (error) {
    console.error("Failed to generate zip", error);
    return null;
  }
};

export const extractScriptsFromZip = async (zipFile: File): Promise<ScriptFile[]> => {
  try {
    const zip = await JSZip.loadAsync(zipFile);
    const scripts: ScriptFile[] = [];

    for (const filename of Object.keys(zip.files)) {
      const lower = filename.toLowerCase();
      if ((lower.endsWith('.txt') || lower.endsWith('.json') || lower.endsWith('.ass') || lower.endsWith('.srt')) && !filename.startsWith('__MACOSX') && !filename.startsWith('.')) {
        const text = await zip.files[filename].async('text');
        const { scriptLines, placedTextsMap } = parseScriptContent(text);
        if (scriptLines.length > 0 || Object.keys(placedTextsMap).length > 0) {
          scripts.push({ name: filename, content: scriptLines, rawText: text });
        }
      }
    }
    return scripts;
  } catch (error) {
    console.warn("Failed to extract scripts from zip", error);
    return [];
  }
};

export const extractMainZip = async (mainZipFile: File): Promise<{
  chapterZips: { file: File; name: string }[];
  dialogueFiles: { content: ScriptLine[] | any; name: string; type: 'json' | 'txt' }[];
}> => {
  try {
    const zip = await JSZip.loadAsync(mainZipFile);
    const chapterZips: { file: File; name: string }[] = [];
    const dialogueFiles: { content: ScriptLine[] | any; name: string; type: 'json' | 'txt' }[] = [];

    for (const filename of Object.keys(zip.files)) {
      const fileEntry = zip.files[filename];
      if (fileEntry.dir || filename.includes('__MACOSX') || filename.startsWith('.')) continue;

      const parts = filename.split('/');
      const basename = parts[parts.length - 1];

      if (filename.toLowerCase().endsWith('.zip')) {
        const blob = await fileEntry.async('blob');
        const file = new File([blob], basename, { type: 'application/zip' });
        chapterZips.push({ file, name: basename });
      } else if (filename.toLowerCase().endsWith('.json')) {
        const text = await fileEntry.async('text');
        try {
          const cleanText = convertHomoglyphs(text);
          const content = JSON.parse(cleanText);
          // Use full filename to avoid collisions if multiple JSONs have same basename in different folders
          dialogueFiles.push({ content, name: filename, type: 'json' });
        } catch (e) {
          console.warn(`Failed to parse JSON for ${filename}`, e);
        }
      } else if (
        filename.toLowerCase().endsWith('.txt') ||
        filename.toLowerCase().endsWith('.ass') ||
        filename.toLowerCase().endsWith('.srt')
      ) {
        const text = await fileEntry.async('text');
        const { scriptLines } = parseScriptContent(text);
        // Use full filename to avoid collisions if multiple scripts have same basename in different folders
        dialogueFiles.push({ content: scriptLines, name: filename, type: 'txt' });
      }
    }

    if (chapterZips.length === 0) {
      const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tiff'];
      const nonSystemFiles = Object.keys(zip.files).filter(filename => {
        const fileEntry = zip.files[filename];
        if (fileEntry.dir) return false;
        if (filename.includes('__MACOSX')) return false;
        const parts = filename.split('/');
        return !parts.some(part => part.startsWith('.'));
      });

      let commonPrefix = '';
      const segmentsList = nonSystemFiles.map(f => f.split('/'));
      if (segmentsList.length > 0) {
        let commonSegments: string[] = [];
        let firstFileSegments = segmentsList[0];
        for (let i = 0; i < firstFileSegments.length - 1; i++) {
          const seg = firstFileSegments[i];
          const allMatch = segmentsList.every(segs => segs[i] === seg);
          if (allMatch) {
            commonSegments.push(seg);
          } else {
            break;
          }
        }
        if (commonSegments.length > 0) {
          commonPrefix = commonSegments.join('/') + '/';
        }
      }

      const groups: Record<string, string[]> = {};
      nonSystemFiles.forEach(filename => {
        const stripped = commonPrefix ? filename.slice(commonPrefix.length) : filename;
        const parts = stripped.split('/');
        if (parts.length > 1) {
          const folderName = parts[0];
          if (!groups[folderName]) {
            groups[folderName] = [];
          }
          groups[folderName].push(filename);
        }
      });

      const folderNamesWithImages = Object.keys(groups).filter(folderName => {
        const filenames = groups[folderName];
        return filenames.some(filename => {
          const lowerName = filename.toLowerCase();
          return validExtensions.some(ext => lowerName.endsWith(ext));
        });
      });

      if (folderNamesWithImages.length > 0) {
        for (const folderName of folderNamesWithImages) {
          const filenames = groups[folderName];
          const subZip = new JSZip();
          
          for (const filename of filenames) {
            const fileEntry = zip.file(filename);
            if (fileEntry) {
              const content = await fileEntry.async('arraybuffer');
              const stripped = commonPrefix ? filename.slice(commonPrefix.length) : filename;
              const relativePath = stripped.slice(folderName.length + 1);
              subZip.file(relativePath, content);
            }
          }
          
          const blob = await subZip.generateAsync({ type: 'blob' });
          const file = new File([blob], `${folderName}.zip`, { type: 'application/zip' });
          chapterZips.push({ file, name: `${folderName}.zip` });
        }
      }
    }

    // Sort chapters in natural numerical order (1, 2, 3...)
    chapterZips.sort((a, b) => {
      const numA = parseChapterName(a.name).number;
      const numB = parseChapterName(b.name).number;
      if (numA !== numB) return numA - numB;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    return { chapterZips, dialogueFiles };
  } catch (error) {
    console.error("Failed to extract main zip", error);
    throw error;
  }
};