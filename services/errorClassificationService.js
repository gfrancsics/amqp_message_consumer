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

// Normalizálás: kisbetű + ékezetek eltávolítása a stabil illesztéshez
function normalizeText(text = '') {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Kulcsszavak és súlyok kategóriánként
const KEYWORD_RULES = {
  ARAJANLATKERES: [
    { phrase: 'arajanlat', weight: 4 },
    { phrase: 'ajanlatot kerek', weight: 4 },
    { phrase: 'mennyibe kerul', weight: 3 },
    { phrase: 'csomagajanlat', weight: 4 },
    { phrase: 'dijcsomag', weight: 2 },
    { phrase: 'szerzodes', weight: 1.5 },
  ],
  ARAMSZUNET: [
    { phrase: 'aramszunet', weight: 4 },
    { phrase: 'nincs aram', weight: 4 },
    { phrase: 'elment az aram', weight: 4 },
    { phrase: 'ups', weight: 2 },
    { phrase: 'lekapcsoltak az aramot', weight: 3 },
  ],
  FIZIKAI_SERULES: [
    { phrase: 'elszakadt', weight: 3.5 },
    { phrase: 'kiszakadt', weight: 3.5 },
    { phrase: 'eltort', weight: 3 },
    { phrase: 'kabel', weight: 1.5 },
    { phrase: 'optika', weight: 1.5 },
    { phrase: 'router serult', weight: 3.5 },
    { phrase: 'beazott', weight: 3.5 },
  ],
  NINCS_INTERNET: [
    { phrase: 'nincs internet', weight: 4 },
    { phrase: 'nincs net', weight: 4 },
    { phrase: 'teljesen elment a net', weight: 4 },
    { phrase: 'nem mukodik az internet', weight: 3.5 },
    { phrase: 'offline a vonal', weight: 3 },
  ],
  LASSU_INTERNET: [
    { phrase: 'lassu', weight: 3 },
    { phrase: 'belassult', weight: 3.5 },
    { phrase: 'akadozik', weight: 2.5 },
    { phrase: 'magas ping', weight: 3 },
    { phrase: 'packet loss', weight: 3 },
    { phrase: 'csomagvesztes', weight: 3 },
    { phrase: 'alacsony sebesseg', weight: 3 },
  ],
  KAPCSOLATI_HIBA: [
    { phrase: 'szakad', weight: 3 },
    { phrase: 'megszakad', weight: 3 },
    { phrase: 'dobja a kapcsolatot', weight: 3.5 },
    { phrase: 'instabil', weight: 2.5 },
    { phrase: 'ppp', weight: 2 },
  ],
  EMAIL_HIBA: [
    { phrase: 'email', weight: 2.5 },
    { phrase: 'e-mail', weight: 2.5 },
    { phrase: 'levelezes', weight: 3 },
    { phrase: 'smtp', weight: 3.5 },
    { phrase: 'imap', weight: 3.5 },
    { phrase: 'pop3', weight: 3.5 },
    { phrase: 'nem jonnek meg a levelek', weight: 3.5 },
    { phrase: 'nem tudok levelet kuldeni', weight: 3.5 },
  ],
  FIX_IP_PROBLEMA: [
    { phrase: 'fix ip', weight: 4 },
    { phrase: 'statikus ip', weight: 4 },
    { phrase: 'ip cim', weight: 2 },
    { phrase: 'alhalozat', weight: 2.5 },
    { phrase: 'subnet', weight: 2.5 },
    { phrase: 'gateway', weight: 2.5 },
  ],
  AUTH_HIBA: [
    { phrase: 'bejelentkez', weight: 2.5 },
    { phrase: 'jelszo', weight: 2.5 },
    { phrase: 'hitelesit', weight: 3 },
    { phrase: 'radius', weight: 3.5 },
    { phrase: 'pppoe', weight: 3 },
    { phrase: 'hozzaferes megtagadva', weight: 3 },
  ],
  BELSO_HALOZAT: [
    { phrase: 'belso halozat', weight: 3.5 },
    { phrase: 'lan', weight: 2.5 },
    { phrase: 'wifi', weight: 2.5 },
    { phrase: 'switch', weight: 2.5 },
    { phrase: 'router', weight: 1.5 },
    { phrase: 'dhcp', weight: 3 },
    { phrase: 'vlan', weight: 3 },
  ],
};

class ErrorClassificationService {
  constructor(rules = KEYWORD_RULES) {
    this.rules = rules;
  }

  async classify(description) {
    if (!description || typeof description !== 'string' || description.trim().length === 0) {
      return {
        category: 'BESOROLATLAN',
        confidence: 0,
        source: 'validation',
        matchedKeywords: [],
      };
    }

    const normalized = normalizeText(description);
    const scores = {};
    const matchedByCategory = {};

    for (const category of KATEGORIAK) {
      if (category === 'EGYEB') continue;
      scores[category] = 0;
      matchedByCategory[category] = [];

      const categoryRules = this.rules[category] || [];
      for (const rule of categoryRules) {
        const normPhrase = normalizeText(rule.phrase);
        if (normPhrase && normalized.includes(normPhrase)) {
          scores[category] += rule.weight;
          matchedByCategory[category].push(rule.phrase);
        }
      }
    }

    // Legnagyobb pontszámú kategória keresése
    let bestCategory = 'EGYEB';
    let bestScore = 0;
    let secondScore = 0;

    for (const [category, score] of Object.entries(scores)) {
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestCategory = category;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    // Ha túl gyenge a találat, maradjon EGYEB
    if (bestScore < 2) {
      return {
        category: 'EGYEB',
        confidence: 0.2,
        source: 'keywords',
        matchedKeywords: [],
      };
    }

    // Egyszerű bizonytalanság-becslés: ha szoros a verseny, alacsonyabb confidence
    const margin = bestScore - secondScore;
    const confidence = Math.min(0.95, Math.max(0.45, Number((0.5 + margin * 0.12).toFixed(2))));

    return {
      category: bestCategory,
      confidence,
      source: 'keywords',
      matchedKeywords: matchedByCategory[bestCategory],
    };
  }

  async classifyUnclassified(contacts) {
    const results = [];

    for (const contact of contacts) {
      const description = contact.description || contact.message || '';
      const classification = await this.classify(description);

      contact.category = classification.category;
      contact.classifiedAt = new Date();
      contact.classificationSource = classification.source;
      contact.classificationConfidence = classification.confidence;

      await contact.save();

      results.push({
        id: contact.id || contact._id,
        topic: contact.topic,
        description: description.substring(0, 100),
        category: classification.category,
        confidence: classification.confidence,
        source: classification.source,
      });
    }

    return results;
  }
}

module.exports = { ErrorClassificationService, KATEGORIAK, KEYWORD_RULES };