const { GoogleGenAI } = require('@google/genai');

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

const PREFERRED_MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
].filter(Boolean);

const KATEGORIAK = [
  'LASSU_INTERNET',
  'KAPCSOLATI_HIBA',
  'NINCS_INTERNET',
  'EMAIL_HIBA',
  'FIX_IP_PROBLEMA',
  'AUTH_HIBA',
  'BELSO_HALOZAT',
  'FIZIKAI_SERULES',
  'ARAMSZUNET',
  'ARAJANLATKERES',
  'EGYEB',
];

class ErrorClassificationService {
  constructor() {
    this.modelName = null;
    this.initialized = false;
  }

  async ensureModelInitialized() {
    if (this.initialized && this.modelName) {
      return;
    }

    try {
      const pager = await ai.models.list();
      const availableModels = [];

      // Pager / AsyncIterable / Array biztonságos bejárása
      for await (const model of pager) {
        const actions = model.supportedActions || model.supportedGenerationMethods || [];
        if (actions.includes('generateContent') && model.name) {
          availableModels.push(model.name); // pl. "models/gemini-2.5-flash"
        }
      }

      let selectedModel = null;

      for (const preferred of PREFERRED_MODELS) {
        const match = availableModels.find(
          (m) => m === preferred || m.endsWith(`/${preferred}`)
        );
        if (match) {
          selectedModel = match;
          break;
        }
      }

      if (!selectedModel) {
        const fallbackGemini = availableModels.find((m) =>
          m.toLowerCase().includes('gemini')
        );
        selectedModel = fallbackGemini || null;
      }

      if (!selectedModel) {
        throw new Error('Nincs elérhető generateContent-ot támogató Gemini modell.');
      }

      this.modelName = selectedModel;
      this.initialized = true;

      console.log(`✅ Gemini modell kiválasztva: ${this.modelName}`);
    } catch (error) {
      console.error('❌ Gemini modell inicializálási hiba:', error.message);
      throw error;
    }
  }

  async classify(description) {
    if (!description || typeof description !== 'string' || description.trim().length === 0) {
      return { category: 'BESOROLATLAN', confidence: 0, source: 'validation' };
    }

    await this.ensureModelInitialized();

    try {
      const prompt = `
Feladatod egy beérkezett üzenet besorolása.
Alapvetően két fő típus van: árajánlatkérés (ARAJANLATKERES) és hibabejelentés.
A hibabejelentéseket sorold be a legpontosabb hálózati/technikai kategóriába.
Csak az alábbi kategóriák egyikét válaszd:
${KATEGORIAK.join(', ')}

Üzenet:
"${description}"
`.trim();

      const response = await ai.models.generateContent({
        model: this.modelName,
        contents: prompt,
        config: {
          temperature: 0,
          responseMimeType: 'application/json',
          responseJsonSchema: {
            type: 'object',
            properties: {
              category: {
                type: 'string',
                enum: KATEGORIAK,
              },
              reason: {
                type: 'string',
              },
            },
            required: ['category'],
          },
        },
      });

      const rawText = (response.text || '').trim();
      let parsed = null;

      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = null;
      }

      const candidate = parsed && typeof parsed.category === 'string'
        ? parsed.category.trim().toUpperCase()
        : rawText.toUpperCase();

      const category = KATEGORIAK.includes(candidate) ? candidate : 'EGYEB';

      return {
        category,
        reason: parsed && parsed.reason ? parsed.reason : undefined,
        confidence: 1,
        source: 'gemini',
        rawResponse: rawText,
      };
    } catch (error) {
      console.error('Gemini klaszifikációs hiba:', error.message);
      return {
        category: 'BESOROLATLAN',
        confidence: 0,
        source: 'error',
        error: error.message,
      };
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
        source: classification.source,
      });
    }

    return results;
  }
}

module.exports = { ErrorClassificationService, KATEGORIAK };