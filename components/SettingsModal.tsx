import React, { useState, useEffect } from 'react';
import {
  AiSettings,
  getAiSettings,
  saveAiSettings,
  OCR_MODELS,
  TRANSLATE_MODELS,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  DEFAULT_AI_SETTINGS
} from '../services/geminiService';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaved?: (settings: AiSettings) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, onClose, onSaved }) => {
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_AI_SETTINGS);
  const [newKeyInput, setNewKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [saveToast, setSaveToast] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(getAiSettings());
      setSaveToast(false);
      setNewKeyInput('');
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleAddKey = () => {
    const trimmed = newKeyInput.trim();
    if (!trimmed) return;
    if (settings.apiKeys.includes(trimmed)) {
      alert('Ye API Key already add hai!');
      return;
    }
    const updated = [...settings.apiKeys, trimmed];
    setSettings(prev => ({ ...prev, apiKeys: updated }));
    setNewKeyInput('');
    setShowKeyInput(false);
  };

  const handleRemoveKey = (indexToRemove: number) => {
    const updated = settings.apiKeys.filter((_, idx) => idx !== indexToRemove);
    setSettings(prev => ({ ...prev, apiKeys: updated }));
  };

  const handleSave = () => {
    saveAiSettings(settings);
    setSaveToast(true);
    if (onSaved) onSaved(settings);
    setTimeout(() => {
      setSaveToast(false);
      onClose();
    }, 900);
  };

  return (
    <div 
      className="fixed inset-0 z-[11000] bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div 
        className="bg-[#111827] border border-slate-700/80 w-full max-w-xl rounded-2xl shadow-2xl p-5 sm:p-6 my-auto text-white flex flex-col gap-5 max-h-[92vh] overflow-y-auto"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">⚙️</span>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-white">AI OCR Settings</h2>
              <p className="text-xs text-slate-400">Gemini Manga Dialogue Extraction Configuration</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 flex items-center justify-center transition-colors text-sm font-bold"
            title="Close"
          >
            ✕
          </button>
        </div>

        {/* Section 1: Multiple Gemini API Keys */}
        <div className="bg-[#1E293B] p-4 rounded-xl border border-slate-700/60 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-lg">🔑</span>
              <span className="text-sm font-semibold text-slate-200">Gemini API Keys</span>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-indigo-600/30 text-indigo-300 font-mono">
                {settings.apiKeys.length} configured
              </span>
            </div>
            <button
              onClick={() => setShowKeyInput(!showKeyInput)}
              className="text-xs text-indigo-400 hover:text-indigo-300 font-medium flex items-center gap-1 bg-indigo-600/10 hover:bg-indigo-600/20 px-2.5 py-1 rounded-lg transition-colors"
            >
              ➕ {showKeyInput ? 'Cancel' : 'Add Key'}
            </button>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Multiple keys add kar sakte ho. Batch processing me keys rotate hongi taaki speed badhe aur rate-limit/RPM error na aaye.
          </p>

          {/* Add Key Input */}
          {showKeyInput && (
            <div className="flex gap-2 mt-1">
              <input 
                type="password"
                value={newKeyInput}
                onChange={e => setNewKeyInput(e.target.value)}
                placeholder="Enter Gemini API key (AIzaSy...)"
                className="flex-1 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
                onKeyDown={e => e.key === 'Enter' && handleAddKey()}
              />
              <button
                onClick={handleAddKey}
                className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold transition-colors"
              >
                Add
              </button>
            </div>
          )}

          {/* Keys List */}
          {settings.apiKeys.length === 0 ? (
            <div className="bg-[#0F172A] p-3 rounded-lg border border-dashed border-slate-700 text-center text-xs text-slate-500">
              Koi API Key add nahi hai. Please add at least 1 Gemini API key.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-32 overflow-y-auto pr-1">
              {settings.apiKeys.map((key, idx) => (
                <div key={idx} className="flex items-center justify-between bg-[#0F172A] px-3 py-1.5 rounded-lg border border-slate-800 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] text-slate-500 font-mono">#{idx + 1}</span>
                    <span className="font-mono text-slate-300 truncate">
                      {key.substring(0, 8)}...{key.substring(key.length - 4)}
                    </span>
                  </div>
                  <button 
                    onClick={() => handleRemoveKey(idx)}
                    className="text-slate-400 hover:text-red-400 p-1 text-xs transition-colors"
                    title="Remove Key"
                  >
                    🗑️
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Section 2: Model & Manga Language Selection */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Translate & Script Purge Model */}
          <div className="bg-[#1E293B] p-3.5 rounded-xl border border-slate-700/60 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="text-base">✨</span>
              <label className="text-xs font-semibold text-slate-200">Translate & Script Scan Model</label>
            </div>
            <select
              value={settings.translateModel}
              onChange={e => setSettings(prev => ({ ...prev, translateModel: e.target.value }))}
              className="bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
            >
              {TRANSLATE_MODELS.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <span className="text-[11px] text-slate-400">Translation aur Import script AI noise scan ke liye</span>
          </div>

          {/* OCR Model */}
          <div className="bg-[#1E293B] p-3.5 rounded-xl border border-slate-700/60 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="text-base">🔍</span>
              <label className="text-xs font-semibold text-slate-200">OCR Gemini Model</label>
            </div>
            <select
              value={settings.ocrModel}
              onChange={e => setSettings(prev => ({ ...prev, ocrModel: e.target.value }))}
              className="bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono"
            >
              {OCR_MODELS.map(m => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <span className="text-[11px] text-slate-400">Pages se dialogues detect aur extract karne ke liye</span>
          </div>
        </div>

        {/* AI Background Script Scan Information Card */}
        <div className="bg-[#1E293B] p-3.5 rounded-xl border border-indigo-500/30 flex items-start gap-3">
          <span className="text-xl shrink-0">⚡</span>
          <div className="flex flex-col gap-1 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-semibold text-indigo-300">Auto AI Dialogue Purge on Import</span>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-mono font-bold ${
                settings.apiKeys.length > 0 ? 'bg-green-500/20 text-green-300' : 'bg-slate-700 text-slate-400'
              }`}>
                {settings.apiKeys.length > 0 ? 'Active' : 'API Key Required'}
              </span>
            </div>
            <p className="text-slate-400 leading-relaxed text-[11px]">
              API key add hone par dialogues script import hote hi wo background me <strong className="text-indigo-200 font-mono">{settings.translateModel}</strong> se scan hogi. SFX (*boom*, *whoosh*), moans, groans aur faltu cheezein remove hongi aur pure chapter me sirf story dialogues rahenge. Ek chapter scan hone ke baad next chapter automatically scan hoga.
            </p>
          </div>
        </div>

        {/* Source Manga Language */}
        <div className="bg-[#1E293B] p-3.5 rounded-xl border border-slate-700/60 flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <span className="text-base">🌐</span>
            <label className="text-xs font-semibold text-slate-200">Manga Source Language</label>
          </div>
          <select
            value={settings.sourceLanguage}
            onChange={e => setSettings(prev => ({ ...prev, sourceLanguage: e.target.value }))}
            className="bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500"
          >
            {SOURCE_LANGUAGES.map(lang => (
              <option key={lang} value={lang}>{lang}</option>
            ))}
          </select>
          <span className="text-[11px] text-slate-400">Manga ya Manhwa ki original language</span>
        </div>

        {/* Section 5: Batch Size & Reading Mode */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {/* Batch Size */}
          <div className="bg-[#1E293B] p-3.5 rounded-xl border border-slate-700/60 flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-base">📦</span>
                <label className="text-xs font-semibold text-slate-200">OCR Batch Size</label>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.isUnlimitedBatch}
                  onChange={e => setSettings(prev => ({ ...prev, isUnlimitedBatch: e.target.checked }))}
                  className="rounded border-slate-700 text-indigo-600 focus:ring-0"
                />
                Unlimited
              </label>
            </div>
            
            <input
              type="number"
              min={1}
              max={20}
              disabled={settings.isUnlimitedBatch}
              value={settings.batchSize}
              onChange={e => setSettings(prev => ({ ...prev, batchSize: Math.max(1, parseInt(e.target.value) || 1) }))}
              className="bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 disabled:opacity-40"
            />
            <span className="text-[11px] text-slate-400">
              {settings.isUnlimitedBatch ? 'Saare pages ek hi batch me OCR honge' : `Default 4 pages per batch (Set between 1-20)`}
            </span>
          </div>

          {/* Reading Mode */}
          <div className="bg-[#1E293B] p-3.5 rounded-xl border border-slate-700/60 flex flex-col gap-2">
            <div className="flex items-center gap-2">
              <span className="text-base">📖</span>
              <label className="text-xs font-semibold text-slate-200">Reading Mode (OCR Order)</label>
            </div>

            <div className="grid grid-cols-2 gap-2 mt-0.5">
              <button
                type="button"
                onClick={() => setSettings(prev => ({ ...prev, readingMode: 'manga' }))}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  settings.readingMode === 'manga'
                    ? 'bg-indigo-600 border-indigo-500 text-white shadow-md'
                    : 'bg-[#0F172A] border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <span>📖</span> Manga (RTL)
              </button>
              <button
                type="button"
                onClick={() => setSettings(prev => ({ ...prev, readingMode: 'manhwa' }))}
                className={`py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors border ${
                  settings.readingMode === 'manhwa'
                    ? 'bg-indigo-600 border-indigo-500 text-white shadow-md'
                    : 'bg-[#0F172A] border-slate-700 text-slate-400 hover:text-white'
                }`}
              >
                <span>📜</span> Manhwa (Vertical)
              </button>
            </div>
            <span className="text-[11px] text-slate-400">
              {settings.readingMode === 'manga' ? 'Right-to-Left speech bubbles flow' : 'Top-to-Bottom vertical webtoon flow'}
            </span>
          </div>
        </div>

        {/* Footer & Save Button */}
        <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
          <div className="text-xs text-green-400 font-medium">
            {saveToast && '✅ Settings Saved Successfully!'}
          </div>
          <div className="flex items-center gap-2 ml-auto">
            <button
              onClick={onClose}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-semibold transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={handleSave}
              className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg flex items-center gap-2 active:scale-95"
            >
              <span>💾</span> Save Settings
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
