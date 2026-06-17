import JSZip from 'jszip';
import { PlacedDialogue, PenStroke, ScriptLine, ScriptFile } from '../types';
import { parseScript } from '../utils';

export const getZipFileNames = async (file: File): Promise<string[]> => {
  try {
    const zip = await JSZip.loadAsync(file);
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
    const zip = await JSZip.loadAsync(zipFile);
    const file = zip.file(imageName);
    if (!file) return null;
    const blob = await file.async('blob');
    return URL.createObjectURL(blob);
  } catch (error) {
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

// Function to render strokes onto canvas
const renderDrawings = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  drawings: PenStroke[]
) => {
    if (!drawings || drawings.length === 0) return;

    drawings.forEach(stroke => {
        if (stroke.points.length < 2) return;

        ctx.beginPath();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        
        // Convert relative size to pixel size
        ctx.lineWidth = (stroke.size / 1000) * canvasWidth;

        if (stroke.isEraser) {
            ctx.globalCompositeOperation = 'destination-out';
        } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = stroke.color === 'black' ? '#000000' : '#FFFFFF';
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

const renderTextOnCanvas = (
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  text: PlacedDialogue,
  offsetY: number = 0
) => {
    const scale = text.scale || 1.0;
    const baseFontSize = (text.fontSize / 100) * canvasWidth;
    const finalFontSize = baseFontSize * scale;

    const fontStyle = text.fontStyle === 'italic' ? 'italic' : 'normal';
    const fontWeight = text.fontWeight || 'normal';
    // Ensure exact same font stack as CSS
    const fontFamily = text.fontFamily ? `"${text.fontFamily}"` : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    
    ctx.font = `${fontStyle} ${fontWeight} ${Math.max(1, finalFontSize)}px ${fontFamily}`;
    
    // Switch to 'top' baseline to better match HTML div block flow
    ctx.textBaseline = 'top'; 
    
    const basePadding = canvasWidth * 0.005;
    const paddingUnit = canvasWidth * 0.001;

    const rawExtraPadX = (text.paddingX || 0) * paddingUnit;
    const rawExtraPadY = (text.paddingY || 0) * paddingUnit;

    const totalPadX = (basePadding + rawExtraPadX) * scale;
    const totalPadY = (basePadding + rawExtraPadY) * scale;
    
    const containerWidth = ((text.width / 100) * canvasWidth) * scale;
    const wrapLimit = Math.max(containerWidth, finalFontSize) + 1; 
    
    const { lines } = wrapTextAndMeasure(ctx, text.text, wrapLimit);
    
    const finalRectW = containerWidth + (totalPadX * 2); 
    
    // Line Height logic: match CSS exactly
    const lhMap = text.lineHeight || 0;
    const lineHeight = finalFontSize * (1.2 + (lhMap * 0.1)); 

    const totalTextHeight = lines.length * lineHeight;
    const rectH = totalTextHeight + (totalPadY * 2);
    
    const x = (text.x / 100) * canvasWidth;
    const y = ((text.y / 100) * canvasHeight) + offsetY; 
    
    // START ROTATION CONTEXT
    ctx.save();
    
    // Move to center of where the text box should be
    ctx.translate(x, y);
    
    // Apply Rotation
    if (text.rotation) {
        ctx.rotate((text.rotation * Math.PI) / 180);
    }
    
    // Draw relative to new center (0,0 is now the center of the text box)
    // Coords for top-left of the box relative to center
    const rectX = -(finalRectW / 2);
    const rectY = -(rectH / 2);

    const isBlackBg = text.backgroundColor === 'black';
    ctx.fillStyle = isBlackBg ? '#000000' : '#FFFFFF';
    
    const strokeWidthInput = text.strokeWidth || 0;
    const shouldStroke = strokeWidthInput > 0;
    
    if (shouldStroke) {
        ctx.lineWidth = (canvasWidth * 0.0015 * strokeWidthInput) * scale;
        ctx.strokeStyle = '#000000'; 
    }

    if (finalRectW > 0 && rectH > 0) {
        if (text.backgroundColor !== 'transparent') {
            if (text.shape === 'ellipse') {
                drawEllipse(ctx, rectX, rectY, finalRectW, rectH, shouldStroke);
            } else {
                const radius = 4 * scale; 
                roundRect(ctx, rectX, rectY, finalRectW, rectH, radius, shouldStroke);
            }
        } else if (shouldStroke) {
             // If transparent but has stroke, we still draw the shape stroke
             if (text.shape === 'ellipse') {
                drawEllipse(ctx, rectX, rectY, finalRectW, rectH, shouldStroke);
            } else {
                const radius = 4 * scale; 
                roundRect(ctx, rectX, rectY, finalRectW, rectH, radius, shouldStroke);
            }
        }
    }

    ctx.fillStyle = isBlackBg ? '#FFFFFF' : '#000000';
    
    const textAlign = text.textAlign || 'center';
    ctx.textAlign = textAlign;
    
    let textDrawX = 0; // Relative to center
    if (textAlign === 'left') {
        textDrawX = rectX + totalPadX;
    } else if (textAlign === 'right') {
        textDrawX = (finalRectW / 2) - totalPadX;
    }

    // Adjust starting Y for text to be inside padding
    // rectY is top of box. Add top padding.
    // If textBaseline is 'top', we draw from the top of the line box.
    const textStartY = rectY + totalPadY;

    lines.forEach((line, i) => {
        // Add vertical centering adjustment for 'middle' logic or just stack them for 'top' logic
        // Using Top baseline makes manual line stacking easier
        const lineY = textStartY + (i * lineHeight);
        ctx.fillText(line, textDrawX, lineY);
    });
    
    // RESTORE CONTEXT (Undo rotation/translation)
    ctx.restore();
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

      const potentialBleedFromPrev = prevTexts.some(t => t.y > 80);
      const potentialBleedFromNext = nextTexts.some(t => t.y < 20);

      const needsRendering = currentTexts.length > 0 || currentDrawings.length > 0 || potentialBleedFromPrev || potentialBleedFromNext;

      if (!needsRendering) {
        const content = await fileEntry.async('arraybuffer');
        newZip.file(filename, content);
      } else {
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

            // 1. Draw Brush Strokes / Manual Drawings (Bottom Layer)
            if (currentDrawings.length > 0) {
                renderDrawings(ctx, canvas.width, canvas.height, currentDrawings);
            }

            // 2. Draw Bleeding Texts
            if (potentialBleedFromPrev) {
                prevTexts.forEach(text => {
                    if (text.y > 80) {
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
                    if (text.y < 20) {
                        renderTextOnCanvas(ctx, canvas.width, canvas.height, text, canvas.height);
                    }
                });
            }

            const newBlob = await new Promise<Blob | null>(resolve => 
                canvas.toBlob(resolve, 'image/jpeg', 0.95)
            );
            
            if (newBlob) newZip.file(filename, newBlob);
            else throw new Error("Canvas toBlob failed");

        } catch (renderErr) {
            console.warn(`Skipping render for ${filename} due to error, copying original.`, renderErr);
            const content = await fileEntry.async('arraybuffer');
            newZip.file(filename, content);
        }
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
      if (filename.toLowerCase().endsWith('.txt') && !filename.startsWith('__MACOSX') && !filename.startsWith('.')) {
        const text = await zip.files[filename].async('text');
        const content = parseScript(text);
        // Use full filename to avoid collisions
        scripts.push({ name: filename, content });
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
          const content = JSON.parse(text);
          // Use full filename to avoid collisions if multiple JSONs have same basename in different folders
          dialogueFiles.push({ content, name: filename, type: 'json' });
        } catch (e) {
          console.warn(`Failed to parse JSON for ${filename}`, e);
        }
      } else if (filename.toLowerCase().endsWith('.txt')) {
        const text = await fileEntry.async('text');
        const content = parseScript(text);
        // Use full filename to avoid collisions if multiple scripts have same basename in different folders
        dialogueFiles.push({ content, name: filename, type: 'txt' });
      }
    }

    return { chapterZips, dialogueFiles };
  } catch (error) {
    console.error("Failed to extract main zip", error);
    throw error;
  }
};