import React, { useState, useEffect, useRef } from 'react';
import { PlacedDialogue } from '../types';
import { calculateSmartDialogueWrap } from '../utils';

interface TextShapeRModalProps {
  isOpen: boolean;
  onClose: () => void;
  textData: PlacedDialogue | null;
  dialoguesOnPage: PlacedDialogue[];
  currentDialogueIndex: number;
  onSelectDialogue: (id: string) => void;
  onApplyWrap: (width: number, lineWrap: number | 'auto') => void;
}

interface WrapPreset {
  id: string;
  name: string;
  badge: string;
  targetLines: number | 'auto';
  width: number;
  lineWrap: number;
  estimatedLines: number;
  cardNum: number;
}

export const TextShapeRModal: React.FC<TextShapeRModalProps> = ({
  isOpen,
  onClose,
  textData,
  dialoguesOnPage,
  currentDialogueIndex,
  onSelectDialogue,
  onApplyWrap
}) => {
  const [initialWidth, setInitialWidth] = useState<number | null>(null);
  const [initialLineWrap, setInitialLineWrap] = useState<number | 'auto' | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  // Store initial wrap on open to allow undo/reset
  useEffect(() => {
    if (isOpen && textData) {
      setInitialWidth(textData.width);
      setInitialLineWrap(textData.lineWrap ?? 'auto');
    }
  }, [isOpen, textData?.id]);

  if (!isOpen || !textData) return null;

  const rawText = textData.text || '';
  const cleanText = rawText.trim();

  const baseOpts = {
    fontSize: textData.fontSize || 2.2,
    fontFamily: textData.fontFamily,
    fontWeight: textData.fontWeight || 'normal',
    fontStyle: textData.fontStyle || 'normal',
    lineHeight: textData.lineHeight || 0
  };

  // Calculate smart wrap for 6 distinct preset shapes
  const p1Line = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 1 });
  const p2Lines = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 2 });
  const pAuto = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 'auto' });
  const p3Lines = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 3 });
  const p4Lines = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 4 });
  const p5Lines = calculateSmartDialogueWrap(cleanText, { ...baseOpts, targetLines: 5 });

  // 6 distinct presets from Tall / Column to Wide Banner
  const presets: WrapPreset[] = [
    {
      id: 'tall',
      name: 'Tall Column',
      badge: '5+ Lines',
      targetLines: 5,
      width: Number(p5Lines.width.toFixed(1)),
      lineWrap: p5Lines.lineWrap,
      estimatedLines: p5Lines.lineWrap || 5,
      cardNum: 1
    },
    {
      id: 'compact',
      name: 'Compact',
      badge: '4 Lines',
      targetLines: 4,
      width: Number(p4Lines.width.toFixed(1)),
      lineWrap: p4Lines.lineWrap,
      estimatedLines: p4Lines.lineWrap || 4,
      cardNum: 2
    },
    {
      id: 'standard',
      name: 'Standard',
      badge: '3 Lines',
      targetLines: 3,
      width: Number(p3Lines.width.toFixed(1)),
      lineWrap: p3Lines.lineWrap,
      estimatedLines: p3Lines.lineWrap || 3,
      cardNum: 3
    },
    {
      id: 'auto',
      name: 'Manga Oval',
      badge: 'Balanced',
      targetLines: 'auto',
      width: Number(pAuto.width.toFixed(1)),
      lineWrap: pAuto.lineWrap,
      estimatedLines: pAuto.lineWrap || 2,
      cardNum: 4
    },
    {
      id: 'wide',
      name: 'Wide Oval',
      badge: '2 Lines',
      targetLines: 2,
      width: Number(p2Lines.width.toFixed(1)),
      lineWrap: p2Lines.lineWrap,
      estimatedLines: p2Lines.lineWrap || 2,
      cardNum: 5
    },
    {
      id: 'banner',
      name: 'Banner Strip',
      badge: '1 Line',
      targetLines: 1,
      width: Number(p1Line.width.toFixed(1)),
      lineWrap: p1Line.lineWrap,
      estimatedLines: 1,
      cardNum: 6
    }
  ];

  // Dynamic preview font size inside cards
  const previewFontSize = (() => {
    const len = cleanText.length;
    if (len <= 20) return 13.5;
    if (len <= 45) return 12;
    if (len <= 85) return 11;
    if (len <= 140) return 10;
    return 9;
  })();

  const handleReset = () => {
    if (initialWidth !== null) {
      onApplyWrap(initialWidth, initialLineWrap ?? 'auto');
      setActivePresetId(null);
    }
  };

  const handlePrevDialogue = () => {
    if (currentDialogueIndex > 0) {
      onSelectDialogue(dialoguesOnPage[currentDialogueIndex - 1].id);
    }
  };

  const handleNextDialogue = () => {
    if (currentDialogueIndex < dialoguesOnPage.length - 1) {
      onSelectDialogue(dialoguesOnPage[currentDialogueIndex + 1].id);
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[3000] flex items-center justify-center p-3 sm:p-6 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200 select-none"
      onClick={onClose}
    >
      <div 
        className="w-full max-w-5xl bg-[#111622] border border-slate-700/80 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-white animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
        style={{
          boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.7), 0 0 40px rgba(99, 102, 241, 0.15)'
        }}
      >
        {/* Top Header matching reference screenshot */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800 bg-[#161c2c]">
          {/* Title & Sparkle */}
          <div className="flex items-center gap-2">
            <span className="text-base sm:text-lg font-extrabold tracking-wide text-white">
              TextShapeR
            </span>
            <span className="text-base">🪄</span>
          </div>

          {/* Quick Actions & Navigation Bar */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Favorite / Star Button */}
            <button
              onClick={() => setIsFavorite(!isFavorite)}
              className={`p-2 rounded-xl border transition-colors ${isFavorite ? 'bg-amber-500/20 text-amber-300 border-amber-400/40' : 'bg-slate-800/80 text-slate-400 border-slate-700 hover:text-white'}`}
              title="Favorite"
            >
              <span className="text-sm">⭐</span>
            </button>

            {/* Reset / Undo Original Button */}
            <button
              onClick={handleReset}
              className="p-2 rounded-xl bg-slate-800/80 text-slate-400 hover:text-white border border-slate-700 transition-colors"
              title="Reset to original dialogue wrap"
            >
              <span className="text-sm">↺</span>
            </button>

            {/* Dialogue index indicator e.g. < 3/4 > */}
            {dialoguesOnPage.length > 0 && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-800/90 border border-slate-700 rounded-xl text-xs font-mono font-bold text-slate-300">
                <button
                  onClick={handlePrevDialogue}
                  disabled={currentDialogueIndex <= 0}
                  className="px-1 text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Previous dialogue on page"
                >
                  &lt;
                </button>
                <span>
                  {currentDialogueIndex >= 0 ? currentDialogueIndex + 1 : 1}/{dialoguesOnPage.length}
                </span>
                <button
                  onClick={handleNextDialogue}
                  disabled={currentDialogueIndex >= dialoguesOnPage.length - 1}
                  className="px-1 text-slate-400 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed"
                  title="Next dialogue on page"
                >
                  &gt;
                </button>
              </div>
            )}

            {/* Close Button */}
            <button
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800/80 text-slate-400 hover:text-white hover:bg-slate-700 border border-slate-700 transition-colors ml-1"
              title="Close"
            >
              <span className="text-sm font-bold">✕</span>
            </button>
          </div>
        </div>

        {/* Main Body with Sidebar Jump Controls and Horizontal Card Deck */}
        <div className="flex items-stretch p-4 sm:p-5 gap-3.5 overflow-hidden">
          {/* Left Vertical Navigation Buttons (↑ and ↓ like in reference screenshot) */}
          <div className="flex flex-col gap-2 shrink-0 justify-center">
            <button
              onClick={handlePrevDialogue}
              disabled={currentDialogueIndex <= 0}
              className="w-10 h-14 rounded-2xl bg-slate-800/80 hover:bg-slate-750 disabled:opacity-30 disabled:cursor-not-allowed border border-slate-700/80 flex items-center justify-center text-slate-300 hover:text-white transition-all active:scale-95 shadow-md"
              title="Jump to previous dialogue"
            >
              <span className="text-base font-bold">↑</span>
            </button>
            <button
              onClick={handleNextDialogue}
              disabled={currentDialogueIndex >= dialoguesOnPage.length - 1}
              className="w-10 h-14 rounded-2xl bg-slate-800/80 hover:bg-slate-750 disabled:opacity-30 disabled:cursor-not-allowed border border-slate-700/80 flex items-center justify-center text-slate-300 hover:text-white transition-all active:scale-95 shadow-md"
              title="Jump to next dialogue"
            >
              <span className="text-base font-bold">↓</span>
            </button>
          </div>

          {/* Horizontal Scrollable Deck of 6 Presets */}
          <div 
            ref={scrollContainerRef}
            className="flex-1 overflow-x-auto flex flex-row items-center gap-4 py-2 px-1 no-scrollbar scroll-smooth"
          >
            {presets.map((preset) => {
              const isSelected = activePresetId === preset.id || Math.abs(textData.width - preset.width) < 1.0;

              return (
                <div
                  key={preset.id}
                  onClick={() => {
                    setActivePresetId(preset.id);
                    onApplyWrap(preset.width, preset.targetLines);
                  }}
                  className={`w-44 sm:w-52 h-72 sm:h-80 shrink-0 rounded-2xl border-2 flex flex-col justify-between p-3.5 cursor-pointer transition-all duration-200 relative group select-none ${
                    isSelected
                      ? 'bg-[#1b2234] border-indigo-500 shadow-xl shadow-indigo-600/25 ring-2 ring-indigo-400/40'
                      : 'bg-[#151924] hover:bg-[#1a202e] border-slate-750 hover:border-slate-600'
                  }`}
                >
                  {/* Card Header: Preset Name & Index Number */}
                  <div className="flex items-center justify-between w-full border-b border-slate-800/80 pb-2">
                    <span className="text-[11px] font-bold text-indigo-300 uppercase tracking-wider">
                      {preset.name}
                    </span>
                    <span className="text-xs font-mono font-bold text-slate-500">
                      {preset.cardNum}
                    </span>
                  </div>

                  {/* Card Center: Live Dialogue Preview in Exact Font & Custom Wrap */}
                  <div className="flex-1 w-full flex items-center justify-center my-2 p-2 bg-[#0d1017] rounded-xl border border-slate-800/90 overflow-hidden relative">
                    <div
                      style={{
                        width: `${Math.max(55, Math.min(190, (preset.width / 100) * 230))}px`,
                        fontFamily: textData.fontFamily ? `"${textData.fontFamily}", sans-serif` : 'sans-serif',
                        fontWeight: textData.fontWeight || 'normal',
                        fontStyle: textData.fontStyle || 'normal',
                        textAlign: textData.textAlign || 'center',
                        fontSize: `${previewFontSize}px`,
                        lineHeight: 1.25,
                        color: '#ffffff',
                        whiteSpace: 'pre-wrap',
                        wordBreak: 'normal',
                        overflowWrap: 'break-word',
                        userSelect: 'none'
                      }}
                    >
                      {cleanText}
                    </div>
                  </div>

                  {/* Card Footer: Wrap Information & Tap Indicator */}
                  <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[10px]">
                    <span className="px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-300 font-medium">
                      {preset.badge}
                    </span>
                    <span className={`font-mono font-bold ${isSelected ? 'text-indigo-400' : 'text-slate-500'}`}>
                      {isSelected ? '✓ Active' : `${Math.round(preset.width)}% W`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer tip */}
        <div className="px-5 py-2.5 bg-[#0e121a] border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-400">
          <span>💡 Tap any card to immediately wrap dialogue. Use ↑ / ↓ to navigate dialogues on this page.</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-md transition-all active:scale-95"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
