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
  const cleanText = convertHomoglyphs(text);
  let normalized = cleanText
    .normalize('NFC')
    .replace(/[\u200B-\u200D\uFEFF\u200E\u200F\u00AD]/g, '')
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

// --- Script Parsing Logic (Cleaner) ---

export const parseScript = (text: string): ScriptLine[] => {
  const cleanText = convertHomoglyphs(text);
  const lines = cleanText.split(/\r?\n/);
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
        trimmed = trimmed.trim();
    }

    // 3. SFX and punctuation filter
    const isPunctuationOnly = /^[^\w\s\u0900-\u097F]+$/.test(trimmed);
    const wordOnly = trimmed.replace(/[^\w\s\u0900-\u097F]/g, '').trim();
    
    // Original SFX logic
    const isSfx = /^(?:sfx|h+n+|a+h+|h+n+g+h+|h+m+|m+h+|m+|u+g+h+|e+h+|o+h+|g+r+|u+h+|w+a+h+|g+a+s+p+|s+i+g+h+|k+h+|p+f+|u+r+g+h+|a+w+|o+o+f+|g+l+u+p+|s+m+i+r+k+|a+r+g+h+|e+e+k+)$/i.test(wordOnly);
    
    // New exact filler words matching
    const isFiller = /^(?:haa|hein|huh|oh|shh|uff|hoo|hoo hoo|no dialouge|no dialogue|hmph|ngh|etc)$/i.test(wordOnly);
    
    if (isPunctuationOnly || isFiller || (wordOnly.length > 0 && wordOnly.indexOf(' ') === -1 && isSfx)) {
        return;
    }

    if (trimmed) {
      dialogues.push({ index, text: normalizeText(trimmed) });
    }
  });

  return dialogues;
};