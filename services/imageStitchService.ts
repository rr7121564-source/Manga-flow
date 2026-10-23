import JSZip from 'jszip';
import { PlacedDialogue, PenStroke, BubbleSelection, HistoryState } from '../types';

// ==========================================
// TYPES & CONSTANTS
// ==========================================
export interface InputImage {
  name: string;
  blob: Blob;
  width: number;
  height: number;
}

export interface MergedPageResult {
  blob: Blob;
  name: string;
}

// Mobile/Browser GPU memory safety limit
export const MAX_CANVAS_HEIGHT = 16384;

// ==========================================
// HELPER: Load Image Element from Blob
// ==========================================
const loadImage = (blob: Blob): Promise<HTMLImageElement | null> => {
  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);
    img.onload = () => resolve(img);
    img.onerror = () => {
      console.error("Failed to decode image");
      resolve(null);
      URL.revokeObjectURL(objectUrl);
    };
    img.src = objectUrl;
  });
};

// ==========================================
// MAIN FUNCTION: Process & Merge Webtoon Images
// ==========================================
/**
 * Raw input images ko target page count ke according continuous strips me merge/slice karta hai.
 * 
 * @param rawImages - Input images array with width, height and blob
 * @param targetPageCount - User ko kitne final pages chahiye (e.g. 5, 10, 15)
 * @param onProgress - Optional callback progress report karne ke liye (0-100)
 * @returns Array of merged image blobs with filenames
 */
export async function mergeWebtoonImages(
  rawImages: InputImage[],
  targetPageCount: number,
  onProgress?: (percent: number) => void
): Promise<MergedPageResult[]> {
  if (!rawImages || rawImages.length === 0) return [];
  if (targetPageCount <= 0) {
    return rawImages.map(img => ({ blob: img.blob, name: img.name }));
  }

  // -------------------------------------------------------------
  // STEP 1: Normalize Width (Average standard width nikalna)
  // -------------------------------------------------------------
  const totalWidth = rawImages.reduce((sum, img) => sum + img.width, 0);
  const targetWidth = Math.round(totalWidth / rawImages.length);

  // -------------------------------------------------------------
  // STEP 2: Calculate Scaled Heights & Total Strip Height
  // -------------------------------------------------------------
  const scaledImages = rawImages.map(img => {
    const scale = targetWidth / img.width;
    return {
      ...img,
      scaledHeight: Math.round(img.height * scale),
      scale: scale,
    };
  });

  const totalScaledHeight = scaledImages.reduce((sum, img) => sum + img.scaledHeight, 0);

  // -------------------------------------------------------------
  // STEP 3: Calculate Ideal Page Height (GPU limit safe)
  // -------------------------------------------------------------
  let targetHeightPerPage = Math.ceil(totalScaledHeight / targetPageCount);
  if (targetHeightPerPage > MAX_CANVAS_HEIGHT) {
    targetHeightPerPage = MAX_CANVAS_HEIGHT;
  }

  const resultBlobs: MergedPageResult[] = [];
  let currentInputIndex = 0;
  let inputOffsetY = 0; // Current input image me vertical offset (pixels)
  let currentOutputIndex = 1;

  // Active cached loaded image reference
  let activeLoadedIndex = -1;
  let activeInputImage: HTMLImageElement | null = null;

  // -------------------------------------------------------------
  // STEP 4: Canvas Stitching & Slicing Loop
  // -------------------------------------------------------------
  while (currentInputIndex < scaledImages.length) {
    // Current output canvas ki remaining needed height
    let remainingTotalHeight = 0;
    for (let i = currentInputIndex; i < scaledImages.length; i++) {
      if (i === currentInputIndex) {
        remainingTotalHeight += (scaledImages[i].scaledHeight - inputOffsetY);
      } else {
        remainingTotalHeight += scaledImages[i].scaledHeight;
      }
    }

    if (remainingTotalHeight <= 0) break;

    const currentCanvasHeight = Math.min(targetHeightPerPage, Math.round(remainingTotalHeight));

    // Ensure active image loaded hai
    if (activeLoadedIndex !== currentInputIndex) {
      if (activeInputImage && activeInputImage.src) {
        URL.revokeObjectURL(activeInputImage.src);
      }
      activeInputImage = await loadImage(scaledImages[currentInputIndex].blob);
      activeLoadedIndex = currentInputIndex;
    }

    if (!activeInputImage) {
      // Agar image corrupt hai to skip karo taaki loop freeze na ho
      currentInputIndex++;
      inputOffsetY = 0;
      continue;
    }

    // Naya Canvas create karo
    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = currentCanvasHeight;
    const ctx = canvas.getContext('2d', { alpha: false }); // alpha: false memory aur render speed enhance karta hai

    if (!ctx) throw new Error("Could not initialize 2D canvas context");

    // Canvas background default white
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, currentCanvasHeight);

    let canvasOffsetY = 0; // Canvas me next draw point

    // Jab tak current canvas poora fill na ho ya images na khatam ho jayein:
    while (canvasOffsetY < currentCanvasHeight && currentInputIndex < scaledImages.length) {
      if (activeLoadedIndex !== currentInputIndex) {
        if (activeInputImage && activeInputImage.src) {
          URL.revokeObjectURL(activeInputImage.src);
        }
        activeInputImage = await loadImage(scaledImages[currentInputIndex].blob);
        activeLoadedIndex = currentInputIndex;
      }

      if (!activeInputImage) {
        currentInputIndex++;
        inputOffsetY = 0;
        continue;
      }

      const currentImg = scaledImages[currentInputIndex];
      const remainingScaledHeightInImg = currentImg.scaledHeight - inputOffsetY;
      const spaceRemainingInCanvas = currentCanvasHeight - canvasOffsetY;

      // Kitna draw karna hai (minimum of dono)
      const drawHeight = Math.min(remainingScaledHeightInImg, spaceRemainingInCanvas);

      // Coordinate mapping (Scaled Canvas -> Source Native Image Resolution)
      const sourceCropY = inputOffsetY / currentImg.scale;
      const sourceCropHeight = drawHeight / currentImg.scale;

      // Precision draw
      ctx.drawImage(
        activeInputImage,
        0, sourceCropY, currentImg.width, sourceCropHeight, // SOURCE RECTANGLE
        0, canvasOffsetY, targetWidth, drawHeight           // DESTINATION RECTANGLE
      );

      canvasOffsetY += drawHeight;
      inputOffsetY += drawHeight;

      // Agar image poori draw ho chuki hai to next input image par jao
      if (inputOffsetY >= currentImg.scaledHeight - 1) {
        currentInputIndex++;
        inputOffsetY = 0;
      }
    }

    // -----------------------------------------------------------
    // STEP 5: Blob Export & Immediate GPU Cleanup
    // -----------------------------------------------------------
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.90)
    );

    // Free GPU/RAM canvas memory immediately
    canvas.width = 0;
    canvas.height = 0;

    if (blob) {
      const fileName = `${currentOutputIndex.toString().padStart(3, '0')}.jpg`;
      resultBlobs.push({ blob, name: fileName });
    }

    currentOutputIndex++;

    if (onProgress) {
      const percent = Math.min(100, Math.round((currentInputIndex / scaledImages.length) * 100));
      onProgress(percent);
    }

    // Event-loop cycle yield taaki browser freeze na ho
    await new Promise((r) => setTimeout(r, 10));
  }

  // Cleanup final loaded image
  if (activeInputImage && activeInputImage.src) {
    URL.revokeObjectURL(activeInputImage.src);
  }

  return resultBlobs;
}

// ==========================================
// HELPER: Generate Downloadable ZIP
// ==========================================
export async function generateFinalZip(blobs: MergedPageResult[]): Promise<Blob> {
  const zip = new JSZip();
  blobs.forEach((item) => {
    zip.file(item.name, item.blob);
  });
  return await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

// ==========================================
// RESHAPE ZIP FILE TO TARGET PAGE COUNT
// ==========================================
export async function reshapeZipToPageCount(
  file: File,
  targetPageCount: number,
  onProgress?: (percent: number, msg: string) => void
): Promise<File> {
  if (targetPageCount <= 0) return file;

  const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tiff'];
  const zip = await JSZip.loadAsync(file);

  const imageFilenames = Object.keys(zip.files).filter((name) => {
    if (zip.files[name].dir || name.startsWith('.') || name.includes('__MACOSX')) return false;
    const lower = name.toLowerCase();
    return validExtensions.some((ext) => lower.endsWith(ext));
  }).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  if (imageFilenames.length === 0) return file;
  if (imageFilenames.length === targetPageCount) return file;

  onProgress?.(10, 'Loading images for page adjustment...');

  const rawImages: InputImage[] = [];
  for (let i = 0; i < imageFilenames.length; i++) {
    const filename = imageFilenames[i];
    const blob = await zip.files[filename].async('blob');
    const bitmap = await createImageBitmap(blob);
    rawImages.push({
      name: filename,
      blob,
      width: bitmap.width,
      height: bitmap.height
    });
    bitmap.close();
  }

  onProgress?.(30, `Stitching into ${targetPageCount} pages...`);

  const merged = await mergeWebtoonImages(rawImages, targetPageCount, (percent) => {
    const mapped = 30 + Math.round((percent / 100) * 55);
    onProgress?.(mapped, `Slicing pages (${percent}%)...`);
  });

  onProgress?.(90, 'Packaging new chapter...');

  const newZip = new JSZip();
  // Copy non-image assets (txt, srt, etc.)
  for (const name of Object.keys(zip.files)) {
    if (!zip.files[name].dir && !imageFilenames.includes(name)) {
      const content = await zip.files[name].async('arraybuffer');
      newZip.file(name, content);
    }
  }

  // Add the newly partitioned images
  merged.forEach((item) => {
    newZip.file(item.name, item.blob);
  });

  const finalBlob = await newZip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  return new File([finalBlob], file.name, { type: file.type || 'application/zip' });
}

// ==========================================
// REMAP CHAPTER EDITS (PRESERVE DIALOGUES & DRAWINGS ON SLICE CHANGE)
// ==========================================
export interface RemapEditsResult {
  placedTexts: Record<string, PlacedDialogue[]>;
  drawings: Record<string, PenStroke[]>;
  bubbleSelections: Record<string, BubbleSelection[]>;
  history: HistoryState[];
}

export interface PageLayoutInfo {
  name: string;
  width: number;
  height: number;
  scaledHeight: number;
  startY: number;
}

export interface ZipLayout {
  pages: PageLayoutInfo[];
  totalHeight: number;
}

export async function getZipLayout(file: File): Promise<ZipLayout> {
  const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tiff'];
  const zip = await JSZip.loadAsync(file);
  const filenames = Object.keys(zip.files).filter((name) => {
    if (zip.files[name].dir || name.startsWith('.') || name.includes('__MACOSX')) return false;
    const lower = name.toLowerCase();
    return validExtensions.some((ext) => lower.endsWith(ext));
  }).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

  const pages: PageLayoutInfo[] = [];
  const TARGET_W = 1000;
  let currentY = 0;

  for (let i = 0; i < filenames.length; i++) {
    const filename = filenames[i];
    const blob = await zip.files[filename].async('blob');
    const bitmap = await createImageBitmap(blob);
    const w = bitmap.width;
    const h = bitmap.height;
    bitmap.close();

    const scaledHeight = Math.round(h * (TARGET_W / w));
    pages.push({
      name: filename,
      width: w,
      height: h,
      scaledHeight,
      startY: currentY
    });
    currentY += scaledHeight;
  }

  return {
    pages,
    totalHeight: Math.max(1, currentY)
  };
}

export async function remapChapterEdits(
  sourceFile: File,
  targetFile: File,
  placedTexts?: Record<string, PlacedDialogue[]>,
  drawings?: Record<string, PenStroke[]>,
  bubbleSelections?: Record<string, BubbleSelection[]>,
  history?: HistoryState[]
): Promise<RemapEditsResult> {
  const hasTexts = placedTexts && Object.values(placedTexts).some(arr => arr && arr.length > 0);
  const hasDrawings = drawings && Object.values(drawings).some(arr => arr && arr.length > 0);
  const hasBubbles = bubbleSelections && Object.values(bubbleSelections).some(arr => arr && arr.length > 0);

  if (!hasTexts && !hasDrawings && !hasBubbles) {
    return {
      placedTexts: placedTexts || {},
      drawings: drawings || {},
      bubbleSelections: bubbleSelections || {},
      history: history || []
    };
  }

  if (sourceFile === targetFile) {
    return {
      placedTexts: placedTexts || {},
      drawings: drawings || {},
      bubbleSelections: bubbleSelections || {},
      history: history || []
    };
  }

  try {
    const [sourceLayout, targetLayout] = await Promise.all([
      getZipLayout(sourceFile),
      getZipLayout(targetFile)
    ]);

    if (sourceLayout.pages.length === 0 || targetLayout.pages.length === 0) {
      return {
        placedTexts: placedTexts || {},
        drawings: drawings || {},
        bubbleSelections: bubbleSelections || {},
        history: history || []
      };
    }

    const findSourcePage = (key: string): PageLayoutInfo | undefined => {
      const lower = key.toLowerCase();
      const base = lower.split('/').pop() || lower;
      return sourceLayout.pages.find(p => {
        const pLower = p.name.toLowerCase();
        const pBase = pLower.split('/').pop() || pLower;
        return pLower === lower || pBase === base;
      });
    };

    const findTargetPage = (globalFrac: number): { page: PageLayoutInfo; localYPercent: number } => {
      const clampedFrac = Math.max(0, Math.min(1, globalFrac));
      const targetY_px = clampedFrac * targetLayout.totalHeight;
      let tgtIdx = targetLayout.pages.findIndex((p, idx) => {
        const endY = p.startY + p.scaledHeight;
        return targetY_px >= p.startY && (targetY_px < endY || idx === targetLayout.pages.length - 1);
      });
      if (tgtIdx === -1) tgtIdx = targetLayout.pages.length - 1;
      const tgtPage = targetLayout.pages[tgtIdx];
      const localY = ((targetY_px - tgtPage.startY) / tgtPage.scaledHeight) * 100;
      return {
        page: tgtPage,
        localYPercent: Math.max(0, Math.min(100, localY))
      };
    };

    const remapDialogueRecord = (srcMap: Record<string, PlacedDialogue[]>): Record<string, PlacedDialogue[]> => {
      const result: Record<string, PlacedDialogue[]> = {};
      targetLayout.pages.forEach(p => {
        result[p.name] = [];
      });

      Object.entries(srcMap).forEach(([srcKey, dialogues]) => {
        if (!dialogues || dialogues.length === 0) return;
        const srcPage = findSourcePage(srcKey);
        if (!srcPage) return;

        dialogues.forEach(d => {
          const globalY_px = srcPage.startY + (d.y / 100) * srcPage.scaledHeight;
          const globalFrac = globalY_px / sourceLayout.totalHeight;
          const { page: tgtPage, localYPercent } = findTargetPage(globalFrac);

          let newHeight = d.height;
          if (d.height !== undefined) {
            const h_px = (d.height / 100) * srcPage.scaledHeight;
            newHeight = Math.max(0.5, (h_px / tgtPage.scaledHeight) * 100);
          }

          const remappedDialogue: PlacedDialogue = {
            ...d,
            y: Number(localYPercent.toFixed(2)),
            ...(newHeight !== undefined ? { height: Number(newHeight.toFixed(2)) } : {})
          };

          if (!result[tgtPage.name]) result[tgtPage.name] = [];
          result[tgtPage.name].push(remappedDialogue);
        });
      });

      return result;
    };

    const remapDrawingsRecord = (srcMap: Record<string, PenStroke[]>): Record<string, PenStroke[]> => {
      const result: Record<string, PenStroke[]> = {};
      targetLayout.pages.forEach(p => {
        result[p.name] = [];
      });

      Object.entries(srcMap).forEach(([srcKey, strokes]) => {
        if (!strokes || strokes.length === 0) return;
        const srcPage = findSourcePage(srcKey);
        if (!srcPage) return;

        strokes.forEach(stroke => {
          const refY = stroke.points && stroke.points.length > 0
            ? stroke.points[0].y
            : (stroke.rect ? stroke.rect.y + stroke.rect.h / 2 : 50);

          const globalRefY_px = srcPage.startY + (refY / 100) * srcPage.scaledHeight;
          const globalFrac = globalRefY_px / sourceLayout.totalHeight;
          const { page: tgtPage } = findTargetPage(globalFrac);

          const newPoints = stroke.points ? stroke.points.map(pt => {
            const globalPtY = srcPage.startY + (pt.y / 100) * srcPage.scaledHeight;
            const fracPt = globalPtY / sourceLayout.totalHeight;
            const targetPtY_px = fracPt * targetLayout.totalHeight;
            const ptLocalY = ((targetPtY_px - tgtPage.startY) / tgtPage.scaledHeight) * 100;
            return {
              x: pt.x,
              y: Number(ptLocalY.toFixed(2))
            };
          }) : [];

          let newRect = stroke.rect;
          if (stroke.rect) {
            const globalRectY = srcPage.startY + (stroke.rect.y / 100) * srcPage.scaledHeight;
            const fracRect = globalRectY / sourceLayout.totalHeight;
            const targetRectY_px = fracRect * targetLayout.totalHeight;
            const rectLocalY = ((targetRectY_px - tgtPage.startY) / tgtPage.scaledHeight) * 100;
            const rectHeight_px = (stroke.rect.h / 100) * srcPage.scaledHeight;
            const rectLocalH = (rectHeight_px / tgtPage.scaledHeight) * 100;
            newRect = {
              x: stroke.rect.x,
              y: Number(rectLocalY.toFixed(2)),
              w: stroke.rect.w,
              h: Number(rectLocalH.toFixed(2))
            };
          }

          const remappedStroke: PenStroke = {
            ...stroke,
            points: newPoints,
            ...(newRect ? { rect: newRect } : {})
          };

          if (!result[tgtPage.name]) result[tgtPage.name] = [];
          result[tgtPage.name].push(remappedStroke);
        });
      });

      return result;
    };

    const remapBubbleSelectionsRecord = (srcMap: Record<string, BubbleSelection[]>): Record<string, BubbleSelection[]> => {
      const result: Record<string, BubbleSelection[]> = {};
      targetLayout.pages.forEach(p => {
        result[p.name] = [];
      });

      Object.entries(srcMap).forEach(([srcKey, bubbles]) => {
        if (!bubbles || bubbles.length === 0) return;
        const srcPage = findSourcePage(srcKey);
        if (!srcPage) return;

        bubbles.forEach(b => {
          const globalY_px = srcPage.startY + (b.y / 100) * srcPage.scaledHeight;
          const globalFrac = globalY_px / sourceLayout.totalHeight;
          const { page: tgtPage, localYPercent } = findTargetPage(globalFrac);

          const h_px = (b.height / 100) * srcPage.scaledHeight;
          const newHeight = Math.max(0.5, (h_px / tgtPage.scaledHeight) * 100);

          let newContour = b.contourPoints;
          if (b.contourPoints) {
            newContour = b.contourPoints.map(pt => {
              const gY = srcPage.startY + (pt.y / 100) * srcPage.scaledHeight;
              const fY = gY / sourceLayout.totalHeight;
              const tY = fY * targetLayout.totalHeight;
              return {
                x: pt.x,
                y: Number((((tY - tgtPage.startY) / tgtPage.scaledHeight) * 100).toFixed(2))
              };
            });
          }

          const remappedBubble: BubbleSelection = {
            ...b,
            y: Number(localYPercent.toFixed(2)),
            height: Number(newHeight.toFixed(2)),
            pageName: tgtPage.name,
            ...(newContour ? { contourPoints: newContour } : {})
          };

          if (!result[tgtPage.name]) result[tgtPage.name] = [];
          result[tgtPage.name].push(remappedBubble);
        });
      });

      return result;
    };

    const remappedPlacedTexts = placedTexts ? remapDialogueRecord(placedTexts) : {};
    const remappedDrawings = drawings ? remapDrawingsRecord(drawings) : {};
    const remappedBubbles = bubbleSelections ? remapBubbleSelectionsRecord(bubbleSelections) : {};

    const remappedHistory: HistoryState[] = (history || []).map(h => ({
      texts: h.texts ? remapDialogueRecord(h.texts) : {},
      drawings: h.drawings ? remapDrawingsRecord(h.drawings) : {},
      scriptIndex: h.scriptIndex
    }));

    return {
      placedTexts: remappedPlacedTexts,
      drawings: remappedDrawings,
      bubbleSelections: remappedBubbles,
      history: remappedHistory
    };
  } catch (err) {
    console.error("Failed to remap chapter edits:", err);
    return {
      placedTexts: placedTexts || {},
      drawings: drawings || {},
      bubbleSelections: bubbleSelections || {},
      history: history || []
    };
  }
}

