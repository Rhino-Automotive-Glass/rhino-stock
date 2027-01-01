/** Filter only the data already authorized and rendered on the inventory page. */
export function matchesStockSearch(query: string, ...fields: (string | null)[]): boolean {
  const terms = query.trim().toLocaleLowerCase("es-MX").split(/\s+/).filter(Boolean);
  const searchable = fields.filter((field): field is string => field !== null).join(" ").toLocaleLowerCase("es-MX");
  return terms.every((term) => searchable.includes(term));
}
