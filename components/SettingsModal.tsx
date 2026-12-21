import React, { useState, useEffect } from 'react';
import {
  AiSettings,
  getAiSettings,
  saveAiSettings,
  OCR_MODELS,
  TRANSLATE_MODELS,
  SOURCE_LANGUAGES,
  TARGET_LANGUAGES,
  DEFAULT_AI_SETTINGS,
  parseMultipleApiKeysInput,
  maskApiKey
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
  const [keyFeedback, setKeyFeedback] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setSettings(getAiSettings());
      setSaveToast(false);
      setNewKeyInput('');
      setKeyFeedback(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const mergeKeysFromRaw = (raw: string, existing: string[]): string[] => {
    const parsed = parseMultipleApiKeysInput(raw);
    if (parsed.length === 0) return existing;
    const seen = new Set(existing);
    const added: string[] = [];
    for (const k of parsed) {
      if (!seen.has(k)) {
        seen.add(k);
        added.push(k);
      }
    }
    if (added.length === 0) {
      setKeyFeedback('⚠️ Ye API Key already add hai.');
      return existing;
    }
    setKeyFeedback(`✅ ${added.length} new API Key${added.length > 1 ? 's' : ''} add ho gayi.`);
    return [...existing, ...added];
  };

  const handleAddKey = () => {
    if (!newKeyInput.trim()) return;
    const updated = mergeKeysFromRaw(newKeyInput, settings.apiKeys);
    if (updated.length !== settings.apiKeys.length) {
      setSettings(prev => ({ ...prev, apiKeys: updated }));
      setNewKeyInput('');
      setShowKeyInput(false);
    }
  };

  const handleRemoveKey = (indexToRemove: number) => {
    const updated = settings.apiKeys.filter((_, idx) => idx !== indexToRemove);
    setSettings(prev => ({ ...prev, apiKeys: updated }));
    setKeyFeedback(`🗑️ Key #${indexToRemove + 1} remove ho gayi.`);
  };

  const handleSave = () => {
    const finalKeys = newKeyInput.trim()
      ? mergeKeysFromRaw(newKeyInput, settings.apiKeys)
      : settings.apiKeys;
    const nextSettings: AiSettings = {
      ...settings,
      apiKeys: Array.from(new Set(finalKeys.map(k => k.trim()).filter(Boolean))),
    };
    setSettings(nextSettings);
    setNewKeyInput('');
    saveAiSettings(nextSettings);
    setSaveToast(true);
    if (onSaved) onSaved(nextSettings);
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
              type="button"
              onClick={() => {
                setShowKeyInput(!showKeyInput);
                setKeyFeedback(null);
              }}
              className="min-h-[48px] text-xs text-indigo-400 hover:text-indigo-300 font-medium flex items-center gap-1 bg-indigo-600/10 hover:bg-indigo-600/20 px-3 rounded-lg transition-colors"
            >
              ➕ {showKeyInput ? 'Cancel' : 'Add Key'}
            </button>
          </div>

          <p className="text-xs text-slate-400 leading-relaxed">
            Multiple keys add kar sakte ho (comma ya new line se paste karo). Kisi key pe error ya limit aaye to next key automatically rotate hogi, aur high demand pe <span className="font-mono text-slate-200">gemini-3.5-flash-lite</span> se <span className="font-mono text-slate-200">gemini-3.1-flash-lite</span> pe fallback hoga.
          </p>

          {/* Add Key Input */}
          {showKeyInput && (
            <div className="flex flex-col sm:flex-row gap-2 mt-1">
              <textarea
                rows={2}
                value={newKeyInput}
                onChange={e => {
                  setNewKeyInput(e.target.value);
                  setKeyFeedback(null);
                }}
                placeholder="Paste Gemini API key(s) (AIzaSy...)..."
                className="flex-1 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-500 font-mono resize-none"
                style={newKeyInput ? ({ WebkitTextSecurity: 'disc' } as React.CSSProperties) : undefined}
                onKeyDown={e => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleAddKey();
                  }
                }}
              />
              <button
                type="button"
                onClick={handleAddKey}
                className="min-h-[48px] px-4 bg-[#6366F1] hover:bg-indigo-500 text-white rounded-lg text-xs font-semibold transition-colors"
              >
                ➕ Add
              </button>
            </div>
          )}

          {keyFeedback && (
            <div className="text-[11px] text-slate-300 bg-[#0F172A] border border-slate-700 rounded-lg px-3 py-2">
              {keyFeedback}
            </div>
          )}

          {/* Keys List */}
          {settings.apiKeys.length === 0 ? (
            <div className="bg-[#0F172A] p-3 rounded-lg border border-dashed border-slate-700 text-center text-xs text-slate-500">
              Koi API Key add nahi hai. Please add at least 1 Gemini API key.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-40 overflow-y-auto pr-1">
              {settings.apiKeys.map((key, idx) => (
                <div key={`${key.slice(-6)}-${idx}`} className="flex items-center justify-between bg-[#0F172A] pl-3 pr-1.5 py-0.5 rounded-lg border border-slate-800 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-[10px] text-indigo-400 font-mono shrink-0">#{idx + 1}</span>
                    <span className="font-mono text-slate-300 truncate">
                      {maskApiKey(key)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveKey(idx)}
                    className="min-w-[48px] min-h-[48px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 text-xs transition-colors shrink-0"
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
