// Pure helpers for the side-by-side table, shared with the tests.
const plain = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

export const matches = (row, search) => plain(`${row.common} ${row.name}`).includes(plain(search));

export const MAX_PICKS = 4;

export const METRICS = [
  { key: 'premium', label: 'Premium for what you entered', better: 'Lower costs less.' },
  { key: 'settlement', label: 'Claims paid, 2024-25', better: 'Higher is better.', bar: true },
  { key: 'within3', label: 'Paid within 3 months, 2024-25', better: 'Higher is better.', bar: true },
  { key: 'incurred', label: 'Incurred claim ratio, 2024-25', better: 'Neither end is better: very low means little of the premium comes back in claims, above 100 means the insurer lost money.', bar: true },
  { key: 'grievances', label: 'Grievances per 10,000 claims, 2024-25', better: 'Lower is better.' },
  { key: 'solvency', label: 'Solvency, 31 March 2025', better: 'Higher is safer. The minimum allowed is 1.50.' },
];
