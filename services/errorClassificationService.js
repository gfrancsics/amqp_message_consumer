const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const PREFERRED_MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-1.0-pro',
  'gemini-pro'
].filter(Boolean);

const KATEGORIAK = [
  'LASSU_INTERNET',
  'KAPCSOLATI_HIBA',
  'NINCS_INTERNET',
  'EMAIL_HIBA',
  'FIX_IP_PROBLÉMA',
  'AUTH_HIBA',
  'BELSO_HALOZAT',
  'FIZIKAI_SERULES',
  'ARAMSZUNET',
  'ARAJANLATKERES',
  'EGYEB'
];

class ErrorClassificationService {
  constructor() {
    this.model = null;
    this.initialized = false;
  }

  async ensureModelInitialized() {
    if (this.initialized && this.model) {
      return;
    }

    // try {
    //   const modelsIterator = genAI.listModels();
    //   const availableModels = [];

    //   for await (const model of modelsIterator) {
    //     if (model.supportedGenerationMethods && model.supportedGenerationMethods.includes('generateContent')) {
    //       availableModels.push(model.name);
    //     }
    //   }

    //   let selectedModel = null;

    //   for (const preferred of PREFERRED_MODELS) {
    //     const match = availableModels.find(m => m.endsWith(preferred) || m === preferred);
    //     if (match) {
    //       selectedModel = match;
    //       break;
    //     }
    //   }

    //   if (!selectedModel && availableModels.length > 0) {
    //     selectedModel = availableModels[0];
    //   }

    //   if (!selectedModel) {
    //     throw new Error('Nincs elérhető generateContent-ot támogató Gemini modell.');
    //   }


    //   this.model = genAI.getGenerativeModel({ model: selectedModel });
    //   this.initialized = true;

    //   console.log(`✅ Gemini modell kiválasztva: ${selectedModel}`);
    // } catch (error) {
    //   console.error('❌ Gemini modell inicializálási hiba:', error.message);
    //   throw error;
    // }

    this.model = genAI.getGenerativeModel({ model: process.env.GEMINI_MODEL || 'gemini-1.5-flash' });
  }

  async classify(description) {
    if (!description || typeof description !== 'string' || description.trim().length === 0) {
      return { category: 'BESOROLATLAN', confidence: 0, source: 'validation' };
    }

    await this.ensureModelInitialized();

    try {
      const prompt = `
Feladatod egy hálózati hibajelentés besorolása. 
De alapvetően két féle levél érkezik be, árajánlatkérés és hibabejelentés. Az árajánlatkérés egyértelmű melyik, a hibabejelentést még sorold be a megfelelő kategóriákba.
A válaszodban CSAK a kategória nevét használd az alábbi listából:
${KATEGORIAK.map(k => `- ${k}`).join('\n')}

A hiba leírása: "${description}"

Válasz:`;

      const result = await this.model.generateContent(prompt);
      const rawText = result.response.text().trim();

      const category = KATEGORIAK.includes(rawText) ? rawText : 'EGYEB';

      return {
        category,
        confidence: 1,
        source: 'gemini',
        rawResponse: rawText
      };
    } catch (error) {
      console.error('Gemini klaszifikációs hiba:', error.message);
      return { category: 'BESOROLATLAN', confidence: 0, source: 'error', error: error.message };
    }
  }

  async classifyUnclassified(contacts) {
    const results = [];

    for (const contact of contacts) {
      const description = contact.description || contact.message || '';
      const classification = await this.classify(description);

      contact.category = classification.category;
      contact.classifiedAt = new Date();
      contact.classificationSource = classification.source;

      await contact.save();

      results.push({
        id: contact.id || contact._id,
        topic: contact.topic,
        description: description.substring(0, 100),
        category: classification.category,
        source: classification.source
      });
    }

    return results;
  }
}

module.exports = { ErrorClassificationService, KATEGORIAK };
