import { PlacedDialogue, PenStroke, BackgroundColor } from '../types';
import { calculateSmartDialogueWrap, isSfxText } from '../utils';

export interface Point {
  x: number;
  y: number;
}

export interface FloodFillResult {
  mask: Uint8Array;
  width: number;
  height: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  fillColor: string;
  isBlackBubble: boolean;
}

export interface FontConfig {
  baseFontSize: number;
  fontFamily: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  lineHeight?: number;
  minScale?: number; // default: 0.75
  padding?: number; // default: 8px
  strokeWidth?: number;
  backgroundColor?: BackgroundColor;
  textColor?: string;
}

export interface TextFittingResult {
  text: string;
  fontSize: number;
  scale: number;
  widthPercent: number;
  cxPercent: number;
  cyPercent: number;
  lineWrap: number | 'auto';
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
}

export interface SmartPasteParams {
  imageSrc: string;
  clickXPercent: number; // 0 to 100
  clickYPercent: number; // 0 to 100
  tolerance?: number; // default: 22
  scriptQueue: Array<{ text: string; lText?: string }>;
  currentScriptIndex: number;
  fontConfig: FontConfig;
  formatTextCase?: (text: string) => string;
}

export interface SmartPasteResult {
  success: boolean;
  message?: string;
  createdTexts: PlacedDialogue[];
  cleanStroke: PenStroke | null;
  consumedLines: number;
  newScriptIndex: number;
  splitCount: number;
}

// ---------------------------------------------------------------------------
// 1. FLOOD FILL WITH TEXT-CROSSING CAPABILITY
// ---------------------------------------------------------------------------
export const floodFillBubble = (
  imageData: ImageData,
  startX: number,
  startY: number,
  tolerance: number = 22
): FloodFillResult | null => {
  const { width, height, data } = imageData;

  let sx = Math.max(0, Math.min(width - 1, Math.round(startX)));
  let sy = Math.max(0, Math.min(height - 1, Math.round(startY)));

  const getBrightness = (idx: number) =>
    (data[idx] * 299 + data[idx + 1] * 587 + data[idx + 2] * 114) / 1000;

  // Agar user ne galti se bubble ke andar ke black text par tap kar diya:
  // 24px radius me spiral search karke white paper interior khojein
  let startIdx = (sy * width + sx) * 4;
  if (getBrightness(startIdx) < 90) {
    let found = false;
    for (let r = 2; r <= 24; r += 2) {
      for (let dx = -r; dx <= r; dx += 2) {
        for (let dy = -r; dy <= r; dy += 2) {
          const tx = Math.max(0, Math.min(width - 1, sx + dx));
          const ty = Math.max(0, Math.min(height - 1, sy + dy));
          const b = getBrightness((ty * width + tx) * 4);
          if (b > 160) {
            sx = tx;
            sy = ty;
            found = true;
            break;
          }
        }
        if (found) break;
      }
      if (found) break;
    }
  }

  startIdx = (sy * width + sx) * 4;
  const seedBrightness = getBrightness(startIdx);
  const isBlackBubble = seedBrightness < 110;
  const fillColor = isBlackBubble ? '#000000' : '#FFFFFF';

  // Paper color matching
  const seedR = data[startIdx];
  const seedG = data[startIdx + 1];
  const seedB = data[startIdx + 2];
  const effectiveTol = Math.max(16, tolerance * 3.2);

  const isBubblePixel = (idx: number) => {
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const diff = Math.abs(r - seedR) + Math.abs(g - seedG) + Math.abs(b - seedB);
    if (diff <= effectiveTol) return true;
    const br = (r * 299 + g * 587 + b * 114) / 1000;
    if (!isBlackBubble && br > 185) return true; // Manga page tone noise tolerance
    if (isBlackBubble && br < 50) return true;
    return false;
  };

  const mask = new Uint8Array(width * height);
  const visited = new Uint8Array(width * height);

  // Stack flood fill
  const stackX: number[] = [sx];
  const stackY: number[] = [sy];
  let minX = width, maxX = 0, minY = height, maxY = 0;
  let pixelCount = 0;
  const maxPageLimit = width * height * 0.65; // Pura page background bharne se bachein

  while (stackX.length > 0) {
    const cx = stackX.pop()!;
    const cy = stackY.pop()!;
    const pos = cy * width + cx;

    if (visited[pos]) continue;
    visited[pos] = 1;

    if (!isBubblePixel(pos * 4)) continue;

    mask[pos] = 1;
    pixelCount++;

    if (cx < minX) minX = cx;
    if (cx > maxX) maxX = cx;
    if (cy < minY) minY = cy;
    if (cy > maxY) maxY = cy;

    if (pixelCount > maxPageLimit) return null; // Leak into background

    if (cx + 1 < width && !visited[pos + 1]) { stackX.push(cx + 1); stackY.push(cy); }
    if (cx - 1 >= 0 && !visited[pos - 1]) { stackX.push(cx - 1); stackY.push(cy); }
    if (cy + 1 < height && !visited[pos + width]) { stackX.push(cx); stackY.push(cy + 1); }
    if (cy - 1 >= 0 && !visited[pos - width]) { stackX.push(cx); stackY.push(cy - 1); }
  }

  if (pixelCount < 80 || minX >= maxX || minY >= maxY) return null;

  // HOLE FILLING: Bubble ke andar black Japanese text ke chhed (holes) bhar dein
  // taaki contour pure bubble ka solid outer shell bane
  fillMaskHoles(mask, width, height, minX, maxX, minY, maxY);

  return {
    mask,
    width,
    height,
    minX,
    maxX,
    minY,
    maxY,
    fillColor,
    isBlackBubble
  };
};

// Mask ke andar ke text gaps ko fill karna
const fillMaskHoles = (
  mask: Uint8Array,
  w: number,
  h: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
) => {
  const pad = 2;
  const bMinX = Math.max(0, minX - pad);
  const bMaxX = Math.min(w - 1, maxX + pad);
  const bMinY = Math.max(0, minY - pad);
  const bMaxY = Math.min(h - 1, maxY + pad);
  const bW = bMaxX - bMinX + 1;
  const bH = bMaxY - bMinY + 1;

  // Outer boundary se reverse flood fill
  const outside = new Uint8Array(bW * bH);
  const qX: number[] = [];
  const qY: number[] = [];

  // Seed boundary of bounding box
  for (let x = 0; x < bW; x++) {
    // top row
    const posTop = (bMinY * w) + (bMinX + x);
    if (mask[posTop] === 0) {
      outside[x] = 1;
      qX.push(bMinX + x);
      qY.push(bMinY);
    }
    // bottom row
    const posBottom = (bMaxY * w) + (bMinX + x);
    if (mask[posBottom] === 0) {
      outside[(bH - 1) * bW + x] = 1;
      qX.push(bMinX + x);
      qY.push(bMaxY);
    }
  }

  for (let y = 0; y < bH; y++) {
    // left column
    const posLeft = ((bMinY + y) * w) + bMinX;
    if (mask[posLeft] === 0 && !outside[y * bW]) {
      outside[y * bW] = 1;
      qX.push(bMinX);
      qY.push(bMinY + y);
    }
    // right column
    const posRight = ((bMinY + y) * w) + bMaxX;
    if (mask[posRight] === 0 && !outside[y * bW + (bW - 1)]) {
      outside[y * bW + (bW - 1)] = 1;
      qX.push(bMaxX);
      qY.push(bMinY + y);
    }
  }

  // BFS to fill all exterior 0s
  let head = 0;
  while (head < qX.length) {
    const cx = qX[head];
    const cy = qY[head];
    head++;

    const neighbors = [
      [cx + 1, cy],
      [cx - 1, cy],
      [cx, cy + 1],
      [cx, cy - 1]
    ];

    for (let i = 0; i < 4; i++) {
      const nx = neighbors[i][0];
      const ny = neighbors[i][1];
      if (nx >= bMinX && nx <= bMaxX && ny >= bMinY && ny <= bMaxY) {
        const localIdx = (ny - bMinY) * bW + (nx - bMinX);
        if (!outside[localIdx]) {
          const globalIdx = ny * w + nx;
          if (mask[globalIdx] === 0) {
            outside[localIdx] = 1;
            qX.push(nx);
            qY.push(ny);
          }
        }
      }
    }
  }

  // Any pixel in [minX..maxX, minY..maxY] that is 0 and NOT outside is an internal hole (Japanese text)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const localIdx = (y - bMinY) * bW + (x - bMinX);
      if (!outside[localIdx]) {
        mask[y * w + x] = 1;
      }
    }
  }
};

// ---------------------------------------------------------------------------
// 2. CONTOUR EXTRACTION & RAMER-DOUGLAS-PEUCKER
// ---------------------------------------------------------------------------
export const traceBubbleContour = (
  mask: Uint8Array,
  width: number,
  height: number,
  bounds?: { minX: number; maxX: number; minY: number; maxY: number }
): Point[] => {
  const bMinX = bounds ? Math.max(0, bounds.minX - 2) : 0;
  const bMaxX = bounds ? Math.min(width - 1, bounds.maxX + 2) : width - 1;
  const bMinY = bounds ? Math.max(0, bounds.minY - 2) : 0;
  const bMaxY = bounds ? Math.min(height - 1, bounds.maxY + 2) : height - 1;

  // 1. Find starting boundary pixel
  let startX = -1;
  let startY = -1;

  for (let y = bMinY; y <= bMaxY; y++) {
    for (let x = bMinX; x <= bMaxX; x++) {
      if (mask[y * width + x] === 1) {
        startX = x;
        startY = y;
        break;
      }
    }
    if (startX !== -1) break;
  }

  if (startX === -1) return [];

  // 2. Moore-Neighbor boundary tracing (8-connected)
  const dx = [0, 1, 1, 1, 0, -1, -1, -1];
  const dy = [-1, -1, 0, 1, 1, 1, 0, -1];

  const rawBoundary: Point[] = [];
  let currX = startX;
  let currY = startY;
  let enterDir = 6; // Came from left

  const maxSteps = width * height;
  let steps = 0;

  do {
    rawBoundary.push({ x: currX, y: currY });
    let foundNext = false;
    const checkStart = (enterDir + 5) % 8;

    for (let i = 0; i < 8; i++) {
      const dir = (checkStart + i) % 8;
      const nx = currX + dx[dir];
      const ny = currY + dy[dir];

      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        if (mask[ny * width + nx] === 1) {
          currX = nx;
          currY = ny;
          enterDir = dir;
          foundNext = true;
          break;
        }
      }
    }

    if (!foundNext) break;
    steps++;
    if (steps > maxSteps) break;
  } while (!(currX === startX && currY === startY) || rawBoundary.length < 3);

  if (rawBoundary.length < 3) return rawBoundary;

  // 3. Polygon simplification: Ramer-Douglas-Peucker (RDP) algorithm
  return simplifyRDP(rawBoundary, 2.0);
};

// Distance from point P to line segment AB
const perpendicularDistance = (p: Point, a: Point, b: Point): number => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const norm = Math.hypot(dx, dy);
  if (norm < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs(dy * p.x - dx * p.y + b.x * a.y - b.y * a.x) / norm;
};

// Ramer-Douglas-Peucker simplification
export const simplifyRDP = (points: Point[], epsilon: number): Point[] => {
  if (points.length <= 2) return points;

  let maxDist = 0;
  let index = 0;
  const last = points.length - 1;

  for (let i = 1; i < last; i++) {
    const dist = perpendicularDistance(points[i], points[0], points[last]);
    if (dist > maxDist) {
      maxDist = dist;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyRDP(points.slice(0, index + 1), epsilon);
    const right = simplifyRDP(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  } else {
    return [points[0], points[last]];
  }
};

// ---------------------------------------------------------------------------
// 3. SAFE POLYGON INSET (BORDER PROTECTION)
// ---------------------------------------------------------------------------
export const safeInsetPolygon = (points: Point[], distance: number): Point[] => {
  const n = points.length;
  if (n < 3) return points;

  // Signed area to determine winding order
  let signedArea = 0;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    signedArea += (points[i].x * points[j].y) - (points[j].x * points[i].y);
  }
  const isClockwise = signedArea < 0; // Screen coordinates (Y goes down)

  const insetPoints: Point[] = [];

  for (let i = 0; i < n; i++) {
    const prev = points[(i - 1 + n) % n];
    const curr = points[i];
    const next = points[(i + 1) % n];

    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const len1 = Math.hypot(v1x, v1y) || 1;
    const u1x = v1x / len1;
    const u1y = v1y / len1;

    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len2 = Math.hypot(v2x, v2y) || 1;
    const u2x = v2x / len2;
    const u2y = v2y / len2;

    const factor = isClockwise ? 1 : -1;
    const n1x = -u1y * factor;
    const n1y = u1x * factor;

    const n2x = -u2y * factor;
    const n2y = u2x * factor;

    const bx = n1x + n2x;
    const by = n1y + n2y;
    const bLen = Math.hypot(bx, by);

    if (bLen < 1e-4) {
      insetPoints.push({
        x: curr.x + n1x * distance,
        y: curr.y + n1y * distance
      });
      continue;
    }

    const ubx = bx / bLen;
    const uby = by / bLen;

    const dot = Math.max(0.2, n1x * ubx + n1y * uby);
    const offsetMagnitude = Math.min(distance * 2.2, distance / dot);

    insetPoints.push({
      x: curr.x + ubx * offsetMagnitude,
      y: curr.y + uby * offsetMagnitude
    });
  }

  return insetPoints;
};

// ---------------------------------------------------------------------------
// 4. CONNECTED BUBBLE SPLITTING & READING ORDER
// ---------------------------------------------------------------------------
export const smartSplitConnectedBubbles = (polygon: Point[]): Point[][] => {
  const n = polygon.length;
  if (n < 8) return [polygon];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const p = polygon[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const polyW = maxX - minX;
  const polyH = maxY - minY;
  const minDim = Math.min(polyW, polyH);

  // Narrow constriction threshold (< 48% of minimum dimension)
  const maxNeckDistance = Math.max(15, minDim * 0.48);

  interface NeckCandidate {
    i: number;
    j: number;
    dist: number;
  }

  const necks: NeckCandidate[] = [];
  const minPerimeterSeparation = Math.floor(n * 0.22);

  for (let i = 0; i < n; i++) {
    for (let j = i + minPerimeterSeparation; j < n; j++) {
      const arcLen2 = n - (j - i);
      if (arcLen2 < minPerimeterSeparation) continue;

      const p1 = polygon[i];
      const p2 = polygon[j];
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y);

      if (d <= maxNeckDistance) {
        // Line-of-sight check: constriction midpoint must lie strictly inside the polygon
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        if (isPointInsidePolygon({ x: midX, y: midY }, polygon)) {
          necks.push({ i, j, dist: d });
        }
      }
    }
  }

  if (necks.length === 0) return [polygon];

  // Pick strongest constriction (minimum distance)
  necks.sort((a, b) => a.dist - b.dist);
  const bestNeck = necks[0];

  const poly1: Point[] = [];
  for (let k = bestNeck.i; k <= bestNeck.j; k++) {
    poly1.push(polygon[k]);
  }

  const poly2: Point[] = [];
  for (let k = bestNeck.j; k < n; k++) {
    poly2.push(polygon[k]);
  }
  for (let k = 0; k <= bestNeck.i; k++) {
    poly2.push(polygon[k]);
  }

  const result: Point[][] = [];
  if (poly1.length >= 4) result.push(simplifyRDP(poly1, 1.5));
  if (poly2.length >= 4) result.push(simplifyRDP(poly2, 1.5));

  const finalPolygons = result.length > 0 ? result : [polygon];
  return sortMangaReadingOrder(finalPolygons);
};

// Check if point is inside polygon (ray-casting algorithm)
const isPointInsidePolygon = (pt: Point, poly: Point[]): boolean => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
      (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
};

// ---------------------------------------------------------------------------
// 5. MANGA READING ORDER SORTING (RTL + TOP TO BOTTOM)
// ---------------------------------------------------------------------------
export const sortMangaReadingOrder = (polygons: Point[][]): Point[][] => {
  if (polygons.length <= 1) return polygons;

  interface PolyBounds {
    poly: Point[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    xMid: number;
    yMid: number;
    height: number;
  }

  const boundsList: PolyBounds[] = polygons.map(poly => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of poly) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    return {
      poly,
      minX,
      maxX,
      minY,
      maxY,
      xMid: (minX + maxX) / 2,
      yMid: (minY + maxY) / 2,
      height: Math.max(1, maxY - minY)
    };
  });

  boundsList.sort((a, b) => {
    // Vertical overlap calculation
    const overlapY = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
    const minHeight = Math.min(a.height, b.height);
    const overlapRatio = overlapY / minHeight;

    // If bubbles share > 40% vertical overlap (horizontally adjacent):
    // Japanese Manga RTL: Rightmost bubble reads first (xMid descending)
    if (overlapRatio > 0.40) {
      return b.xMid - a.xMid;
    }

    // Vertically stacked: Top bubble reads first (yMid ascending)
    return a.yMid - b.yMid;
  });

  return boundsList.map(b => b.poly);
};

// ---------------------------------------------------------------------------
// 6. TEXT FITTING, SIZING & CENTERING
// ---------------------------------------------------------------------------
export const fitTextInBubble = (
  text: string,
  polygon: Point[],
  fontConfig: FontConfig,
  canvasWidth: number,
  canvasHeight: number
): TextFittingResult => {
  const n = polygon.length;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of polygon) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  // Optical centroid (polygon moments)
  let areaTimes2 = 0;
  let cxSum = 0;
  let cySum = 0;

  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const factor = (polygon[i].x * polygon[j].y) - (polygon[j].x * polygon[i].y);
    areaTimes2 += factor;
    cxSum += (polygon[i].x + polygon[j].x) * factor;
    cySum += (polygon[i].y + polygon[j].y) * factor;
  }

  let cx = (minX + maxX) / 2;
  let cy = (minY + maxY) / 2;

  if (Math.abs(areaTimes2) > 1e-4) {
    const area = areaTimes2 / 2;
    cx = cxSum / (6 * area);
    cy = cySum / (6 * area);
  }

  // Safe interior padding
  const padding = fontConfig.padding ?? 8;
  const rawSafeW = Math.max(30, (maxX - minX) - padding * 2);
  const rawSafeH = Math.max(30, (maxY - minY) - padding * 2);

  // Optical width: check horizontal span at centroid Y
  const spanPoints: number[] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const p1 = polygon[i];
    const p2 = polygon[j];
    if ((p1.y <= cy && p2.y >= cy) || (p2.y <= cy && p1.y >= cy)) {
      if (Math.abs(p2.y - p1.y) > 1e-4) {
        const xIntersect = p1.x + ((cy - p1.y) * (p2.x - p1.x)) / (p2.y - p1.y);
        spanPoints.push(xIntersect);
      }
    }
  }

  let chordW = rawSafeW;
  if (spanPoints.length >= 2) {
    spanPoints.sort((a, b) => a - b);
    const measuredChord = spanPoints[spanPoints.length - 1] - spanPoints[0];
    if (measuredChord > 30) {
      chordW = Math.max(30, measuredChord - padding * 2);
    }
  }

  const targetSafeW = Math.min(rawSafeW, chordW);
  const baseSize = fontConfig.baseFontSize || 18;
  const minScale = fontConfig.minScale ?? 0.75;
  const minAllowedSize = Math.max(10, Math.round(baseSize * minScale));

  // Binary search or iterative font scale
  let chosenFontSize = baseSize;
  let chosenScale = 1.0;
  const lineHeightMult = fontConfig.lineHeight || 1.2;

  // Approximate word wrapping and height check
  const testFit = (fSize: number) => {
    const avgCharW = fSize * 0.52;
    const maxCharsPerLine = Math.max(4, Math.floor(targetSafeW / avgCharW));
    const words = text.split(/\s+/);
    let lineCount = 1;
    let currentLineLen = 0;

    for (const w of words) {
      if (currentLineLen + w.length + 1 <= maxCharsPerLine) {
        currentLineLen += (currentLineLen === 0 ? w.length : w.length + 1);
      } else {
        lineCount++;
        currentLineLen = w.length;
      }
    }

    const totalTextH = lineCount * fSize * lineHeightMult;
    return totalTextH <= rawSafeH;
  };

  if (!testFit(baseSize)) {
    let low = minAllowedSize;
    let high = baseSize;
    let best = minAllowedSize;

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      if (testFit(mid)) {
        best = mid;
        low = mid + 1; // Try larger
      } else {
        high = mid - 1;
      }
    }
    chosenFontSize = best;
    chosenScale = Number((chosenFontSize / baseSize).toFixed(2));
  }

  // Calculate lineWrap and percentage coordinates
  const avgCharW = chosenFontSize * 0.52;
  const smartWrapChars = Math.max(4, Math.floor(targetSafeW / avgCharW));
  let dynamicLineWrap: number | 'auto' = smartWrapChars;
  try {
    const wrapResult = calculateSmartDialogueWrap(text, {
      fontSize: chosenFontSize,
      fontFamily: fontConfig.fontFamily,
      fontWeight: fontConfig.fontWeight,
      fontStyle: fontConfig.fontStyle
    });
    if (wrapResult && typeof wrapResult.lineWrap === 'number') {
      dynamicLineWrap = wrapResult.lineWrap;
    }
  } catch {
    dynamicLineWrap = smartWrapChars;
  }

  const widthPercent = Math.max(6, Math.min(95, (targetSafeW / canvasWidth) * 100));
  const cxPercent = Math.max(2, Math.min(98, (cx / canvasWidth) * 100));
  const cyPercent = Math.max(2, Math.min(98, (cy / canvasHeight) * 100));

  return {
    text,
    fontSize: chosenFontSize,
    scale: chosenScale,
    widthPercent,
    cxPercent,
    cyPercent,
    lineWrap: dynamicLineWrap,
    bounds: { minX, maxX, minY, maxY }
  };
};

// ---------------------------------------------------------------------------
// 7. MAIN SMART PASTE PIPELINE
// ---------------------------------------------------------------------------
export const executeSmartPaste = async (
  params: SmartPasteParams
): Promise<SmartPasteResult> => {
  const {
    imageSrc,
    clickXPercent,
    clickYPercent,
    tolerance = 22,
    scriptQueue,
    currentScriptIndex,
    fontConfig,
    formatTextCase = (t) => t
  } = params;

  return new Promise<SmartPasteResult>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = imageSrc;

    img.onload = () => {
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        resolve({
          success: false,
          message: 'Could not initialize image processing canvas',
          createdTexts: [],
          cleanStroke: null,
          consumedLines: 0,
          newScriptIndex: currentScriptIndex,
          splitCount: 0
        });
        return;
      }

      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, width, height);

      const clickPixelX = (clickXPercent / 100) * width;
      const clickPixelY = (clickYPercent / 100) * height;

      // 1. Flood fill detection with hole filling for interior text
      const flood = floodFillBubble(imageData, clickPixelX, clickPixelY, tolerance);
      if (!flood) {
        resolve({
          success: false,
          message: 'No distinct speech bubble detected at clicked position',
          createdTexts: [],
          cleanStroke: null,
          consumedLines: 0,
          newScriptIndex: currentScriptIndex,
          splitCount: 0
        });
        return;
      }

      // 2. Trace contour
      const contour = traceBubbleContour(flood.mask, width, height, {
        minX: flood.minX,
        maxX: flood.maxX,
        minY: flood.minY,
        maxY: flood.maxY
      });

      if (contour.length < 3) {
        resolve({
          success: false,
          message: 'Could not trace bubble contour polygon',
          createdTexts: [],
          cleanStroke: null,
          consumedLines: 0,
          newScriptIndex: currentScriptIndex,
          splitCount: 0
        });
        return;
      }

      // 3. Auto-clean: Inset contour polygon to protect comic border (3px for white, 5px for black)
      const insetDist = flood.isBlackBubble ? 5 : 3;
      const cleanContour = safeInsetPolygon(contour, insetDist);

      // Convert inset polygon to percentage points for PenStroke clean layer
      const cleanPercentPoints = cleanContour.map(pt => ({
        x: Math.max(0, Math.min(100, (pt.x / width) * 100)),
        y: Math.max(0, Math.min(100, (pt.y / height) * 100))
      }));

      const cleanStroke: PenStroke = {
        points: cleanPercentPoints,
        color: flood.isBlackBubble ? 'black' : 'white',
        size: 2,
        isEraser: false,
        isLasso: true
      };

      // 4. Connected bubble neck detection & splitting
      const splitPolygons = smartSplitConnectedBubbles(contour);
      const splitCount = splitPolygons.length;

      // 5. Text fitting and script queue advancement
      const createdTexts: PlacedDialogue[] = [];
      let scriptCursor = currentScriptIndex;
      let consumedLines = 0;

      for (let i = 0; i < splitPolygons.length; i++) {
        const poly = splitPolygons[i];

        // Find next valid script dialogue (skipping pure SFX lines)
        let dialogueText = 'TEXT';
        let dialogueLText: string | undefined = undefined;

        while (scriptCursor < scriptQueue.length && isSfxText(scriptQueue[scriptCursor]?.text || '')) {
          scriptCursor++;
        }

        if (scriptCursor < scriptQueue.length) {
          dialogueText = scriptQueue[scriptCursor].text;
          dialogueLText = scriptQueue[scriptCursor].lText;
          scriptCursor++;
          consumedLines++;
        }

        const formatted = formatTextCase(dialogueText);
        const fit = fitTextInBubble(formatted, poly, fontConfig, width, height);

        const newId = Math.random().toString(36).substring(2, 11);
        const autoTextColor = flood.isBlackBubble ? '#FFFFFF' : '#000000';

        const placed: PlacedDialogue = {
          id: newId,
          text: fit.text,
          lText: dialogueLText,
          x: fit.cxPercent,
          y: fit.cyPercent,
          fontSize: fit.fontSize,
          scale: 1.0,
          width: fit.widthPercent,
          rotation: 0,
          shape: 'rectangle',
          textAlign: 'center',
          strokeWidth: fontConfig.strokeWidth ?? 0,
          backgroundColor: 'transparent', // Bubble is cleanly redrawn underneath!
          textColor: fontConfig.textColor || autoTextColor,
          paddingX: 0,
          paddingY: 0,
          fontStyle: fontConfig.fontStyle || 'normal',
          fontWeight: fontConfig.fontWeight || 'normal',
          fontFamily: fontConfig.fontFamily,
          lineHeight: fontConfig.lineHeight || 1.2,
          lineWrap: fit.lineWrap
        };

        createdTexts.push(placed);
      }

      resolve({
        success: true,
        message: splitCount > 1 
          ? `✨ Detected ${splitCount} connected bubbles & pasted ${consumedLines} dialogues` 
          : `✨ Auto-cleaned & pasted dialogue into bubble`,
        createdTexts,
        cleanStroke,
        consumedLines,
        newScriptIndex: scriptCursor,
        splitCount
      });
    };

    img.onerror = () => {
      resolve({
        success: false,
        message: 'Failed to load page image for smart paste',
        createdTexts: [],
        cleanStroke: null,
        consumedLines: 0,
        newScriptIndex: currentScriptIndex,
        splitCount: 0
      });
    };
  });
};

// Aliases for full backwards compatibility
export const floodFill = floodFillBubble;
export const tracePolygon = traceBubbleContour;
export const insetPolygon = safeInsetPolygon;
export const detectNecksAndSplit = smartSplitConnectedBubbles;
export const fitTextInPolygon = fitTextInBubble;
