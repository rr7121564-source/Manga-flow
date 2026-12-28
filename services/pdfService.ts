import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import { PlacedDialogue, PenStroke } from '../types';
import { renderDrawings, renderTextOnCanvas, preloadDrawingPatches, getSeamBleedingDrawings } from './zipService';
import { applyWatermark, getCustomWatermarkText } from './watermarkService';

export interface ProcessedPdfPage {
  dataUrl: string;
  width: number;
  height: number;
  imgChunks?: string[];
}

const PDF_PAGE_WIDTH = 210; // Standard 210mm Base
const CANVAS_SLICE_LIMIT = 8000; // Safe height per slice to prevent mobile browser canvas memory crashes

/**
 * Generates a final PDF where each page has its own custom height matching
 * the exact image aspect ratio (PDF_PAGE_WIDTH * ratio), so that NO pages
 * or manga/webtoon panels get cut off.
 */
export const generateFinalPdf = async (
  pages: ProcessedPdfPage[],
  onProgress?: (current: number, total: number, message: string) => void
): Promise<Blob> => {
  const doc = new jsPDF({
    orientation: 'p',
    unit: 'mm',
    compress: true
  });
  doc.deletePage(1); // Remove default blank page

  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (onProgress) {
      onProgress(i + 1, pages.length, `Creating PDF page ${i + 1} of ${pages.length}...`);
    }

    const ratio = page.height / page.width;
    const pdfPageHeight = Math.max(10, PDF_PAGE_WIDTH * ratio);

    // Add custom variable height page - preserves full vertical dimension without cutting
    doc.addPage([PDF_PAGE_WIDTH, pdfPageHeight], pdfPageHeight > PDF_PAGE_WIDTH ? 'p' : 'l');

    if (page.imgChunks && page.imgChunks.length > 0) {
      let currentY = 0;
      for (const chunk of page.imgChunks) {
        const props = doc.getImageProperties(chunk);
        const chunkPdfH = (props.height / props.width) * PDF_PAGE_WIDTH;
        doc.addImage(chunk, 'JPEG', 0, currentY, PDF_PAGE_WIDTH, chunkPdfH, undefined, 'FAST');
        currentY += chunkPdfH;
      }
    } else {
      doc.addImage(page.dataUrl, 'JPEG', 0, 0, PDF_PAGE_WIDTH, pdfPageHeight, undefined, 'FAST');
    }
  }

  return doc.output('blob');
};

/**
 * Complete Chapter-to-PDF export pipeline:
 * Bakes placed dialogues and brush drawings into pages if edited,
 * and generates a continuous, uncut PDF document.
 */
export const generateChapterPdf = async (
  originalFile: File,
  placedTexts: Record<string, PlacedDialogue[]>,
  drawings: Record<string, PenStroke[]>,
  onProgress: (percent: number, message: string) => void
): Promise<Blob | null> => {
  try {
    const originalZip = await JSZip.loadAsync(originalFile);
    const validExtensions = ['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp', '.tiff'];

    const files = Object.keys(originalZip.files).filter(name => {
      if (originalZip.files[name].dir || name.startsWith('.') || name.includes('__MACOSX')) return false;
      const lower = name.toLowerCase();
      return validExtensions.some(ext => lower.endsWith(ext));
    });

    const sortedFiles = files.sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );

    const totalFiles = sortedFiles.length;
    if (totalFiles === 0) {
      throw new Error('No valid image files found in chapter.');
    }

    await preloadDrawingPatches(drawings);
    const processedPages: ProcessedPdfPage[] = [];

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

      const blob = await fileEntry.async('blob');
      const bitmap = await createImageBitmap(blob);
      const width = bitmap.width;
      const height = bitmap.height;

      // Check if image height exceeds safe canvas limit
      if (height > CANVAS_SLICE_LIMIT) {
        // Tiled chunking for ultra-tall images
        const chunks: string[] = [];
        let currentY = 0;

        while (currentY < height) {
          const sliceH = Math.min(CANVAS_SLICE_LIMIT, height - currentY);
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = sliceH;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Could not create canvas context');

          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, sliceH);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';

          // Draw the corresponding slice of the bitmap
          ctx.drawImage(bitmap, 0, currentY, width, sliceH, 0, 0, width, sliceH);

          if (needsRendering) {
            // Drawings + seam-bleeding clean patches / lasso / rect / brush strokes from neighbor pages
            if (currentDrawings.length > 0) {
              ctx.save();
              ctx.translate(0, -currentY);
              renderDrawings(ctx, width, height, currentDrawings);
              ctx.restore();
            }
            if (seamPrevDrawings.length > 0) {
              ctx.save();
              ctx.translate(0, -currentY - height);
              renderDrawings(ctx, width, height, seamPrevDrawings);
              ctx.restore();
            }
            if (seamNextDrawings.length > 0) {
              ctx.save();
              ctx.translate(0, -currentY + height);
              renderDrawings(ctx, width, height, seamNextDrawings);
              ctx.restore();
            }

            // Bleed from previous
            if (potentialBleedFromPrev) {
              prevTexts.forEach(text => {
                if (text.y > 50) {
                  ctx.save();
                  ctx.translate(0, -currentY);
                  renderTextOnCanvas(ctx, width, height, text, -height);
                  ctx.restore();
                }
              });
            }

            // Current texts
            currentTexts.forEach(text => {
              ctx.save();
              ctx.translate(0, -currentY);
              renderTextOnCanvas(ctx, width, height, text, 0);
              ctx.restore();
            });

            // Bleed to next
            if (potentialBleedFromNext) {
              nextTexts.forEach(text => {
                if (text.y < 50) {
                  ctx.save();
                  ctx.translate(0, -currentY);
                  renderTextOnCanvas(ctx, width, height, text, height);
                  ctx.restore();
                }
              });
            }
          }

          // Apply diagonal watermark across the entire slice (custom or default)
          applyWatermark(ctx, width, sliceH, 'text', null, getCustomWatermarkText(), 0.15, -45);

          chunks.push(canvas.toDataURL('image/jpeg', 0.92));
          currentY += sliceH;
        }

        processedPages.push({
          dataUrl: chunks[0],
          width,
          height,
          imgChunks: chunks
        });
      } else {
        // Standard height image - single canvas render
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Could not create canvas context');

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bitmap, 0, 0);

        if (needsRendering) {
          if (currentDrawings.length > 0) {
            renderDrawings(ctx, width, height, currentDrawings);
          }
          if (seamPrevDrawings.length > 0) {
            ctx.save();
            ctx.translate(0, -height);
            renderDrawings(ctx, width, height, seamPrevDrawings);
            ctx.restore();
          }
          if (seamNextDrawings.length > 0) {
            ctx.save();
            ctx.translate(0, height);
            renderDrawings(ctx, width, height, seamNextDrawings);
            ctx.restore();
          }

          if (potentialBleedFromPrev) {
            prevTexts.forEach(text => {
              if (text.y > 50) {
                renderTextOnCanvas(ctx, width, height, text, -height);
              }
            });
          }

          currentTexts.forEach(text => {
            renderTextOnCanvas(ctx, width, height, text, 0);
          });

          if (potentialBleedFromNext) {
            nextTexts.forEach(text => {
              if (text.y < 50) {
                renderTextOnCanvas(ctx, width, height, text, height);
              }
            });
          }
        }

        // Apply diagonal watermark across the entire page (custom or default)
        applyWatermark(ctx, width, height, 'text', null, getCustomWatermarkText(), 0.15, -45);

        const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
        processedPages.push({
          dataUrl,
          width,
          height
        });
      }

      const prepPercent = Math.round(((i + 1) / totalFiles) * 70);
      onProgress(prepPercent, `Processing page ${i + 1} of ${totalFiles}...`);
      await new Promise(r => setTimeout(r, 0)); // Keep UI responsive
    }

    onProgress(75, 'Generating uncut PDF...');
    const pdfBlob = await generateFinalPdf(processedPages, (curr, total, msg) => {
      const pdfPercent = 75 + Math.round((curr / total) * 25);
      onProgress(Math.min(99, pdfPercent), msg);
    });

    onProgress(100, 'PDF ready!');
    return pdfBlob;
  } catch (error) {
    console.error('Failed to generate PDF', error);
    return null;
  }
};
