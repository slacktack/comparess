// Every typed word must appear somewhere in the entry.
export function found(entry, query) {
  const text = `${entry.label} ${entry.category} ${entry.words}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

const PLAIN = { gvw: 'gross vehicle weight', idv: 'insured value', pii: 'personal data', sqft: 'square feet', rfid: 'RFID', icu: 'ICU', opd: 'OPD', ear: 'ear' };
export const plain = input => {
  const text = input.split('_').map(w => PLAIN[w] ?? w).join(' ');
  return text[0].toUpperCase() + text.slice(1);
};

export const LEVELS = {
  price: ['Price shown', 'A price is worked out from a published rate.'],
  facts: ['Facts to compare', 'No price is published here. These are terms read from official documents.'],
  quote: ['Priced by quote only', 'No published price or product terms were read. Ask insurers for a quote.'],
};
