import { MangaChapter, ScriptLine } from './types';

// Regex to extract chapter number
export const parseChapterName = (filename: string): { displayName: string; number: number } => {
  const cleanName = filename.replace(/\.(zip|json|txt)$/i, '');
  
  // 1. Explicit Prefix (e.g. Chapter 1, Ch.1, c1, ep1)
  const chapterRegex = /(?:ch|chapter|c|episode)[\s._-]*(\d+(\.\d+)?)/i;
  const match = cleanName.match(chapterRegex);

  if (match && match[1]) {
    const num = parseFloat(match[1]);
    return { displayName: `${num}`, number: num };
  }

  // 2. Exact Number (e.g. "1", "1.5")
  const numberOnlyRegex = /^(\d+(\.\d+)?)$/;
  const numMatch = cleanName.match(numberOnlyRegex);
  if (numMatch && numMatch[1]) {
    const num = parseFloat(numMatch[1]);
    return { displayName: `${num}`, number: num };
  }

  // 3. Fallback: Find the last number in the string (e.g. "Manga Name 04")
  const anyNumberRegex = /(\d+(\.\d+)?)/g;
  const allNumbers = cleanName.match(anyNumberRegex);
  if (allNumbers && allNumbers.length > 0) {
      const lastNum = parseFloat(allNumbers[allNumbers.length - 1]);
      return { displayName: cleanName, number: lastNum };
  }

  return { displayName: cleanName, number: 999999 };
};

export const sortChapters = (chapters: MangaChapter[]): MangaChapter[] => {
  return [...chapters].sort((a, b) => a.chapterNumber - b.chapterNumber);
};

export const sortPageNames = (filenames: string[]): string[] => {
  return filenames.sort((a, b) => {
    // Robust natural sort: splits strings into numeric and non-numeric chunks
    // This ensures "Page 2.jpg" comes before "Page 10.jpg"
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
};

export const normalizeText = (text: string): string => {
  if (!text) return '';
  return text
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u00AD]/g, '')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

// --- Script Parsing Logic (Cleaner) ---

export const parseScript = (text: string): ScriptLine[] => {
  const lines = text.split(/\r?\n/);
  const dialogues: ScriptLine[] = [];

  // 1. Metadata Filter: Remove lines that look like "CH-01", "[Page: 1]", "Page 1", etc.
  const metadataRegex = /^(?:CH[\s-]*\d+|\[?Page\s*[:.]?\s*\d+\]?|Volume|Vol\.|Chapter)/i;

  // 2. Prefix Stripper: Remove "Dialogue 1:", "1.", "1 :", etc. from the start of the line
  // Matches: "Dialogue 1:", "Dialogue 01 :", "1:", "01."
  const prefixRegex = /^(?:Dialogue\s*(\d+)\s*[:.]\s*|(\d+)\s*[:.]\s*)/i;

  lines.forEach(line => {
    let trimmed = line.trim();
    if (!trimmed) return;
    
    // Skip metadata headers
    if (metadataRegex.test(trimmed)) return;
    if (trimmed.startsWith('---')) return;

    // Try to extract the number
    const match = trimmed.match(prefixRegex);
    let index = (dialogues.length + 1).toString();
    
    if (match) {
        // match[1] is from "Dialogue 1:", match[2] is from "1:"
        index = match[1] || match[2];
        trimmed = trimmed.replace(prefixRegex, '');
    }

    if (trimmed) {
      dialogues.push({ index, text: normalizeText(trimmed) });
    }
  });

  return dialogues;
};