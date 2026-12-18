/**
 * The address a "Lugares populares" chip commits (TG-87): its name, then its
 * street ("Parque Central, Paseo del Prado, Habana"), as a searched place is
 * committed. The chip used to commit the street alone, so a stop picked as
 * "Parque Central" was saved and shown as "Paseo del Prado, Habana". The name
 * is not repeated when the address already starts with it ("Plaza de la
 * Revolución").
 */
export function presetAddress(preset: { label: string; address: string }): string {
  const name = preset.label.trim();
  const address = preset.address.trim();
  if (!name) return address;
  if (!address || address.toLowerCase().startsWith(name.toLowerCase())) return address || name;
  return `${name}, ${address}`;
}
