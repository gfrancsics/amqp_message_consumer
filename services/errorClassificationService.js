const { GoogleGenerativeAI } = require('@google/generative-ai');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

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
  'EGYEB'
];

class ErrorClassificationService {
  constructor() {
    this.model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
  }

  async classify(description) {
    if (!description || typeof description !== 'string' || description.trim().length === 0) {
      return { category: 'BESOROLATLAN', confidence: 0, source: 'validation' };
    }

    try {
      const prompt = `
Feladatod egy hálózati hibajelentés besorolása.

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
