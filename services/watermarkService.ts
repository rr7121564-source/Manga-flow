/**
 * WATERMARK & CHAPTER HEADER DRAWING ENGINE
 * 
 * Includes:
 * 1. applyWatermark() -> -45° Repeated Diagonal Pattern (Text & Image Logo)
 * 2. drawHeader()      -> Clean Chapter Header Banner at Top of Page
 * 3. applyWatermarkToImage() -> Helper to process any HTMLImageElement or Blob directly
 */

export const DEFAULT_WATERMARK_TEXT = 'TELEGRAM : @IPXEMPIRE';
export const WATERMARK_STORAGE_KEY = 'mangaFlow_customWatermark';

/**
 * Retrieve user configured export watermark text.
 * Falls back to DEFAULT_WATERMARK_TEXT if not set.
 */
export const getCustomWatermarkText = (): string => {
    try {
        const saved = localStorage.getItem(WATERMARK_STORAGE_KEY);
        if (saved !== null) {
            return saved;
        }
    } catch (e) {
        console.warn('Failed to read watermark text from localStorage:', e);
    }
    return DEFAULT_WATERMARK_TEXT;
};

/**
 * Save user configured export watermark text.
 */
export const saveCustomWatermarkText = (text: string): void => {
    try {
        localStorage.setItem(WATERMARK_STORAGE_KEY, text);
    } catch (e) {
        console.warn('Failed to save watermark text to localStorage:', e);
    }
};

/**
 * Reset export watermark text back to default.
 */
export const resetCustomWatermarkText = (): void => {
    try {
        localStorage.removeItem(WATERMARK_STORAGE_KEY);
    } catch (e) {
        console.warn('Failed to reset watermark text in localStorage:', e);
    }
};

export interface WatermarkOptions {
    type: 'text' | 'image';
    text?: string;
    image?: HTMLImageElement | null;
    opacity?: number;       // Default: 0.15 (15%)
    angleDegrees?: number;  // Default: -45 (-45 deg)
}

/**
 * 1. APPLY WATERMARK ON ANY 2D CANVAS
 * Automatically tiles text or image diagonally across the whole canvas without missing corners.
 */
export const applyWatermark = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    type: 'image' | 'text' = 'text',
    img: HTMLImageElement | null = null,
    text: string = getCustomWatermarkText(),
    opacity: number = 0.15,
    angleDegrees: number = -45
): void => {
    // Empty checks - if user leaves text blank or empty spaces, do not render watermark
    if (type === 'image' && !img) return;
    if (type === 'text' && (!text || !text.trim())) return;

    ctx.save();

    // 1. Set Opacity & Angle
    const angle = (angleDegrees * Math.PI) / 180;
    ctx.globalAlpha = opacity;

    let wmWidth = 0;
    let wmHeight = 0;
    let stepX = 0;
    let stepY = 0;

    // 2. Dimensions & Spacing calculation
    if (type === 'image' && img) {
        // Logo width is 30% of canvas width
        const scale = 0.30;
        wmWidth = width * scale;
        wmHeight = img.height * (wmWidth / img.width);

        stepX = wmWidth * 1.2;  // 1.2x horizontal gap
        stepY = wmHeight * 3.0; // 3.0x vertical gap
    } else {
        // Text font size is 4% of canvas width (Dynamic responsive)
        const fontSize = Math.floor(width * 0.04);
        ctx.font = `bold ${fontSize}px Helvetica, Arial, sans-serif`;
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Measure text width on canvas
        const metrics = ctx.measureText(text);
        wmWidth = metrics.width;
        wmHeight = fontSize;

        stepX = wmWidth + (width * 0.10); // Text length + 10% page width padding
        stepY = width * 0.25;             // 25% page width vertical line gap
    }

    // 3. Extended coordinate grid to cover -45° corners completely
    const startX = -width * 1.5;
    const endX = width * 2.5;
    const startY = -height * 1.5;
    const endY = height * 2.5;

    for (let x = startX; x < endX; x += stepX) {
        for (let y = startY; y < endY; y += stepY) {
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(angle);

            if (type === 'image' && img) {
                // Centered anchor image draw
                ctx.drawImage(img, -wmWidth / 2, -wmHeight / 2, wmWidth, wmHeight);
            } else {
                // Centered text draw
                ctx.fillText(text, 0, 0);
            }

            ctx.restore();
        }
    }

    ctx.restore();
};

/**
 * 2. DRAW CHAPTER HEADER BANNER (Top of First Page)
 */
export const drawHeader = (
    ctx: CanvasRenderingContext2D,
    width: number,
    headerHeight: number,
    titleText: string
): void => {
    ctx.save();

    // 8% responsive bold font
    const fontSize = Math.floor(width * 0.08);
    ctx.font = `800 ${fontSize}px sans-serif`;
    ctx.fillStyle = '#1F2937'; // Dark Charcoal Slate
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Center title in header zone
    ctx.fillText(titleText, width / 2, headerHeight / 2);

    // Elegant Light Gray Divider line at bottom
    ctx.beginPath();
    ctx.moveTo(width * 0.10, headerHeight - 2);
    ctx.lineTo(width * 0.90, headerHeight - 2);
    ctx.strokeStyle = '#E5E7EB';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.restore();
};

/**
 * 3. STANDALONE HELPER: Apply Watermark Directly to an Image/Blob
 * Returns a new watermarked JPEG DataURL
 */
export const applyWatermarkToImage = async (
    imageSource: HTMLImageElement | Blob | string,
    options: WatermarkOptions = { type: 'text', text: getCustomWatermarkText() }
): Promise<string> => {
    // 1. Resolve to HTMLImageElement
    let img: HTMLImageElement;
    if (imageSource instanceof HTMLImageElement) {
        img = imageSource;
    } else {
        img = new Image();
        const url = (imageSource instanceof Blob) ? URL.createObjectURL(imageSource) : imageSource;
        await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = reject;
            img.src = url;
        });
        if (imageSource instanceof Blob) URL.revokeObjectURL(url);
    }

    // 2. Create Canvas
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d', { alpha: false })!;

    // 3. Draw Base Image
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);

    // 4. Apply Watermark
    applyWatermark(
        ctx,
        canvas.width,
        canvas.height,
        options.type,
        options.image || null,
        options.text !== undefined ? options.text : getCustomWatermarkText(),
        options.opacity ?? 0.15,
        options.angleDegrees ?? -45
    );

    // 5. Output Data URL
    return canvas.toDataURL('image/jpeg', 0.90);
};
