const PROPERTY_COLORS = [
  '#8B3A62', // ciruela
  '#0F766E', // turquesa
  '#A34248', // coral oscuro
  '#5B4EA3', // índigo
  '#9A641B', // ocre
  '#236D91', // azul petróleo
  '#8A5031', // terracota
  '#70428B', // violeta
  '#3D7050', // verde bosque
  '#A04675', // frambuesa
  '#46648E', // azul pizarra
  '#8F6236', // bronce
] as const;

/** Asigna una identidad visual estable sin cambiar los colores de disponibilidad. */
export function getPropertyColor(property: { id: string; codigo?: string; colorHex?: string | null }): string {
  if (property.colorHex && /^#[0-9a-f]{6}$/i.test(property.colorHex)) {
    return property.colorHex;
  }
  const sequence = /^PRP-(\d+)$/i.exec(property.codigo || '')?.[1];
  if (sequence) {
    const number = Number(sequence);
    if (Number.isSafeInteger(number) && number > 0) {
      return PROPERTY_COLORS[(number - 1) % PROPERTY_COLORS.length];
    }
  }

  let hash = 0;
  for (const character of property.id) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return PROPERTY_COLORS[(hash >>> 0) % PROPERTY_COLORS.length];
}
