import React, { useState, useEffect } from 'react';
import { X, Search, Globe, Plus, Check, Loader2, Sparkles, Link, Download, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { OnlineWebFont } from '../types';
import { 
  extractOnlineWebFont, 
  saveOnlineFont, 
  getSavedOnlineFonts, 
  deleteOnlineFont, 
  injectWebFont, 
  fetchRecentOnlineFonts,
  POPULAR_ONLINE_FONTS 
} from '../services/fontService';

interface OnlineFontsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onFontSelected: (fontName: string) => void;
}

export const OnlineFontsModal: React.FC<OnlineFontsModalProps> = ({ isOpen, onClose, onFontSelected }) => {
  const [activeTab, setActiveTab] = useState<'explorer' | 'paste' | 'saved'>('explorer');
  const [pasteInput, setPasteInput] = useState('');
  const [customFontNameInput, setCustomFontNameInput] = useState('');
  const [extractedPreview, setExtractedPreview] = useState<OnlineWebFont | null>(null);
  const [extractError, setExtractError] = useState('');
  
  const [recentFonts, setRecentFonts] = useState<OnlineWebFont[]>(POPULAR_ONLINE_FONTS);
  const [savedOnlineFonts, setSavedOnlineFonts] = useState<OnlineWebFont[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Load saved online fonts when modal opens
  useEffect(() => {
    if (isOpen) {
      const saved = getSavedOnlineFonts();
      setSavedOnlineFonts(saved);
      // Pre-inject saved fonts into document head for live rendering
      saved.forEach(f => injectWebFont(f.fontName, f.cssUrl));
      POPULAR_ONLINE_FONTS.forEach(f => injectWebFont(f.fontName, f.cssUrl));
      loadPage(1);
    }
  }, [isOpen]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 2500);
  };

  const loadPage = async (page: number) => {
    setLoading(true);
    setCurrentPage(page);
    try {
      const fetched = await fetchRecentOnlineFonts(page);
      // Combine with popular fonts without duplicates
      const map = new Map<string, OnlineWebFont>();
      POPULAR_ONLINE_FONTS.forEach(f => map.set(f.hash, f));
      fetched.forEach(f => map.set(f.hash, f));
      const combined = Array.from(map.values());
      setRecentFonts(combined);

      // Pre-inject fetched fonts so preview works smoothly
      fetched.forEach(f => injectWebFont(f.fontName, f.cssUrl));
    } catch (err) {
      console.error("Failed to load recent online fonts:", err);
    } finally {
      setLoading(false);
    }
  };

  // Handle live URL / Hash paste parsing
  const handlePasteChange = (val: string) => {
    setPasteInput(val);
    setExtractError('');
    if (!val.trim()) {
      setExtractedPreview(null);
      return;
    }

    const extracted = extractOnlineWebFont(val);
    if (extracted) {
      if (customFontNameInput.trim()) {
        extracted.fontName = customFontNameInput.trim();
        const encodedFamily = encodeURIComponent(extracted.fontName).replace(/%20/g, '+');
        extracted.cssUrl = `https://db.onlinewebfonts.com/c/${extracted.hash}?family=${encodedFamily}`;
      }
      injectWebFont(extracted.fontName, extracted.cssUrl);
      setExtractedPreview(extracted);
    } else {
      setExtractedPreview(null);
      if (val.trim().length > 10) {
        setExtractError('Valid 32-character hash ya OnlineWebFonts URL nahi mil paaya. Check input.');
      }
    }
  };

  const handleCustomNameChange = (name: string) => {
    setCustomFontNameInput(name);
    if (pasteInput.trim()) {
      const extracted = extractOnlineWebFont(pasteInput);
      if (extracted) {
        if (name.trim()) {
          extracted.fontName = name.trim();
          const encodedFamily = encodeURIComponent(extracted.fontName).replace(/%20/g, '+');
          extracted.cssUrl = `https://db.onlinewebfonts.com/c/${extracted.hash}?family=${encodedFamily}`;
        }
        injectWebFont(extracted.fontName, extracted.cssUrl);
        setExtractedPreview(extracted);
      }
    }
  };

  const handleAddExtractedFont = () => {
    if (!extractedPreview) return;
    saveOnlineFont(extractedPreview);
    setSavedOnlineFonts(getSavedOnlineFonts());
    onFontSelected(extractedPreview.fontName);
    showToast(`Font "${extractedPreview.fontName}" added & selected! ✨`);
    setPasteInput('');
    setCustomFontNameInput('');
    setExtractedPreview(null);
    onClose();
  };

  const handleAddOnlineFont = (font: OnlineWebFont) => {
    injectWebFont(font.fontName, font.cssUrl);
    saveOnlineFont(font);
    setSavedOnlineFonts(getSavedOnlineFonts());
    onFontSelected(font.fontName);
    showToast(`Font "${font.fontName}" added & selected! ✨`);
    onClose();
  };

  const handleDeleteSavedFont = (hash: string, name: string) => {
    deleteOnlineFont(hash);
    setSavedOnlineFonts(getSavedOnlineFonts());
    showToast(`Font "${name}" removed from saved online list.`);
  };

  if (!isOpen) return null;

  const isFontSaved = (hash: string, fontName: string) => {
    return savedOnlineFonts.some(s => s.hash === hash || s.fontName.toLowerCase() === fontName.toLowerCase());
  };

  const filteredCatalogFonts = recentFonts.filter(f => 
    f.fontName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    f.hash.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredSavedFonts = savedOnlineFonts.filter(f => 
    f.fontName.toLowerCase().includes(searchQuery.toLowerCase()) ||
    f.hash.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div 
      className="fixed inset-0 z-[12000] bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div 
        className="bg-slate-950 border border-slate-800 w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] my-auto animate-in zoom-in-95 duration-200"
        onClick={e => e.stopPropagation()}
      >
        {/* Toast Notification */}
        {toastMessage && (
          <div className="fixed top-6 left-1/2 -translate-x-1/2 z-[13000] bg-indigo-600 text-white font-bold px-5 py-2.5 rounded-full shadow-2xl border border-indigo-400 text-xs flex items-center gap-2 animate-bounce">
            <Sparkles className="w-4 h-4" />
            <span>{toastMessage}</span>
          </div>
        )}

        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-900 bg-slate-950 flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-600/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-white font-bold text-lg leading-tight flex items-center gap-2">
                OnlineWebFonts Catalog
                <span className="text-[10px] bg-indigo-500/20 text-indigo-300 px-2 py-0.5 rounded-full border border-indigo-500/30 font-mono">
                  onlinewebfonts.com
                </span>
              </h3>
              <p className="text-xs text-slate-400">Search, paste URL/hash & add web fonts instantly</p>
            </div>
          </div>
          <button 
            onClick={onClose} 
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-900 rounded-full transition-all"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 pb-0 bg-slate-950/60 border-b border-slate-900 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          <div className="flex items-center gap-2">
            <button
              onClick={() => setActiveTab('explorer')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeTab === 'explorer' 
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' 
                  : 'text-slate-400 hover:text-white hover:bg-slate-900'
              }`}
            >
              <span>🔍</span> Explore Recent Fonts
            </button>
            <button
              onClick={() => setActiveTab('paste')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeTab === 'paste' 
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' 
                  : 'text-slate-400 hover:text-white hover:bg-slate-900'
              }`}
            >
              <span>📋</span> Paste URL / Hash
            </button>
            <button
              onClick={() => setActiveTab('saved')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeTab === 'saved' 
                  ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-600/20' 
                  : 'text-slate-400 hover:text-white hover:bg-slate-900'
              }`}
            >
              <span>💾</span> My Saved Online Fonts ({savedOnlineFonts.length})
            </button>
          </div>
        </div>

        {/* TAB 1: EXPLORE ONLINE FONTS */}
        {activeTab === 'explorer' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* Search Bar */}
            <div className="px-6 py-3 border-b border-slate-900 bg-slate-950 flex items-center gap-3">
              <div className="relative flex-1 flex items-center">
                <Search className="absolute left-3.5 w-4 h-4 text-slate-500" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Search online fonts by name or hash..."
                  className="w-full bg-slate-900/80 text-white text-xs pl-10 pr-9 py-2.5 rounded-xl border border-slate-800 focus:outline-none focus:border-indigo-500 transition-all placeholder-slate-500"
                />
                {searchQuery && (
                  <button 
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 text-slate-400 hover:text-white text-xs"
                  >
                    ✕
                  </button>
                )}
              </div>
              <button 
                onClick={() => loadPage(currentPage)}
                disabled={loading}
                className="p-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-xl text-slate-300 hover:text-white transition-all text-xs font-bold flex items-center gap-1"
                title="Refresh catalog"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-indigo-400' : ''}`} />
              </button>
            </div>

            {/* Font Grid List */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-3.5 bg-slate-950/40 no-scrollbar">
              {loading && filteredCatalogFonts.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-slate-500 gap-3">
                  <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
                  <span className="text-xs">Fetching OnlineWebFonts from recent list...</span>
                </div>
              ) : filteredCatalogFonts.length === 0 ? (
                <div className="text-center py-16 text-slate-500 flex flex-col items-center gap-2">
                  <span className="text-3xl">⚠️</span>
                  <span className="text-xs font-medium">No fonts found matching "{searchQuery}"</span>
                </div>
              ) : (
                filteredCatalogFonts.map(font => {
                  const saved = isFontSaved(font.hash, font.fontName);
                  return (
                    <div 
                      key={font.hash}
                      className="bg-slate-900/60 border border-slate-800/80 hover:border-slate-700/80 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all hover:shadow-xl"
                    >
                      {/* Left side: Thumbnail image & info */}
                      <div className="flex items-center gap-3.5 min-w-0 flex-1">
                        <img 
                          src={font.previewUrl} 
                          alt={font.fontName}
                          onError={(e) => {
                            // Fallback if image load fails
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                          className="w-14 h-14 rounded-xl object-contain bg-white p-1 border border-slate-700/40 shrink-0 shadow-sm"
                        />
                        <div className="flex flex-col min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h4 className="text-white font-bold text-sm truncate">{font.fontName}</h4>
                            <a 
                              href={`https://www.onlinewebfonts.com/download/${font.hash}`} 
                              target="_blank" 
                              rel="noopener noreferrer"
                              className="text-slate-500 hover:text-indigo-400 transition-colors"
                              title="Open on OnlineWebFonts"
                            >
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </div>
                          
                          {/* Live Font Render Preview Text */}
                          <div 
                            style={{ fontFamily: `'${font.fontName}', sans-serif` }}
                            className="text-indigo-300 text-sm mt-1 truncate font-medium bg-slate-950/40 px-2 py-1 rounded-lg border border-slate-800/60"
                          >
                            MANGA DIALOGUE 123 • {font.fontName}
                          </div>

                          <span className="text-[10px] text-slate-500 font-mono mt-1">
                            Hash: {font.hash.slice(0, 12)}...
                          </span>
                        </div>
                      </div>

                      {/* Right side: Action Button */}
                      <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                        <button
                          onClick={() => handleAddOnlineFont(font)}
                          className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 shadow-md ${
                            saved 
                              ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-600/30' 
                              : 'bg-indigo-600 hover:bg-indigo-500 text-white border border-indigo-400/20 shadow-indigo-600/20 active:scale-95'
                          }`}
                        >
                          {saved ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                          {saved ? 'Apply Font' : '+ Add to App'}
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Pagination Controls */}
            <div className="px-6 py-3 border-t border-slate-900 bg-slate-950 flex items-center justify-between text-xs text-slate-400">
              <span>Page {currentPage} from OnlineWebFonts</span>
              <div className="flex items-center gap-1.5">
                <button
                  disabled={currentPage <= 1 || loading}
                  onClick={() => loadPage(currentPage - 1)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-300 disabled:opacity-40 font-bold transition-colors"
                >
                  ◀ Prev
                </button>
                <button
                  disabled={loading}
                  onClick={() => loadPage(currentPage + 1)}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 rounded-lg text-slate-300 font-bold transition-colors"
                >
                  Next Page ▶
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: PASTE URL OR HASH */}
        {activeTab === 'paste' && (
          <div className="p-6 flex flex-col gap-5 overflow-y-auto">
            <div className="bg-indigo-950/30 border border-indigo-500/20 rounded-2xl p-4 text-xs text-indigo-200 leading-relaxed">
              <span className="font-bold text-indigo-300">💡 OnlineWebFonts Auto Extractor:</span>
              <p className="mt-1">
                Aap OnlineWebFonts ka koi bhi page URL, CSS stylesheet link, `@import` snippet, ya raw 32-digit MD5 Hash yahan paste karein. System automatically Hash & Font Name nikaal lega!
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Paste URL / CSS Link / @import / Hash:
              </label>
              <textarea
                rows={3}
                value={pasteInput}
                onChange={e => handlePasteChange(e.target.value)}
                placeholder="Example: https://www.onlinewebfonts.com/download/3a567ef174d1463f79a4d9e8fd0fb2a4 or @import url(https://db.onlinewebfonts.com/c/3a567ef174d1463f79a4d9e8fd0fb2a4?family=Opera+Medium);"
                className="w-full bg-slate-900 text-white text-xs p-3.5 rounded-2xl border border-slate-800 focus:outline-none focus:border-indigo-500 transition-all placeholder-slate-500 font-mono"
              />
            </div>

            <div className="flex flex-col gap-2">
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Font Name (Optional Custom Override):
              </label>
              <input
                type="text"
                value={customFontNameInput}
                onChange={e => handleCustomNameChange(e.target.value)}
                placeholder="e.g. Opera Medium (Leave empty to auto-detect)"
                className="w-full bg-slate-900 text-white text-xs p-3.5 rounded-2xl border border-slate-800 focus:outline-none focus:border-indigo-500 transition-all placeholder-slate-500 font-medium"
              />
            </div>

            {extractError && (
              <div className="text-xs text-red-400 bg-red-950/30 border border-red-500/30 p-3 rounded-xl">
                ⚠️ {extractError}
              </div>
            )}

            {/* Extracted Preview Card */}
            {extractedPreview && (
              <div className="bg-slate-900 border border-indigo-500/40 rounded-2xl p-4 flex flex-col gap-3 animate-in fade-in">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <img 
                      src={extractedPreview.previewUrl} 
                      alt={extractedPreview.fontName}
                      onError={e => (e.target as HTMLElement).style.display = 'none'}
                      className="w-12 h-12 rounded-xl object-contain bg-white p-1"
                    />
                    <div>
                      <h4 className="text-white font-bold text-sm">{extractedPreview.fontName}</h4>
                      <span className="text-[10px] text-slate-400 font-mono">Hash: {extractedPreview.hash}</span>
                    </div>
                  </div>
                  <span className="text-[11px] bg-emerald-500/20 text-emerald-300 px-2.5 py-1 rounded-full font-bold border border-emerald-500/30">
                    Ready to Add!
                  </span>
                </div>

                {/* Live Sample Text */}
                <div 
                  style={{ fontFamily: `'${extractedPreview.fontName}', sans-serif` }}
                  className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-indigo-300 text-lg text-center truncate font-medium"
                >
                  MANGA DIALOGUE TEXT PREVIEW
                </div>

                <button
                  onClick={handleAddExtractedFont}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg shadow-indigo-600/20 flex items-center justify-center gap-2 border border-indigo-400/30 active:scale-98"
                >
                  <Plus className="w-4 h-4" />
                  + Add & Activate Font Now
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SAVED ONLINE FONTS */}
        {activeTab === 'saved' && (
          <div className="p-6 flex-1 overflow-y-auto flex flex-col gap-3">
            {savedOnlineFonts.length === 0 ? (
              <div className="text-center py-16 text-slate-500 flex flex-col items-center gap-2">
                <span className="text-3xl">📥</span>
                <span className="text-xs font-medium">Abhi koi online font save nahi hua hai.</span>
                <button 
                  onClick={() => setActiveTab('explorer')}
                  className="mt-2 px-4 py-2 bg-indigo-600/20 text-indigo-300 rounded-xl text-xs font-bold border border-indigo-500/30 hover:bg-indigo-600/30 transition-all"
                >
                  Explore Catalog
                </button>
              </div>
            ) : (
              savedOnlineFonts.map(font => (
                <div 
                  key={font.hash}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <img 
                      src={font.previewUrl} 
                      alt={font.fontName}
                      onError={e => (e.target as HTMLElement).style.display = 'none'}
                      className="w-12 h-12 rounded-xl object-contain bg-white p-1 border border-slate-700/40 shrink-0"
                    />
                    <div className="flex flex-col min-w-0 flex-1">
                      <h4 className="text-white font-bold text-sm truncate">{font.fontName}</h4>
                      <div 
                        style={{ fontFamily: `'${font.fontName}', sans-serif` }}
                        className="text-indigo-300 text-xs mt-0.5 truncate font-medium"
                      >
                        Sample Text Preview • {font.fontName}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => {
                        injectWebFont(font.fontName, font.cssUrl);
                        onFontSelected(font.fontName);
                        showToast(`Selected "${font.fontName}"! ✨`);
                        onClose();
                      }}
                      className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                    >
                      Use
                    </button>
                    <button
                      onClick={() => handleDeleteSavedFont(font.hash, font.fontName)}
                      className="p-2 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-xl transition-all"
                      title="Remove Saved Font"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
};
