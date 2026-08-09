import React, { useEffect, useRef, useState } from 'react';
import { Upload, FileArchive, Trash2, BookOpen, Download, Loader2, AlertTriangle, X, Smartphone, Book, Settings, RotateCcw, Trash, Check } from 'lucide-react';
import { MangaChapter, ReadingMode, ScriptFile, ScriptLine } from '../types';
import { parseChapterName, sortChapters, parseScript, parseScriptContent, mapPlacedTextsToPages, mapDrawingsToPages, convertHomoglyphs } from '../utils';
import { generateEditedZip, extractMainZip, extractScriptsFromZip, getZipFileNames } from '../services/zipService';
import { loadAllFontsToDocument, loadCustomFontsFromDB } from '../services/fontService';
import { getChapterProgress, clearAllData, deleteChapterProgress, getGlobalSettings } from '../services/storageService';

import { ChapterThumbnail } from './ChapterThumbnail';

interface LibraryViewProps {
  chapters: MangaChapter[];
  setChapters: React.Dispatch<React.SetStateAction<MangaChapter[]>>;
  onChapterSelect: (chapter: MangaChapter, mode: ReadingMode) => void;
}

interface ChapterItemProps {
  chapter: MangaChapter;
  index: number;
  processingState: any;
  deleteConfirmId: string | null;
  onChapterClick: () => void;
  onDownloadClick: (e: React.MouseEvent) => void;
  onDeleteClick: (e: React.MouseEvent) => void;
}

const ChapterItem: React.FC<ChapterItemProps> = ({
  chapter, index, processingState, deleteConfirmId, onChapterClick, onDownloadClick, onDeleteClick
}) => {
  const [imageCount, setImageCount] = useState<number>(0);
  
  const serialNumberFormatted = `#${String(index + 1).padStart(2, '0')}`;
  
  // Use chapter.chapterNumber if it is a valid number, otherwise default to index + 1
  const chapNo = (chapter.chapterNumber !== undefined && chapter.chapterNumber < 9999) 
    ? chapter.chapterNumber 
    : index + 1;
  const chapterFormatted = `CHAPTER ${String(chapNo).padStart(2, '0')}`;

  return (
    <div 
      onClick={() => !processingState && !deleteConfirmId && onChapterClick()}
      className={`bg-black/60 backdrop-blur-md p-4 rounded-xl flex items-center justify-between border border-white/10 shadow-lg transition-all ${processingState || deleteConfirmId ? 'opacity-50 pointer-events-none' : 'active:scale-[0.98] cursor-pointer hover:bg-white/10 hover:border-white/20'}`}
    >
      <div className="flex items-center gap-4 min-w-0 flex-1">
        <div className="ml-1">
          <ChapterThumbnail 
            file={chapter.file} 
            serialNumber={serialNumberFormatted}
            onImageCountLoaded={setImageCount}
          />
        </div>
        <div className="flex flex-col min-w-0 ml-3 justify-center">
          <span className="font-bold text-lg text-gray-100 truncate leading-tight">
            {chapterFormatted}
          </span>
          {imageCount > 0 && (
            <span className="text-[10px] text-gray-400 font-mono leading-tight mt-0.5">Total Page : {imageCount}</span>
          )}
          {!chapter.file && <span className="text-[10px] text-red-400 mt-0.5 leading-tight">File missing - Re-import</span>}
        </div>
      </div>
      
      <div className="flex items-center gap-2">
          {chapter.file && (
              <button 
                onClick={onDownloadClick}
                className="p-2 hover:bg-green-500/20 rounded-full transition-colors group"
                title="Download Edited ZIP"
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

export const LibraryView: React.FC<LibraryViewProps> = ({ chapters, setChapters, onChapterSelect }) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [processingState, setProcessingState] = useState<{ id: string, percent: number } | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [modeSelectChapter, setModeSelectChapter] = useState<MangaChapter | null>(null);

  // Pre-load fonts for export functionality
  useEffect(() => {
    loadAllFontsToDocument();
    loadCustomFontsFromDB().catch(err => console.error("Failed to pre-load custom fonts in LibraryView:", err));
  }, []);

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      setIsImporting(true);
      try {
        const files = Array.from(event.target.files) as File[];
        const loadedScripts: ScriptFile[] = [];
        const chapterZipsToProcess: { file: File; name: string }[] = [];
        
        // 1. Initial categorization
        const txtFiles = files.filter(f => f.name.toLowerCase().endsWith('.txt'));
        const jsonFiles = files.filter(f => f.name.toLowerCase().endsWith('.json'));
        const zipFiles = files.filter(f => f.name.toLowerCase().endsWith('.zip'));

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
        }

        // 3. Extract scripts from ALL identified chapter zips
        for (const zip of chapterZipsToProcess) {
            try {
                const internalScripts = await extractScriptsFromZip(zip.file);
                internalScripts.forEach(s => {
                    const uniqueName = `${zip.name.replace('.zip', '')} - ${s.name}`;
                    loadedScripts.push({ name: uniqueName, content: s.content });
                });
            } catch (e) {
                console.warn(`Failed to extract scripts from ${zip.name}`, e);
            }
        }

        // 4. Update state
        setChapters(prev => {
            const newChapters: MangaChapter[] = [];
            const updatedChapters = [...prev];

            // Gather all existing scripts
            const scriptMap = new Map<string, ScriptFile>();
            updatedChapters.forEach(c => {
                if (c.availableScripts) {
                    c.availableScripts.forEach(s => scriptMap.set(s.name, s));
                }
            });

            // Add newly loaded scripts
            loadedScripts.forEach(s => scriptMap.set(s.name, s));

            const globalScripts = Array.from(scriptMap.values()).sort((a, b) => {
                const numA = parseChapterName(a.name).number;
                const numB = parseChapterName(b.name).number;
                if (numA !== numB) return numA - numB;
                return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
            });

            // Update ALL existing chapters
            updatedChapters.forEach((c, i) => {
                const { number } = parseChapterName(c.originalName);
                const matchingScript = globalScripts.find(s => parseChapterName(s.name).number === number);
                updatedChapters[i] = { 
                    ...c, 
                    availableScripts: globalScripts,
                    script: matchingScript ? matchingScript.content : c.script,
                    scriptFileName: matchingScript ? matchingScript.name : c.scriptFileName
                };
            });

            // Process Zip Files
            chapterZipsToProcess.forEach(({ file, name }) => {
                const { displayName, number } = parseChapterName(name);
                const existingIndex = updatedChapters.findIndex(c => c.originalName === name);

                // Find a matching script for this chapter by comparing chapter numbers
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
                        file: file,
                        script: chosenScript,
                        scriptFileName: chosenScriptName,
                        rawText: chosenRawText,
                        availableScripts: globalScripts
                    };
                } else {
                    newChapters.push({
                        id: Math.random().toString(36).substr(2, 9),
                        originalName: name,
                        file: file,
                        displayName: displayName,
                        chapterNumber: number,
                        script: defaultScript, // Automatically assign matching script
                        scriptFileName: matchingScript ? matchingScript.name : undefined,
                        rawText: matchingScript ? matchingScript.rawText : undefined,
                        availableScripts: globalScripts
                    });
                }
            });

            const final = sortChapters([...updatedChapters, ...newChapters]);
            return final;
        });
      } catch (error) {
        console.error("Import failed", error);
        alert("Failed to import files.");
      } finally {
        setIsImporting(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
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
      setModeSelectChapter(chapter);
  };

  const downloadChapter = async (e: React.MouseEvent, chapter: MangaChapter) => {
    e.stopPropagation();
    
    const hasEdits = (chapter.placedTexts && Object.keys(chapter.placedTexts).length > 0) || 
                     (chapter.drawings && Object.keys(chapter.drawings).length > 0);

    // If no edits, just download the original file blob
    if (!hasEdits) {
        const url = URL.createObjectURL(chapter.file);
        const a = document.createElement('a');
        a.href = url;
        a.download = chapter.originalName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        setChapters(prev => prev.map(c => c.id === chapter.id ? { ...c, isExported: true } : c));
        return;
    }

    setProcessingState({ id: chapter.id, percent: 0 });

    try {
        const newZipBlob = await generateEditedZip(
            chapter.file, 
            chapter.placedTexts || {}, 
            chapter.drawings || {},
            (percent) => setProcessingState({ id: chapter.id, percent })
        );

        if (newZipBlob) {
            const url = URL.createObjectURL(newZipBlob);
            const a = document.createElement('a');
            a.href = url;
            
            let downloadName = `Chapter ${chapter.chapterNumber}.zip`;
            if (chapter.chapterNumber === 999999) {
                downloadName = chapter.originalName;
            }
            
            a.download = downloadName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            setChapters(prev => prev.map(c => c.id === chapter.id ? { ...c, isExported: true } : c));
        } else {
            alert("Failed to create ZIP.");
        }
    } catch (err) {
        console.error(err);
        alert("Error during processing.");
    } finally {
        setProcessingState(null);
    }
  };

  return (
    <div className="flex flex-col h-full max-w-4xl mx-auto p-4 relative overflow-hidden">
      {/* Background decoration for glass effect */}
      <div className="absolute top-[-10%] left-[-10%] w-[40%] h-[40%] bg-blue-600/20 rounded-full blur-[100px] pointer-events-none"></div>
      <div className="absolute bottom-[-10%] right-[-10%] w-[40%] h-[40%] bg-purple-600/20 rounded-full blur-[100px] pointer-events-none"></div>

      {/* Import Loading Screen */}
      {isImporting && (
        <div className="absolute inset-0 z-50 bg-black/80 flex flex-col items-center justify-center rounded-2xl backdrop-blur-sm">
            <Loader2 className="w-12 h-12 text-green-500 animate-spin mb-4" />
            <h3 className="text-xl font-bold text-white">Importing Chapters...</h3>
            <p className="text-gray-400 mt-2">Extracting and organizing files</p>
        </div>
      )}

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

      <div className="bg-black/60 backdrop-blur-md p-6 rounded-2xl shadow-2xl mb-6 border border-white/20">
        <div className="flex justify-center items-center mb-4">
            <h1 className="text-3xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-purple-400 to-pink-400 tracking-tight">
            MangaFlow Studio
            </h1>
        </div>
        <div 
          onClick={() => fileInputRef.current?.click()}
          className="border-2 border-dashed border-white/20 rounded-xl p-8 flex flex-col items-center justify-center cursor-pointer hover:border-blue-500/50 hover:bg-white/5 active:scale-95 transition-all duration-300 group"
        >
          <Upload className="w-12 h-12 text-gray-400 group-hover:text-blue-400 mb-3 transition-colors" />
          <p className="text-lg font-medium text-gray-300">Tap to import</p>
          <input 
            type="file" 
            ref={fileInputRef} 
            className="hidden" 
            multiple 
            accept=".zip,.txt,.json" 
            onChange={handleFileUpload} 
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto no-scrollbar">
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
                onDownloadClick={(e) => downloadChapter(e, chapter)}
                onDeleteClick={(e) => handleDeleteClick(e, chapter.id)}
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
    </div>
  );
};