import React, { useEffect, useRef, useState } from 'react';
import { Upload, FileArchive, Trash2, BookOpen, Download, Loader2, AlertTriangle, X, Smartphone, Book, Settings, RotateCcw, Trash, Check } from 'lucide-react';
import { BackgroundImportState, MangaChapter, ReadingMode, ScriptFile, ScriptLine } from '../types';
import { parseChapterName, sortChapters, parseScript, parseScriptContent, mapPlacedTextsToPages, mapDrawingsToPages, convertHomoglyphs } from '../utils';
import { generateEditedZip, extractMainZip, extractScriptsFromZip, getZipFileNames } from '../services/zipService';
import { loadAllFontsToDocument, loadCustomFontsFromDB } from '../services/fontService';
import { getChapterProgress, clearAllData, deleteChapterProgress, getGlobalSettings, saveChapters } from '../services/storageService';
import { ChapterThumbnail } from './ChapterThumbnail';
import { SettingsModal } from './SettingsModal';
import { ChapterActionModal } from './ChapterActionModal';
import { TranslateProgressModal } from './TranslateProgressModal';
import { ChapterDownloadModal } from './ChapterDownloadModal';
import { generateChapterPdf } from '../services/pdfService';
import { getCustomWatermarkText, saveCustomWatermarkText, resetCustomWatermarkText, DEFAULT_WATERMARK_TEXT } from '../services/watermarkService';
import { downloadProjectBackup, parseAndRestoreProjectBackup } from '../services/backupService';
import {
  WordReplaceRule,
  getWordReplaceRules,
  saveWordReplaceRules,
  parseSourceWordsInput,
  parseWordRulesFromTxt,
  applyWordReplaceRulesToScriptLines,
} from '../services/wordListService';
import { reshapeZipToPageCount, remapChapterEdits, RemapEditsResult } from '../services/imageStitchService';
import {
  AiSettings,
  getAiSettings,
  saveAiSettings,
  translateChapterWithGemini,
  TranslationProgress,
  parseMultipleApiKeysInput,
  maskApiKey
} from '../services/geminiService';
import { enqueueChaptersForScriptScan, hasValidApiKey } from '../services/scriptScanService';


interface LibraryViewProps {
  chapters: MangaChapter[];
  setChapters: React.Dispatch<React.SetStateAction<MangaChapter[]>>;
  onChapterSelect: (chapter: MangaChapter, mode: ReadingMode) => void;
  isReadModeOn: boolean;
  setIsReadModeOn: React.Dispatch<React.SetStateAction<boolean>>;
  onBackgroundImportChange?: (status: BackgroundImportState | null) => void;
}

interface ChapterItemProps {
  chapter: MangaChapter;
  index: number;
  processingState: any;
  deleteConfirmId: string | null;
  onChapterClick: () => void;
  onChapterLongPress: () => void;
  onDownloadClick: (e: React.MouseEvent) => void;
  onDeleteClick: (e: React.MouseEvent) => void;
  isReadModeOn: boolean;
}

const ChapterItem: React.FC<ChapterItemProps> = ({
  chapter, index, processingState, deleteConfirmId, onChapterClick, onChapterLongPress, onDownloadClick, onDeleteClick, isReadModeOn
}) => {
  const [imageCount, setImageCount] = useState<number>(0);
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isLongPressRef = useRef(false);
  
  const serialNumberFormatted = `#${String(index + 1).padStart(2, '0')}`;
  
  // Use chapter.chapterNumber if it is a valid number, otherwise default to index + 1
  const chapNo = (chapter.chapterNumber !== undefined && chapter.chapterNumber < 9999) 
    ? chapter.chapterNumber 
    : index + 1;
  const chapterFormatted = `CHAPTER ${String(chapNo).padStart(2, '0')}`;

  const handlePointerDown = (e: React.PointerEvent) => {
    isLongPressRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      isLongPressRef.current = true;
      onChapterLongPress();
    }, 500);
  };

  const handlePointerUp = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (timerRef.current) {
      const dist = Math.hypot(e.clientX - startPosRef.current.x, e.clientY - startPosRef.current.y);
      if (dist > 10) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    }
  };

  const handleClick = (e: React.MouseEvent) => {
    if (isLongPressRef.current) {
      isLongPressRef.current = false;
      return;
    }
    if (!processingState && !deleteConfirmId) {
      onChapterClick();
    }
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    onChapterLongPress();
  };

  return (
    <div 
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerMove={handlePointerMove}
      onPointerCancel={handlePointerUp}
      onContextMenu={handleContextMenu}
      onClick={handleClick}
      style={{ contentVisibility: 'auto', containIntrinsicSize: '84px' }}
      className={`relative overflow-hidden bg-[#1E293B]/90 p-4 rounded-xl flex items-center justify-between border border-white/10 shadow-lg transition-colors select-none ${processingState || deleteConfirmId ? 'opacity-70 pointer-events-none' : 'active:scale-[0.98] cursor-pointer hover:bg-slate-800 hover:border-white/20'}`}
      title="Tap to read, or long-press for OCR Dialogues and Chapter Options"
    >
      {/* Realtime Export Progress Overlay */}
      {processingState && processingState.id === chapter.id && (
        <div className="absolute inset-0 bg-slate-900/90 backdrop-blur-sm z-20 flex flex-col items-center justify-center p-3 animate-in fade-in duration-150">
          <Loader2 className="w-6 h-6 text-indigo-400 animate-spin mb-1.5" />
          <span className="text-white text-xs font-semibold text-center px-2 truncate max-w-full">
            {processingState.message || "Exporting Chapter..."}
          </span>
          <div className="w-3/4 max-w-[200px] bg-slate-700 h-1.5 rounded-full mt-2 overflow-hidden">
            <div
              className="bg-gradient-to-r from-indigo-500 to-purple-500 h-full transition-all duration-200"
              style={{ width: `${processingState.percent}%` }}
            />
          </div>
          <span className="text-slate-400 text-[10px] font-mono mt-1">{processingState.percent}%</span>
        </div>
      )}

      <div className="flex items-center gap-4 min-w-0 flex-1">
        <div className="ml-1">
          <ChapterThumbnail 
            file={chapter.file} 
            serialNumber={serialNumberFormatted}
            onImageCountLoaded={setImageCount}
          />
        </div>
        <div className="flex flex-col min-w-0 ml-3 justify-center">
          <div className="flex items-center gap-2">
            <span className="font-bold text-lg text-gray-100 truncate leading-tight">
              {chapterFormatted}
            </span>
            {(chapter.scriptFileName?.includes('AI OCR') || chapter.scriptFileName?.includes('AI Translated')) && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-600/40 text-indigo-300 text-[9px] font-bold uppercase tracking-wider">
                AI OCR
              </span>
            )}
          </div>
          {imageCount > 0 && (
            <span className="text-[10px] text-gray-400 font-mono leading-tight mt-0.5">Total Page : {imageCount}</span>
          )}
          {!chapter.file && <span className="text-[10px] text-red-400 mt-0.5 leading-tight">File missing - Re-import</span>}
        </div>
      </div>
      
      <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
          {chapter.file && !isReadModeOn && (
              <button 
                onClick={onDownloadClick}
                className="p-2 hover:bg-green-500/20 rounded-full transition-colors group"
                title="Download Chapter (ZIP / PDF)"
              >
                <Download className={`w-6 h-6 transition-colors ${chapter.isExported ? 'text-green-500 fill-green-500' : 'text-gray-500 group-hover:text-green-400'}`} />
              </button>
          )}
          <button 
            onClick={onDeleteClick}
            className="p-2 hover:bg-red-500/20 rounded-full text-gray-500 hover:text-red-400 transition-colors"
          >
            <Trash2 className="w-5 h-5" />
          </button>
      </div>
    </div>
  );
};

export const LibraryView: React.FC<LibraryViewProps> = ({ 
  chapters, 
  setChapters, 
  onChapterSelect, 
  isReadModeOn, 
  setIsReadModeOn,
  onBackgroundImportChange 
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [processingState, setProcessingState] = useState<{ id: string; percent: number; message?: string } | null>(null);
  const [downloadModalChapter, setDownloadModalChapter] = useState<MangaChapter | null>(null);
  const [backgroundImport, setBackgroundImport] = useState<BackgroundImportState | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [modeSelectChapter, setModeSelectChapter] = useState<MangaChapter | null>(null);

  const updateImportProgress = (state: BackgroundImportState | null) => {
    setBackgroundImport(state);
    onBackgroundImportChange?.(state);
  };

  // 1. Target Page Count for auto-slice/merge in Editor/Library (0 = original natural pages)
  const [targetPageCount, setTargetPageCount] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('mangaFlow_targetPageCount');
      if (saved !== null) {
        const val = parseInt(saved, 10);
        return isNaN(val) ? 0 : Math.max(0, val);
      }
    } catch (e) {
      console.warn('Failed to load targetPageCount', e);
    }
    return 0;
  });

  // 2. Export Target Page Count (0 = same as edit / original, or 18..30)
  const [exportPageCount, setExportPageCount] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('mangaFlow_exportPageCount');
      if (saved !== null) {
        const val = parseInt(saved, 10);
        return isNaN(val) ? 0 : Math.max(0, val);
      }
    } catch (e) {
      console.warn('Failed to load exportPageCount', e);
    }
    return 0;
  });

  const handleExportPageCountChange = (count: number) => {
    setExportPageCount(count);
    try {
      localStorage.setItem('mangaFlow_exportPageCount', count.toString());
    } catch (e) {
      console.warn('Failed to save exportPageCount', e);
    }
  };

  const handleTargetPageCountChange = async (valStr: string) => {
    const parsed = parseInt(valStr, 10);
    const count = isNaN(parsed) || parsed < 0 ? 0 : parsed;
    setTargetPageCount(count);
    try {
      localStorage.setItem('mangaFlow_targetPageCount', count.toString());
    } catch (e) {
      console.warn('Failed to save targetPageCount', e);
    }

    // Automatically reshape existing imported chapters if count changed
    if (chapters.length > 0) {
      updateImportProgress({
        total: chapters.length,
        completed: 0,
        currentChapterName: chapters[0].displayName || chapters[0].originalName,
        stageProgress: 0,
        statusMessage: count > 0 ? `Reshaping chapters to ${count} pages...` : 'Restoring original page count...',
        isComplete: false
      });
      try {
        for (let i = 0; i < chapters.length; i++) {
          const chap = chapters[i];
          const baseFile = chap.rawOriginalFile || chap.file;
          if (baseFile) {
            updateImportProgress({
              total: chapters.length,
              completed: i,
              currentChapterName: chap.displayName || chap.originalName,
              stageProgress: 0,
              statusMessage: `Adjusting "${chap.displayName || chap.originalName}" (${i + 1}/${chapters.length})...`,
              isComplete: false
            });
            let finalFile = baseFile;
            if (count > 0) {
              finalFile = await reshapeZipToPageCount(baseFile, count, (percent, msg) => {
                updateImportProgress({
                  total: chapters.length,
                  completed: i,
                  currentChapterName: chap.displayName || chap.originalName,
                  stageProgress: percent,
                  statusMessage: `Chapter ${i + 1}/${chapters.length}: ${msg} (${percent}%)`,
                  isComplete: false
                });
              });
            }

            // Remap edits if chapter had placed texts, drawings, or bubbles and file changed
            let remappedPlacedTexts = chap.placedTexts;
            let remappedDrawings = chap.drawings;
            let remappedBubbleSelections = chap.bubbleSelections;
            let remappedHistory = chap.history;

            const currentFile = chap.file;
            if (currentFile && finalFile && currentFile !== finalFile) {
              const remapped = await remapChapterEdits(
                currentFile,
                finalFile,
                chap.placedTexts,
                chap.drawings,
                chap.bubbleSelections,
                chap.history
              );
              remappedPlacedTexts = remapped.placedTexts;
              remappedDrawings = remapped.drawings;
              remappedBubbleSelections = remapped.bubbleSelections;
              remappedHistory = remapped.history;
            }

            setChapters(prev => prev.map(c => c.id === chap.id ? {
              ...c,
              rawOriginalFile: baseFile,
              file: finalFile,
              placedTexts: remappedPlacedTexts,
              drawings: remappedDrawings,
              bubbleSelections: remappedBubbleSelections,
              history: remappedHistory,
              lastOpenedPageIndex: chap.lastOpenedPageIndex || 0
            } : c));
          }
        }
        updateImportProgress({
          total: chapters.length,
          completed: chapters.length,
          currentChapterName: '',
          stageProgress: 100,
          statusMessage: 'All chapters reshaped successfully!',
          isComplete: true
        });
        setTimeout(() => updateImportProgress(null), 3000);
      } catch (err) {
        console.error('Failed to reshape existing chapters:', err);
        updateImportProgress(null);
      }
    }
  };

  // AI OCR & Translation States
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => getAiSettings());
  const [savedApiKeys, setSavedApiKeys] = useState<string[]>(() =>
    (getAiSettings().apiKeys || []).map(k => k.trim()).filter(Boolean)
  );
  const [draftApiKeys, setDraftApiKeys] = useState<string[]>(() =>
    (getAiSettings().apiKeys || []).map(k => k.trim()).filter(Boolean)
  );
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [inputKeyValue, setInputKeyValue] = useState<string>('');
  const [showKeyText, setShowKeyText] = useState(false);
  const [keySaveSuccess, setKeySaveSuccess] = useState(false);
  const [keyFeedback, setKeyFeedback] = useState<string | null>(null);
  const [actionModalChapter, setActionModalChapter] = useState<MangaChapter | null>(null);

  // Custom Export Watermark States
  const [watermarkText, setWatermarkText] = useState<string>(() => getCustomWatermarkText());
  const [inputWatermarkValue, setInputWatermarkValue] = useState<string>(() => getCustomWatermarkText());
  const [backupFeedback, setBackupFeedback] = useState<string | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  // Word Replace List (Multi-source -> Target)
  const [wordRules, setWordRules] = useState<WordReplaceRule[]>(() => getWordReplaceRules());
  const [wordRuleSourcesInput, setWordRuleSourcesInput] = useState('');
  const [wordRuleTargetInput, setWordRuleTargetInput] = useState('');
  const [wordRuleFeedback, setWordRuleFeedback] = useState<string | null>(null);
  const wordRuleTxtInputRef = useRef<HTMLInputElement | null>(null);
  const [settingsTab, setSettingsTab] = useState<'general' | 'ai' | 'words' | 'backup'>('general');

  // Settings modal input states for page slices
  const [inputTargetPageCount, setInputTargetPageCount] = useState<number>(() => targetPageCount);
  const [inputExportPageCount, setInputExportPageCount] = useState<number>(() => exportPageCount);

  const persistApiKeys = (keys: string[]) => {
    const cleaned = Array.from(new Set(keys.map(k => k.trim()).filter(Boolean)));
    setSavedApiKeys(cleaned);
    setDraftApiKeys(cleaned);
    const updatedSettings = { ...getAiSettings(), apiKeys: cleaned };
    saveAiSettings(updatedSettings);
    setAiSettings(updatedSettings);
  };

  const handleAddDraftApiKeys = (raw: string, baseList: string[] = draftApiKeys): string[] => {
    const parsed = parseMultipleApiKeysInput(raw);
    if (parsed.length === 0) return baseList;
    const existingSet = new Set(baseList);
    const added: string[] = [];
    for (const k of parsed) {
      if (!existingSet.has(k)) {
        existingSet.add(k);
        added.push(k);
      }
    }
    if (added.length === 0) {
      setKeyFeedback('⚠️ Ye API key(s) already add hain.');
      return baseList;
    }
    const merged = [...baseList, ...added];
    setDraftApiKeys(merged);
    setInputKeyValue('');
    setKeyFeedback(`✅ ${added.length} new API key${added.length > 1 ? 's' : ''} add ho gayi (Total: ${merged.length}).`);
    setKeySaveSuccess(false);
    return merged;
  };

  const handleSaveWatermark = (val: string) => {
    saveCustomWatermarkText(val);
    setWatermarkText(val);
  };

  const [isTranslating, setIsTranslating] = useState(false);
  const [translatingChapter, setTranslatingChapter] = useState<MangaChapter | null>(null);
  const [translationProgress, setTranslationProgress] = useState<TranslationProgress | null>(null);
  const [translationError, setTranslationError] = useState<string | null>(null);
  const [ocrSrtResult, setOcrSrtResult] = useState<{ srtContent: string; srtFileName: string } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Multiple Chapters Import Selection States
  interface PendingChapterItem {
    id: string;
    file: File;
    name: string;
    displayName: string;
    chapterNumber: number;
  }

  interface PendingImportData {
    items: PendingChapterItem[];
    scripts: ScriptFile[];
  }

  const [pendingImportData, setPendingImportData] = useState<PendingImportData | null>(null);
  const [selectedImportChapterIds, setSelectedImportChapterIds] = useState<Set<string>>(new Set());

  // Pre-load fonts for export functionality
  useEffect(() => {
    loadAllFontsToDocument();
    loadCustomFontsFromDB().catch(err => console.error("Failed to pre-load custom fonts in LibraryView:", err));
  }, []);

  const handleChapterLongPress = (chapter: MangaChapter) => {
    setActionModalChapter(chapter);
  };

  const handleStartTranslate = async (chapter: MangaChapter) => {
    const currentSettings = getAiSettings();
    setAiSettings(currentSettings);

    if (!chapter.file) {
      alert("Chapter ZIP file missing. Please re-import this chapter.");
      return;
    }

    const activeKeyCount = Math.max(1, (currentSettings.apiKeys || []).filter(k => k.trim()).length);

    setTranslatingChapter(chapter);
    setIsTranslating(true);
    setTranslationError(null);
    setOcrSrtResult(null);
    setTranslationProgress({
      phase: 'ocr',
      currentBatch: 0,
      totalBatches: 1,
      processedPages: 0,
      totalPages: 1,
      totalKeys: activeKeyCount,
      message: 'Preparing chapter pages for OCR...',
      percent: 0
    });

    const abortController = new AbortController();
    abortControllerRef.current = abortController;

    try {
      const result = await translateChapterWithGemini(
        chapter,
        currentSettings,
        (prog) => setTranslationProgress(prog),
        abortController.signal
      );

      // Save generated SRT result for download
      setOcrSrtResult({
        srtContent: result.srtContent,
        srtFileName: result.srtFileName
      });

      // User instruction: "Ab ocr hone ke baad dialogues import na ho"
      // Dialogues are NOT imported into the chapter; chapter object remains untouched.
    } catch (err: any) {
      if (abortController.signal.aborted) {
        setIsTranslating(false);
        setTranslatingChapter(null);
        setOcrSrtResult(null);
        return;
      }
      setTranslationError(err?.message || 'OCR failed.');
    }
  };

  const handleDownloadSrt = () => {
    if (!ocrSrtResult?.srtContent) return;
    const blob = new Blob([ocrSrtResult.srtContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = ocrSrtResult.srtFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleCancelTranslation = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setIsTranslating(false);
    setTranslatingChapter(null);
    setTranslationError(null);
    setOcrSrtResult(null);
  };

  const handleRetryTranslation = () => {
    if (translatingChapter) {
      handleStartTranslate(translatingChapter);
    }
  };

  const handleToggleChapterSelect = (id: string) => {
    setSelectedImportChapterIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAllImportChapters = () => {
    if (!pendingImportData) return;
    setSelectedImportChapterIds(new Set(pendingImportData.items.map(item => item.id)));
  };

  const handleDeselectAllImportChapters = () => {
    setSelectedImportChapterIds(new Set());
  };

  const handleCancelPendingImport = () => {
    setPendingImportData(null);
    setSelectedImportChapterIds(new Set());
    updateImportProgress(null);
  };

  const processSelectedChapters = async (
    chaptersToProcess: { file: File; name: string }[],
    initialScripts: ScriptFile[]
  ) => {
    const totalChapters = chaptersToProcess.length;
    if (totalChapters === 0) return;

    // Strictly sort in natural sequential order (Chapter 1, Chapter 2, Chapter 3...) so processing starts from 1 and never middle
    chaptersToProcess.sort((a, b) => {
      const numA = parseChapterName(a.name).number;
      const numB = parseChapterName(b.name).number;
      if (numA !== numB) return numA - numB;
      return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
    });

    const accumulatedScripts = [...initialScripts];

    for (let i = 0; i < totalChapters; i++) {
      const zipItem = chaptersToProcess[i];
      const rawFile = zipItem.file;
      let finalFile = rawFile;

      updateImportProgress({
        total: totalChapters,
        completed: i,
        currentChapterName: zipItem.name,
        stageProgress: 0,
        statusMessage: `Processing "${zipItem.name}" (${i + 1}/${totalChapters})...`,
        isComplete: false
      });

      // Reshape / partition if targetPageCount > 0
      if (targetPageCount > 0) {
        try {
          finalFile = await reshapeZipToPageCount(rawFile, targetPageCount, (percent, msg) => {
            updateImportProgress({
              total: totalChapters,
              completed: i,
              currentChapterName: zipItem.name,
              stageProgress: percent,
              statusMessage: `"${zipItem.name}": ${msg} (${percent}%)`,
              isComplete: false
            });
          });
        } catch (err) {
          console.warn(`Reshaping failed for ${zipItem.name}, using original:`, err);
        }
      }

      // Extract internal scripts from this chapter zip
      try {
        const internalScripts = await extractScriptsFromZip(finalFile);
        internalScripts.forEach(s => {
          const uniqueName = `${zipItem.name.replace('.zip', '')} - ${s.name}`;
          accumulatedScripts.push({ name: uniqueName, content: s.content });
        });
      } catch (e) {
        console.warn(`Failed to extract scripts from ${zipItem.name}`, e);
      }

      // Check if chapter already had edits in state and needs remapping
      let remappedEdits: RemapEditsResult | null = null;
      const existingChap = chapters.find(c => c.originalName === zipItem.name);
      if (existingChap?.file && finalFile && existingChap.file !== finalFile) {
        remappedEdits = await remapChapterEdits(
          existingChap.file,
          finalFile,
          existingChap.placedTexts,
          existingChap.drawings,
          existingChap.bubbleSelections,
          existingChap.history
        );
      }

      // IMMEDIATELY ADD/UPDATE THIS CHAPTER IN STATE SO IT APPEARS IN THE LIST RIGHT NOW!
      setChapters(prev => {
        const updatedChapters = [...prev];

        // Rebuild global scripts list
        const scriptMap = new Map<string, ScriptFile>();
        updatedChapters.forEach(c => {
          if (c.availableScripts) c.availableScripts.forEach(s => scriptMap.set(s.name, s));
        });
        accumulatedScripts.forEach(s => scriptMap.set(s.name, s));

        const globalScripts = Array.from(scriptMap.values()).sort((a, b) => {
          const numA = parseChapterName(a.name).number;
          const numB = parseChapterName(b.name).number;
          if (numA !== numB) return numA - numB;
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        });

        // Sync all existing chapters
        for (let idx = 0; idx < updatedChapters.length; idx++) {
          const c = updatedChapters[idx];
          const { number } = parseChapterName(c.originalName);
          const matchingScript = globalScripts.find(s => parseChapterName(s.name).number === number);
          updatedChapters[idx] = {
            ...c,
            availableScripts: globalScripts,
            script: matchingScript ? matchingScript.content : c.script,
            scriptFileName: matchingScript ? matchingScript.name : c.scriptFileName
          };
        }

        // Insert or update current chapter
        const { displayName, number } = parseChapterName(zipItem.name);
        const existingIndex = updatedChapters.findIndex(c => c.originalName === zipItem.name);

        let defaultScript: ScriptLine[] | undefined = undefined;
        const matchingScript = globalScripts.find(s => parseChapterName(s.name).number === number);
        if (matchingScript) {
          defaultScript = matchingScript.content;
        }

        if (existingIndex !== -1) {
          const existingChapter = updatedChapters[existingIndex];
          const chosenScript = existingChapter.script || defaultScript;
          const chosenScriptName = existingChapter.scriptFileName || (existingChapter.script ? undefined : (matchingScript ? matchingScript.name : undefined));
          const chosenRawText = existingChapter.rawText || (existingChapter.script ? undefined : (matchingScript ? matchingScript.rawText : undefined));
          updatedChapters[existingIndex] = {
            ...existingChapter,
            file: finalFile,
            rawOriginalFile: rawFile,
            placedTexts: remappedEdits ? remappedEdits.placedTexts : existingChapter.placedTexts,
            drawings: remappedEdits ? remappedEdits.drawings : existingChapter.drawings,
            bubbleSelections: remappedEdits ? remappedEdits.bubbleSelections : existingChapter.bubbleSelections,
            history: remappedEdits ? remappedEdits.history : existingChapter.history,
            script: chosenScript,
            scriptFileName: chosenScriptName,
            rawText: chosenRawText,
            availableScripts: globalScripts
          };
        } else {
          updatedChapters.push({
            id: Math.random().toString(36).substr(2, 9),
            originalName: zipItem.name,
            file: finalFile,
            rawOriginalFile: rawFile,
            displayName: displayName,
            chapterNumber: number,
            script: defaultScript,
            scriptFileName: matchingScript ? matchingScript.name : undefined,
            rawText: matchingScript ? matchingScript.rawText : undefined,
            availableScripts: globalScripts
          });
        }

        return sortChapters(updatedChapters);
      });

      updateImportProgress({
        total: totalChapters,
        completed: i + 1,
        currentChapterName: zipItem.name,
        stageProgress: 100,
        statusMessage: `"${zipItem.name}" ready to open and edit!`,
        isComplete: i + 1 === totalChapters
      });
    }

    // All chapters completed
    updateImportProgress({
      total: totalChapters,
      completed: totalChapters,
      currentChapterName: '',
      stageProgress: 100,
      statusMessage: `All ${totalChapters} selected chapters successfully imported and ready to edit!`,
      isComplete: true
    });

    // If Gemini API key is configured in settings, automatically start sequential AI scan in background
    if (hasValidApiKey()) {
      setChapters(curr => {
        const jobs = curr
          .filter(c => c.script && c.script.length > 0 && !c.isAiScanned)
          .map(c => ({
            chapterId: c.id,
            chapterName: c.displayName || c.originalName,
            scriptLines: c.script!,
            scriptFileName: c.scriptFileName,
            rawText: c.rawText,
          }));
        if (jobs.length > 0) {
          enqueueChaptersForScriptScan(jobs);
        }
        return curr;
      });
    }

    setTimeout(() => {
      updateImportProgress(null);
    }, 3500);
  };

  const handleConfirmSelectedChaptersImport = async () => {
    if (!pendingImportData) return;
    const selectedList = pendingImportData.items
      .filter(item => selectedImportChapterIds.has(item.id))
      .map(item => ({ file: item.file, name: item.name }));

    if (selectedList.length === 0) {
      alert("Please select at least one chapter to import.");
      return;
    }

    const scripts = pendingImportData.scripts;
    setPendingImportData(null);
    await processSelectedChapters(selectedList, scripts);
  };

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      const files = Array.from(event.target.files) as File[];
      if (fileInputRef.current) fileInputRef.current.value = '';

      try {
        const loadedScripts: ScriptFile[] = [];
        const chapterZipsToProcess: { file: File; name: string }[] = [];
        
        // 1. Initial categorization
        const txtFiles = files.filter(f => f.name.toLowerCase().endsWith('.txt'));
        const jsonFiles = files.filter(f => f.name.toLowerCase().endsWith('.json'));
        const assFiles = files.filter(f => f.name.toLowerCase().endsWith('.ass'));
        const srtFiles = files.filter(f => f.name.toLowerCase().endsWith('.srt'));
        const zipFiles = files.filter(f => f.name.toLowerCase().endsWith('.zip'));

        // Brief non-blocking status while reading archives & dialogues
        updateImportProgress({
          total: zipFiles.length || 1,
          completed: 0,
          currentChapterName: 'Analyzing files...',
          stageProgress: 10,
          statusMessage: 'Reading imported archives and dialogue files...',
          isComplete: false
        });

        // 2. Check for Main Zip scenario
        let isMainZip = false;
        if (files.length === 1 && zipFiles.length === 1) {
            try {
                const { chapterZips, dialogueFiles } = await extractMainZip(files[0]);
                if (chapterZips.length > 0) {
                    isMainZip = true;
                    chapterZipsToProcess.push(...chapterZips);
                    dialogueFiles.forEach(d => {
                        loadedScripts.push({ name: d.name, content: d.content as ScriptLine[] });
                    });
                }
            } catch (e) {
                console.warn("Failed to process as main zip, falling back", e);
            }
        }

        if (!isMainZip) {
            // Handle as individual files
            chapterZipsToProcess.push(...zipFiles.map(f => ({ file: f, name: f.name })));
            for (const txtFile of txtFiles) {
                try {
                    const text = await txtFile.text();
                    const { scriptLines } = parseScriptContent(text);
                    loadedScripts.push({ name: txtFile.name, content: scriptLines, rawText: text });
                } catch (e) {
                    console.warn(`Failed to read script ${txtFile.name}`, e);
                }
            }
            for (const jsonFile of jsonFiles) {
                try {
                    const text = await jsonFile.text();
                    const { scriptLines } = parseScriptContent(text);
                    loadedScripts.push({ name: jsonFile.name, content: scriptLines, rawText: text });
                } catch (e) {
                    console.warn(`Failed to read script ${jsonFile.name}`, e);
                }
            }
            for (const assFile of assFiles) {
                try {
                    const text = await assFile.text();
                    const { scriptLines } = parseScriptContent(text);
                    loadedScripts.push({ name: assFile.name, content: scriptLines, rawText: text });
                } catch (e) {
                    console.warn(`Failed to read script ${assFile.name}`, e);
                }
            }
            for (const srtFile of srtFiles) {
                try {
                    const text = await srtFile.text();
                    const { scriptLines } = parseScriptContent(text);
                    loadedScripts.push({ name: srtFile.name, content: scriptLines, rawText: text });
                } catch (e) {
                    console.warn(`Failed to read script ${srtFile.name}`, e);
                }
            }
        }

        // Immediately update existing chapters with newly parsed scripts
        if (loadedScripts.length > 0) {
            setChapters(prev => {
                if (prev.length === 0) return prev;
                const scriptMap = new Map<string, ScriptFile>();
                prev.forEach(c => {
                    if (c.availableScripts) c.availableScripts.forEach(s => scriptMap.set(s.name, s));
                });
                loadedScripts.forEach(s => scriptMap.set(s.name, s));
                const globalScripts = Array.from(scriptMap.values()).sort((a, b) => {
                    const numA = parseChapterName(a.name).number;
                    const numB = parseChapterName(b.name).number;
                    if (numA !== numB) return numA - numB;
                    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
                });
                return prev.map(c => {
                    const { number } = parseChapterName(c.originalName);
                    const matchingScript = globalScripts.find(s => parseChapterName(s.name).number === number);
                    return {
                        ...c,
                        availableScripts: globalScripts,
                        script: matchingScript ? matchingScript.content : c.script,
                        scriptFileName: matchingScript ? matchingScript.name : c.scriptFileName
                    };
                });
            });

            if (hasValidApiKey()) {
              setChapters(curr => {
                const jobs = curr
                  .filter(c => c.script && c.script.length > 0 && !c.isAiScanned)
                  .map(c => ({
                    chapterId: c.id,
                    chapterName: c.displayName || c.originalName,
                    scriptLines: c.script!,
                    scriptFileName: c.scriptFileName,
                    rawText: c.rawText,
                  }));
                if (jobs.length > 0) {
                  enqueueChaptersForScriptScan(jobs);
                }
                return curr;
              });
            }
        }

        const totalChapters = chapterZipsToProcess.length;
        if (totalChapters === 0) {
            updateImportProgress({
                total: 0,
                completed: 0,
                currentChapterName: '',
                stageProgress: 100,
                statusMessage: hasValidApiKey()
                  ? 'Script files imported! Background AI scan initiated...'
                  : 'Script files loaded successfully!',
                isComplete: true
            });
            setTimeout(() => updateImportProgress(null), 2500);
            return;
        }

        // 3. Sequential Sorting & Processing
        // Strictly sort in natural sequential order (Chapter 1, Chapter 2, Chapter 3...) so processing starts from 1 and never middle
        chapterZipsToProcess.sort((a, b) => {
          const numA = parseChapterName(a.name).number;
          const numB = parseChapterName(b.name).number;
          if (numA !== numB) return numA - numB;
          return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
        });

        // If multiple chapters are detected in the ZIP (or multiple ZIPs selected),
        // show chapter selection modal before processing so user can deselect any unwanted chapters!
        if (totalChapters > 1) {
          const pendingItems: PendingChapterItem[] = chapterZipsToProcess.map((item, idx) => {
            const parsed = parseChapterName(item.name);
            return {
              id: `pending_${idx}_${item.name}`,
              file: item.file,
              name: item.name,
              displayName: parsed.displayName,
              chapterNumber: parsed.number
            };
          });

          // All selected by default
          setSelectedImportChapterIds(new Set(pendingItems.map(p => p.id)));
          setPendingImportData({
            items: pendingItems,
            scripts: loadedScripts
          });
          updateImportProgress(null);
          return;
        }

        // Single chapter imports directly without selection modal
        await processSelectedChapters(chapterZipsToProcess, loadedScripts);

      } catch (error) {
        console.error("Import failed", error);
        alert("Failed to import files.");
        updateImportProgress(null);
      }
    }
  };

  const confirmDelete = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (deleteConfirmId) {
        deleteChapterProgress(deleteConfirmId);
        setChapters(prev => {
            const updated = prev.filter(c => c.id !== deleteConfirmId);
            return updated;
        });
        setDeleteConfirmId(null);
    }
  };

  const cancelDelete = (e: React.MouseEvent) => {
      e.stopPropagation();
      setDeleteConfirmId(null);
  }

  const handleDeleteClick = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    setDeleteConfirmId(id);
  };

  const handleChapterClick = (chapter: MangaChapter) => {
      onChapterSelect(chapter, 'webtoon');
  };

  const handleDownloadClick = (e: React.MouseEvent, chapter: MangaChapter) => {
    e.stopPropagation();
    setDownloadModalChapter(chapter);
  };

  const handleExecuteDownload = async (chapter: MangaChapter, format: 'zip' | 'pdf') => {
    setProcessingState({ id: chapter.id, percent: 0, message: 'Preparing chapter for export...' });

    try {
      let exportZip = chapter.file;
      let exportPlacedTexts = chapter.placedTexts || {};
      let exportDrawings = chapter.drawings || {};

      // Check if user set a custom Export Slice (> 0)
      if (exportPageCount > 0) {
        setProcessingState({ id: chapter.id, percent: 5, message: `Checking pages for ${exportPageCount} page export...` });

        const currentImageNames = await getZipFileNames(chapter.file);
        if (currentImageNames.length !== exportPageCount) {
          const rawBase = chapter.rawOriginalFile || chapter.file;
          setProcessingState({
            id: chapter.id,
            percent: 10,
            message: `Slicing pages to ${exportPageCount} for export...`
          });

          const reshapedExportFile = await reshapeZipToPageCount(
            rawBase,
            exportPageCount,
            (percent, msg) => {
              setProcessingState({
                id: chapter.id,
                percent: Math.min(42, Math.round(10 + percent * 0.32)),
                message: `Export slicing: ${msg} (${percent}%)`
              });
            }
          );

          setProcessingState({
            id: chapter.id,
            percent: 45,
            message: 'Preserving text positions & drawings on export pages...'
          });

          // Remap all edits accurately onto the new export page layout
          const remapped = await remapChapterEdits(
            chapter.file,
            reshapedExportFile,
            chapter.placedTexts,
            chapter.drawings,
            chapter.bubbleSelections,
            chapter.history
          );

          exportZip = reshapedExportFile;
          exportPlacedTexts = remapped.placedTexts;
          exportDrawings = remapped.drawings;
        }
      }

      if (format === 'zip') {
        setProcessingState({ id: chapter.id, percent: 50, message: 'Creating watermarked ZIP...' });

        const newZipBlob = await generateEditedZip(
          exportZip,
          exportPlacedTexts,
          exportDrawings,
          (percent) =>
            setProcessingState({
              id: chapter.id,
              percent: Math.min(99, Math.round(50 + percent * 0.49)),
              message: `Watermarking ZIP (${percent}%)...`
            })
        );

        if (newZipBlob) {
          const url = URL.createObjectURL(newZipBlob);
          const a = document.createElement('a');
          a.href = url;

          let downloadName = `Chapter ${chapter.chapterNumber}.zip`;
          if (chapter.chapterNumber === 999999 || !chapter.chapterNumber) {
            downloadName = chapter.originalName;
          }

          a.download = downloadName.endsWith('.zip') ? downloadName : `${downloadName}.zip`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          setChapters((prev) =>
            prev.map((c) => (c.id === chapter.id ? { ...c, isExported: true } : c))
          );
        } else {
          alert('Failed to create ZIP.');
        }
      } else if (format === 'pdf') {
        // PDF export with custom page heights - zero cut-offs
        setProcessingState({ id: chapter.id, percent: 50, message: 'Preparing PDF pages...' });

        const pdfBlob = await generateChapterPdf(
          exportZip,
          exportPlacedTexts,
          exportDrawings,
          (percent, message) =>
            setProcessingState({
              id: chapter.id,
              percent: Math.min(99, Math.round(50 + percent * 0.49)),
              message
            })
        );

        if (pdfBlob) {
          const url = URL.createObjectURL(pdfBlob);
          const a = document.createElement('a');
          a.href = url;

          let chapBase =
            chapter.chapterNumber !== undefined && chapter.chapterNumber < 9999
              ? `Chapter ${chapter.chapterNumber}`
              : chapter.displayName || chapter.originalName.replace(/\.zip$/i, '');

          a.download = `${chapBase}.pdf`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          setChapters((prev) =>
            prev.map((c) => (c.id === chapter.id ? { ...c, isExported: true } : c))
          );
        } else {
          alert('Failed to create PDF.');
        }
      }
    } catch (err) {
      console.error('Export failed:', err);
      alert('Error during export processing.');
    } finally {
      setProcessingState(null);
    }
  };

  return (
    <div className="flex flex-col h-full max-w-4xl mx-auto p-4 relative overflow-hidden">
      {/* Background decoration for glass effect */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/20 rounded-full blur-[100px] pointer-events-none"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/20 rounded-full blur-[100px] pointer-events-none"></div>

      {/* Processing Loading Screen */}
      {processingState && (
        <div className="absolute inset-0 z-50 bg-black/80 flex flex-col items-center justify-center rounded-2xl backdrop-blur-sm">
            <Loader2 className="w-12 h-12 text-blue-500 animate-spin mb-4" />
            <h3 className="text-xl font-bold text-white">Processing Chapter...</h3>
            <p className="text-gray-400 mt-2">Burning text and drawings</p>
            <div className="w-64 h-2 bg-gray-700 rounded-full mt-4 overflow-hidden">
                <div 
                    className="h-full bg-blue-500 transition-all duration-300" 
                    style={{ width: `${processingState.percent}%` }}
                />
            </div>
            <p className="text-white font-mono mt-2">{processingState.percent}%</p>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmId && (
          <div className="absolute inset-0 z-50 bg-black/80 flex items-center justify-center rounded-2xl backdrop-blur-sm animate-in fade-in duration-200">
              <div className="bg-gray-800 p-6 rounded-2xl border border-gray-700 shadow-2xl max-w-sm w-full mx-4">
                  <div className="flex flex-col items-center text-center mb-6">
                      <div className="w-12 h-12 bg-red-500/20 rounded-full flex items-center justify-center mb-4 text-red-500">
                          <AlertTriangle className="w-6 h-6" />
                      </div>
                      <h3 className="text-lg font-bold text-white mb-2">Delete Chapter?</h3>
                      <p className="text-gray-400 text-sm">
                          Are you sure you want to remove this chapter? This action cannot be undone.
                      </p>
                  </div>
                  <div className="flex gap-3">
                      <button 
                          onClick={cancelDelete} 
                          className="flex-1 py-2.5 bg-gray-700 hover:bg-gray-600 rounded-lg text-white font-medium transition-colors"
                      >
                          Cancel
                      </button>
                      <button 
                          onClick={confirmDelete} 
                          className="flex-1 py-2.5 bg-red-600 hover:bg-red-500 rounded-lg text-white font-medium transition-colors"
                      >
                          Delete
                      </button>
                  </div>
              </div>
          </div>
      )}

      <div className="bg-black/60 backdrop-blur-md p-4 sm:p-6 rounded-2xl shadow-2xl mb-6 border border-white/20">
        {/* Top Header Row: Title & Action Badges */}
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-3xl font-extrabold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 tracking-tight truncate">
              MangaFlow Studio
            </h1>
            <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
              Production Chapter Translator & Webtoon Slicer
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {/* Settings Button (Top-right, icon-only) */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                const latestKeys = (getAiSettings().apiKeys || []).map(k => k.trim()).filter(Boolean);
                setSavedApiKeys(latestKeys);
                setDraftApiKeys(latestKeys);
                setInputKeyValue('');
                setKeyFeedback(null);
                setInputWatermarkValue(watermarkText);
                setInputTargetPageCount(targetPageCount);
                setInputExportPageCount(exportPageCount);
                setShowKeyText(false);
                setKeySaveSuccess(false);
                setIsApiKeyModalOpen(true);
              }}
              className={`relative flex items-center justify-center w-10 h-10 rounded-xl border transition-all active:scale-95 shadow-sm ${
                savedApiKeys.length > 0
                  ? 'bg-amber-500/15 border-amber-500/40 hover:bg-amber-500/25 text-amber-300 shadow-amber-500/10'
                  : 'bg-slate-800/90 border-slate-700/80 hover:bg-slate-750 text-gray-200'
              }`}
              title="Settings (Page Slices, Watermark & API Keys)"
              aria-label="Settings"
            >
              <span className="text-lg select-none leading-none">⚙️</span>
              {savedApiKeys.length > 0 && (
                <span className="absolute -top-0.5 -right-0.5 flex h-2.5 w-2.5">
                  <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 border border-slate-900"></span>
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Upload Dropzone */}
        <div 
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-white/20 rounded-xl p-6 sm:p-7 flex flex-col items-center justify-center cursor-pointer hover:border-blue-500/50 hover:bg-white/5 active:scale-95 transition-all duration-300 group"
        >
          <Upload className="w-10 h-10 text-gray-400 group-hover:text-blue-400 mb-2 transition-colors" />
          <p className="text-base font-semibold text-gray-200">Tap to import chapters</p>
          <p className="text-xs text-gray-400 mt-0.5">Supports ZIP (Main/Chapter) and Script files (.txt, .json, .srt)</p>
          <input 
            type="file" 
            ref={fileInputRef} 
            className="hidden" 
            multiple 
            accept=".zip,.txt,.json,.ass,.srt" 
            onChange={handleFileUpload} 
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar">
        {/* Background Import Live Progress Banner */}
        {backgroundImport && (
          <div className="mb-4 p-3.5 sm:p-4 rounded-xl bg-slate-850 bg-slate-900/90 border border-indigo-500/30 shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-200">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-base select-none leading-none">
                  {backgroundImport.isComplete ? '✅' : '⚡'}
                </span>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-white truncate">
                    {backgroundImport.isComplete 
                      ? 'All Chapters Ready!' 
                      : `Processing Chapter ${Math.min(backgroundImport.completed + 1, backgroundImport.total)}/${backgroundImport.total}: ${backgroundImport.currentChapterName}`}
                  </p>
                  <p className="text-[11px] sm:text-xs text-indigo-300/80 truncate">
                    {backgroundImport.isComplete
                      ? 'All chapters processed and available in the list.'
                      : `${backgroundImport.statusMessage} • Ready chapters can be opened now`}
                  </p>
                </div>
              </div>
              <span className="text-xs font-mono font-bold text-indigo-400 shrink-0 ml-2">
                {backgroundImport.isComplete ? '100%' : `${backgroundImport.stageProgress}%`}
              </span>
            </div>
            {/* Progress Bar */}
            <div className="w-full bg-slate-950/80 h-1.5 rounded-full overflow-hidden border border-white/5">
              <div 
                className={`h-full transition-all duration-300 rounded-full ${
                  backgroundImport.isComplete ? 'bg-emerald-500' : 'bg-indigo-500'
                }`}
                style={{ 
                  width: backgroundImport.isComplete 
                    ? '100%' 
                    : `${Math.max(4, Math.round(((backgroundImport.completed + (backgroundImport.stageProgress / 100)) / Math.max(1, backgroundImport.total)) * 100))}%` 
                }}
              />
            </div>
          </div>
        )}

        {chapters.length === 0 ? (
          <div className="text-center text-gray-500 mt-10 bg-black/40 backdrop-blur-md border border-white/10 rounded-2xl p-10">
            <BookOpen className="w-16 h-16 mx-auto mb-4 opacity-20" />
            <p>No chapters loaded yet.</p>
          </div>
        ) : (
          <div className="grid gap-3 pb-20">
            {chapters.map((chapter, index) => (
              <ChapterItem
                key={chapter.id}
                chapter={chapter}
                index={index}
                processingState={processingState}
                deleteConfirmId={deleteConfirmId}
                onChapterClick={() => handleChapterClick(chapter)}
                onChapterLongPress={() => handleChapterLongPress(chapter)}
                onDownloadClick={(e) => handleDownloadClick(e, chapter)}
                onDeleteClick={(e) => handleDeleteClick(e, chapter.id)}
                isReadModeOn={isReadModeOn}
              />
            ))}
          </div>
        )}
      </div>

      {/* Mode Select Modal (Manga vs Manhwa) */}
      {modeSelectChapter && (
        <div 
          className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => setModeSelectChapter(null)}
        >
          <div 
            className="bg-[#1E293B] border border-slate-700/80 w-full max-w-md rounded-3xl p-6 shadow-2xl flex flex-col gap-5 text-center animate-in zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex flex-col gap-1 items-center">
              <div className="w-12 h-12 bg-indigo-600/20 text-indigo-400 rounded-2xl flex items-center justify-center text-2xl mb-1 border border-indigo-500/30">
                📚
              </div>
              <h3 className="text-xl font-bold text-white tracking-tight">Select Reading Format</h3>
              <p className="text-xs text-slate-400 font-medium">
                Choose format for <span className="text-indigo-400 font-semibold">{modeSelectChapter.displayName || `Chapter ${modeSelectChapter.chapterNumber}`}</span>
              </p>
            </div>

            <div className="flex flex-col gap-3 my-1">
              {/* Manga Mode Option */}
              <button
                onClick={() => {
                  const ch = modeSelectChapter;
                  setModeSelectChapter(null);
                  onChapterSelect(ch, 'manga');
                }}
                className="group p-4 bg-[#111827] hover:bg-indigo-600/20 border border-slate-700 hover:border-indigo-500 rounded-2xl flex items-center gap-4 transition-all text-left active:scale-[0.98]"
              >
                <div className="w-12 h-12 bg-indigo-600 rounded-xl flex items-center justify-center text-2xl shrink-0 shadow-lg group-hover:scale-110 transition-transform">
                  📖
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-bold text-base text-white group-hover:text-indigo-300 transition-colors">
                    Manga
                  </span>
                  <span className="text-xs text-slate-400 leading-snug">
                    Page grid list view with single-page height fit & zoom edit
                  </span>
                </div>
              </button>

              {/* Manhwa Mode Option */}
              <button
                onClick={() => {
                  const ch = modeSelectChapter;
                  setModeSelectChapter(null);
                  onChapterSelect(ch, 'webtoon');
                }}
                className="group p-4 bg-[#111827] hover:bg-purple-600/20 border border-slate-700 hover:border-purple-500 rounded-2xl flex items-center gap-4 transition-all text-left active:scale-[0.98]"
              >
                <div className="w-12 h-12 bg-purple-600 rounded-xl flex items-center justify-center text-2xl shrink-0 shadow-lg group-hover:scale-110 transition-transform">
                  📜
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="font-bold text-base text-white group-hover:text-purple-300 transition-colors">
                    Manhwa
                  </span>
                  <span className="text-xs text-slate-400 leading-snug">
                    Continuous vertical long-strip scrolling view
                  </span>
                </div>
              </button>
            </div>

            <button
              onClick={() => setModeSelectChapter(null)}
              className="w-full py-3 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-bold transition-all border border-white/5"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onSaved={(updated) => setAiSettings(updated)}
      />

      {/* Chapter Action Menu (from long-press) */}
      <ChapterActionModal
        isOpen={Boolean(actionModalChapter)}
        chapter={actionModalChapter}
        aiSettings={aiSettings}
        onClose={() => setActionModalChapter(null)}
        onTranslate={(ch) => handleStartTranslate(ch)}
        onOpenManga={(ch) => onChapterSelect(ch, 'manga')}
        onOpenManhwa={(ch) => onChapterSelect(ch, 'webtoon')}
        onDownload={(ch) => setDownloadModalChapter(ch)}
        onDelete={(ch) => setDeleteConfirmId(ch.id)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onCleanScript={(ch) => {
          if (ch.script && ch.script.length > 0) {
            enqueueChaptersForScriptScan([{
              chapterId: ch.id,
              chapterName: ch.displayName || ch.originalName,
              scriptLines: ch.script,
              scriptFileName: ch.scriptFileName,
              rawText: ch.rawText,
            }]);
          }
        }}
      />

      {/* Chapter Download Format Modal (ZIP / PDF) */}
      <ChapterDownloadModal
        isOpen={Boolean(downloadModalChapter)}
        chapter={downloadModalChapter}
        exportPageCount={exportPageCount}
        watermarkText={watermarkText}
        onClose={() => setDownloadModalChapter(null)}
        onSelectFormat={handleExecuteDownload}
      />

      {/* AI OCR Realtime Progress Modal */}
      <TranslateProgressModal
        isOpen={isTranslating}
        chapter={translatingChapter}
        progress={translationProgress}
        error={translationError}
        srtContent={ocrSrtResult?.srtContent}
        srtFileName={ocrSrtResult?.srtFileName}
        onDownloadSrt={handleDownloadSrt}
        onCancel={handleCancelTranslation}
        onOpenSettings={() => {
          setIsTranslating(false);
          setIsSettingsOpen(true);
        }}
        onRetry={handleRetryTranslation}
      />

      {/* Dedicated Settings & Watermark / Gemini API Key Modal */}
      {isApiKeyModalOpen && (
        <div 
          className="fixed inset-0 z-[10000] bg-black/80 backdrop-blur-md flex items-center justify-center p-3.5 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setIsApiKeyModalOpen(false)}
        >
          <div 
            className="bg-[#0F172A] border border-slate-700/70 rounded-3xl w-full max-w-xl shadow-[0_24px_80px_rgba(0,0,0,0.65)] animate-in zoom-in-95 duration-200 max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 sm:px-6 pt-5 pb-3.5 border-b border-slate-800/80 flex-shrink-0 bg-[#111827]/90">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-xl shrink-0">
                  ⚙️
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-white leading-tight tracking-tight">Studio Settings</h3>
                  <p className="text-[11px] text-slate-400">Pages, Watermark, AI Keys, Word Rules & Backup</p>
                </div>
              </div>
              <button 
                type="button"
                onClick={() => setIsApiKeyModalOpen(false)}
                className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold transition-colors active:scale-95"
                title="Close"
              >
                ✕
              </button>
            </div>

            {/* Clean Segmented Tab Bar */}
            <div className="px-4 sm:px-6 pt-3 pb-2 bg-[#0F172A] border-b border-slate-800/70 flex-shrink-0">
              <div className="grid grid-cols-4 gap-1.5 bg-[#0B1120] p-1 rounded-2xl border border-slate-800/80">
                {[
                  { id: 'general' as const, label: 'General', icon: '🎛️' },
                  { id: 'ai' as const, label: `AI Keys${draftApiKeys.length > 0 ? ` (${draftApiKeys.length})` : ''}`, icon: '🔑' },
                  { id: 'words' as const, label: `Words${wordRules.length > 0 ? ` (${wordRules.length})` : ''}`, icon: '📖' },
                  { id: 'backup' as const, label: 'Backup', icon: '💾' },
                ].map((tab) => {
                  const active = settingsTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setSettingsTab(tab.id)}
                      className={`min-h-[38px] px-2 rounded-xl text-[11px] sm:text-xs font-semibold transition-all flex items-center justify-center gap-1 truncate ${
                        active
                          ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/25'
                          : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="hidden sm:inline">{tab.icon}</span>
                      <span className="truncate">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Modal Scrollable Content */}
            <div className="overflow-y-auto flex-1 px-4 sm:px-6 py-4 space-y-4">
              <div className={settingsTab === 'general' ? 'space-y-4' : 'hidden'}>
              {/* SECTION 1: Page Slice Settings (Edit & Export) */}
              <div className="bg-[#1E293B]/70 border border-slate-700/80 rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg select-none">✂️</span>
                    <h4 className="text-sm font-bold text-white">Page Slicing (Webtoon & Manga)</h4>
                  </div>
                  <span className="text-[10px] bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-semibold px-2 py-0.5 rounded-full font-mono">
                    Presets: 0 | 18–30
                  </span>
                </div>

                <p className="text-xs text-slate-400 mb-3.5 leading-relaxed">
                  Chapter ke pages ko merge aur auto-slice karne ke liye preset select karein. Reading/Edit aur Export ke liye alag-alag select kar sakte hain.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Option 1: Edit / Reader Slice */}
                  <div className="bg-[#0F172A]/80 border border-slate-700/80 rounded-xl p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
                          <span>✏️</span> Edit / Reader Slice
                        </span>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold ${
                          inputTargetPageCount === 0
                            ? 'bg-slate-700 text-slate-300'
                            : 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                        }`}>
                          {inputTargetPageCount === 0 ? '0 (Original)' : `${inputTargetPageCount} Pgs`}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 mb-2.5 leading-snug">
                        Library me open aur edit karte time partition.
                      </p>
                    </div>

                    <div>
                      <select
                        value={inputTargetPageCount}
                        onChange={(e) => {
                          setInputTargetPageCount(parseInt(e.target.value, 10));
                          setKeySaveSuccess(false);
                        }}
                        className="w-full bg-[#1E293B] border border-slate-600 hover:border-indigo-400 text-white rounded-lg px-2.5 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-indigo-500 transition-all cursor-pointer mb-2"
                      >
                        <option value={0}>0 (Default / Original Natural Pages)</option>
                        {[18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(n => (
                          <option key={n} value={n}>{n} Pages</option>
                        ))}
                      </select>

                      {/* Quick preset buttons */}
                      <div className="flex flex-wrap gap-1">
                        {[0, 18, 20, 22, 24, 26, 28, 30].map(val => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => {
                              setInputTargetPageCount(val);
                              setKeySaveSuccess(false);
                            }}
                            className={`px-2 py-1 rounded text-[10px] font-mono font-bold transition-all ${
                              inputTargetPageCount === val
                                ? 'bg-indigo-600 text-white shadow-sm'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white'
                            }`}
                          >
                            {val === 0 ? '0 (Nat)' : val}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Option 2: Export Slice */}
                  <div className="bg-[#0F172A]/80 border border-slate-700/80 rounded-xl p-3 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
                          <span>📦</span> Export Slice (ZIP/PDF)
                        </span>
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full font-bold ${
                          inputExportPageCount === 0
                            ? 'bg-slate-700 text-slate-300'
                            : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        }`}>
                          {inputExportPageCount === 0 ? '0 (Same as Edit)' : `${inputExportPageCount} Pgs`}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-400 mb-2.5 leading-snug">
                        ZIP / PDF download ke time auto-sliced pages.
                      </p>
                    </div>

                    <div>
                      <select
                        value={inputExportPageCount}
                        onChange={(e) => {
                          setInputExportPageCount(parseInt(e.target.value, 10));
                          setKeySaveSuccess(false);
                        }}
                        className="w-full bg-[#1E293B] border border-slate-600 hover:border-amber-400 text-white rounded-lg px-2.5 py-2 text-xs font-medium focus:outline-none focus:ring-1 focus:ring-amber-500 transition-all cursor-pointer mb-2"
                      >
                        <option value={0}>0 (Same as Edit / Current Pages)</option>
                        {[18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].map(n => (
                          <option key={n} value={n}>{n} Pages</option>
                        ))}
                      </select>

                      {/* Quick preset buttons */}
                      <div className="flex flex-wrap gap-1">
                        {[0, 18, 20, 22, 24, 26, 28, 30].map(val => (
                          <button
                            key={val}
                            type="button"
                            onClick={() => {
                              setInputExportPageCount(val);
                              setKeySaveSuccess(false);
                            }}
                            className={`px-2 py-1 rounded text-[10px] font-mono font-bold transition-all ${
                              inputExportPageCount === val
                                ? 'bg-amber-600 text-white shadow-sm'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white'
                            }`}
                          >
                            {val === 0 ? '0 (Edit)' : val}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION 2: Export Watermark Settings */}
              <div className="bg-[#1E293B]/70 border border-slate-700/80 rounded-xl p-4">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg select-none">🏷️</span>
                    <h4 className="text-sm font-bold text-white">Export Watermark</h4>
                  </div>
                  {/* Watermark Status Badge */}
                  {inputWatermarkValue.trim() ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-semibold text-[11px]">
                      <span>✅</span> Active
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-700/60 border border-slate-600 text-slate-400 font-medium text-[11px]">
                      <span>⚠️</span> Disabled (Blank)
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                  Export (ZIP & PDF) hone wale pages par automatically diagonal watermark burn hota hai. Aap is default watermark ko delete karke apna naya text type kar sakte hain.
                </p>

                {/* Watermark Input Field */}
                <div className="mb-2.5">
                  <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wider mb-1.5">
                    Watermark Text
                  </label>
                  <div className="relative flex items-center">
                    <input 
                      type="text"
                      value={inputWatermarkValue}
                      onChange={(e) => {
                        setInputWatermarkValue(e.target.value);
                        setKeySaveSuccess(false);
                      }}
                      placeholder={DEFAULT_WATERMARK_TEXT}
                      className="w-full bg-[#0F172A] border border-slate-700 rounded-xl pl-3.5 pr-10 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-medium transition-all"
                      autoComplete="off"
                      spellCheck="false"
                    />
                    {inputWatermarkValue && (
                      <button
                        type="button"
                        onClick={() => {
                          setInputWatermarkValue('');
                          setKeySaveSuccess(false);
                        }}
                        className="absolute right-2.5 w-6 h-6 flex items-center justify-center text-slate-400 hover:text-white rounded-full bg-slate-800 hover:bg-slate-700 text-xs select-none transition-colors"
                        title="Delete / Clear Watermark text"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </div>

                {/* Quick Helper Buttons for Watermark */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setInputWatermarkValue(DEFAULT_WATERMARK_TEXT);
                      setKeySaveSuccess(false);
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-[11px] font-medium transition-colors border border-slate-700 flex items-center gap-1.5 active:scale-95"
                  >
                    <span>🔄</span> Reset Default ({DEFAULT_WATERMARK_TEXT})
                  </button>

                  {inputWatermarkValue && (
                    <button
                      type="button"
                      onClick={() => {
                        setInputWatermarkValue('');
                        setKeySaveSuccess(false);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 text-[11px] font-medium transition-colors border border-red-500/20 flex items-center gap-1.5 active:scale-95"
                    >
                      <span>🗑️</span> Delete Watermark
                    </button>
                  )}
                </div>
              </div>

              </div>
              {/* SECTION 3: Multiple Gemini API Keys */}
              <div className={settingsTab === 'ai' ? 'bg-[#1E293B]/80 border border-slate-700/70 rounded-2xl p-4' : 'hidden'}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-lg select-none">🔑</span>
                    <h4 className="text-sm font-bold text-white truncate">Gemini API Keys</h4>
                  </div>
                  {/* Key Status Badge */}
                  {draftApiKeys.length > 0 ? (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-semibold text-[11px] shrink-0">
                      <span>✅</span> {draftApiKeys.length} {draftApiKeys.length === 1 ? 'Key' : 'Keys'} Saved
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-400 font-semibold text-[11px] shrink-0">
                      <span>⚠️</span> No Key
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                  Multiple API keys add karo (ek ya comma / new line se paste karke). Kisi key pe error ya rate limit aaye to next key automatically rotate hogi. High demand pe <span className="font-mono text-slate-200">gemini-3.5-flash-lite</span> se <span className="font-mono text-slate-200">gemini-3.1-flash-lite</span> pe fallback hoga.
                </p>

                {/* Input Field for single or multiple keys */}
                <div className="mb-3 space-y-2">
                  <label className="block text-[11px] font-semibold text-slate-300 uppercase tracking-wider">
                    Add API Key(s) (AIzaSy...)
                  </label>
                  <div className="relative">
                    <textarea
                      rows={2}
                      value={inputKeyValue}
                      onChange={(e) => {
                        setInputKeyValue(e.target.value);
                        setKeyFeedback(null);
                        setKeySaveSuccess(false);
                      }}
                      placeholder={showKeyText ? "Ek ya multiple keys paste karo (new line ya comma se)..." : "Paste Gemini API key(s) here..."}
                      className={`w-full bg-[#0F172A] border border-slate-700 rounded-xl pl-3.5 pr-12 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 font-mono transition-all resize-none ${!showKeyText && inputKeyValue ? 'tracking-wider' : ''}`}
                      style={!showKeyText && inputKeyValue ? ({ WebkitTextSecurity: 'disc' } as React.CSSProperties) : undefined}
                      autoComplete="off"
                      spellCheck={false}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          handleAddDraftApiKeys(inputKeyValue);
                        }
                      }}
                    />
                    {inputKeyValue && (
                      <button
                        type="button"
                        onClick={() => setShowKeyText(!showKeyText)}
                        className="absolute top-1.5 right-1.5 min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-white text-sm select-none rounded-lg"
                        title={showKeyText ? "Hide Key Input" : "Show Key Input"}
                      >
                        {showKeyText ? "🙈" : "👁️"}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleAddDraftApiKeys(inputKeyValue)}
                      disabled={!inputKeyValue.trim()}
                      className="flex-1 min-h-[48px] px-4 bg-[#6366F1] hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"
                    >
                      <span>➕</span> Add Key(s)
                    </button>
                  </div>
                  {keyFeedback && (
                    <p className="text-[11px] text-slate-300 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2">
                      {keyFeedback}
                    </p>
                  )}
                </div>

                {/* Saved Keys List (Masked) */}
                {draftApiKeys.length === 0 ? (
                  <div className="bg-[#0F172A] border border-dashed border-slate-700 rounded-xl p-3 text-center text-xs text-slate-400">
                    Koi custom key add nahi hai. Multiple keys add karke auto-rotation enable karo.
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5 max-h-44 overflow-y-auto pr-1">
                    {draftApiKeys.map((key, idx) => (
                      <div
                        key={`${key.slice(-6)}-${idx}`}
                        className="flex items-center justify-between gap-2 bg-[#0F172A] border border-slate-800 rounded-xl pl-3 pr-1.5 py-1"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[11px] font-mono text-indigo-400 shrink-0">#{idx + 1}</span>
                          <span className="text-xs font-mono text-slate-200 truncate">{maskApiKey(key)}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = draftApiKeys.filter((_, i) => i !== idx);
                            setDraftApiKeys(updated);
                            setKeyFeedback(`🗑️ Key #${idx + 1} list se hata di (Save Settings dabao).`);
                            setKeySaveSuccess(false);
                          }}
                          className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
                          title={`Remove Key #${idx + 1}`}
                          aria-label={`Remove Key ${idx + 1}`}
                        >
                          🗑️
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* SECTION 4: Project Backup & Restore (.mangaflow.json) */}
              <div className={settingsTab === 'backup' ? 'bg-[#1E293B]/80 border border-slate-700/70 rounded-2xl p-4 flex flex-col gap-3' : 'hidden'}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">💾</span>
                    <div>
                      <h4 className="text-sm font-bold text-white">Project Backup & Restore</h4>
                      <p className="text-[11px] text-slate-400">Scripts, dialogues, drawings, clean patches & settings save/restore karo (API keys excluded)</p>
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        const fileName = downloadProjectBackup(chapters);
                        setBackupFeedback(`✅ Backup saved: ${fileName} (${chapters.length} chapter${chapters.length === 1 ? '' : 's'}).`);
                      } catch (err: any) {
                        setBackupFeedback(`❌ Backup failed: ${err?.message || 'Unknown error'}`);
                      }
                    }}
                    className="min-h-[46px] px-3.5 bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/40 text-indigo-200 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                  >
                    <span>⬇️</span> Export Backup
                  </button>
                  <button
                    type="button"
                    onClick={() => backupFileInputRef.current?.click()}
                    className="min-h-[46px] px-3.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                  >
                    <span>⬆️</span> Restore Backup
                  </button>
                  <input
                    ref={backupFileInputRef}
                    type="file"
                    accept=".json,.mangaflow.json,application/json"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const res = await parseAndRestoreProjectBackup(file, chapters);
                        setChapters(res.mergedChapters);
                        saveChapters(res.mergedChapters);
                        const savedWm = getCustomWatermarkText();
                        setWatermarkText(savedWm);
                        setInputWatermarkValue(savedWm);
                        setWordRules(getWordReplaceRules());
                        setBackupFeedback(
                          `✅ Restored ${res.restoredSettingsCount} setting(s) & matched ${res.matchedChapters}/${res.totalBackupChapters} chapter(s).` +
                          (res.matchedChapters < res.totalBackupChapters ? ' (Baaki chapters restore karne ke liye unki ZIP pehle import karo.)' : '')
                        );
                      } catch (err: any) {
                        setBackupFeedback(`❌ Restore failed: ${err?.message || 'Invalid backup file'}`);
                      } finally {
                        e.target.value = '';
                      }
                    }}
                  />
                </div>
                {backupFeedback && (
                  <p className="text-[11px] text-slate-200 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2">
                    {backupFeedback}
                  </p>
                )}
              </div>

              {/* SECTION 5: Word Replace List (Multiple Source Words -> Target Word) */}
              <div className={settingsTab === 'words' ? 'bg-[#1E293B]/80 border border-slate-700/70 rounded-2xl p-4 flex flex-col gap-3' : 'hidden'}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📖</span>
                    <div>
                      <h4 className="text-sm font-bold text-white">Word Replace List</h4>
                      <p className="text-[11px] text-slate-400">Har script import par automatically apply hota hai</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                    ⚡ Auto-On Import
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-semibold text-slate-300">Source Word(s) (Multiple allowed)</label>
                    <textarea
                      value={wordRuleSourcesInput}
                      onChange={(e) => setWordRuleSourcesInput(e.target.value)}
                      placeholder="e.g. Sunbae, Seonbae, Senpai"
                      rows={2}
                      className="w-full px-3 py-2 bg-[#0F172A] border border-slate-700 focus:border-indigo-500 rounded-xl text-xs text-white placeholder-slate-500 outline-none resize-none"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label className="text-[11px] font-semibold text-slate-300">Target Word</label>
                    <input
                      type="text"
                      value={wordRuleTargetInput}
                      onChange={(e) => setWordRuleTargetInput(e.target.value)}
                      placeholder="e.g. Senior"
                      className="w-full min-h-[42px] px-3 py-2 bg-[#0F172A] border border-slate-700 focus:border-indigo-500 rounded-xl text-xs text-white placeholder-slate-500 outline-none"
                    />
                    <p className="text-[10px] text-slate-400 mt-0.5">Whole-word match always ON & safe on app reset</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const sources = parseSourceWordsInput(wordRuleSourcesInput);
                      const target = wordRuleTargetInput.trim();
                      if (sources.length === 0 || !target) {
                        setWordRuleFeedback('⚠️ Source word(s) aur Target word dono daalo.');
                        return;
                      }
                      const newRule: WordReplaceRule = {
                        id: `wr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                        sources,
                        target,
                        wholeWord: true,
                        caseSensitive: false,
                      };
                      const updated = [...wordRules, newRule];
                      setWordRules(updated);
                      saveWordReplaceRules(updated);
                      setWordRuleSourcesInput('');
                      setWordRuleTargetInput('');
                      setWordRuleFeedback(`✅ Rule added: [${sources.join(', ')}] → "${target}"`);
                    }}
                    className="min-h-[42px] px-3 bg-indigo-600/25 hover:bg-indigo-600/35 border border-indigo-500/40 text-indigo-200 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                  >
                    <span>➕</span> Add Rule
                  </button>
                  <button
                    type="button"
                    onClick={() => wordRuleTxtInputRef.current?.click()}
                    className="min-h-[42px] px-3 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-200 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                    title="Format: source1, source2, - target"
                  >
                    <span>📄</span> Import TXT
                  </button>
                  <input
                    ref={wordRuleTxtInputRef}
                    type="file"
                    accept=".txt,text/plain"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      try {
                        const text = await file.text();
                        const imported = parseWordRulesFromTxt(text);
                        if (imported.length === 0) {
                          setWordRuleFeedback('⚠️ TXT mein koi valid line nahi mili. Format: source1, source2, - target');
                          return;
                        }
                        const updated = [...wordRules, ...imported];
                        setWordRules(updated);
                        saveWordReplaceRules(updated);
                        setWordRuleFeedback(`✅ Imported ${imported.length} rule(s) from ${file.name}!`);
                      } catch (err: any) {
                        setWordRuleFeedback(`❌ TXT import failed: ${err?.message || 'Unknown error'}`);
                      } finally {
                        e.target.value = '';
                      }
                    }}
                  />
                  <button
                    type="button"
                    disabled={wordRules.length === 0 || chapters.length === 0}
                    onClick={() => {
                      let totalReplaced = 0;
                      let touchedChapters = 0;
                      const updatedChapters = chapters.map((ch) => {
                        if (!ch.script || ch.script.length === 0) return ch;
                        const res = applyWordReplaceRulesToScriptLines(ch.script, wordRules);
                        if (res.replacedCount > 0) {
                          totalReplaced += res.replacedCount;
                          touchedChapters++;
                          return { ...ch, script: res.lines };
                        }
                        return ch;
                      });
                      if (totalReplaced > 0) {
                        setChapters(updatedChapters);
                        saveChapters(updatedChapters);
                      }
                      setWordRuleFeedback(
                        totalReplaced > 0
                          ? `✅ Replaced ${totalReplaced} word(s) across ${touchedChapters} chapter(s)!`
                          : 'ℹ️ Koi matching source word loaded chapters ki scripts mein nahi mila.'
                      );
                    }}
                    className="min-h-[42px] px-3 bg-emerald-600/20 hover:bg-emerald-600/30 disabled:opacity-40 disabled:cursor-not-allowed border border-emerald-500/40 text-emerald-200 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                  >
                    <span>⚡</span> Apply Now
                  </button>
                </div>

                {wordRules.length === 0 ? (
                  <div className="bg-[#0F172A] border border-dashed border-slate-700 rounded-xl p-3 text-center text-xs text-slate-400">
                    Abhi koi rule nahi hai. Example: Source mein <code>Sunbae, Seonbae</code> aur Target mein <code>Senior</code> add karo.
                  </div>
                ) : (
                  <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-1">
                    {wordRules.map((rule) => (
                      <div
                        key={rule.id}
                        className="flex items-center justify-between gap-2 bg-[#0F172A] border border-slate-800 rounded-xl pl-3 pr-1.5 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          {rule.sources.map((src, si) => (
                            <span
                              key={`${rule.id}-${si}`}
                              className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-200 text-[11px] font-mono border border-slate-700"
                            >
                              {src}
                            </span>
                          ))}
                          <span className="text-indigo-400 text-xs font-bold">→</span>
                          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px] font-mono border border-emerald-500/30 font-semibold">
                            {rule.target}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const updated = wordRules.filter((r) => r.id !== rule.id);
                            setWordRules(updated);
                            saveWordReplaceRules(updated);
                            setWordRuleFeedback(`🗑️ Rule removed.`);
                          }}
                          className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors shrink-0"
                          title="Delete Rule"
                        >
                          🗑️
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {wordRuleFeedback && (
                  <p className="text-[11px] text-slate-200 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2">
                    {wordRuleFeedback}
                  </p>
                )}
              </div>

              {/* Save success feedback message */}
              {keySaveSuccess && (
                <div className="p-3 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2 animate-in fade-in">
                  <span>✅</span> Settings, API Keys, Page Slices aur Watermark successfully save ho gaye hain!
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2.5 px-5 sm:px-6 py-3.5 border-t border-slate-800/80 bg-[#111827]/90 flex-shrink-0">
              {draftApiKeys.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    persistApiKeys([]);
                    setInputKeyValue('');
                    setKeyFeedback('🗑️ Saari API keys remove kar di gayi hain.');
                    setKeySaveSuccess(false);
                  }}
                  className="min-h-[48px] px-3.5 bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 hover:text-red-300 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center justify-center gap-1.5"
                  title="Remove all API Keys"
                >
                  <span>🗑️</span> Clear Keys
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const finalKeys = inputKeyValue.trim()
                    ? handleAddDraftApiKeys(inputKeyValue, draftApiKeys)
                    : draftApiKeys;
                  persistApiKeys(finalKeys);
                  handleSaveWatermark(inputWatermarkValue);
                  if (inputTargetPageCount !== targetPageCount) {
                    handleTargetPageCountChange(inputTargetPageCount.toString());
                  }
                  if (inputExportPageCount !== exportPageCount) {
                    handleExportPageCountChange(inputExportPageCount);
                  }
                  setKeySaveSuccess(true);
                  setTimeout(() => {
                    setIsApiKeyModalOpen(false);
                  }, 750);
                }}
                className="flex-1 min-h-[48px] px-4 bg-[#6366F1] hover:bg-indigo-500 active:scale-95 text-white rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-2"
              >
                <span>💾</span> Save Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Chapter Selection Modal for Multiple Chapters Import */}
      {pendingImportData && (
        <div className="fixed inset-0 z-[10500] bg-black/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-[#111827] border border-slate-700/80 rounded-2xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-800 bg-[#0F172A] flex items-center justify-between flex-shrink-0">
              <div className="flex items-center gap-2.5">
                <span className="text-2xl select-none">📚</span>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                    Select Chapters to Import
                    <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold">
                      {selectedImportChapterIds.size} / {pendingImportData.items.length}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Zip ke sabhi chapters select hain. Jo import nahi karna use uncheck karein.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCancelPendingImport}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors active:scale-95 font-bold"
                title="Cancel Import"
              >
                ✕
              </button>
            </div>

            {/* Quick Actions (Select All / Deselect All) */}
            <div className="px-4 py-2.5 bg-[#1E293B]/70 border-b border-slate-800 flex items-center justify-between flex-shrink-0">
              <span className="text-xs font-medium text-slate-300">
                Quick Selection:
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSelectAllImportChapters}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/30 border border-indigo-500/30 text-indigo-300 hover:text-indigo-200 text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 min-h-[36px]"
                >
                  <span>✅</span> Select All
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAllImportChapters}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 min-h-[36px]"
                >
                  <span>⬜</span> Deselect All
                </button>
              </div>
            </div>

            {/* Scrollable Chapter List */}
            <div className="p-3 sm:p-4 overflow-y-auto flex-1 space-y-2">
              {pendingImportData.items.map((item, idx) => {
                const isSelected = selectedImportChapterIds.has(item.id);
                const chapterNoStr = (item.chapterNumber !== undefined && item.chapterNumber < 9999)
                  ? `CH ${String(item.chapterNumber).padStart(2, '0')}`
                  : `#${String(idx + 1).padStart(2, '0')}`;

                return (
                  <div
                    key={item.id}
                    onClick={() => handleToggleChapterSelect(item.id)}
                    className={`min-h-[52px] p-3 rounded-xl border flex items-center justify-between gap-3 cursor-pointer select-none transition-all active:scale-[0.99] ${
                      isSelected
                        ? 'bg-indigo-600/10 border-indigo-500/50 hover:bg-indigo-600/15'
                        : 'bg-[#1E293B]/40 border-slate-700/60 hover:bg-[#1E293B]/70 opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      {/* Checkbox */}
                      <div
                        className={`w-6 h-6 rounded-lg flex items-center justify-center font-bold text-xs flex-shrink-0 transition-all ${
                          isSelected
                            ? 'bg-indigo-600 text-white shadow-md shadow-indigo-600/30'
                            : 'border-2 border-slate-500 bg-slate-800 text-transparent'
                        }`}
                      >
                        {isSelected ? '✓' : ''}
                      </div>

                      <span className="text-lg select-none flex-shrink-0">📖</span>

                      <div className="min-w-0 flex-1">
                        <div className="text-xs sm:text-sm font-semibold text-white truncate">
                          {item.displayName || item.name}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono truncate">
                          {item.name}
                        </div>
                      </div>
                    </div>

                    {/* Chapter Tag Badge */}
                    <span
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold tracking-wider flex-shrink-0 ${
                        isSelected
                          ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30'
                          : 'bg-slate-800 text-slate-400 border border-slate-700'
                      }`}
                    >
                      {chapterNoStr}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer Actions */}
            <div className="p-4 border-t border-slate-800 bg-[#0F172A] flex items-center justify-between gap-3 flex-shrink-0">
              <button
                type="button"
                onClick={handleCancelPendingImport}
                className="min-h-[48px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs sm:text-sm font-semibold border border-slate-700 transition-all active:scale-95 flex items-center justify-center gap-1.5"
              >
                <span>✕</span> Cancel
              </button>

              <button
                type="button"
                disabled={selectedImportChapterIds.size === 0}
                onClick={handleConfirmSelectedChaptersImport}
                className={`flex-1 min-h-[48px] px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold shadow-lg transition-all flex items-center justify-center gap-2 ${
                  selectedImportChapterIds.size > 0
                    ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-indigo-600/30 active:scale-95'
                    : 'bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed opacity-60'
                }`}
              >
                <span>⬇️</span> Import Selected ({selectedImportChapterIds.size})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};