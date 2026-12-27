
export type ReadingMode = 'webtoon' | 'manga';

export interface HistoryState { 
  texts: Record<string, PlacedDialogue[]>; 
  drawings: Record<string, PenStroke[]>; 
  bubbleSelections?: Record<string, BubbleSelection[]>;
  scriptIndex?: number;
}

export interface ScriptLine {
  index: string;
  text: string;
  lText?: string;
}

export interface ScriptFile {
  name: string;
  content: ScriptLine[];
  rawText?: string;
}

export interface BackgroundImportState {
  total: number;
  completed: number;
  currentChapterName: string;
  stageProgress: number; // 0 to 100 percentage of current chapter's slicing/processing
  statusMessage: string;
  isComplete: boolean;
}

export interface MangaChapter {
  id: string;
  originalName: string;
  displayName: string;
  file?: File; // Optional because it cannot be persisted in localStorage
  rawOriginalFile?: File; // Original unmerged file before any page count reshaping
  chapterNumber: number; // For sorting
  script?: ScriptLine[]; // Flat list of all dialogues
  scriptFileName?: string; // Persist the imported script file name
  rawText?: string; // Persist the raw script text for positioning
  availableScripts?: ScriptFile[]; // All scripts found in the import
  lastScriptIndex?: number; // Persist where we left off in the script
  lastOpenedPageIndex?: number; // Persist last opened page index
  placedTexts?: Record<string, PlacedDialogue[]>; // pageName -> dialogues
  drawings?: Record<string, PenStroke[]>; // pageName -> strokes
  history?: HistoryState[]; // Persist Undo Stack
  historyIndex?: number; // Persist Undo Position
  isExported?: boolean; // Flag to indicate if chapter has been exported/downloaded
  bubbleSelections?: Record<string, BubbleSelection[]>; // pageName -> bubble selections
  isAiScanned?: boolean; // Flag indicating dialogue script was scanned & filtered by AI
}

export interface ScriptScanState {
  isScanning: boolean;
  currentChapterId: string | null;
  currentChapterName: string;
  totalChapters: number;
  completedChapters: number;
  totalRemovedCount: number;
  lastCleanedChapterName?: string;
  lastCleanedRemovedCount?: number;
  statusMessage: string;
}

export interface BubbleSelection {
  id: string;
  number: number;
  x: number; // percentage center X
  y: number; // percentage center Y
  width: number; // percentage width
  height: number; // percentage height
  pageName: string;
  svgPath?: string; // Exact detected bubble contour SVG path in percentage coordinates (0-100)
  contourPoints?: { x: number; y: number }[]; // Array of percentage points
  cropRect?: { x: number; y: number; w: number; h: number }; // Optional user-adjusted OCR & clean rectangle (%)
  rotation?: number; // Detected dialogue tilt angle in degrees (e.g. -12 for slanted text)
}

export interface PenStroke {
  points: {x: number, y: number}[]; // Array of percentage coordinates (0-100)
  color: BackgroundColor; // 'white' | 'black'
  size: number; // Relative size
  isEraser: boolean;
  isRect?: boolean;
  rect?: { x: number; y: number; w: number; h: number };
  isLasso?: boolean;
  isImagePatch?: boolean;
  patchDataUrl?: string;
}

export interface MangaPage {
  fileName: string;
  blobUrl: string | null; // Loaded lazily or on demand
}

export type TextShape = 'rectangle' | 'rounded' | 'ellipse' | 'cloud' | 'spiky' | 'burst' | 'speech-left' | 'speech-right' | 'electric';
export type TextAlign = 'left' | 'center' | 'right';
export type BackgroundColor = 'white' | 'black' | 'transparent' | 'auto' | string;

export interface TextPreset {
  id: string;
  name: string;
  fontSize: number;
  strokeWidth: number;
  backgroundColor: BackgroundColor;
  paddingX: number;
  paddingY: number;
  fontStyle: 'normal' | 'italic';
  fontWeight: 'normal' | 'bold';
  fontFamily: string;
  lineHeight: number;
  shape: TextShape;
  lineWrap: number | 'auto';
  textAlign: TextAlign;
  textCase?: 'uppercase' | 'lowercase' | 'sentence';
}

export interface PlacedDialogue {
  id: string;
  text: string;
  lText?: string;
  x: number;
  y: number; // Percentages relative to image
  fontSize: number; // Base font size
  scale: number; // Transform scale (for resizing without reflow)
  rotation?: number; // Rotation in degrees
  width: number; // Percentage width for wrapping control
  height?: number; // Percentage height for shapes
  shape?: TextShape; // Default is rectangle
  textAlign?: TextAlign; 
  strokeWidth?: number; // 0 = none, 1, 2, 3... relative thickness
  backgroundColor?: BackgroundColor; // 'white' | 'black' | 'transparent'
  paddingX?: number; // Extra horizontal padding (0-100)
  paddingY?: number; // Extra vertical padding (0-100)
  borderRadius?: number; // 0 to 50 (percentage of size)
  fontStyle?: 'normal' | 'italic'; // New property for Italic support
  fontWeight?: 'normal' | 'bold'; // New property for Bold support
  fontFamily?: string; // Custom font family name
  lineHeight?: number; // 1-10 mapping for line spacing
  isShape?: boolean; // Flag to identify if this was created as a shape
  isUsedInManager?: boolean; // Flag to mark shape as filled in manager
  textColor?: string; // Custom text color option: auto, black, white, red
  lineWrap?: number | 'auto'; // Line wrap setting
}

export enum ViewState {
  LIBRARY = 'LIBRARY',
  PAGE_LIST = 'PAGE_LIST',
  READER = 'READER',
}

export interface OnlineWebFont {
  hash: string;
  fontName: string;
  cssUrl: string;
  woff2Url?: string;
  ttfUrl?: string;
  previewUrl?: string;
  addedAt?: number;
}