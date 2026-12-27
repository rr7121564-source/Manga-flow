import { MangaChapter, ScriptLine, PlacedDialogue, PenStroke, BackgroundColor, TextAlign, TextShape } from './types';
import { applyWordReplaceRulesToScriptLines } from './services/wordListService';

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
  return [...chapters].sort((a, b) => {
    if (a.chapterNumber !== b.chapterNumber) {
      return a.chapterNumber - b.chapterNumber;
    }
    return (a.displayName || a.originalName).localeCompare(
      b.displayName || b.originalName,
      undefined,
      { numeric: true, sensitivity: 'base' }
    );
  });
};

export const sortPageNames = (filenames: string[]): string[] => {
  return filenames.sort((a, b) => {
    // Robust natural sort: splits strings into numeric and non-numeric chunks
    // This ensures "Page 2.jpg" comes before "Page 10.jpg"
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
};

export const cleanSfxText = (text: string): string => {
  if (!text) return '';

  let cleaned = text
    // 1. Bracketed SFX: [SFX...], (SFX...), {SFX...}, <SFX...>, *SFX...*
    .replace(/\[\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b[^\]]*\]/gi, '')
    .replace(/\(\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b[^\)]*\)/gi, '')
    .replace(/\{\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b[^\}]*\}/gi, '')
    .replace(/\<\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b[^\>]*\>/gi, '')
    .replace(/\*\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b[^\*]*\*/gi, '');

  // 2. Lines starting with SFX: or SFX - or SFX . or SFX _
  if (/^\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\s*[:.\-_–—\s]/i.test(cleaned)) {
    cleaned = '';
  }

  // 3. Isolated SFX tag or label
  if (/^\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\s*$/i.test(cleaned)) {
    cleaned = '';
  }

  // 4. Remove [ ] square brackets from dialogues
  cleaned = cleaned.replace(/[\[\]]/g, '');

  return cleaned.replace(/\s+/g, ' ').trim();
};

export const isSfxText = (text: string): boolean => {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Prefix check (e.g. SFX: Boom, SFX - Crash, [SFX: ...])
  if (/^\s*(?:\[|\(|\{|<|\*)?\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\b/i.test(trimmed)) {
    if (/^\s*(?:SFX|SOUND\s*EFFECT|SOUNDFX|SOUND\s*FX)\s*[:.\-_–—\s]/i.test(trimmed)) {
      return true;
    }
  }

  const cleaned = cleanSfxText(trimmed);
  // If after cleaning SFX nothing is left or only punctuation/symbols
  if (!cleaned || cleaned.length === 0 || /^[\s.,!?:;'"\-–—~`_()[\]{}*#@^/\\|]+$/.test(cleaned)) {
    return true;
  }

  return false;
};

export const filterAndRenumberScriptLines = (lines: ScriptLine[]): ScriptLine[] => {
  if (!lines || !Array.isArray(lines)) return [];
  const result: ScriptLine[] = [];
  let counter = 1;

  for (const line of lines) {
    if (!line) continue;
    const rawText = (line.text || '').replace(/[\[\]]/g, '');
    if (isSfxText(rawText)) {
      continue;
    }

    const cleanedText = cleanSfxText(rawText);
    if (!cleanedText || cleanedText.length === 0 || /^[\s.,!?:;'"\-–—~`_()[\]{}*#@^/\\|]+$/.test(cleanedText)) {
      continue;
    }

    let cleanedLText: string | undefined = undefined;
    if (line.lText) {
      const rawLText = line.lText.replace(/[\[\]]/g, '');
      if (!isSfxText(rawLText)) {
        const lClean = cleanSfxText(rawLText);
        if (lClean && lClean.length > 0 && !/^[\s.,!?:;'"\-–—~`_()[\]{}*#@^/\\|]+$/.test(lClean)) {
          cleanedLText = lClean;
        }
      }
    }

    result.push({
      ...line,
      index: (counter++).toString(),
      text: cleanedText,
      ...(cleanedLText ? { lText: cleanedLText } : (line.lText ? { lText: undefined } : {}))
    });
  }

  return result;
};

export const normalizeText = (text: string): string => {
  if (!text) return '';
  if (isSfxText(text)) return '';
  const sfxCleaned = cleanSfxText(text);
  if (!sfxCleaned) return '';
  const cleanText = convertHomoglyphs(sfxCleaned);
  let normalized = cleanText
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u00AD]/g, '')
    .replace(/[\[\]]/g, '')
    .replace(/\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Replacements
  normalized = normalized.replace(/\bmummy\b/gi, 'MOM');
  normalized = normalized.replace(/\bpapa\b/gi, 'DAD');
  normalized = normalized.replace(/\bkripya\b/gi, 'PLEASE');

  return normalized.toUpperCase();
};

const HINGLISH_DICTIONARY: Record<string, string> = {
    // 1. PRONOUNS (सर्वनाम) & THEIR FORMS
    'मैं': 'main', 'हम': 'hum', 'मुझे': 'mujhe', 'हमें': 'hamein', 'मेरा': 'mera', 'मेरी': 'meri', 'मेरे': 'mere', 'हमारा': 'hamara', 'हमारी': 'hamari', 'हमारे': 'hamare',
    'तुम': 'tum', 'तुम्हें': 'tumhein', 'तुम्हारा': 'tumhara', 'तुम्हारी': 'tumhari', 'तुम्हारे': 'tumhare', 'तू': 'tu', 'तुझे': 'tujhe', 'तेरा': 'tera', 'तेरी': 'teri', 'तेरे': 'tere',
    'आप': 'aap', 'आपका': 'aapka', 'आपकी': 'aapki', 'आपके': 'aapke',
    'वह': 'woh', 'वो': 'woh', 'यह': 'yeh', 'ये': 'yeh', 'उसका': 'uska', 'उसकी': 'uski', 'उसके': 'uske', 'इसका': 'iska', 'इसकी': 'iski', 'इसके': 'iske', 'उनका': 'unka', 'उनकी': 'unki', 'उनके': 'unke',
    'इन्होंने': 'inhone', 'उन्होंने': 'unhone', 'मैंने': 'maine', 'तुमने': 'tumne', 'हमने': 'humne', 'इसने': 'isne', 'उसने': 'usne', 'जिसने': 'jisne', 'किसने': 'kisne',
    'किसे': 'kise', 'किन्हें': 'kinhein', 'जिन्हें': 'jinhein', 'कोई': 'koi', 'कुछ': 'kuch', 'सब': 'sab', 'सभी': 'sabhi', 'दोनों': 'donon', 'लोग': 'log', 'लोगो': 'logo', 'लोगों': 'logon',

    // 2. PREPOSITIONS, CONJUNCTIONS & PARTICLES
    'में': 'mein', 'और': 'aur', 'कि': 'ki', 'की': 'ki', 'का': 'ka', 'के': 'ke', 'को': 'ko', 'से': 'se', 'पर': 'par', 'पे': 'pe', 'तो': 'toh', 'तक': 'tak', 'भी': 'bhi', 'या': 'ya', 
    'लेकिन': 'lekin', 'मगर': 'magar', 'क्योंकि': 'kyunki', 'इसलिए': 'isliye', 'अगर': 'agar', 'यदि': 'yadi', 'ही': 'hi', 'ने': 'ne', 'द्वारा': 'dwara', 'बिना': 'bina', 
    'साथ': 'saath', 'प्रति': 'prati', 'जैसे': 'jaise', 'वैसे': 'waise', 'तथा': 'tatha', 'अथवा': 'athwa', 'यानी': 'yaani', 'अर्थात': 'arthat',

    // 3. QUESTION WORDS (प्रश्नवाचक)
    'क्या': 'kya', 'क्यों': 'kyun', 'कैसे': 'kaise', 'कब': 'kab', 'कहाँ': 'kahan', 'कौन': 'kaun', 'किसको': 'kisko', 'कितना': 'kitna', 'कितने': 'kitne', 'कितनी': 'kitni', 'किधर': 'kidhar', 'किसका': 'kiska', 'किसकी': 'kiski', 'किसके': 'kiske',

    // 4. VERBS (क्रियाएं और उनके रूप)
    'है': 'hai', 'हैं': 'hain', 'हूँ': 'hoon', 'हो': 'ho', 'था': 'tha', 'थी': 'thi', 'थे': 'the', 'होगा': 'hoga', 'होगी': 'hogi', 'होंगे': 'honge', 'होना': 'hona', 'होने': 'hone', 'होनी': 'honi', 'होकर': 'hokar', 'होते': 'hote', 'होती': 'hoti', 'होता': 'hota', 'हुए': 'hue', 'हुआ': 'hua', 'हुई': 'hui',
    'कर': 'kar', 'करना': 'karna', 'करने': 'karne', 'करनी': 'karni', 'करता': 'karta', 'करती': 'karti', 'करते': 'karte', 'करूंगा': 'karunga', 'करूंगी': 'karungi', 'करेंगे': 'karenge', 'करोगे': 'karoge', 'करेगा': 'karega', 'करेगी': 'karegi', 'किया': 'kiya', 'किए': 'kiye', 'करके': 'karke', 'करते-करते': 'karte-karte',
    'जा': 'ja', 'जाना': 'jana', 'जाने': 'jane', 'जाता': 'jata', 'जाती': 'jati', 'जाते': 'jate', 'जाऊंगा': 'jaunga', 'जाऊंगी': 'jaungi', 'जाएंगे': 'jayenge', 'जाओगे': 'jayoge', 'जाएगा': 'jayega', 'जाएगी': 'jayegi', 'गया': 'gaya', 'गई': 'gayi', 'गए': 'gaye', 'गयी': 'gayi', 'जाकर': 'jaakar', 'जाइए': 'jaiye', 'जाओ': 'jao',
    'आ': 'aa', 'आना': 'aana', 'आने': 'aane', 'आता': 'aata', 'आती': 'aati', 'आते': 'aate', 'आऊंगा': 'aaunga', 'आऊंगी': 'aaungi', 'आएंगे': 'aaenge', 'आओगे': 'aaoge', 'आएगा': 'aayega', 'आएगी': 'aayegi', 'आया': 'aaya', 'आई': 'aayi', 'आए': 'aaye', 'आयी': 'aayi', 'आकर': 'aakar', 'आइए': 'aaiye', 'आओ': 'aao',
    'दे': 'de', 'देना': 'dena', 'देने': 'dene', 'देता': 'deta', 'देती': 'deti', 'देते': 'dete', 'दिया': 'diya', 'दिए': 'diye', 'दी': 'dee', 'दूँगा': 'doonga', 'दूँगी': 'doongi', 'देंगे': 'denge', 'देगा': 'dega', 'देगी': 'degi', 'देकर': 'dekar', 'दीजिए': 'deejije', 'दो': 'do',
    'ले': 'le', 'लेना': 'lena', 'लेने': 'lene', 'लेता': 'leta', 'लेती': 'leti', 'लेते': 'lete', 'लिया': 'liya', 'लिए': 'liye', 'लिये': 'liye', 'ली': 'lee', 'लूँगा': 'loonga', 'लूँगी': 'loongi', 'लेंगे': 'lenge', 'लेगा': 'lega', 'लेगी': 'legi', 'लेकर': 'lekar', 'लीजिए': 'leejiye', 'लो': 'lo',
    'चाहिए': 'chahiye', 'चाहिये': 'chahiye', 'रहा': 'raha', 'रही': 'rahi', 'रहे': 'rahe', 'रख': 'rakh', 'रखना': 'rakhna', 'रखने': 'rakhne', 'रखा': 'rakha', 'रखे': 'rakhe', 'रखी': 'rakhi',
    'खाइए': 'khaiye', 'बताइए': 'bataiye', 'सोचिए': 'sochiye', 'देखिये': 'dekhiye', 'देखिए': 'dekhiye', 'सोच': 'soch', 'सोचना': 'sochna', 'बोला': 'bola', 'बोली': 'boli', 'बोले': 'bole', 'बोल': 'bol', 'बोलना': 'bolna', 'कहना': 'kehna', 'कहा': 'kaha', 'कहे': 'kahe', 'कही': 'kahi', 'पूछ': 'puch', 'पूछना': 'puchna', 'दिखा': 'dikha', 'दिखाना': 'dikhana', 'लिख': 'likh', 'लिखना': 'likhna', 'पढ़': 'padh', 'पढ़ना': 'padhna',

    // 5. ADVERBS & TIME (समय और स्थान)
    'आज': 'aaj', 'कल': 'kal', 'परसों': 'parson', 'अब': 'ab', 'अभी': 'abhi', 'बाद': 'baad', 'पहले': 'pehle', 'यहाँ': 'yahan', 'वहाँ': 'wahan', 'जहाँ': 'jahan', 'तहाँ': 'tahan',
    'रोज': 'roz', 'रोज़': 'roz', 'हमेशा': 'humesha', 'कभी': 'kabhi', 'अक्सर हमेशा': 'aksar humesha', 'तुरंत': 'turant', 'जल्दी': 'jaldi', 'धीरे': 'dheere', 'तेज़': 'teez', 'तेज': 'tej',
    'सुबह': 'subah', 'शाम': 'shaam', 'रात': 'raat', 'दोपहर': 'dopahar', 'दिन': 'din', 'साल': 'saal', 'महीना': 'maheena', 'हफ्ता': 'hafta', 'घंटा': 'ghanta', 'मिनट': 'minute',

    // 6. QUANTITY & QUALITY (मात्रा और गुण)
    'बहुत': 'bahut', 'ज्यादा': 'jyada', 'ज़्यादा': 'zyada', 'ज़्यादा': 'zyada', 'कम': 'kam', 'अच्छा': 'achha', 'बुरा': 'bura', 'ठीक': 'theek', 'थोड़ा': 'thoda', 'थोड़ा': 'thoda',
    'बड़ा': 'bada', 'बड़ा': 'bada', 'छोटा': 'chhota', 'लंबा': 'lamba', 'भारी': 'bhaari', 'हल्का': 'halka', 'साफ़': 'saaf', 'साफ': 'saaf', 'गंदा': 'ganda', 'नया': 'naya', 'पुराना': 'purana',
    'ऐसा': 'aisa', 'ऐसे': 'aise', 'वैसा': 'waisa', 'जैसा': 'jaisa', 'जैसी': 'jaisi', 'इतना': 'itna', 'जितना': 'jitna', 'उतना': 'utna',

    // 7. ENGLISH LOAN WORDS (English words written in Hindi)
    'बटन': 'button', 'टेक्स्ट': 'text', 'बॉक्स': 'box', 'पेस्ट': 'paste', 'डायलॉग': 'dialogue', 'टाइप': 'type', 'क्लिक': 'click', 'इंग्लिश': 'english', 'ट्रांसलेट': 'translate', 'ट्रांसलेशन': 'translation',
    'ऐप': 'app', 'एप्लीकेशन': 'application', 'फ़ोन': 'phone', 'फोन': 'phone', 'नंबर': 'number', 'स्क्रीन': 'screen', 'मैसेज': 'message', 'चैट': 'chat', 'ग्रुप': 'group', 'लिंक': 'link',
    'वीडियो': 'video', 'ऑडियो': 'audio', 'फ़ोटो': 'photo', 'फोटो': 'photo', 'इमेज': 'image', 'फ़ाइल': 'file', 'फाइल': 'file', 'फ़ोल्डर': 'folder', 'फोल्डर': 'folder', 'कंप्यूटर': 'computer',
    'लैपटॉप': 'laptop', 'इंटरनेट': 'internet', 'वाईफाई': 'wifi', 'पासवर्ड': 'password', 'यूज़र': 'user', 'यूजर': 'user', 'ईमेल': 'email', 'वेबसाइट': 'website', 'ऑनलाइन': 'online',
    'ऑफलाइन': 'offline', 'डाउनलोड': 'download', 'अपलोड': 'upload', 'इंस्टॉल': 'install', 'अपडेट': 'update', 'सेटिंग': 'setting', 'ऑप्शन': 'option', 'हेल्प': 'help', 'सपोर्ट': 'support',
    'थैंक्स': 'thanks', 'थैंक्यू': 'thank you', 'वेलकम': 'welcome', 'प्लीज': 'please', 'प्लीज़': 'please', 'सॉरी': 'sorry', 'ओके': 'ok', 'हैलो': 'hello', 'बाय': 'bye', 'टाइम': 'time', 'स्कूल': 'school',

    // 8. CONVERSATIONAL FILLERS, SLANGS & GREETINGS
    'नहीं': 'nahi', 'हाँ': 'haan', 'जी': 'ji', 'अरे': 'arey', 'यार': 'yaar', 'भाई': 'bhai', 'बहन': 'behan', 'दीदी': 'didi', 'भैया': 'bhaiya', 'दोस्त': 'dost', 'प्यार': 'pyaar', 'बात': 'baat',
    'दिल': 'dil', 'सच': 'sach', 'बिल्कुल': 'bilkul', 'ज़रूर': 'zaroor', 'जरूर': 'jaroor', 'शायद': 'shayad', 'मतलब': 'matlab', 'वजह': 'wajah', 'वरना': 'warna', 'वक्त': 'waqt', 'वापस': 'wapas',
    'वगैरह': 'wagerah', 'वादा': 'waada', 'वही': 'wahi', 'वहीं': 'wahin', 'बच्चा': 'bachha', 'कच्चा': 'kachha', 'पक्का': 'pakka', 'सच्चा': 'sachha', 'गुस्सा': 'gussa', 'कुत्ता': 'kutta',
    'उल्लू': 'ullu', 'मम्मी': 'mummy', 'पापा': 'papa', 'अम्मा': 'amma', 'अप्पा': 'appa', 'नमस्ते': 'namaste', 'शुक्रिया': 'shukriya', 'धन्यवाद': 'dhanyawad', 'माफ': 'maaf', 'माफ़': 'maaf',
    'भगवान': 'bhagwan', 'पागल': 'pagal', 'दिमाग': 'dimag', 'बेकार': 'bekar', 'बकवास': 'bakwas', 'मजा': 'maza', 'मज़ा': 'maza', 'झूठ': 'jhooth', 'ओए': 'oye', 'हट': 'hat', 'हटा': 'hata', 'खुद': 'khud'
};

const DEV_CONSONANTS: Record<string, string> = {
    'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n',
    'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
    'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n',
    'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
    'प': 'p', 'फ': 'f', 'ब': 'b', 'भ': 'bh', 'म': 'm',
    'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
    'क्ष': 'ksh', 'त्र': 'tr', 'ज्ञ': 'gy', 'श्र': 'shr',
    'क़': 'q', 'ख़': 'kh', 'ग़': 'gh', 'ज़': 'z', 'ड़': 'd', 'ढ़': 'dh', 'फ़': 'f'
};

const DEV_MATRAS: Record<string, string> = {
    'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au',
    'ं': 'n', 'ँ': 'n', 'ः': 'h', 'ऑ': 'o', 'ॉ': 'o'
};

const DEV_INDEPENDENT_VOWELS: Record<string, string> = {
    'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au'
};

function phoneticFallback(word: string): string {
    if (!word) return '';

    // Handle Nukta characters preprocessing
    let cleanWord = word
        .replace(/क़/g, 'क़')
        .replace(/ख़/g, 'ख़')
        .replace(/ग़/g, 'ग़')
        .replace(/ज़/g, 'ज़')
        .replace(/ड़/g, 'ड़')
        .replace(/ढ़/g, 'ढ़')
        .replace(/फ़/g, 'फ़');

    let result = '';
    let len = cleanWord.length;

    for (let i = 0; i < len; i++) {
        let char = cleanWord[i];
        let nextChar = (i + 1 < len) ? cleanWord[i + 1] : null;

        if (DEV_INDEPENDENT_VOWELS[char]) {
            result += DEV_INDEPENDENT_VOWELS[char];
        } else if (DEV_CONSONANTS[char]) {
            result += DEV_CONSONANTS[char];
            if (nextChar) {
                if (DEV_CONSONANTS[nextChar]) {
                    result += 'a';
                } else if (nextChar === '्') {
                    i++; 
                }
            } 
        } else if (DEV_MATRAS[char]) {
            result += DEV_MATRAS[char];
        }
    }

    result = result.replace(/([aeiou])([b-df-hj-np-tv-z]+)a([b-df-hj-np-tv-z]+)([aeiou])/gi, '$1$2$3$4');
    return result.toLowerCase();
}

function translateWord(word: string): string {
    if (!word) return '';

    // If there are no Hindi characters, skip processing to avoid prefix/suffix duplication
    if (!/[\u0900-\u097F]/.test(word)) {
        return word;
    }

    let cleanWord = word.replace(/^[^\u0900-\u097F]+|[^\u0900-\u097F]+$/g, '');
    let matchPrefix = word.match(/^[^\u0900-\u097F]+/);
    let matchSuffix = word.match(/[^\u0900-\u097F]+$/);
    let prefix = matchPrefix ? matchPrefix[0] : '';
    let suffix = matchSuffix ? matchSuffix[0] : '';

    if (suffix === '।') suffix = '.';
    if (prefix === '।') prefix = '.';

    let output = '';
    if (HINGLISH_DICTIONARY[cleanWord]) {
        output = HINGLISH_DICTIONARY[cleanWord];
    } else {
        output = phoneticFallback(cleanWord);
    }
    return prefix + output + suffix;
}

export const convertToHinglish = (text: string): string => {
  if (!text) return '';
  const cleanText = convertHomoglyphs(text);
  // Use replace to preserve original spacing (spaces, tabs, newlines)
  return cleanText.replace(/\S+/g, (word) => translateWord(word));
};

export const convertHomoglyphs = (text: string): string => {
  if (!text) return '';

  // Standard Cyrillic & Greek homoglyphs map to Latin
  const HOMOGLYPH_MAP: Record<string, string> = {
    // Cyrillic Capital Letters
    '\u0410': 'A', // А
    '\u0412': 'B', // В
    '\u0415': 'E', // Е
    '\u041c': 'M', // М
    '\u041d': 'H', // Н
    '\u041e': 'O', // О
    '\u0420': 'P', // Р
    '\u0421': 'C', // С
    '\u0422': 'T', // Т
    '\u0423': 'Y', // У
    '\u0425': 'X', // Х
    '\u0401': 'E', // Ё
    '\u0404': 'E', // Є
    '\u0405': 'S', // Ѕ
    '\u0406': 'I', // І
    '\u0407': 'I', // Ї
    '\u0408': 'J', // Ј
    '\u041a': 'K', // К
    '\u04ae': 'Y', // Ү
    '\u04e8': 'O', // Ө
    '\u0417': '3', // З

    // Cyrillic Small Letters
    '\u0430': 'a', // а
    '\u0435': 'e', // е
    '\u043e': 'o', // о
    '\u0440': 'p', // р
    '\u0441': 'c', // с
    '\u0443': 'y', // у
    '\u0445': 'x', // х
    '\u0451': 'e', // ё
    '\u0454': 'e', // є
    '\u0455': 's', // ѕ
    '\u0456': 'i', // і
    '\u0457': 'i', // ї
    '\u0458': 'j', // ј
    '\u043a': 'k', // к
    '\u043c': 'm', // м
    '\u043d': 'n', // н (in lower case, represents sound /n/, looks like small n or small h, standard is n)
    '\u0442': 't', // т
    '\u0432': 'b', // в
    '\u04bb': 'h', // һ
    '\u04af': 'y', // ү
    '\u04e9': 'o', // ө

    // Greek Capital Letters
    '\u0391': 'A', // Α
    '\u0392': 'B', // Β
    '\u0395': 'E', // Ε
    '\u0397': 'H', // Η
    '\u0399': 'I', // Ι
    '\u039a': 'K', // Κ
    '\u039c': 'M', // Μ
    '\u039d': 'N', // Ν
    '\u039f': 'O', // Ο
    '\u03a1': 'P', // Ρ
    '\u03a4': 'T', // Τ
    '\u03a5': 'Y', // Υ
    '\u03a7': 'X', // Χ

    // Greek Small Letters
    '\u03b1': 'a', // α
    '\u03b2': 'b', // β
    '\u03b5': 'e', // ε
    '\u03b7': 'n', // η
    '\u03b9': 'i', // ι
    '\u03ba': 'k', // κ
    '\u03bf': 'o', // ο
    '\u03c1': 'p', // ρ
    '\u03c4': 't', // τ
    '\u03c5': 'y', // υ
    '\u03c7': 'x', // χ
  };

  // Use standard compatibility decomposition (NFKC) which handles thousands of homoglyphs automatically
  const normalized = text.normalize('NFKC');

  let result = '';
  for (const char of normalized) {
    if (HOMOGLYPH_MAP[char]) {
      result += HOMOGLYPH_MAP[char];
      continue;
    }

    const cp = char.codePointAt(0);
    if (cp === undefined) {
      result += char;
      continue;
    }

    // 1. Fullwidth Latin characters (U+FF01 to U+FF5E) -> ASCII (U+0021 to U+007E)
    if (cp >= 0xFF01 && cp <= 0xFF5E) {
      result += String.fromCharCode(cp - 0xFEE0);
      continue;
    }

    // 2. Mathematical Alphanumeric Symbols range (U+1D400 to U+1D7FF)
    if (cp >= 0x1D400 && cp <= 0x1D7FF) {
      // Bold A-Z
      if (cp >= 0x1D400 && cp <= 0x1D419) {
        result += String.fromCharCode(65 + (cp - 0x1D400));
        continue;
      }
      // Bold a-z
      if (cp >= 0x1D41A && cp <= 0x1D433) {
        result += String.fromCharCode(97 + (cp - 0x1D41A));
        continue;
      }
      // Italic A-Z
      if (cp >= 0x1D434 && cp <= 0x1D44D) {
        result += String.fromCharCode(65 + (cp - 0x1D434));
        continue;
      }
      // Italic a-z
      if (cp >= 0x1D44E && cp <= 0x1D607 && cp <= 0x1D467) {
        result += String.fromCharCode(97 + (cp - 0x1D44E));
        continue;
      }
      // Bold Italic A-Z
      if (cp >= 0x1D468 && cp <= 0x1D481) {
        result += String.fromCharCode(65 + (cp - 0x1D468));
        continue;
      }
      // Bold Italic a-z
      if (cp >= 0x1D482 && cp <= 0x1D49B) {
        result += String.fromCharCode(97 + (cp - 0x1D482));
        continue;
      }
      // Script A-Z
      if (cp >= 0x1D49C && cp <= 0x1D4B5) {
        result += String.fromCharCode(65 + (cp - 0x1D49C));
        continue;
      }
      // Script a-z
      if (cp >= 0x1D4B6 && cp <= 0x1D4CF) {
        result += String.fromCharCode(97 + (cp - 0x1D4B6));
        continue;
      }
      // Bold Script A-Z
      if (cp >= 0x1D4D0 && cp <= 0x1D4E9) {
        result += String.fromCharCode(65 + (cp - 0x1D4D0));
        continue;
      }
      // Bold Script a-z
      if (cp >= 0x1D4EA && cp <= 0x1D503) {
        result += String.fromCharCode(97 + (cp - 0x1D4EA));
        continue;
      }
      // Fraktur/Gothic A-Z
      if (cp >= 0x1D504 && cp <= 0x1D51D) {
        result += String.fromCharCode(65 + (cp - 0x1D504));
        continue;
      }
      // Fraktur/Gothic a-z
      if (cp >= 0x1D51E && cp <= 0x1D537) {
        result += String.fromCharCode(97 + (cp - 0x1D51E));
        continue;
      }
      // Double-struck A-Z
      if (cp >= 0x1D538 && cp <= 0x1D551) {
        result += String.fromCharCode(65 + (cp - 0x1D538));
        continue;
      }
      // Double-struck a-z
      if (cp >= 0x1D552 && cp <= 0x1D56B) {
        result += String.fromCharCode(97 + (cp - 0x1D552));
        continue;
      }
      // Sans-serif A-Z
      if (cp >= 0x1D56C && cp <= 0x1D585) {
        result += String.fromCharCode(65 + (cp - 0x1D56C));
        continue;
      }
      // Sans-serif a-z
      if (cp >= 0x1D586 && cp <= 0x1D59F) {
        result += String.fromCharCode(97 + (cp - 0x1D586));
        continue;
      }
      // Sans-serif Bold A-Z
      if (cp >= 0x1D5A0 && cp <= 0x1D5B9) {
        result += String.fromCharCode(65 + (cp - 0x1D5A0));
        continue;
      }
      // Sans-serif Bold a-z
      if (cp >= 0x1D5BA && cp <= 0x1D5D3) {
        result += String.fromCharCode(97 + (cp - 0x1D5BA));
        continue;
      }
      // Sans-serif Italic A-Z
      if (cp >= 0x1D5D4 && cp <= 0x1D5ED) {
        result += String.fromCharCode(65 + (cp - 0x1D5D4));
        continue;
      }
      // Sans-serif Italic a-z
      if (cp >= 0x1D5EE && cp <= 0x1D607) {
        result += String.fromCharCode(97 + (cp - 0x1D5EE));
        continue;
      }
      // Sans-serif Bold Italic A-Z
      if (cp >= 0x1D608 && cp <= 0x1D621) {
        result += String.fromCharCode(65 + (cp - 0x1D608));
        continue;
      }
      // Sans-serif Bold Italic a-z
      if (cp >= 0x1D622 && cp <= 0x1D63B) {
        result += String.fromCharCode(97 + (cp - 0x1D622));
        continue;
      }
      // Monospace A-Z
      if (cp >= 0x1D63C && cp <= 0x1D655) {
        result += String.fromCharCode(65 + (cp - 0x1D63C));
        continue;
      }
      // Monospace a-z
      if (cp >= 0x1D656 && cp <= 0x1D66F) {
        result += String.fromCharCode(97 + (cp - 0x1D656));
        continue;
      }
      
      // Mathematical Bold Digits 0-9
      if (cp >= 0x1D7CE && cp <= 0x1D7D7) {
        result += String.fromCharCode(48 + (cp - 0x1D7CE));
        continue;
      }
      // Mathematical Double-struck Digits 0-9
      if (cp >= 0x1D7D8 && cp <= 0x1D7E1) {
        result += String.fromCharCode(48 + (cp - 0x1D7D8));
        continue;
      }
      // Mathematical Sans-serif Digits 0-9
      if (cp >= 0x1D7E2 && cp <= 0x1D7EB) {
        result += String.fromCharCode(48 + (cp - 0x1D7E2));
        continue;
      }
      // Mathematical Sans-serif Bold Digits 0-9
      if (cp >= 0x1D7EC && cp <= 0x1D7F5) {
        result += String.fromCharCode(48 + (cp - 0x1D7EC));
        continue;
      }
      // Mathematical Monospace Digits 0-9
      if (cp >= 0x1D7F6 && cp <= 0x1D7FF) {
        result += String.fromCharCode(48 + (cp - 0x1D7F6));
        continue;
      }
    }

    // 3. Circled Characters (U+24B6 to U+24CF and U+24D0 to U+24E9)
    if (cp >= 0x24B6 && cp <= 0x24CF) {
      result += String.fromCharCode(65 + (cp - 0x24B6));
      continue;
    }
    if (cp >= 0x24D0 && cp <= 0x24E9) {
      result += String.fromCharCode(97 + (cp - 0x24D0));
      continue;
    }

    // 4. Parenthesized Letters (U+249C to U+24B5)
    if (cp >= 0x249C && cp <= 0x24B5) {
      result += String.fromCharCode(97 + (cp - 0x249C));
      continue;
    }

    // Default
    result += char;
  }

  return result;
};

// --- ASS Subtitle (.ass) Parsing Logic ---

export const extractAssDialogueText = (line: string): string | null => {
  const trimmed = line.trim();
  const match = trimmed.match(/^(?:L\d+[.:]\s*)?Dialogue(?:\s*\d+)?\s*:\s*(.*)$/i);
  if (!match) return null;

  const rest = match[1];

  // Count commas to accurately find the 9th comma (Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text)
  let commaCount = 0;
  let splitIndex = -1;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === ',') {
      commaCount++;
      if (commaCount === 9) {
        splitIndex = i;
        break;
      }
    }
  }

  let textPart = '';
  if (splitIndex !== -1) {
    textPart = rest.slice(splitIndex + 1);
  } else {
    const parts = rest.split(',');
    if (parts.length >= 10) {
      textPart = parts.slice(9).join(',');
    } else {
      textPart = parts[parts.length - 1] || '';
    }
  }

  // 1. Remove {} brackets and their contents (e.g. {\pos(100,200)}, {\an8}, {comment}, etc.)
  let cleaned = textPart.replace(/\{[^}]*\}/g, '');

  // 2. Replace \N or \n with a space so words don't stick together (e.g. toh\Nmujhe -> toh mujhe)
  cleaned = cleaned.replace(/\\[Nn]/g, ' ');

  // 3. Replace \h with a space (standard ASS non-breaking space)
  cleaned = cleaned.replace(/\\h/g, ' ');

  // 4. Clean multiple spaces and trim
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  return cleaned || null;
};

export const parseAssScript = (text: string): ScriptLine[] => {
  const lines = text.split(/\r?\n/);
  const dialogues: ScriptLine[] = [];

  let inEventsSection = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('[')) {
      inEventsSection = /^\[Events\]/i.test(trimmed);
      continue;
    }

    if (inEventsSection || /^Dialogue\s*:/i.test(trimmed)) {
      if (/^Dialogue\s*:/i.test(trimmed) || /^(?:L\d+[.:]\s*)?Dialogue/i.test(trimmed)) {
        const text = extractAssDialogueText(trimmed);
        if (text && !isSfxText(text)) {
          const cleaned = cleanSfxText(text);
          if (cleaned) {
            dialogues.push({
              index: (dialogues.length + 1).toString(),
              text: cleaned
            });
          }
        }
      }
    }
  }

  // Fallback if no [Events] header was present
  if (dialogues.length === 0) {
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (/^Dialogue\s*:/i.test(trimmed) || /^(?:L\d+[.:]\s*)?Dialogue/i.test(trimmed)) {
        const text = extractAssDialogueText(trimmed);
        if (text && !isSfxText(text)) {
          const cleaned = cleanSfxText(text);
          if (cleaned) {
            dialogues.push({
              index: (dialogues.length + 1).toString(),
              text: cleaned
            });
          }
        }
      }
    }
  }

  return filterAndRenumberScriptLines(dialogues);
};

export const parseSrtSubtitles = (text: string): ScriptLine[] => {
  const cleanText = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = cleanText.split(/\n\s*\n/);
  const dialogues: ScriptLine[] = [];

  blocks.forEach(block => {
    const lines = block.trim().split('\n').map(l => l.trim()).filter(Boolean);
    if (lines.length < 2) return;

    let textStartIndex = 1;
    if (/^\d+$/.test(lines[0]) && lines.length >= 3 && lines[1].includes('-->')) {
      textStartIndex = 2;
    } else if (lines[0].includes('-->')) {
      textStartIndex = 1;
    } else {
      return;
    }

    const dialogueText = lines.slice(textStartIndex).join(' ').replace(/<[^>]*>/g, '').trim();
    if (dialogueText && !isSfxText(dialogueText)) {
      // Skip title block like "Chapter : 11"
      if (/^Chapter\s*:\s*\d+/i.test(dialogueText)) {
        return;
      }
      const cleaned = cleanSfxText(dialogueText);
      if (cleaned) {
        dialogues.push({
          index: (dialogues.length + 1).toString(),
          text: cleaned
        });
      }
    }
  });

  return filterAndRenumberScriptLines(dialogues);
};

// --- Script Parsing Logic (Cleaner) ---

export const parseScript = (text: string): ScriptLine[] => {
  const cleanText = convertHomoglyphs(text);
  const rawLines = cleanText.split(/\r?\n/);

  // Expand lines where L and TL appear on the same line (including concatenated "...ABOUTTL1 : ...")
  const lines: string[] = [];
  const combinedLTlSplitRegex = /(?=(?:TL|TR|TRANS|TRANSLATE|TRANSLATION)\s*[_]?\d+\s*[:=])|\s+(?=(?:TL|TR|TRANS|TRANSLATE|TRANSLATION|TARGET|HINDI|HINGLISH)\s*(?:_?\d+\s*[:._=-]?|[:._=-]))/gi;
  for (const rawLine of rawLines) {
    if (!rawLine) continue;
    const splitParts = rawLine.split(combinedLTlSplitRegex).map(p => p.trim()).filter(Boolean);
    if (splitParts.length > 0) {
      lines.push(...splitParts);
    }
  }

  const dialogues: ScriptLine[] = [];

  // 1. Metadata Filter: Remove lines that look like "CH-01", "[Page: 1]", "Page 1", etc.
  const metadataRegex = /^(?:CH[\s-]*\d+|\[?Page\s*[:.]?\s*\d+\]?|Volume|Vol\.|Chapter)/i;

  // 2. Prefix Stripper: Remove "Dialogue 1:", "1.", "1 :", etc. from the start of the line
  const prefixRegex = /^(?:Dialogue\s*(\d+)\s*[:.]\s*|(\d+)\s*[:.]\s*)/i;

  // 3. Regexes for L line (Original / Literal / Raw) and TL line (Translated / Target)
  // Single-letter prefixes (L, O, T) require a number (e.g. L1) or delimiter (e.g. L:) so normal words like "OKAY" or "TO" don't false-match
  const lPrefixRegex = /^(?:(?:(?:L|O)\s*(?:_?\d+\s*[:._=-]?|[:._=-])|(?:RAW|ORIGINAL|ORIG|SRC|SOURCE|ENG|EN|LITERAL)\s*(?:_?\d*)?\s*[:._=-]))\s*(.+)$/i;
  const tlPrefixRegex = /^(?:(?:T\s*(?:_?\d+\s*[:._=-]?|[:._=-])|(?:TL|TR|TRANS|TRANSLATE|TRANSLATION|TARGET|HINDI|HINGLISH)\s*(?:_?\d+\s*[:._=-]?|[:._=-])))\s*(.+)$/i;

  const pendingLMap = new Map<string, string>();
  const pendingLOrdered: Array<{ key: string; text: string }> = [];

  lines.forEach(line => {
    let trimmed = line.trim();
    if (!trimmed) return;
    
    // Skip metadata headers
    if (metadataRegex.test(trimmed)) return;
    if (trimmed.startsWith('---')) return;
    if (/^\(No dialogue\)$/i.test(trimmed) || /^No dialogue/i.test(trimmed)) return;
    if (isSfxText(trimmed)) return;

    // Check for L line prefix (e.g., L1 : ALRIGHT..., RAW: ALRIGHT..., ORIGINAL 1: ALRIGHT...)
    const lMatch = trimmed.match(lPrefixRegex);
    if (lMatch) {
      const rawLBody = lMatch[1].trim();
      if (/^\(?\s*No\s+dialogue\s*\)?$/i.test(rawLBody)) {
        return;
      }
      const numMatch = trimmed.match(/^(?:L|RAW|ORIGINAL|ORIG|SRC|SOURCE|ENG|EN|LITERAL|O)\s*[_]?(\d+)/i);
      const numKey = numMatch ? numMatch[1] : 'latest';
      if (!isSfxText(rawLBody)) {
        const lContent = normalizeText(rawLBody);
        if (lContent) {
          pendingLMap.set(numKey, lContent);
          pendingLMap.set('latest', lContent);
          pendingLOrdered.push({ key: numKey, text: lContent });
        }
      }
      return;
    }

    // Check for TL line prefix (e.g., TL1 : THEEK HAI..., TRANSLATION 1: THEEK HAI...)
    const tlMatch = trimmed.match(tlPrefixRegex);
    if (tlMatch) {
      const numMatch = trimmed.match(/^(?:TL|TR|TRANS|TRANSLATE|TRANSLATION|TARGET|HINDI|HINGLISH|T)\s*[_]?(\d+)/i);
      const numKey = numMatch ? numMatch[1] : 'latest';
      if (isSfxText(tlMatch[1])) {
        if (numKey && numKey !== 'latest') pendingLMap.delete(numKey);
        pendingLMap.delete('latest');
        return;
      }
      const tlContent = normalizeText(tlMatch[1].trim());
      if (!tlContent || isSfxText(tlContent)) {
        if (numKey && numKey !== 'latest') pendingLMap.delete(numKey);
        pendingLMap.delete('latest');
        return;
      }

      const associatedLText = (numKey !== 'latest' ? pendingLMap.get(numKey) : undefined) || pendingLMap.get('latest');
      if (numKey && numKey !== 'latest') {
        pendingLMap.delete(numKey);
      }
      pendingLMap.delete('latest');

      const index = (dialogues.length + 1).toString();
      dialogues.push({
        index,
        text: tlContent,
        ...(associatedLText ? { lText: associatedLText } : {})
      });
      return;
    }

    // Check for ASS / Subtitle format prefix: e.g. "L1. Dialogue: 10,0:00:09.49,0:00:11.51,Default,,0,0,0,,Text"
    if (/^(?:L\d+[.:]\s*)?Dialogue(?:\s*\d+)?\s*:/i.test(trimmed)) {
      const assText = extractAssDialogueText(trimmed);
      if (assText && !isSfxText(assText)) {
        const cleaned = cleanSfxText(assText);
        if (cleaned) {
          dialogues.push({ index: (dialogues.length + 1).toString(), text: cleaned });
        }
      }
      return;
    }

    // Try to extract the number from standard Dialogue 1: prefix
    let index = (dialogues.length + 1).toString();
    const match = trimmed.match(prefixRegex);
    if (match) {
      index = match[1] || match[2] || index;
      trimmed = trimmed.replace(prefixRegex, '').trim();
    }

    if (trimmed && !isSfxText(trimmed)) {
      // Check if trimmed itself has inline original and translation (e.g. "Original // Translated", "Original | Translated")
      let inlineLText: string | undefined = undefined;
      let finalText = trimmed;

      const inlineSplit = trimmed.match(/^(.+?)\s*(?:\/\/|\||->|=>)\s*(.+)$/);
      if (inlineSplit && inlineSplit[1].trim() && inlineSplit[2].trim()) {
        inlineLText = normalizeText(inlineSplit[1].trim());
        finalText = inlineSplit[2].trim();
      }

      const bracketTl = trimmed.match(/^(.+?)\s*[\(\[]\s*(?:TL|TR|Trans|Translation|Translate|Hindi|Hinglish|Target)\s*[:.\-]?\s*(.+?)[\)\]]$/i);
      if (bracketTl && bracketTl[1].trim() && bracketTl[2].trim()) {
        inlineLText = normalizeText(bracketTl[1].trim());
        finalText = bracketTl[2].trim();
      }

      const unusedLText = inlineLText || pendingLMap.get(index) || pendingLMap.get('latest');
      if (pendingLMap.has(index)) pendingLMap.delete(index);
      pendingLMap.delete('latest');

      const cleanedNormText = normalizeText(finalText);
      if (cleanedNormText && !isSfxText(cleanedNormText)) {
        dialogues.push({
          index: (dialogues.length + 1).toString(),
          text: cleanedNormText,
          ...(unusedLText ? { lText: unusedLText } : {})
        });
      }
    }
  });

  // If script only contained L lines without any TL lines, keep them as L-backed dialogues
  if (dialogues.length === 0 && pendingLOrdered.length > 0) {
    pendingLOrdered.forEach((entry, idx) => {
      if (entry.text && !isSfxText(entry.text)) {
        dialogues.push({
          index: (idx + 1).toString(),
          text: entry.text,
          lText: entry.text
        });
      }
    });
  }

  return filterAndRenumberScriptLines(dialogues);
};

// --- JSON Dialogue Script Parser & Auto-Placement ---

export interface ParsedJsonScriptResult {
  scriptLines: ScriptLine[];
  placedTextsMap: Record<number, PlacedDialogue[]>; // page_number (1-indexed) -> PlacedDialogue[]
  drawingsMap: Record<number, PenStroke[]>; // page_number (1-indexed) -> PenStroke[]
}

export const parseJsonDialogueScript = (
  json: any, 
  options?: ScriptParseOptions
): ParsedJsonScriptResult => {
  const scriptLines: ScriptLine[] = [];
  const placedTextsMap: Record<number, PlacedDialogue[]> = {};
  const drawingsMap: Record<number, PenStroke[]> = {};
  let lineCounter = 1;

  if (!json || typeof json !== 'object') {
    return { scriptLines, placedTextsMap, drawingsMap };
  }

  let pagesArray: any[] = [];

  if (Array.isArray(json)) {
    if (json.length > 0 && (json[0].tr || json[0].src || json[0].box || json[0].text)) {
      pagesArray = [{ page: 1, dialogues: json }];
    } else {
      pagesArray = json;
    }
  } else if (json.document && Array.isArray(json.document.chapters)) {
    json.document.chapters.forEach((ch: any) => {
      if (ch && Array.isArray(ch.pages)) {
        pagesArray.push(...ch.pages);
      }
    });
  } else if (Array.isArray(json.chapters)) {
    json.chapters.forEach((ch: any) => {
      if (ch && Array.isArray(ch.pages)) {
        pagesArray.push(...ch.pages);
      }
    });
  } else if (Array.isArray(json.pages)) {
    pagesArray = json.pages;
  } else if (Array.isArray(json.texts)) {
    pagesArray = [{ page_number: 1, texts: json.texts }];
  } else if (Array.isArray(json.dialogues)) {
    pagesArray = [{ page_number: 1, dialogues: json.dialogues }];
  }

  pagesArray.forEach((pageObj, pageIndex) => {
    if (!pageObj || typeof pageObj !== 'object') return;

    let pageNum = pageIndex + 1;
    if (pageObj.page !== undefined && pageObj.page !== null) {
      const parsed = typeof pageObj.page === 'number' 
        ? pageObj.page 
        : parseInt(String(pageObj.page).replace(/\D+/g, ''), 10);
      if (!isNaN(parsed) && parsed > 0) {
        pageNum = parsed;
      }
    } else if (pageObj.page_number !== undefined && pageObj.page_number !== null) {
      const parsed = typeof pageObj.page_number === 'number' 
        ? pageObj.page_number 
        : parseInt(String(pageObj.page_number).replace(/\D+/g, ''), 10);
      if (!isNaN(parsed) && parsed > 0) {
        pageNum = parsed;
      }
    } else if (pageObj.pageNumber !== undefined && pageObj.pageNumber !== null) {
      const parsed = typeof pageObj.pageNumber === 'number'
        ? pageObj.pageNumber
        : parseInt(String(pageObj.pageNumber).replace(/\D+/g, ''), 10);
      if (!isNaN(parsed) && parsed > 0) {
        pageNum = parsed;
      }
    }

    let pageW = 800;
    let pageH = 2200;
    if (Array.isArray(pageObj.size) && pageObj.size.length >= 2) {
      pageW = Number(pageObj.size[0]) || 800;
      pageH = Number(pageObj.size[1]) || 2200;
    } else {
      pageW = Number(pageObj.page_width || pageObj.pageWidth || pageObj.width || 800);
      pageH = Number(pageObj.page_height || pageObj.pageHeight || pageObj.height || 2200);
    }

    const textsList = pageObj.dialogues || pageObj.texts || pageObj.lines || [];

    if (!Array.isArray(textsList)) return;

    const placedForThisPage: PlacedDialogue[] = [];

    textsList.forEach((t: any) => {
      if (!t || typeof t !== 'object') return;

      // Prioritize translated text for 'rawText'
      const rawText = (t.tr !== undefined && t.tr !== null && String(t.tr).trim() !== '')
        ? String(t.tr).trim()
        : ((t.translation !== undefined && t.translation !== null && String(t.translation).trim() !== '')
            ? String(t.translation).trim()
            : ((t.translated !== undefined && t.translated !== null && String(t.translated).trim() !== '')
                ? String(t.translated).trim()
                : ((t.target !== undefined && t.target !== null && String(t.target).trim() !== '')
                    ? String(t.target).trim()
                    : ((t.target_text !== undefined && t.target_text !== null && String(t.target_text).trim() !== '')
                        ? String(t.target_text).trim()
                        : ((t.hi !== undefined && t.hi !== null && String(t.hi).trim() !== '')
                            ? String(t.hi).trim()
                            : ((t.src !== undefined && t.src !== null && String(t.src).trim() !== '')
                                ? String(t.src).trim()
                                : ((t.source_text !== undefined && t.source_text !== null && String(t.source_text).trim() !== '')
                                    ? String(t.source_text).trim()
                                    : (t.text !== undefined && t.text !== null ? String(t.text).trim() : ''))))))));

      if (!rawText) return;
      if (isSfxText(rawText)) return;

      let cleanedText = normalizeText(rawText);
      if (!cleanedText || isSfxText(cleanedText)) return;

      // Extract original / literal L text if present
      const candidateL = (t.src !== undefined && t.src !== null && String(t.src).trim() !== '' && String(t.src).trim() !== rawText)
        ? String(t.src).trim()
        : ((t.source !== undefined && t.source !== null && String(t.source).trim() !== '' && String(t.source).trim() !== rawText)
            ? String(t.source).trim()
            : ((t.source_text !== undefined && t.source_text !== null && String(t.source_text).trim() !== '' && String(t.source_text).trim() !== rawText)
                ? String(t.source_text).trim()
                : ((t.L !== undefined && t.L !== null && String(t.L).trim() !== '')
                    ? String(t.L).trim()
                    : ((t.lText !== undefined && t.lText !== null && String(t.lText).trim() !== '')
                        ? String(t.lText).trim()
                        : ((t.original !== undefined && t.original !== null && String(t.original).trim() !== '')
                            ? String(t.original).trim()
                            : ((t.original_text !== undefined && t.original_text !== null && String(t.original_text).trim() !== '')
                                ? String(t.original_text).trim()
                                : ((t.raw !== undefined && t.raw !== null && String(t.raw).trim() !== '')
                                    ? String(t.raw).trim()
                                    : ((t.raw_text !== undefined && t.raw_text !== null && String(t.raw_text).trim() !== '')
                                        ? String(t.raw_text).trim()
                                        : ((t.ocr !== undefined && t.ocr !== null && String(t.ocr).trim() !== '')
                                            ? String(t.ocr).trim()
                                            : ((t.en !== undefined && t.en !== null && String(t.en).trim() !== '' && String(t.en).trim() !== rawText)
                                                ? String(t.en).trim()
                                                : ((t.text !== undefined && t.text !== null && String(t.text).trim() !== '' && String(t.text).trim() !== rawText)
                                                    ? String(t.text).trim()
                                                    : '')))))))))));

      let cleanedLText = candidateL ? normalizeText(candidateL) : undefined;

      // Also check if cleanedText has inline separation (e.g. "Original // Translated" or "Original | Translated")
      if (!cleanedLText) {
        const inlineSplit = cleanedText.match(/^(.+?)\s*(?:\/\/|\||->|=>)\s*(.+)$/);
        if (inlineSplit && inlineSplit[1].trim() && inlineSplit[2].trim()) {
          cleanedLText = normalizeText(inlineSplit[1].trim());
          cleanedText = normalizeText(inlineSplit[2].trim());
        }
      }

      if (isSfxText(cleanedText)) return;

      scriptLines.push({
        index: (lineCounter++).toString(),
        text: cleanedText,
        ...(cleanedLText ? { lText: cleanedLText } : {})
      });

      // Center point "c" [cx, cy]
      let cx: number | undefined;
      let cy: number | undefined;

      if (Array.isArray(t.c) && t.c.length >= 2) {
        cx = Number(t.c[0]);
        cy = Number(t.c[1]);
      } else if (t.c && typeof t.c === 'object') {
        cx = Number(t.c.cx ?? t.c.x);
        cy = Number(t.c.cy ?? t.c.y);
      }

      // Bounding box [x, y, w, h] (Tight original text rectangle)
      let boxX: number | undefined;
      let boxY: number | undefined;
      let boxW: number | undefined;
      let boxH: number | undefined;

      if (Array.isArray(t.box) && t.box.length >= 4) {
        boxX = Number(t.box[0]);
        boxY = Number(t.box[1]);
        boxW = Number(t.box[2]);
        boxH = Number(t.box[3]);
      } else if (t.box && typeof t.box === 'object' && typeof t.box.x === 'number') {
        boxX = Number(t.box.x);
        boxY = Number(t.box.y);
        boxW = Number(t.box.width ?? t.box.w);
        boxH = Number(t.box.height ?? t.box.h);
      } else if (Array.isArray(t.bbox) && t.bbox.length >= 4) {
        boxX = Number(t.bbox[0]);
        boxY = Number(t.bbox[1]);
        boxW = Number(t.bbox[2]);
        boxH = Number(t.bbox[3]);
      } else if (t.bbox && typeof t.bbox === 'object' && typeof t.bbox.x === 'number') {
        boxX = Number(t.bbox.x);
        boxY = Number(t.bbox.y);
        boxW = Number(t.bbox.width ?? t.bbox.w);
        boxH = Number(t.bbox.height ?? t.bbox.h);
      } else if (t.normalized_bbox && typeof t.normalized_bbox.x === 'number') {
        boxX = Number(t.normalized_bbox.x) * pageW;
        boxY = Number(t.normalized_bbox.y) * pageH;
        boxW = Number(t.normalized_bbox.width) * pageW;
        boxH = Number(t.normalized_bbox.height) * pageH;
      } else if (t.container?.bbox && typeof t.container.bbox.x === 'number') {
        boxX = Number(t.container.bbox.x);
        boxY = Number(t.container.bbox.y);
        boxW = Number(t.container.bbox.width);
        boxH = Number(t.container.bbox.height);
      } else if (Array.isArray(t.polygon) && t.polygon.length > 0) {
        const xs = t.polygon.map((p: any) => p.x).filter((x: any) => typeof x === 'number');
        const ys = t.polygon.map((p: any) => p.y).filter((y: any) => typeof y === 'number');
        if (xs.length > 0 && ys.length > 0) {
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          boxX = minX;
          boxY = minY;
          boxW = maxX - minX;
          boxH = maxY - minY;
        }
      }

      // Calculate center from box if c is not provided
      if (cx === undefined && boxX !== undefined && boxW !== undefined) {
        cx = boxX + boxW / 2;
      }
      if (cy === undefined && boxY !== undefined && boxH !== undefined) {
        cy = boxY + boxH / 2;
      }

      // Bounding mask [x, y, w, h] (Recommended erase area)
      let maskX: number | undefined;
      let maskY: number | undefined;
      let maskW: number | undefined;
      let maskH: number | undefined;

      if (Array.isArray(t.mask) && t.mask.length >= 4) {
        maskX = Number(t.mask[0]);
        maskY = Number(t.mask[1]);
        maskW = Number(t.mask[2]);
        maskH = Number(t.mask[3]);
      } else if (t.mask && typeof t.mask === 'object' && typeof t.mask.x === 'number') {
        maskX = Number(t.mask.x);
        maskY = Number(t.mask.y);
        maskW = Number(t.mask.width ?? t.mask.w);
        maskH = Number(t.mask.height ?? t.mask.h);
      } else if (boxX !== undefined && boxY !== undefined && boxW !== undefined && boxH !== undefined) {
        // Fallback mask: expand tight box by 8px on all sides while keeping center
        maskW = boxW + 16;
        maskH = boxH + 16;
        maskX = (cx !== undefined) ? cx - maskW / 2 : boxX - 8;
        maskY = (cy !== undefined) ? cy - maskH / 2 : boxY - 8;
      }

      let xPercent = 50;
      let yPercent = 50;
      let widthPercent = 30;
      let heightPercent: number | undefined = undefined;

      if (cx !== undefined && pageW > 0) {
        xPercent = Number(((cx / pageW) * 100).toFixed(3));
      }
      if (cy !== undefined && pageH > 0) {
        yPercent = Number(((cy / pageH) * 100).toFixed(3));
      }

      if (boxW !== undefined && pageW > 0) {
        widthPercent = Number(((boxW / pageW) * 100).toFixed(3));
      } else if (maskW !== undefined && pageW > 0) {
        widthPercent = Number(((maskW / pageW) * 100).toFixed(3));
      }

      if (boxH !== undefined && pageH > 0) {
        heightPercent = Number(((boxH / pageH) * 100).toFixed(3));
      } else if (maskH !== undefined && pageH > 0) {
        heightPercent = Number(((maskH / pageH) * 100).toFixed(3));
      }

      // Font size (fs) specified as pixel value relative to page width
      let customFontSize = 2.2;
      if (t.fs && !isNaN(Number(t.fs)) && pageW > 0) {
        customFontSize = Number(((Number(t.fs) / pageW) * 100).toFixed(3));
      }



      const dialogueType = String(t.type || '').toLowerCase();
      const isItalic = dialogueType === 'thought' || dialogueType === 'whisper';
      const isBold = dialogueType === 'shout';

      const dialogueItem: PlacedDialogue = {
        id: t.id || `p${pageNum}_t${lineCounter}_${Math.random().toString(36).substring(2, 7)}`,
        text: cleanedText,
        ...(cleanedLText ? { lText: cleanedLText } : {}),
        x: Number(xPercent.toFixed(3)),
        y: Number(yPercent.toFixed(3)),
        fontSize: customFontSize,
        scale: 1.0,
        width: Number(widthPercent.toFixed(3)),
        height: heightPercent !== undefined ? Number(heightPercent.toFixed(3)) : undefined,
        rotation: 0,
        shape: 'rectangle',
        textAlign: 'center',
        strokeWidth: 0, // No stroke outline on textbox
        backgroundColor: 'transparent', // Transparent textbox as white mask is drawn on drawing layer underneath
        textColor: '#000000', // Black text color
        paddingX: 4,
        paddingY: 4,
        fontStyle: isItalic ? 'italic' : 'normal',
        fontWeight: isBold ? 'bold' : 'normal',
        fontFamily: options?.defaultFontFamily || 'CCWildWords',
        lineHeight: 1
      };

      placedForThisPage.push(dialogueItem);
    });

    if (placedForThisPage.length > 0) {
      if (!placedTextsMap[pageNum]) {
        placedTextsMap[pageNum] = [];
      }
      placedTextsMap[pageNum].push(...placedForThisPage);
    }
  });

  return { scriptLines: filterAndRenumberScriptLines(scriptLines), placedTextsMap, drawingsMap };
};

export interface ScriptParseOptions {
  defaultFontFamily?: string;
  defaultFontSize?: number;
  defaultTextColor?: string;
  defaultBgColor?: BackgroundColor | 'transparent' | 'auto';
  defaultFontWeight?: 'normal' | 'bold';
  defaultFontStyle?: 'normal' | 'italic';
  defaultTextAlign?: TextAlign;
  defaultShape?: TextShape;
  defaultStrokeWidth?: number;
  defaultPaddingX?: number;
  defaultPaddingY?: number;
  defaultLineHeight?: number;
}

export const parsePositionalTextScript = (
  text: string,
  options?: ScriptParseOptions
): ParsedJsonScriptResult => {
  const scriptLines: ScriptLine[] = [];
  const placedTextsMap: Record<number, PlacedDialogue[]> = {};
  const drawingsMap: Record<number, PenStroke[]> = {};

  if (!text) return { scriptLines, placedTextsMap, drawingsMap };

  const cleanText = convertHomoglyphs(text);
  const lines = cleanText.split(/\r?\n/);

  let currentPage = 1;
  let currentPageW = 800;
  let currentPageH = 2200;
  let globalPageW = 800;
  let globalPageH = 2200;
  let hasSetGlobalSize = false;
  let lineCounter = 1;

  const pageHeaderRegex = /^(?:\[?\s*Page\s*[:\-\s]\s*(\d+)\s*\]?)/i;
  const pageSizeRegex = /(?:Page\s*Size|Dimensions|Size)?\s*[:\=]?\s*\[?\s*(\d{3,5})\s*[\x20\t]*[×xX*\,]\s*[\x20\t]*(\d{3,5})\s*\]?/i;
  const dialoguePosRegex = /^(?:Dialogue\s*\d+\s*)?(?:Pos|Position|Loc|Center)?\s*[\[\(]\s*(\d+(?:\.\d+)?)\s*[\,;\s]\s*(\d+(?:\.\d+)?)\s*[\]\)]\s*[:\=\-]\s*(.+)$/i;

  lines.forEach(rawLine => {
    const line = rawLine.trim();
    if (!line) return;

    if (/^\[?\s*CHAPTER\b/i.test(line)) {
      return;
    }

    if (/^no\s*dialogue/i.test(line)) {
      return;
    }

    const pageMatch = line.match(pageHeaderRegex);
    if (pageMatch) {
      const pNum = parseInt(pageMatch[1], 10);
      if (!isNaN(pNum) && pNum > 0) {
        currentPage = pNum;
        currentPageW = hasSetGlobalSize ? globalPageW : 800;
        currentPageH = hasSetGlobalSize ? globalPageH : 2200;
      }
    }

    const sizeMatch = line.match(pageSizeRegex);
    if (sizeMatch && !line.includes('Pos [') && !line.includes('Pos(')) {
      const w = parseInt(sizeMatch[1], 10);
      const h = parseInt(sizeMatch[2], 10);
      if (!isNaN(w) && w > 0 && !isNaN(h) && h > 0) {
        currentPageW = w;
        currentPageH = h;
        if (!hasSetGlobalSize) {
          globalPageW = w;
          globalPageH = h;
          hasSetGlobalSize = true;
        }
      }
      if (!line.includes(':') || line.toLowerCase().startsWith('page') || line.toLowerCase().startsWith('size')) {
        return;
      }
    }

    const dialogueMatch = line.match(dialoguePosRegex);
    if (dialogueMatch) {
      const cx = parseFloat(dialogueMatch[1]);
      const cy = parseFloat(dialogueMatch[2]);
      const dialogueText = dialogueMatch[3].trim();

      if (dialogueText && !isSfxText(dialogueText)) {
        if (cx > currentPageW) {
          currentPageW = Math.ceil(cx * 1.3);
        }
        if (cy > currentPageH) {
          currentPageH = Math.ceil(cy * 1.2);
        }

        const xPercent = (cx / currentPageW) * 100;
        const yPercent = (cy / currentPageH) * 100;

        const textLen = dialogueText.length;
        const estWidthPx = Math.max(100, Math.min(currentPageW * 0.45, textLen * 13));
        const estHeightPx = Math.max(40, Math.ceil(textLen / 20) * 32);

        const maskW = estWidthPx + 20;
        const maskH = estHeightPx + 20;
        const maskX = cx - maskW / 2;
        const maskY = cy - maskH / 2;

        // Extract potential original/literal text from inline formatting
        let extractedLText: string | undefined = undefined;
        let finalDialogueText = dialogueText;

        const inlineSplit = dialogueText.match(/^(.+?)\s*(?:\/\/|\||->|=>)\s*(.+)$/);
        if (inlineSplit && inlineSplit[1].trim() && inlineSplit[2].trim()) {
          extractedLText = normalizeText(inlineSplit[1].trim());
          finalDialogueText = inlineSplit[2].trim();
        }

        const bracketTl = dialogueText.match(/^(.+?)\s*[\(\[]\s*(?:TL|TR|Trans|Translation|Translate|Hindi|Hinglish|Target)\s*[:.\-]?\s*(.+?)[\)\]]$/i);
        if (bracketTl && bracketTl[1].trim() && bracketTl[2].trim()) {
          extractedLText = normalizeText(bracketTl[1].trim());
          finalDialogueText = bracketTl[2].trim();
        }

        const cleanedDialogueText = cleanSfxText(finalDialogueText);
        if (!cleanedDialogueText || isSfxText(cleanedDialogueText)) {
          return;
        }

        const targetFontSize = options?.defaultFontSize ?? 2.2;
        const targetFontFamily = options?.defaultFontFamily || 'CCWildWords';
        const targetFontStyle = (options?.defaultFontStyle as 'normal' | 'italic') || 'normal';
        const targetFontWeight = (options?.defaultFontWeight as 'normal' | 'bold') || 'normal';
        const targetLineHeight = options?.defaultLineHeight ?? 1;

        const smartWrap = calculateSmartDialogueWrap(cleanedDialogueText, {
          fontSize: targetFontSize,
          fontFamily: targetFontFamily,
          fontStyle: targetFontStyle,
          fontWeight: targetFontWeight,
          lineHeight: targetLineHeight
        });

        const dialogueItem: PlacedDialogue = {
          id: `p${currentPage}_d${lineCounter}_${Math.random().toString(36).substring(2, 7)}`,
          text: cleanedDialogueText,
          lText: extractedLText,
          x: Number(xPercent.toFixed(3)),
          y: Number(yPercent.toFixed(3)),
          fontSize: targetFontSize,
          scale: 1.0,
          width: smartWrap.width,
          rotation: 0,
          shape: options?.defaultShape || 'rectangle',
          textAlign: options?.defaultTextAlign || 'center',
          strokeWidth: options?.defaultStrokeWidth ?? 0,
          backgroundColor: options?.defaultBgColor || 'transparent',
          textColor: options?.defaultTextColor || '#000000',
          paddingX: options?.defaultPaddingX ?? 4,
          paddingY: options?.defaultPaddingY ?? 4,
          fontStyle: targetFontStyle,
          fontWeight: targetFontWeight,
          fontFamily: targetFontFamily,
          lineHeight: targetLineHeight,
          lineWrap: smartWrap.lineWrap
        };

        if (!placedTextsMap[currentPage]) {
          placedTextsMap[currentPage] = [];
        }
        placedTextsMap[currentPage].push(dialogueItem);

        scriptLines.push({
          index: lineCounter.toString(),
          text: normalizeText(cleanedDialogueText),
          ...(extractedLText ? { lText: extractedLText } : {})
        });

        lineCounter++;
      }
    }
  });

  return { scriptLines: filterAndRenumberScriptLines(scriptLines), placedTextsMap, drawingsMap };
};

export const parseScriptContent = (
  text: string, 
  options?: ScriptParseOptions
): ParsedJsonScriptResult => {
  if (!text) return { scriptLines: [], placedTextsMap: {}, drawingsMap: {} };
  
  const cleanText = convertHomoglyphs(text).trim();
  
  if ((cleanText.startsWith('{') || cleanText.startsWith('[')) &&
      (cleanText.includes('"document"') || cleanText.includes('"pages"') || cleanText.includes('"texts"') || cleanText.includes('"chapters"') || cleanText.includes('"translation"') || cleanText.includes('"dialogues"') || cleanText.includes('"tr"') || cleanText.includes('"box"'))) {
    try {
      const parsedJson = JSON.parse(cleanText);
      const jsonResult = parseJsonDialogueScript(parsedJson, options);
      if (jsonResult.scriptLines.length > 0 || Object.keys(jsonResult.placedTextsMap).length > 0) {
        return {
          ...jsonResult,
          scriptLines: applyWordReplaceRulesToScriptLines(filterAndRenumberScriptLines(jsonResult.scriptLines)).lines
        };
      }
    } catch (e) {
      console.warn("Script text appeared to be JSON but failed to parse:", e);
    }
  }

  // Check for ASS subtitle script (.ass)
  if (/^\[Script Info\]|\[Events\]|^\s*(?:L\d+[.:]\s*)?Dialogue(?:\s*\d+)?\s*:/im.test(cleanText)) {
    const assLines = parseAssScript(cleanText);
    if (assLines.length > 0) {
      return { scriptLines: applyWordReplaceRulesToScriptLines(filterAndRenumberScriptLines(assLines)).lines, placedTextsMap: {}, drawingsMap: {} };
    }
  }

  // Check for SRT subtitle format (.srt)
  if (/\d{2}:\d{2}:\d{2}[\,\.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[\,\.]\d{3}/.test(cleanText)) {
    const srtLines = parseSrtSubtitles(cleanText);
    if (srtLines.length > 0) {
      return { scriptLines: applyWordReplaceRulesToScriptLines(filterAndRenumberScriptLines(srtLines)).lines, placedTextsMap: {}, drawingsMap: {} };
    }
  }

  // Check for positional non-JSON text script
  if (/Pos\s*[\[\(]|\[\s*\d+\s*[\,;]\s*\d+\s*\]|\bPage\s*[:\d]/i.test(cleanText)) {
    const posResult = parsePositionalTextScript(cleanText, options);
    if (Object.keys(posResult.placedTextsMap).length > 0 || posResult.scriptLines.length > 0) {
      return {
        ...posResult,
        scriptLines: applyWordReplaceRulesToScriptLines(filterAndRenumberScriptLines(posResult.scriptLines)).lines
      };
    }
  }

  // Fallback to plain text script parsing
  const scriptLines = parseScript(text);
  return { scriptLines: applyWordReplaceRulesToScriptLines(filterAndRenumberScriptLines(scriptLines)).lines, placedTextsMap: {}, drawingsMap: {} };
};

export const mapPlacedTextsToPages = (
  placedTextsMap: Record<number, PlacedDialogue[]>,
  pageFilenames: string[]
): Record<string, PlacedDialogue[]> => {
  const result: Record<string, PlacedDialogue[]> = {};
  if (!pageFilenames || pageFilenames.length === 0) return result;

  const sortedPageNames = sortPageNames([...pageFilenames]);

  Object.entries(placedTextsMap).forEach(([pageNumStr, dialogues]) => {
    const pageNum = Number(pageNumStr);
    if (isNaN(pageNum) || dialogues.length === 0) return;

    let targetFilename: string | undefined;

    // Direct 1-based index mapping
    if (pageNum >= 1 && pageNum <= sortedPageNames.length) {
      targetFilename = sortedPageNames[pageNum - 1];
    } else {
      // Fallback pattern matching
      const numStr = pageNum < 10 ? `0${pageNum}` : `${pageNum}`;
      targetFilename = sortedPageNames.find(f => {
        const lower = f.toLowerCase();
        return lower.includes(`p${numStr}`) || lower.includes(`_${numStr}`) || lower.includes(`page${pageNum}`);
      });
    }

    if (targetFilename) {
      result[targetFilename] = dialogues;
    }
  });

  return result;
};

export const mapDrawingsToPages = (
  drawingsMap: Record<number, PenStroke[]>,
  pageFilenames: string[]
): Record<string, PenStroke[]> => {
  const result: Record<string, PenStroke[]> = {};
  if (!pageFilenames || pageFilenames.length === 0) return result;

  const sortedPageNames = sortPageNames([...pageFilenames]);

  Object.entries(drawingsMap).forEach(([pageNumStr, strokes]) => {
    const pageNum = Number(pageNumStr);
    if (isNaN(pageNum) || strokes.length === 0) return;

    let targetFilename: string | undefined;

    if (pageNum >= 1 && pageNum <= sortedPageNames.length) {
      targetFilename = sortedPageNames[pageNum - 1];
    } else {
      const numStr = pageNum < 10 ? `0${pageNum}` : `${pageNum}`;
      targetFilename = sortedPageNames.find(f => {
        const lower = f.toLowerCase();
        return lower.includes(`p${numStr}`) || lower.includes(`_${numStr}`) || lower.includes(`page${pageNum}`);
      });
    }

    if (targetFilename) {
      result[targetFilename] = strokes;
    }
  });

  return result;
};

/**
 * Scramble dialogue text for privacy/mask mode:
 * Shuffles/randomizes the letters of words in the translated dialogue
 * while preserving spacing, line breaks, and boundary punctuation.
 * Deterministic (seeded) so that text does not flicker or shift across re-renders.
 */
const deterministicShuffle = (chars: string[], seed: number): string => {
  const result = [...chars];
  let s = seed + 31;
  for (let i = result.length - 1; i > 0; i--) {
    s = (s * 9301 + 49297) % 233280;
    const j = Math.floor((s / 233280) * (i + 1));
    const temp = result[i];
    result[i] = result[j];
    result[j] = temp;
  }
  return result.join('');
};

export const scrambleWord = (word: string, seed: number = 0): string => {
  if (!word || word.length <= 1) return word;

  // Separate leading punctuation, core word, and trailing punctuation
  const match = word.match(/^([^\p{L}\p{N}]*)([\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*)([^\p{L}\p{N}]*)$/u);
  if (!match) {
    const chars = Array.from(word);
    if (chars.length <= 1) return word;
    return deterministicShuffle(chars, seed);
  }

  const leading = match[1];
  const core = match[2];
  const trailing = match[3];

  const chars = Array.from(core);
  if (chars.length <= 1) {
    return word;
  }

  const isFirstUpper = chars[0] === chars[0].toUpperCase() && chars[0] !== chars[0].toLowerCase();
  const isSecondLower = chars.length > 1 && chars[1] === chars[1].toLowerCase() && chars[1] !== chars[1].toUpperCase();

  let scrambled: string[];
  if (chars.length === 2) {
    scrambled = [chars[1], chars[0]];
  } else if (chars.length === 3) {
    scrambled = [chars[1], chars[0], chars[2]];
  } else if (chars.length === 4) {
    // Specifically matches "Text" -> "etxt"
    scrambled = [chars[1], chars[0], chars[2], chars[3]];
    if ((seed % 2) === 1) {
      scrambled = [chars[1], chars[2], chars[0], chars[3]];
    }
  } else {
    // For longer words, deterministic shuffle
    scrambled = Array.from(deterministicShuffle(chars, seed));
  }

  // Ensure it doesn't match original if chars are not all identical
  if (scrambled.join('') === core && chars.some(c => c !== chars[0])) {
    const temp = scrambled[0];
    scrambled[0] = scrambled[1];
    scrambled[1] = temp;
  }

  // Match "Text -> etxt" style: if leading uppercase letter moved, lowercase it
  if (isFirstUpper && isSecondLower && scrambled[0] !== chars[0]) {
    scrambled = scrambled.map((c) => (c === chars[0] ? c.toLowerCase() : c));
  }

  return `${leading}${scrambled.join('')}${trailing}`;
};

export const scrambleDialogueText = (text: string): string => {
  if (!text) return text;

  // Split while preserving all whitespace, newlines, and tabs
  const tokens = text.split(/(\s+)/);

  // Find all word tokens (non-whitespace)
  const wordIndices: number[] = [];
  tokens.forEach((t, i) => {
    if (t.trim().length > 0 && /[\p{L}\p{N}]/u.test(t)) {
      wordIndices.push(i);
    }
  });

  const totalWords = wordIndices.length;
  if (totalWords === 0) return text;

  // Rule: "start ke 1 ya 2 word sahi dikhe aur last ke bich ke words random ho is tarah"
  // If 1 word total: scramble that word (e.g. "Text" -> "etxt")
  // If 2 words total: first word intact, second word scrambled
  // If 3 or more words total: first 2 words intact, all remaining words (middle and last) scrambled
  let intactCount = 2;
  if (totalWords === 1) {
    intactCount = 0;
  } else if (totalWords === 2) {
    intactCount = 1;
  } else {
    intactCount = 2;
  }

  const resultTokens = [...tokens];
  let wordCounter = 0;

  for (let i = 0; i < resultTokens.length; i++) {
    const token = resultTokens[i];
    if (token.trim().length > 0 && /[\p{L}\p{N}]/u.test(token)) {
      if (wordCounter >= intactCount) {
        // Scramble this word
        resultTokens[i] = scrambleWord(token, wordCounter + 17);
      }
      wordCounter++;
    }
  }

  return resultTokens.join('');
};

/**
 * Gets the masked text for placed dialogues on the canvas:
 * When mask mode is on, shows scrambled text (start 1-2 words intact, rest randomized).
 */
export const getMaskedText = (
  text: string, 
  _lText?: string, 
  _scriptLines?: ScriptLine[]
): string => {
  if (!text) return text;
  return scrambleDialogueText(text);
};

/**
 * Gets the without-translate (literal/original) dialogue for script list / current pill:
 * 1. If lText is available, returns lText.
 * 2. If a fallbackList (e.g. from an OCR or original script) is provided, uses that line.
 * 3. If line.text has inline original/translation formatting (//, |, ->, [TL:]), extracts original part.
 * 4. Otherwise falls back to line.text.
 */
export const getWithoutTranslateText = (
  line?: { text?: string; lText?: string } | null,
  fallbackList?: Array<{ text?: string; lText?: string } | string> | null,
  index?: number
): string => {
  if (!line) return '';

  // 1. Prioritize explicit lText
  if (line.lText && line.lText.trim()) {
    return line.lText.trim();
  }

  // 2. Check fallback list (e.g., from an alternate original/OCR/raw script for the chapter)
  if (fallbackList && index !== undefined && index >= 0 && index < fallbackList.length) {
    const fallbackItem = fallbackList[index];
    if (typeof fallbackItem === 'string' && fallbackItem.trim()) {
      return fallbackItem.trim();
    } else if (fallbackItem && typeof fallbackItem === 'object') {
      if (fallbackItem.lText && fallbackItem.lText.trim()) {
        return fallbackItem.lText.trim();
      }
      if (fallbackItem.text && fallbackItem.text.trim()) {
        return fallbackItem.text.trim();
      }
    }
  }

  const rawText = line.text || '';
  if (!rawText.trim()) return '';

  // 3. Extract original / untranslated text from inline formats
  // Pattern: "Original (TL: Translated)" or "Original [TL: Translated]"
  const bracketTlMatch = rawText.match(/^(.+?)\s*[\(\[]\s*(?:TL|TR|Trans|Translation|Translate|Hindi|Hinglish|Target)\s*[:.\-]?\s*(.+?)[\)\]]$/i);
  if (bracketTlMatch && bracketTlMatch[1].trim()) {
    return bracketTlMatch[1].trim();
  }

  // Pattern: "L: ... | TL: ..." or "Original: ... | Translation: ..."
  const lTlMatch = rawText.match(/(?:^|\s)(?:L|Original|Orig|Raw|Src|Source|Eng)\s*[:.\-]\s*(.+?)\s*(?:\||\/\/|\/|->|=>|\bTL:|\bTR:|\bTrans:|\bTranslation:)\s*(?:TL|TR|Trans|Translation|Translate|Hindi|Target)?\s*[:.\-]?\s*(.+)$/i);
  if (lTlMatch && lTlMatch[1].trim()) {
    return lTlMatch[1].trim();
  }

  // Pattern: "Original text // Translated text"
  if (rawText.includes(' // ')) {
    const parts = rawText.split(' // ');
    if (parts[0] && parts[0].trim()) return parts[0].trim();
  }

  // Pattern: "Original text || Translated text"
  if (rawText.includes(' || ')) {
    const parts = rawText.split(' || ');
    if (parts[0] && parts[0].trim()) return parts[0].trim();
  }

  // Pattern: "Original text | Translated text" (with at least 2 chars on each side)
  if (rawText.includes(' | ')) {
    const parts = rawText.split(' | ');
    if (parts.length === 2 && parts[0].trim().length > 1 && parts[1].trim().length > 1) {
      return parts[0].trim();
    }
  }

  // Pattern: "Original text -> Translated text"
  if (rawText.includes(' -> ')) {
    const parts = rawText.split(' -> ');
    if (parts[0] && parts[0].trim()) return parts[0].trim();
  }

  // Pattern: "Original text => Translated text"
  if (rawText.includes(' => ')) {
    const parts = rawText.split(' => ');
    if (parts[0] && parts[0].trim()) return parts[0].trim();
  }

  // Pattern: "Original text \t Translated text"
  if (rawText.includes('\t')) {
    const parts = rawText.split('\t').map(s => s.trim()).filter(Boolean);
    if (parts.length >= 2) return parts[0];
  }

  return rawText;
};

export interface SmartWrapOptions {
  fontSize: number; // Percentage of page width (e.g., 2.2)
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  lineHeight?: number;
  targetLines?: number | 'auto';
  bubbleWidthPct?: number;
  bubbleHeightPct?: number;
}

export interface SmartWrapResult {
  width: number; // Optimal container width (% of page width)
  lineWrap: number; // Calculated line count
}

let sharedMeasureCanvas: HTMLCanvasElement | null = null;
let sharedMeasureSpan: HTMLSpanElement | null = null;
const wordWidthCache = new Map<string, number>();

export const clearWordWidthCache = () => {
  wordWidthCache.clear();
};

/**
 * Professional Manga/Webtoon Dialogue Auto-Wrap Engine.
 * Measures exact word widths using both DOM CSS layout and Canvas 2D on a 1000px reference scale,
 * determines natural comic-bubble line counts (1, 2, 3, 4+ lines) without artificial width squeezing,
 * balances line lengths, avoids orphan last lines, and adds a verified DOM safety margin
 * so dialogues never spill into extra unintended lines.
 */
export const calculateSmartDialogueWrap = (
  text: string,
  options: SmartWrapOptions
): SmartWrapResult => {
  const cleanText = (text || '').replace(/\r\n/g, '\n').trim();
  const fSize = Math.max(0.8, options.fontSize || 2.2);

  if (!cleanText) {
    return { width: 15, lineWrap: 1 };
  }

  // Reference 1000px page width -> 10px = 1% page width
  const REF_PAGE_WIDTH = 1000;
  const fontSizePx = (fSize / 100) * REF_PAGE_WIDTH;
  const fontStyle = options.fontStyle === 'italic' ? 'italic' : 'normal';
  const fontWeight = options.fontWeight === 'bold' ? 'bold' : 'normal';
  const fontFamily = options.fontFamily
    ? `"${options.fontFamily}", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`
    : '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

  let ctx: CanvasRenderingContext2D | null = null;
  let domSpan: HTMLSpanElement | null = null;

  if (typeof document !== 'undefined') {
    if (!sharedMeasureCanvas) {
      sharedMeasureCanvas = document.createElement('canvas');
    }
    ctx = sharedMeasureCanvas.getContext('2d');
    if (ctx) {
      ctx.font = `${fontStyle} ${fontWeight} ${Math.max(1, fontSizePx)}px ${fontFamily}`;
    }

    if (document.body) {
      if (!sharedMeasureSpan || !document.body.contains(sharedMeasureSpan)) {
        sharedMeasureSpan = document.createElement('span');
        sharedMeasureSpan.id = '__manga_smart_wrap_measurer';
        sharedMeasureSpan.style.position = 'fixed';
        sharedMeasureSpan.style.top = '-9999px';
        sharedMeasureSpan.style.left = '-9999px';
        sharedMeasureSpan.style.visibility = 'hidden';
        sharedMeasureSpan.style.pointerEvents = 'none';
        sharedMeasureSpan.style.whiteSpace = 'pre';
        sharedMeasureSpan.style.padding = '0';
        sharedMeasureSpan.style.margin = '0';
        sharedMeasureSpan.style.border = 'none';
        sharedMeasureSpan.style.lineHeight = '1';
        document.body.appendChild(sharedMeasureSpan);
      }
      domSpan = sharedMeasureSpan;
      domSpan.style.fontFamily = fontFamily;
      domSpan.style.fontSize = `${Math.max(1, fontSizePx)}px`;
      domSpan.style.fontWeight = fontWeight;
      domSpan.style.fontStyle = fontStyle;
    }
  }

  const fontCacheKey = `${fontStyle}|${fontWeight}|${fontSizePx.toFixed(2)}|${options.fontFamily || ''}`;

  const measurePx = (str: string): number => {
    const cacheKey = `${fontCacheKey}::${str}`;
    const cached = wordWidthCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    let canvasW = 0;
    if (ctx) {
      canvasW = ctx.measureText(str).width;
    }

    let domW = 0;
    if (domSpan) {
      domSpan.textContent = str;
      domW = domSpan.getBoundingClientRect().width;
    }

    const fallbackW = str.length * fontSizePx * 0.65;
    // Use the maximum of DOM CSS width and Canvas 2D width + 2.5% subpixel cushion
    const measured = Math.max(canvasW, domW, canvasW === 0 && domW === 0 ? fallbackW : 0) * 1.025;

    if (wordWidthCache.size > 2500) {
      wordWidthCache.clear();
    }
    wordWidthCache.set(cacheKey, measured);
    return measured;
  };

  // Tokenize into atomic words matching browser CSS & zipService wrapTextAndMeasure
  const rawWords = cleanText.replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const atomicWords: string[] = [];
  rawWords.forEach(w => {
    if (w.includes('-') && w.length > 1) {
      const parts = w.split('-');
      parts.forEach((p, idx) => {
        if (idx < parts.length - 1) atomicWords.push(p + '-');
        else if (p.length > 0) atomicWords.push(p);
      });
    } else {
      atomicWords.push(w);
    }
  });

  const wordCount = atomicWords.length;
  if (wordCount === 0) {
    return { width: 15, lineWrap: 1 };
  }

  const wordWidths = atomicWords.map(w => measurePx(w));
  const spaceWidth = Math.max(measurePx(' '), fontSizePx * 0.28);
  const maxSingleWordWidthPx = Math.max(...wordWidths);

  // Total width if placed on a single line
  let totalSingleLineWidthPx = wordWidths[0];
  for (let i = 1; i < wordCount; i++) {
    const sep = atomicWords[i - 1].endsWith('-') ? 0 : spaceWidth;
    totalSingleLineWidthPx += sep + wordWidths[i];
  }
  const totalSingleLineWidthPct = totalSingleLineWidthPx / 10;
  const charCount = cleanText.replace(/\s+/g, ' ').length;

  // 1. Dialogues that belong on 1 single line
  const isForcedSingleLine = options.targetLines === 1;
  const isAutoSingleLine =
    (options.targetLines === undefined || options.targetLines === 'auto') &&
    (wordCount === 1 ||
      (wordCount === 2 && charCount <= 20) ||
      (wordCount === 3 && charCount <= 18) ||
      (wordCount === 4 && charCount <= 16));

  if (isForcedSingleLine || isAutoSingleLine) {
    // Generous buffer so 1-line dialogues NEVER wrap onto 2 or 3 lines in DOM
    const safeSingleWidthPx =
      totalSingleLineWidthPx * 1.15 + Math.max(14, fontSizePx * 0.65);
    const pct = Number(Math.max(6, Math.min(92, safeSingleWidthPx / 10)).toFixed(2));
    return { width: pct, lineWrap: 1 };
  }

  // 2. Determine natural comic/manga line count (2, 3, 4, 5+ lines)
  let idealLines = 2;
  if (typeof options.targetLines === 'number' && options.targetLines >= 2) {
    idealLines = Math.min(wordCount, options.targetLines);
  } else {
    // Natural word + character count rhythm so:
    // - 3..7 words (up to 45 chars) -> 2 lines
    // - 8..14 words (up to 84 chars) -> 3 lines
    // - 15..21 words (up to 125 chars) -> 4 lines
    // - 22..28 words (up to 165 chars) -> 5 lines
    if ((wordCount <= 7 && charCount <= 45) || charCount <= 36) {
      idealLines = 2;
    } else if ((wordCount <= 14 && charCount <= 84) || charCount <= 72) {
      idealLines = 3;
    } else if ((wordCount <= 21 && charCount <= 125) || charCount <= 110) {
      idealLines = 4;
    } else if ((wordCount <= 28 && charCount <= 165) || charCount <= 150) {
      idealLines = 5;
    } else {
      idealLines = Math.min(10, Math.ceil(charCount / 32));
    }

    // Only increase line count if a single line would exceed 80% of the entire page width
    const minLinesForPage = Math.ceil(totalSingleLineWidthPct / 80);
    if (minLinesForPage > idealLines) {
      idealLines = minLinesForPage;
    }
    idealLines = Math.max(2, Math.min(wordCount, idealLines));
  }

  // Greedy wrap simulator matching CSS & zipService wrapTextAndMeasure
  interface SimulatedWrap {
    linesCount: number;
    lineWidths: number[];
    lineWordCounts: number[];
    lineEndsWithHyphen: boolean[];
    firstWordNextLineWidths: number[];
    maxW: number;
    signature: string;
  }

  const simulateGreedyWrap = (limitPx: number): SimulatedWrap => {
    const lineWidths: number[] = [];
    const lineWordCounts: number[] = [];
    const lineEndsWithHyphen: boolean[] = [];
    const firstWordNextLineWidths: number[] = [];

    let curW = wordWidths[0];
    let curWords = 1;
    let maxW = curW;

    for (let i = 1; i < wordCount; i++) {
      const prevEndsHyphen = atomicWords[i - 1].endsWith('-');
      const sep = prevEndsHyphen ? 0 : spaceWidth;
      const testW = curW + sep + wordWidths[i];

      if (testW <= limitPx + 0.05) {
        curW = testW;
        curWords++;
        if (curW > maxW) maxW = curW;
      } else {
        lineWidths.push(curW);
        lineWordCounts.push(curWords);
        lineEndsWithHyphen.push(prevEndsHyphen);
        firstWordNextLineWidths.push(wordWidths[i]);

        curW = wordWidths[i];
        curWords = 1;
        if (curW > maxW) maxW = curW;
      }
    }

    lineWidths.push(curW);
    lineWordCounts.push(curWords);
    lineEndsWithHyphen.push(atomicWords[wordCount - 1].endsWith('-'));

    return {
      linesCount: lineWidths.length,
      lineWidths,
      lineWordCounts,
      lineEndsWithHyphen,
      firstWordNextLineWidths,
      maxW,
      signature: lineWordCounts.join(',')
    };
  };

  // 3. Collect all critical word-slice width thresholds across the full needed width range
  const candidateWidthsSet = new Set<number>();
  const upperLimitPx = Math.max(
    maxSingleWordWidthPx + 20,
    Math.min(totalSingleLineWidthPx + 20, 880)
  );

  for (let i = 0; i < wordCount; i++) {
    let sliceW = 0;
    for (let j = i; j < wordCount; j++) {
      if (j === i) {
        sliceW = wordWidths[j];
      } else {
        const sep = atomicWords[j - 1].endsWith('-') ? 0 : spaceWidth;
        sliceW += sep + wordWidths[j];
      }
      if (sliceW >= maxSingleWordWidthPx && sliceW <= upperLimitPx) {
        candidateWidthsSet.add(Math.ceil(sliceW));
      }
    }
  }

  const steps = 36;
  for (let s = 0; s <= steps; s++) {
    const w = maxSingleWordWidthPx + ((upperLimitPx - maxSingleWordWidthPx) * s) / steps;
    candidateWidthsSet.add(Math.ceil(w));
  }

  const candidateWidths = Array.from(candidateWidthsSet).sort((a, b) => a - b);
  const evaluatedSignatures = new Set<string>();

  let bestWrap: SimulatedWrap | null = null;
  let bestScore = Infinity;

  // Natural English + Hinglish short connector words that look awkward stranded at the end of a comic line
  const TRAILING_WEAK_WORDS = new Set([
    'a', 'an', 'the', 'of', 'to', 'in', 'on', 'at', 'by', 'for', 'is', 'am', 'are', 'be', 'as', 'or', 'if', 'so',
    'my', 'me', 'he', 'she', 'we', 'it', 'no', 'do', 'and', 'but', 'not',
    'ke', 'ki', 'ka', 'ko', 'se', 'pe', 'ye', 'wo', 'ho', 'hi', 'ya', 'ne', 'na', 'de', 'le', 'ha', 'par', 'aur', 'bhi', 'mai', 'mein', 'tu', 'us', 'is', 'kiya', 'jo',
  ]);

  const computeLineEndWords = (counts: number[]): string[] => {
    const ends: string[] = [];
    let cursor = 0;
    for (let i = 0; i < counts.length; i++) {
      cursor += counts[i];
      ends.push(atomicWords[Math.min(wordCount - 1, cursor - 1)] || '');
    }
    return ends;
  };

  for (const candW of candidateWidths) {
    const sim = simulateGreedyWrap(candW);
    if (evaluatedSignatures.has(sim.signature)) continue;
    evaluatedSignatures.add(sim.signature);

    const m = sim.linesCount;
    const maxW = Math.max(1, sim.maxW);

    let score = 0;

    // A. Strict adherence to idealLines (never allow 3 lines to become 5-6 lines or 2 lines to become 3-4)
    if (m === 1 && wordCount >= 2) {
      score += 500;
    }
    if (m > idealLines) {
      score += (m - idealLines) * 220;
    } else if (m < idealLines) {
      score += (idealLines - m) * 160;
    }

    // B. Orphan / short last line & weak first line penalty
    if (m >= 2) {
      const lastW = sim.lineWidths[m - 1];
      const lastRatio = lastW / maxW;
      const lastWords = sim.lineWordCounts[m - 1];
      const firstWords = sim.lineWordCounts[0];
      const firstRatio = sim.lineWidths[0] / maxW;

      if (lastWords === 1 && wordCount >= 4 && lastRatio < 0.65) {
        score += 155 * (0.70 - lastRatio);
      } else if (lastRatio < 0.50) {
        score += 72 * (0.56 - lastRatio);
      }

      if (firstWords === 1 && wordCount >= 4 && firstRatio < 0.45 && m >= 2) {
        score += 48 * (0.52 - firstRatio);
      }

      // Avoid bottom-heavy pyramid where last line is much wider than second-to-last line
      const prevW = sim.lineWidths[m - 2];
      if (lastW > prevW * 1.12) {
        score += 54 * (lastW / Math.max(1, prevW) - 1.05);
      }

      // C. Natural comic phrase / punctuation line-break quality (looks hand-lettered!)
      const lineEnds = computeLineEndWords(sim.lineWordCounts);
      for (let i = 0; i < m - 1; i++) {
        const rawEnd = lineEnds[i] || '';
        if (/[,.!?…;:—–-]$/.test(rawEnd)) {
          score -= 36;
        } else {
          const cleanEnd = rawEnd.toLowerCase().replace(/[^a-z']/g, '');
          if (cleanEnd && TRAILING_WEAK_WORDS.has(cleanEnd)) {
            score += 38;
          }
        }
      }
    }

    // D. Hand-lettered comic bubble contour (balanced 2-line, diamond 3-line, oval 4+ line!)
    if (m === 2) {
      const diffRatio = Math.abs(sim.lineWidths[0] - sim.lineWidths[1]) / maxW;
      score += diffRatio * 96;
      // Slight preference for balanced top-equal or gentle taper over awkward narrow-top/wide-bottom
      if (sim.lineWidths[1] > sim.lineWidths[0] * 1.18) {
        score += 24;
      }
    } else if (m >= 3) {
      const ratios = sim.lineWidths.map(w => w / maxW);
      const avgR = ratios.reduce((acc, r) => acc + r, 0) / m;
      const variance = ratios.reduce((acc, r) => acc + Math.pow(r - avgR, 2), 0) / m;
      const stdDev = Math.sqrt(variance);
      score += stdDev * 42;

      for (let i = 0; i < m - 1; i++) {
        if (ratios[i] < 0.56) {
          score += (0.64 - ratios[i]) * 52;
        }
      }

      // Strongly prefer diamond/oval contour (middle line(s) widest, outer lines softly tapered!)
      if (m === 3) {
        const outerMax = Math.max(ratios[0], ratios[2]);
        if (ratios[1] >= outerMax * 0.96 && ratios[0] >= 0.48 && ratios[2] >= 0.46) {
          score -= 28;
        } else if (ratios[1] < Math.min(ratios[0], ratios[2]) * 0.90) {
          score += 58;
        }
      } else {
        for (let i = 1; i < m - 1; i++) {
          const minNeighbor = Math.min(sim.lineWidths[i - 1], sim.lineWidths[i + 1]);
          if (sim.lineWidths[i] < minNeighbor * 0.90) {
            score += 48;
          }
        }
      }
    }

    // D. Prefer wraps with a wider stability gap (minJumpW - maxW) so DOM rendering has ample breathing room
    let candMinJumpW = Infinity;
    for (let i = 0; i < m - 1; i++) {
      const sep = sim.lineEndsWithHyphen[i] ? 0 : spaceWidth;
      const jumpW = sim.lineWidths[i] + sep + sim.firstWordNextLineWidths[i];
      if (jumpW < candMinJumpW) candMinJumpW = jumpW;
    }
    if (candMinJumpW <= maxW + fontSizePx * 0.25) {
      score += 28;
    }

    if (score < bestScore) {
      bestScore = score;
      bestWrap = sim;
    }
  }

  if (!bestWrap) {
    bestWrap = simulateGreedyWrap(Math.max(maxSingleWordWidthPx, totalSingleLineWidthPx / idealLines));
  }

  // 4. Compute safe container width with generous DOM buffer so lines NEVER break into extra lines
  let minJumpW = Infinity;
  for (let i = 0; i < bestWrap.linesCount - 1; i++) {
    const sep = bestWrap.lineEndsWithHyphen[i] ? 0 : spaceWidth;
    const jumpW = bestWrap.lineWidths[i] + sep + bestWrap.firstWordNextLineWidths[i];
    if (jumpW < minJumpW) {
      minJumpW = jumpW;
    }
  }

  const minSafeBufferPx = Math.max(8, bestWrap.maxW * 0.055, fontSizePx * 0.32);
  let finalWidthPx: number;

  if (minJumpW < Infinity && minJumpW > bestWrap.maxW + 2) {
    const gap = minJumpW - bestWrap.maxW;
    // Stay wide enough to prevent an unintended extra line, yet narrow enough so the browser
    // doesn't greedily pull the next line's first word up into a lopsided/orphan wrap!
    const bufferPx = Math.min(Math.max(minSafeBufferPx, gap * 0.45), Math.max(2, gap - 2));
    finalWidthPx = bestWrap.maxW + bufferPx;
  } else {
    finalWidthPx = bestWrap.maxW + minSafeBufferPx;
  }

  // Final DOM overflow guard: even if the device browser renders glyphs slightly wider,
  // ensure the container width never causes linesCount to exceed bestWrap.linesCount,
  // without pushing past minJumpW when avoidable.
  const targetMaxLines = bestWrap.linesCount;
  const maxSafeWidthCap = minJumpW < Infinity && minJumpW > bestWrap.maxW + 4 ? minJumpW - 1.5 : 900;
  let guardAttempts = 0;
  while (
    guardAttempts < 8 &&
    simulateGreedyWrap(finalWidthPx * 0.94).linesCount > targetMaxLines &&
    finalWidthPx < maxSafeWidthCap
  ) {
    finalWidthPx = Math.min(maxSafeWidthCap, Math.ceil(finalWidthPx * 1.04 + 2));
    guardAttempts++;
  }

  const finalWidthPct = Number(Math.max(6, Math.min(92, finalWidthPx / 10)).toFixed(2));
  return {
    width: finalWidthPct,
    lineWrap: targetMaxLines
  };
};

export const formatDialogueTextCase = (
  text: string,
  casing: 'uppercase' | 'lowercase' | 'sentence' = 'uppercase'
): string => {
  if (!text) return '';
  const normalized = normalizeText(text);
  if (casing === 'uppercase') {
    return normalized.toUpperCase();
  }
  if (casing === 'lowercase') {
    return normalized.toLowerCase();
  }
  if (casing === 'sentence') {
    return normalized.charAt(0).toUpperCase() + normalized.slice(1).toLowerCase();
  }
  return normalized;
};

export interface PerfectBubbleTextLayoutOptions {
  text: string;
  targetWidthPct: number;     // Safe interior width in % of page width
  targetHeightPct: number;    // Safe interior height in % of page height
  pageAspectRatio?: number;   // pageHeight / pageWidth (defaults to 1.45)
  baseFontSize?: number;      // Preset / default fontSize (% of page width)
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  lineHeightOffset?: number;  // DraggableText lineHeight offset (cssLineHeight = 1.2 + offset * 0.1)
  minFontSize?: number;
  maxFontSize?: number;
  origFontSizePct?: number;   // Original removed dialogue font size (% of page width)
  origWidthPct?: number;      // Original removed dialogue box width (% of page width)
  origHeightPct?: number;     // Original removed dialogue box height (% of page height)
  origLineCount?: number;     // Original removed dialogue line count
  isOpenBackground?: boolean; // True for borderless/floating/artwork dialogue (open canvas)
  centerX?: number;           // Center X (%) on page to respect side margins
  bubbleShapeHint?: 'oval' | 'box' | 'open'; // Bubble contour hint for safe inset padding
}

export interface PerfectBubbleTextLayoutResult {
  fontSize: number;
  width: number;
  lineWrap: number;
}

/**
 * Computes optimal fontSize, box width (%), and lineWrap for a dialogue so it matches
 * the original removed dialogue's scale & natural wrap while fitting cleanly inside
 * speech bubbles or balanced across open/artwork backgrounds without edge overflow.
 */
export const computePerfectBubbleTextLayout = (
  options: PerfectBubbleTextLayoutOptions
): PerfectBubbleTextLayoutResult => {
  const cleanText = (options.text || '').replace(/\r\n/g, '\n').trim();
  const baseSize = Math.max(1.1, Math.min(4.5, options.baseFontSize || 2.1));
  const hasOrigSize = typeof options.origFontSizePct === 'number' && options.origFontSizePct > 0.7;
  const origSize = hasOrigSize
    ? Math.max(1.05, Math.min(3.8, options.origFontSizePct!))
    : null;
  const preferredSize = origSize !== null
    ? Number(
        Math.max(
          Math.max(1.05, origSize * 0.85),
          Math.min(
            Math.min(3.85, Math.max(origSize * 1.15, baseSize * 1.05)),
            origSize * 0.75 + baseSize * 0.25
          )
        ).toFixed(2)
      )
    : baseSize;

  const safeWeight: 'normal' | 'bold' = options.fontWeight === 'bold' ? 'bold' : 'normal';
  const safeStyle: 'normal' | 'italic' = options.fontStyle === 'italic' ? 'italic' : 'normal';
  const lhOffset = options.lineHeightOffset || 0;

  if (!cleanText) {
    return {
      fontSize: preferredSize,
      width: Math.max(8, Math.min(88, options.origWidthPct || options.targetWidthPct || 18)),
      lineWrap: 1,
    };
  }

  const aspect = Math.max(0.4, Math.min(35, options.pageAspectRatio || 1.45));
  const words = cleanText.replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const wordCount = Math.max(1, words.length);
  const charCount = cleanText.replace(/\s+/g, ' ').length;
  const isOpenBg = Boolean(options.isOpenBackground);

  let effTargetWidthPct = Math.max(8, options.targetWidthPct || 18);
  let effTargetHeightPct = Math.max(4, options.targetHeightPct || 8);

  // Only rescue genuinely broken/microscopic partial cleans (< 11% wide) on non-oval boxes.
  // NEVER force a real narrow speech bubble wider than its actual interior walls!
  if (!isOpenBg && options.bubbleShapeHint !== 'oval' && wordCount >= 4 && effTargetWidthPct < 11) {
    const centerXSafe = typeof options.centerX === 'number' ? options.centerX : 50;
    const maxSafeAtCenter = Math.max(12, Math.min(centerXSafe, 100 - centerXSafe) * 2 - 4);
    const saneMinW = Math.min(20, 10 + wordCount * 1.2, maxSafeAtCenter);
    effTargetWidthPct = Math.max(effTargetWidthPct, saneMinW);
  }

  if (isOpenBg) {
    const centerX = typeof options.centerX === 'number' ? options.centerX : 50;
    const maxHalfSpan = Math.max(14, Math.min(centerX, 100 - centerX) - 2.5);
    const maxPageSafeW = Math.min(84, Math.max(42, maxHalfSpan * 2 + 8));
    const rawOrigW = Math.max(options.targetWidthPct || 0, options.origWidthPct || 0);
    if (wordCount >= 3) {
      effTargetWidthPct = Math.min(
        maxPageSafeW,
        Math.max(rawOrigW * 1.18, Math.min(60, Math.max(36, rawOrigW * 1.35)))
      );
    } else {
      effTargetWidthPct = Math.min(maxPageSafeW, Math.max(rawOrigW * 1.15, 20));
    }
    effTargetHeightPct = Math.max(
      options.targetHeightPct || 0,
      (options.origHeightPct || 0) * 1.45,
      6.5
    );
  }

  // Reference 1000px width (1% of pageWidth = 10px, matching calculateSmartDialogueWrap)
  const availWidthPx = Math.max(48, Math.min(920, (effTargetWidthPct / 100) * 1000));
  const availHeightPx = Math.max(26, (effTargetHeightPct / 100) * 1000 * aspect);
  const rawBubbleAspect = availWidthPx / Math.max(1, availHeightPx);
  // Keep speech-bubble target aspect within a natural comic lettering band so tall bubbles
  // don't produce skinny 1-word vertical columns and wide bubbles don't flatten into stiff strips.
  const bubbleAspect = isOpenBg
    ? rawBubbleAspect
    : wordCount >= 3
      ? Math.max(0.72, Math.min(2.6, rawBubbleAspect))
      : Math.max(0.9, Math.min(2.8, rawBubbleAspect));

  let targetAspect = bubbleAspect;
  if (options.origWidthPct && options.origHeightPct && options.origWidthPct > 1 && options.origHeightPct > 0.4) {
    const origWpx = (options.origWidthPct / 100) * 1000;
    const origHpx = (options.origHeightPct / 100) * 1000 * aspect;
    const origAspect = origWpx / Math.max(1, origHpx);
    if (isOpenBg) {
      targetAspect = Math.max(bubbleAspect, origAspect, wordCount >= 6 ? 1.85 : 1.35);
    } else {
      const clampedOrigAspect = wordCount >= 3
        ? Math.max(0.72, Math.min(2.6, origAspect))
        : Math.max(0.9, Math.min(2.8, origAspect));
      targetAspect = bubbleAspect * 0.72 + clampedOrigAspect * 0.28;
    }
  } else if (isOpenBg) {
    targetAspect = Math.max(bubbleAspect, wordCount >= 6 ? 1.85 : 1.35);
  }

  const cssLineHeight = 1.2 + lhOffset * 0.1;
  const minSize = Math.max(
    0.95,
    options.minFontSize ?? (origSize !== null ? Math.min(1.1, origSize * 0.72) : Math.max(1.0, baseSize * 0.52))
  );
  const isVeryShort = wordCount <= 2 && charCount <= 12;
  const maxOrigCeiling = isVeryShort ? 3.35 : Math.min(3.0, Math.max(baseSize * 1.18, 2.35));
  const ceilingSize = origSize !== null
    ? Math.min(
        options.maxFontSize ?? maxOrigCeiling,
        isVeryShort
          ? Math.max(preferredSize * 1.10, Math.min(baseSize * 1.06, 2.2))
          : Math.min(maxOrigCeiling, Math.max(preferredSize * 1.05, baseSize * 1.02))
      )
    : Math.min(
        options.maxFontSize ?? 3.1,
        isVeryShort ? Math.min(baseSize * 1.06, baseSize + 0.14) : baseSize
      );

  const lineCandidates: Array<number | 'auto'> = ['auto'];
  const maxLineCand = Math.min(wordCount, 7);
  for (let l = 1; l <= maxLineCand; l++) {
    lineCandidates.push(l);
  }

  interface CandidateFit {
    fontSize: number;
    width: number;
    lineWrap: number;
    score: number;
  }

  let bestFit: CandidateFit | null = null;
  let fallbackBest: CandidateFit | null = null;
  let minOverflowRatio = Infinity;
  const idealLineAnchor = options.origLineCount
    ? Math.max(1, Math.min(6, options.origLineCount))
    : null;

  const evaluateAtSize = (fSize: number) => {
    const fontSizePx = fSize * 10;

    for (const targetLines of lineCandidates) {
      // Avoid forcing single-line on long multi-word sentences or forcing 3+ lines on 2 words
      if (targetLines === 1 && (wordCount > 4 || charCount > 24)) continue;
      if (typeof targetLines === 'number' && targetLines >= 3 && wordCount <= targetLines && charCount <= 20) continue;

      const wrap = calculateSmartDialogueWrap(cleanText, {
        fontSize: fSize,
        fontFamily: options.fontFamily,
        fontWeight: safeWeight,
        fontStyle: safeStyle,
        lineHeight: lhOffset,
        targetLines,
      });

      const wrapWidthPx = wrap.width * 10;
      const lines = Math.max(1, wrap.lineWrap || 1);
      const estHeightPx = lines * fontSizePx * cssLineHeight;

      const shapeHint = options.bubbleShapeHint || (isOpenBg ? 'open' : 'oval');
      const widthAllowance = shapeHint === 'open' ? 1.02 : shapeHint === 'box' ? 0.96 : 0.84;
      const heightAllowance = shapeHint === 'open' ? 1.10 : shapeHint === 'box' ? 0.94 : 0.82;
      const widthRatio = wrapWidthPx / (availWidthPx * widthAllowance);
      const heightRatio = estHeightPx / (availHeightPx * heightAllowance);
      const fits = widthRatio <= 1.0 && heightRatio <= 1.0;

      if (!fits) {
        const overflow = Math.max(widthRatio, heightRatio);
        if (overflow < minOverflowRatio) {
          minOverflowRatio = overflow;
          fallbackBest = {
            fontSize: Number(fSize.toFixed(2)),
            width: Number(Math.max(6, Math.min(90, wrap.width)).toFixed(2)),
            lineWrap: lines,
            score: overflow,
          };
        }
        continue;
      }

      // Score valid candidates:
      // 1. Anchor font size closely to original lettering size (or user preset baseSize when cleaning manually)
      // 2. Match natural bubble/original dialogue aspect ratio (prevents skinny tall columns & stretched strips)
      // 3. Strongly prefer balanced multi-line 'auto' wrapping inside oval/round speech bubbles
      const visualContentW = wrapWidthPx * 0.90;
      const textAspect = visualContentW / Math.max(1, estHeightPx);
      const aspectMismatch = Math.abs(Math.log(Math.max(0.2, textAspect) / Math.max(0.2, targetAspect)));
      const fillBalance = Math.min(widthRatio, heightRatio);
      const autoBonus = targetLines === 'auto' ? (isOpenBg ? 0.28 : 0.32) : 0;

      const sizeScore = origSize !== null
        ? -Math.abs(fSize - preferredSize) * 1.40 + (fSize <= preferredSize ? 0.14 : 0.0)
        : (fSize <= baseSize
            ? fSize * 1.55
            : baseSize * 1.55 - (fSize - baseSize) * 0.55);

      let skinnyPenalty = 0;
      if (isOpenBg && wordCount >= 4 && textAspect < 1.15) {
        skinnyPenalty = (1.15 - textAspect) * 0.95;
      } else if (!isOpenBg && wordCount >= 3 && textAspect < 0.78) {
        skinnyPenalty = (0.78 - textAspect) * 1.05;
      }

      let wideSingleLinePenalty = 0;
      if (!isOpenBg && lines === 1 && wordCount >= 3 && charCount > 14 && rawBubbleAspect < 2.25) {
        wideSingleLinePenalty = 0.56;
      }

      let lineDiffPenalty = 0;
      if (idealLineAnchor !== null && lines > idealLineAnchor + 1) {
        lineDiffPenalty = (lines - (idealLineAnchor + 1)) * 0.55;
      } else if (origSize === null && !isOpenBg && lines >= 5 && wordCount <= 12) {
        lineDiffPenalty = (lines - 4) * 0.48;
      } else if (!isOpenBg && wordCount <= 5 && lines >= 4) {
        lineDiffPenalty = (lines - 3) * 0.55;
      }

      const score =
        sizeScore +
        fillBalance * 0.24 +
        autoBonus -
        aspectMismatch * (isOpenBg ? 0.48 : 0.72) -
        skinnyPenalty -
        wideSingleLinePenalty -
        lineDiffPenalty;

      if (!bestFit || score > bestFit.score) {
        bestFit = {
          fontSize: Number(fSize.toFixed(2)),
          width: wrap.width,
          lineWrap: lines,
          score,
        };
      }
    }
  };

  if (baseSize >= minSize && baseSize <= ceilingSize + 0.001) {
    evaluateAtSize(Math.min(ceilingSize, baseSize));
  }
  const step = 0.07;
  for (let s = ceilingSize; s >= minSize - 0.001; s -= step) {
    evaluateAtSize(Math.max(minSize, s));
  }

  if (bestFit) {
    return {
      fontSize: bestFit.fontSize,
      width: bestFit.width,
      lineWrap: bestFit.lineWrap,
    };
  }

  // Last-resort micro-shrink if a very long text sits inside an unusually tiny bubble
  for (let s = minSize - 0.07; s >= 0.82; s -= 0.07) {
    evaluateAtSize(s);
    if (bestFit) {
      return {
        fontSize: bestFit.fontSize,
        width: bestFit.width,
        lineWrap: bestFit.lineWrap,
      };
    }
  }

  if (fallbackBest) {
    return {
      fontSize: fallbackBest.fontSize,
      width: fallbackBest.width,
      lineWrap: fallbackBest.lineWrap,
    };
  }

  const defaultWrap = calculateSmartDialogueWrap(cleanText, {
    fontSize: minSize,
    fontFamily: options.fontFamily,
    fontWeight: safeWeight,
    fontStyle: safeStyle,
    lineHeight: lhOffset,
    targetLines: 'auto',
  });
  return {
    fontSize: Number(minSize.toFixed(2)),
    width: defaultWrap.width,
    lineWrap: defaultWrap.lineWrap,
  };
};

export interface ExactRectFitOptions {
  text: string;
  rectWidthPct: number;
  rectHeightPct: number;
  pageAspectRatio?: number;
  fontFamily?: string;
  fontWeight?: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  lineHeightOffset?: number;
  origLineCount?: number;
  origFontSizePct?: number;
  minFontSize?: number;
  maxFontSize?: number;
}

/**
 * Exact 4-side gap matcher for tight text-hugging rectangles (`cropRect`).
 * Reverses the exact same padding ratio used to construct `tightCropRect`
 * (`padX = 14%` each side, `padY = 18%` top/bottom) and finds the largest
 * balanced fontSize + wrap whose rendered text fits cleanly inside that
 * inner box — matching original dialogue's size, wrap & all-4-side margins.
 */
export const fitDialogueExactToRect = (
  options: ExactRectFitOptions
): PerfectBubbleTextLayoutResult => {
  const cleanText = (options.text || '').replace(/\r\n/g, '\n').trim();
  const rectW = Math.max(4, options.rectWidthPct || 18);
  const rectH = Math.max(0.6, options.rectHeightPct || 4);
  // Reverse exact tightCropRect padding so left/right/top/bottom gaps match 100%
  const padX = Math.max(0.9, Math.min(3.0, rectW * (0.14 / 1.28)));
  const padY = Math.max(0.22, Math.min(1.8, rectH * (0.18 / 1.36)));
  const innerWPct = Math.max(2.5, rectW - padX * 2);
  const innerHPct = Math.max(0.4, rectH - padY * 2);

  if (!cleanText) {
    return { fontSize: 1.8, width: Number(innerWPct.toFixed(2)), lineWrap: 1 };
  }

  const aspect = Math.max(0.4, Math.min(35, options.pageAspectRatio || 1.45));
  const innerWPx = innerWPct * 10 * 0.94;
  const innerHPx = innerHPct * 10 * aspect * 0.92;
  const targetAspect = innerWPx / Math.max(1, innerHPx);
  const safeWeight: 'normal' | 'bold' = options.fontWeight === 'bold' ? 'bold' : 'normal';
  const safeStyle: 'normal' | 'italic' = options.fontStyle === 'italic' ? 'italic' : 'normal';
  const lhOffset = options.lineHeightOffset || 0;
  const cssLineHeight = 1.2 + lhOffset * 0.1;

  const words = cleanText.replace(/\s+/g, ' ').split(' ').filter(Boolean);
  const wordCount = Math.max(1, words.length);
  const charCount = cleanText.replace(/\s+/g, ' ').length;

  const minSize = Math.max(0.85, options.minFontSize ?? 0.95);
  const hasOrig = typeof options.origFontSizePct === 'number' && options.origFontSizePct > 0.7;
  // Keep pasted dialogue strictly near original font scale (never giant billboard text spilling outside bubbles!)
  const hardCeiling = hasOrig
    ? Math.max(1.8, Math.min(3.4, options.origFontSizePct! * 1.15))
    : wordCount <= 2
      ? 2.85
      : 3.15;
  const maxPossibleFromH = Math.max(minSize, innerHPx / (cssLineHeight * 10));
  const maxSize = Math.min(options.maxFontSize ?? hardCeiling, Math.max(minSize, maxPossibleFromH));

  const lineCandidates: Array<number | 'auto'> = ['auto'];
  const maxLines = Math.min(wordCount, 7);
  for (let l = 1; l <= maxLines; l++) {
    lineCandidates.push(l);
  }

  let best: { fontSize: number; width: number; lineWrap: number; score: number } | null = null;
  let fallback: { fontSize: number; width: number; lineWrap: number; overflow: number } | null = null;

  for (let fSize = maxSize; fSize >= minSize - 0.001; fSize -= 0.08) {
    const clampedSize = Math.max(minSize, fSize);
    const fontSizePx = clampedSize * 10;

    for (const targetLines of lineCandidates) {
      if (targetLines === 1 && (wordCount > 5 || charCount > 28)) continue;
      const wrap = calculateSmartDialogueWrap(cleanText, {
        fontSize: clampedSize,
        fontFamily: options.fontFamily,
        fontWeight: safeWeight,
        fontStyle: safeStyle,
        lineHeight: lhOffset,
        targetLines,
      });

      const wrapWPx = wrap.width * 10;
      const lines = Math.max(1, wrap.lineWrap || 1);
      const estHPx = lines * fontSizePx * cssLineHeight;
      const wRatio = wrapWPx / Math.max(1, innerWPx);
      const hRatio = estHPx / Math.max(1, innerHPx);

      if (wRatio <= 1.0 && hRatio <= 1.0) {
        const fill = Math.min(wRatio, hRatio) * 0.6 + ((wRatio + hRatio) * 0.5) * 0.4;
        const textAspect = wrapWPx / Math.max(1, estHPx);
        const aspectDiff = Math.abs(Math.log(Math.max(0.2, textAspect) / Math.max(0.2, targetAspect)));
        const lineBonus = options.origLineCount && lines === options.origLineCount ? 0.25 : 0;
        const autoBonus = targetLines === 'auto' ? 0.12 : 0;
        const score = fill * 1.8 + clampedSize * 0.22 + lineBonus + autoBonus - aspectDiff * 0.55;
        if (!best || score > best.score) {
          best = {
            fontSize: Number(clampedSize.toFixed(2)),
            width: Number(Math.max(4, Math.min(90, wrap.width)).toFixed(2)),
            lineWrap: lines,
            score,
          };
        }
      } else {
        const overflow = Math.max(wRatio, hRatio);
        if (!fallback || overflow < fallback.overflow) {
          fallback = {
            fontSize: Number(clampedSize.toFixed(2)),
            width: Number(Math.max(4, Math.min(90, innerWPct)).toFixed(2)),
            lineWrap: lines,
            overflow,
          };
        }
      }
    }
  }

  if (best) {
    return { fontSize: best.fontSize, width: best.width, lineWrap: best.lineWrap };
  }
  if (fallback) {
    return { fontSize: fallback.fontSize, width: fallback.width, lineWrap: fallback.lineWrap };
  }
  return { fontSize: 1.5, width: Number(innerWPct.toFixed(2)), lineWrap: 1 };
};