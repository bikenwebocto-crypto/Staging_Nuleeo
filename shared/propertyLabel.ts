// The one way to label a property in pickers and lists: its name, else its
// address. The address alone is often just "City, Country" and is shared by
// every unit of a building, so it can't identify a property.
export function propertyLabel(p: {
  name?: string | null;
  address?: string | null;
  unitLabel?: string | null;
}): string {
  const name = p.name?.trim();
  if (name) return name;
  const address = p.address?.trim() || "Untitled property";
  return p.unitLabel ? `${address} · Unit ${p.unitLabel}` : address;
}
