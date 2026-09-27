import JSZip from 'jszip';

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
