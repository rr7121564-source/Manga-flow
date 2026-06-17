import { GoogleGenAI } from "@google/genai";

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });

export async function convertHindiToHinglish(text: string): Promise<string> {
  if (!text.trim()) return text;
  
  const prompt = `Convert the following Hindi text into natural, conversational Hinglish (Hindi written in Roman script). 
  Keep it very natural, like how people chat on WhatsApp. 
  Maintain the tone and punctuation. 
  Only provide the converted text as output, nothing else.
  
  Hindi: "${text}"
  Hinglish:`;

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3-flash-preview",
      contents: prompt,
    });
    
    return response.text?.trim() || text;
  } catch (error) {
    console.error("Gemini conversion error:", error);
    return text;
  }
}
