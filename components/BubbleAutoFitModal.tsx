import React from 'react';
import { BubbleAutoFitSettings, DEFAULT_BUBBLE_AUTOFIT_SETTINGS } from '../services/bubbleAutoFit';
import { TextAlign } from '../types';

interface BubbleAutoFitModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: BubbleAutoFitSettings;
  onUpdateSettings: (newSettings: BubbleAutoFitSettings) => void;
}

export const BubbleAutoFitModal: React.FC<BubbleAutoFitModalProps> = ({
  isOpen,
  onClose,
  settings,
  onUpdateSettings,
}) => {
  if (!isOpen) return null;

  const handleChange = (key: keyof BubbleAutoFitSettings, val: any) => {
    onUpdateSettings({
      ...settings,
      [key]: val,
    });
  };

  const handleReset = () => {
    onUpdateSettings(DEFAULT_BUBBLE_AUTOFIT_SETTINGS);
  };

  return (
    <div
      className="fixed inset-0 z-[12000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="bg-[#111827] border border-slate-700/80 w-full max-w-lg rounded-3xl shadow-2xl p-5 sm:p-6 my-auto text-white flex flex-col gap-5 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">✨</span>
            <div>
              <h2 className="text-lg font-bold text-white flex items-center gap-2">
                Bubble Auto-Fit Settings
              </h2>
              <p className="text-xs text-slate-400">
                100% Offline Speech Bubble Detection & Auto-Typesetting
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Master Toggle */}
        <div className="bg-[#1E293B] p-4 rounded-2xl border border-slate-700/60 flex items-center justify-between">
          <div>
            <span className="font-bold text-sm text-white block">Enable Bubble Auto-Fit</span>
            <span className="text-xs text-slate-400 block mt-0.5">
              Click any speech bubble on page to auto-detect, clean & fit dialogue
            </span>
          </div>
          <button
            onClick={() => handleChange('enabled', !settings.enabled)}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all ${
              settings.enabled
                ? 'bg-emerald-600 text-white border-emerald-500 shadow-lg shadow-emerald-600/20'
                : 'bg-slate-800 text-slate-400 border-slate-700'
            }`}
          >
            {settings.enabled ? '✨ ON' : 'OFF'}
          </button>
        </div>

        {/* Behavior Toggles */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="bg-[#1E293B] p-3.5 rounded-2xl border border-slate-700/60 flex items-center justify-between">
            <div>
              <span className="font-semibold text-xs text-white block">Auto Use Next Dialogue</span>
              <span className="text-[10px] text-slate-400">Advance script index on fit</span>
            </div>
            <button
              onClick={() => handleChange('autoUseNextDialogue', !settings.autoUseNextDialogue)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                settings.autoUseNextDialogue
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {settings.autoUseNextDialogue ? 'ON' : 'OFF'}
            </button>
          </div>

          <div className="bg-[#1E293B] p-3.5 rounded-2xl border border-slate-700/60 flex items-center justify-between">
            <div>
              <span className="font-semibold text-xs text-white block">Auto Confirm Bubble</span>
              <span className="text-[10px] text-slate-400">Apply fit without prompt</span>
            </div>
            <button
              onClick={() => handleChange('autoConfirmBubble', !settings.autoConfirmBubble)}
              className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-all ${
                settings.autoConfirmBubble
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              {settings.autoConfirmBubble ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>

        {/* Style & Padding Section */}
        <div className="bg-[#1E293B] p-4 rounded-2xl border border-slate-700/60 flex flex-col gap-4">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
            Layout & Text Fitting
          </h3>

          {/* Padding */}
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Bubble Inner Padding</span>
              <span className="font-mono text-indigo-400 font-bold">{settings.bubblePaddingPct}%</span>
            </div>
            <input
              type="range"
              min="5"
              max="20"
              step="1"
              value={settings.bubblePaddingPct}
              onChange={(e) => handleChange('bubblePaddingPct', parseInt(e.target.value))}
              className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
            />
          </div>

          {/* Font Size Min/Max */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Min Font Size</span>
                <span className="font-mono text-indigo-400 font-bold">{settings.minFontSize}</span>
              </div>
              <input
                type="range"
                min="0.8"
                max="3.0"
                step="0.1"
                value={settings.minFontSize}
                onChange={(e) => handleChange('minFontSize', parseFloat(e.target.value))}
                className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex justify-between text-xs">
                <span className="text-slate-300">Max Font Size</span>
                <span className="font-mono text-indigo-400 font-bold">{settings.maxFontSize}</span>
              </div>
              <input
                type="range"
                min="3.0"
                max="15.0"
                step="0.5"
                value={settings.maxFontSize}
                onChange={(e) => handleChange('maxFontSize', parseFloat(e.target.value))}
                className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
              />
            </div>
          </div>

          {/* Text & Bubble Color Selectors */}
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-slate-300 font-medium">Text Color</span>
              <select
                value={settings.textColorSetting}
                onChange={(e) => handleChange('textColorSetting', e.target.value)}
                className="bg-slate-900 text-white text-xs rounded-xl p-2.5 border border-slate-700 focus:outline-none focus:border-indigo-500"
              >
                <option value="auto">Auto Contrast</option>
                <option value="#000000">Black Text (#000000)</option>
                <option value="#FFFFFF">White Text (#FFFFFF)</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs text-slate-300 font-medium">Bubble Fill</span>
              <select
                value={settings.bubbleFillSetting}
                onChange={(e) => handleChange('bubbleFillSetting', e.target.value)}
                className="bg-slate-900 text-white text-xs rounded-xl p-2.5 border border-slate-700 focus:outline-none focus:border-indigo-500"
              >
                <option value="auto">Auto Detect Color</option>
                <option value="white">White Fill</option>
                <option value="black">Black Fill</option>
                <option value="transparent">Transparent</option>
              </select>
            </div>
          </div>

          {/* Alignment */}
          <div className="flex flex-col gap-1">
            <span className="text-xs text-slate-300 font-medium">Text Alignment</span>
            <div className="grid grid-cols-3 gap-2">
              {(['left', 'center', 'right'] as TextAlign[]).map((align) => (
                <button
                  key={align}
                  onClick={() => handleChange('textAlignSetting', align)}
                  className={`py-2 rounded-xl text-xs font-bold border capitalize transition-all ${
                    settings.textAlignSetting === align
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-white'
                  }`}
                >
                  {align}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Detection Sensitivity Section */}
        <div className="bg-[#1E293B] p-4 rounded-2xl border border-slate-700/60 flex flex-col gap-3">
          <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
            Detection Sensitivity
          </h3>

          {/* Tolerance */}
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Color Distance Tolerance</span>
              <span className="font-mono text-indigo-400 font-bold">{settings.detectionTolerance}</span>
            </div>
            <input
              type="range"
              min="20"
              max="180"
              step="5"
              value={settings.detectionTolerance}
              onChange={(e) => handleChange('detectionTolerance', parseInt(e.target.value))}
              className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
            />
          </div>

          {/* Max Bubble Area */}
          <div className="flex flex-col gap-1.5">
            <div className="flex justify-between text-xs">
              <span className="text-slate-300">Max Allowed Bubble Area</span>
              <span className="font-mono text-indigo-400 font-bold">{settings.maxBubbleAreaPct}%</span>
            </div>
            <input
              type="range"
              min="5"
              max="60"
              step="5"
              value={settings.maxBubbleAreaPct}
              onChange={(e) => handleChange('maxBubbleAreaPct', parseInt(e.target.value))}
              className="w-full accent-indigo-500 cursor-pointer h-1.5 bg-slate-800 rounded-lg"
            />
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between pt-2">
          <button
            onClick={handleReset}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white text-xs font-bold transition-colors"
          >
            Reset Defaults
          </button>
          <button
            onClick={onClose}
            className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs shadow-lg transition-all active:scale-95"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
