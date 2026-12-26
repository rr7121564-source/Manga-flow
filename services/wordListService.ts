import { ScriptLine } from '../types';

export const WORD_LIST_STORAGE_KEY = 'mangaFlow_wordReplaceRules';

export interface WordReplaceRule {
  id: string;
  /** One or more source words/phrases to find (e.g. ["Sunbae", "Seonbae", "Senpai"]) */
  sources: string[];
  /** Target word/phrase to replace all matching sources with */
  target: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface ApplyWordRulesStats {
  lines: ScriptLine[];
  replacedCount: number;
  changedLinesCount: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseSourceWordsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,\n;|]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

export function parseWordRulesFromTxt(content: string): WordReplaceRule[] {
  const rules: WordReplaceRule[] = [];
  const lines = String(content || '').replace(/\r\n/g, '\n').split('\n');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].trim();
    if (!raw || raw.startsWith('#') || raw.startsWith('//')) continue;

    // Support: "source1, source2, source3, - target" as well as "-> / => / →"
    const match = raw.match(/^(.*?)\s*(?:->|=>|→|-\s+)\s*(.+)$/);
    if (!match) continue;

    const leftPart = match[1].trim().replace(/,+$/, '').trim();
    const target = match[2].trim();
    const sources = parseSourceWordsInput(leftPart);
    if (sources.length === 0 || !target) continue;

    rules.push({
      id: `wr-txt-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      sources,
      target,
      caseSensitive: false,
      wholeWord: true,
    });
  }

  return rules;
}

export function getWordReplaceRules(): WordReplaceRule[] {
  try {
    const raw = localStorage.getItem(WORD_LIST_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r) => r && Array.isArray(r.sources) && typeof r.target === 'string')
      .map((r) => ({
        id: String(r.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
        sources: r.sources.map((s: any) => String(s || '').trim()).filter(Boolean),
        target: String(r.target).trim(),
        caseSensitive: Boolean(r.caseSensitive),
        wholeWord: true,
      }))
      .filter((r) => r.sources.length > 0 && r.target.length > 0);
  } catch (err) {
    console.warn('[wordListService] Failed to read word replace rules:', err);
    return [];
  }
}

export function saveWordReplaceRules(rules: WordReplaceRule[]): void {
  try {
    localStorage.setItem(WORD_LIST_STORAGE_KEY, JSON.stringify(rules));
  } catch (err) {
    console.warn('[wordListService] Failed to save word replace rules:', err);
  }
}

/**
 * Applies all Word Replace rules to a single text string.
 * Longer source phrases are evaluated before shorter ones so multi-word
 * phrases always take precedence over partial substrings.
 */
export function applyWordReplaceRulesToText(
  text: string,
  rules: WordReplaceRule[] = getWordReplaceRules()
): { text: string; replacedCount: number } {
  if (!text || !rules || rules.length === 0) {
    return { text, replacedCount: 0 };
  }

  let updated = text;
  let replacedCount = 0;

  for (const rule of rules) {
    if (!rule.sources || rule.sources.length === 0 || !rule.target) continue;
    const sortedSources = [...rule.sources].sort((a, b) => b.length - a.length);
    const flags = rule.caseSensitive ? 'g' : 'gi';

    for (const source of sortedSources) {
      const escaped = escapeRegExp(source);
      const pattern = `\\b${escaped}\\b`;
      try {
        const regex = new RegExp(pattern, flags);
        updated = updated.replace(regex, () => {
          replacedCount++;
          return rule.target;
        });
      } catch {
        // Skip invalid pattern safely
      }
    }
  }

  return { text: updated, replacedCount };
}

/**
 * Applies Word Replace rules across all translated `line.text` entries in a script.
 * Keeps `line.lText` (original source dialogue) untouched so OCR script-matching
 * remains accurate.
 */
export function applyWordReplaceRulesToScriptLines(
  lines: ScriptLine[],
  rules: WordReplaceRule[] = getWordReplaceRules()
): ApplyWordRulesStats {
  if (!Array.isArray(lines) || lines.length === 0 || !rules || rules.length === 0) {
    return { lines, replacedCount: 0, changedLinesCount: 0 };
  }

  let replacedCount = 0;
  let changedLinesCount = 0;

  const nextLines = lines.map((line) => {
    const res = applyWordReplaceRulesToText(line.text, rules);
    if (res.replacedCount > 0) {
      replacedCount += res.replacedCount;
      changedLinesCount++;
      return { ...line, text: res.text };
    }
    return line;
  });

  return { lines: nextLines, replacedCount, changedLinesCount };
}
