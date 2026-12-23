export const SORTS = {
  premium: ['Premium, lowest first', 1],
  settlement: ['Claim settlement, highest first', -1],
  within3: ['Paid within 3 months, highest first', -1],
  incurred: ['Incurred claim ratio, highest first', -1],
  grievances: ['Grievances, fewest first', 1],
  solvency: ['Solvency, highest first', -1],
  name: ['Name', 1],
};

// Unknown values go last in either direction.
export function sortRows(rows, key) {
  const direction = SORTS[key][1];
  return [...rows].sort((a, b) => {
    const [x, y] = [a[key], b[key]];
    if (x == null || y == null) return (x == null) - (y == null) || a.name.localeCompare(b.name);
    return key === 'name' ? x.localeCompare(y) : (x - y) * direction || a.name.localeCompare(b.name);
  });
}
