import React, { useEffect, useState, useRef } from 'react';
import { ArrowLeft, Loader2, ImageIcon, FileText, Check } from 'lucide-react';
import { MangaChapter } from '../types';
import { getZipFileNames, getImageBlob } from '../services/zipService';
import { sortPageNames, parseScript, parseScriptContent, mapPlacedTextsToPages } from '../utils';
import { Button } from './Button';
import { enqueueChaptersForScriptScan, hasValidApiKey } from '../services/scriptScanService';

interface ChapterDetailProps {
  chapter: MangaChapter;
  onBack: () => void;
  onPageSelect: (fileName: string, allPages: string[]) => void;
  onUpdateChapter: (id: string, data: Partial<MangaChapter>) => void;
}

// Sub-component for individual grid item to handle its own async image loading
const GridItem: React.FC<{ 
  file: File; 
  pageName: string; 
  index: number; 
  onClick: () => void; 
}> = ({ file, pageName, index, onClick }) => {
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getImageBlob(file, pageName).then(url => {
      if (active && url) setImageUrl(url);
    });
    return () => { active = false; };
  }, [file, pageName]);

  return (
    <div 
      onClick={onClick}
      className="relative aspect-[2/3] bg-gray-800 rounded-lg overflow-hidden cursor-pointer border border-gray-700 hover:border-blue-500 transition-all active:scale-95 shadow-lg group"
    >
      {imageUrl ? (
        <img src={imageUrl} alt={pageName} className="w-full h-full object-cover" loading="lazy" />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center text-gray-500">
          <ImageIcon className="w-8 h-8 mb-2 opacity-50" />
          <span className="text-xs">Loading...</span>
        </div>
      )}
      
      {/* Page Number Overlay */}
      <div className="absolute top-2 left-2 bg-black/70 text-white text-xs font-bold px-2 py-1 rounded backdrop-blur-sm">
        #{index + 1}
      </div>
      
      {/* Filename Overlay (Hidden by default, shown on hover) */}
      <div className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/90 to-transparent p-2 pt-6 opacity-0 group-hover:opacity-100 transition-opacity">
        <p className="text-xs text-white truncate text-center">{pageName}</p>
      </div>
    </div>
  );
};

export const ChapterDetail: React.FC<ChapterDetailProps> = ({ chapter, onBack, onPageSelect, onUpdateChapter }) => {
  const [pages, setPages] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [showImportToast, setShowImportToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const loadPages = async () => {
      setLoading(true);
      const fileNames = await getZipFileNames(chapter.file);
      const sorted = sortPageNames(fileNames);
      setPages(sorted);
      setLoading(false);
    };
    loadPages();
  }, [chapter]);

  const handleScriptUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const text = await file.text();
    const { scriptLines, placedTextsMap } = parseScriptContent(text);
    
    let updatedPlacedTexts = { ...(chapter.placedTexts || {}) };
    let placedCount = 0;
    let pagesCount = 0;

    if (placedTextsMap && Object.keys(placedTextsMap).length > 0) {
      const pageMapped = mapPlacedTextsToPages(placedTextsMap, pages);
      updatedPlacedTexts = { ...updatedPlacedTexts, ...pageMapped };
      Object.values(pageMapped).forEach(list => {
        placedCount += list.length;
      });
      pagesCount = Object.keys(pageMapped).length;
    }

    onUpdateChapter(chapter.id, { 
      script: scriptLines, 
      scriptFileName: file.name,
      placedTexts: updatedPlacedTexts 
    });

    if (hasValidApiKey()) {
      enqueueChaptersForScriptScan([{
        chapterId: chapter.id,
        chapterName: chapter.displayName || chapter.originalName,
        scriptLines,
        scriptFileName: file.name,
        rawText: text,
      }], onUpdateChapter);
    }

    if (placedCount > 0) {
      setShowImportToast(`Imported & auto-placed ${placedCount} dialogues! ${hasValidApiKey() ? 'AI dialogue scan started in background...' : ''}`);
    } else {
      setShowImportToast(`Imported ${scriptLines.length} dialogues! ${hasValidApiKey() ? 'AI dialogue scan started in background...' : ''}`);
    }
    setTimeout(() => setShowImportToast(null), 3000);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  return (
    <div className="flex flex-col h-full bg-gray-900 relative">
      {showImportToast && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-[9000] animate-in fade-in zoom-in slide-in-from-top-4 duration-300">
          <div className="bg-blue-600 text-white text-xs font-bold px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-2 border border-blue-500/50 backdrop-blur-md">
            <div className="bg-white/20 p-1 rounded-full">
              <Check className="w-4 h-4" />
            </div>
            <span>{showImportToast.toUpperCase()}</span>
          </div>
        </div>
      )}
      {/* Header */}
      <div className="flex items-center gap-4 p-4 bg-gray-800 border-b border-gray-700 shadow-md z-10 sticky top-0">
        <Button variant="ghost" onClick={onBack} className="!p-2">
          <ArrowLeft className="w-6 h-6" />
        </Button>
        <h2 className="text-xl font-bold truncate flex-1">{chapter.displayName}</h2>
        
        <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleScriptUpload} 
            accept=".txt,.vtt,.srt,.ass,.json" 
            className="hidden" 
        />
        <Button 
            variant="secondary"
            onClick={() => fileInputRef.current?.click()} 
            className="!py-1 !px-3 text-sm flex items-center gap-2 active:scale-95 transition-all duration-200"
        >
            <FileText className="w-4 h-4" />
            {chapter.script ? 'Update Script' : 'Import Script'}
        </Button>
      </div>

      {/* Grid Content */}
      <div className="flex-1 overflow-y-auto p-3 no-scrollbar">
        {loading ? (
          <div className="flex flex-col items-center justify-center h-64 text-gray-400">
            <Loader2 className="w-10 h-10 animate-spin mb-4 text-blue-500" />
            <p>Unzipping pages...</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 pb-20">
            {pages.map((page, index) => (
              <GridItem 
                key={page}
                file={chapter.file}
                pageName={page}
                index={index}
                onClick={() => onPageSelect(page, pages)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
