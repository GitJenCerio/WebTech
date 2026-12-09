/** Map form service slugs to display labels (e.g. BIAB, Extensions) */
export const CHOSEN_SERVICE_LABELS: Record<string, string> = {
  removal: 'Removal',
  cleaning: 'Russian Manicure (Cleaning only)',
  'without-extensions': 'BIAB/Gel/Hardgel Overlay',
  'with-extensions': 'BIAB/Gel/Hardgel Overlay (With Extensions)',
  'russian-pedicure': 'Russian Pedicure with Gel Overlay',
  'nail-reconstruction': 'Nail Reconstruction',
  'pedi-cleaning': 'Russian Pedicure (Cleaning only)',
  'pedi-without-extensions': 'BIAB/Gel/Hardgel Overlay (Pedi)',
  'pedi-with-extensions': 'BIAB/Gel/Hardgel Overlay (With Extensions, Pedi)',
  'pedi-nail-reconstruction': 'Toenails Reconstruction',
  'minimal-design': '+ Minimal Design',
  'intricate-design': '+ Intricate Design',
};

/** Standard display names (no backend codes like mani_pedi on frontend) */
export const TWO_TECH_VIP_EXPRESS_LABEL = 'Two-Tech VIP Express';

export const STANDARD_SERVICE_NAMES = [
  'Manicure', 'Pedicure', 'Manicure + Pedicure',
  'Mani + Pedi Express',
  'Manicure for 2', 'Pedicure for 2',
  'Manicure for 2 or more', 'Pedicure for 2 or more',
  'Manicure + Pedicure for 1', 'Manicure + Pedicure for 2',
  'Manicure + Pedicure for 2 or more',
] as const;

/** Map legacy/backend service codes to standard display labels */
export const SLOT_SERVICE_LABELS: Record<string, string> = {
  manicure: 'Manicure',
  pedicure: 'Pedicure',
  mani_pedi: 'Manicure + Pedicure',
  mani_pedi_simultaneous: 'Mani + Pedi Express',
  home_service_2slots: 'Manicure + Pedicure for 2',
  home_service_3slots: 'Manicure + Pedicure for 1',
  russian_manicure: 'Manicure',
  russian_pedicure: 'Pedicure',
  'russian_mani_+_pedi': 'Manicure + Pedicure',
  russian_manicure_for_2: 'Manicure for 2',
  russian_pedicure_for_2: 'Pedicure for 2',
  'russian_mani_+_pedi_for_1': 'Manicure + Pedicure for 1',
  'russian_mani_+_pedi_for_2': 'Manicure + Pedicure for 2',
};

export function getChosenServicesDisplay(chosenServices: string[] | undefined): string {
  if (!chosenServices?.length) return '';
  const labels = chosenServices
    .map((s) => CHOSEN_SERVICE_LABELS[s] || s.replace(/-/g, ' '))
    .filter(Boolean);
  return labels.join(', ');
}

export function getSlotServiceDisplay(type: string | undefined): string {
  if (!type) return 'Nail Service';
  const displayName = getServiceTypeDisplayLabel(type);
  if (displayName !== type) return displayName;
  const key = type.toLowerCase().replace(/\s+/g, '_');
  return SLOT_SERVICE_LABELS[key] || type;
}

export function getServiceTypeDisplayLabel(type: string): string {
  const key = type.toLowerCase().trim().replace(/[\s_-]+/g, ' ');
  if (key.includes('express') || key.includes('simultaneous')) return TWO_TECH_VIP_EXPRESS_LABEL;
  return type;
}

/** Map any stored service value (legacy or display) to the standard display name for form/select. */
export function mapServiceToStandardDisplay(service?: string): string {
  if (!service?.trim()) return 'Manicure';
  const k = service.toLowerCase().trim().replace(/\s+/g, ' ');
  const maniPediForN = k.match(/manicure \+ pedicure for (\d+)/);
  if (maniPediForN?.[1] && Number(maniPediForN[1]) >= 2) return Number(maniPediForN[1]) > 2 ? 'Manicure + Pedicure for 2 or more' : 'Manicure + Pedicure for 2';
  const maniForN = k.match(/manicure for (\d+)/);
  if (maniForN?.[1] && Number(maniForN[1]) >= 2) return Number(maniForN[1]) > 2 ? 'Manicure for 2 or more' : 'Manicure for 2';
  const pediForN = k.match(/pedicure for (\d+)/);
  if (pediForN?.[1] && Number(pediForN[1]) >= 2) return Number(pediForN[1]) > 2 ? 'Pedicure for 2 or more' : 'Pedicure for 2';
  if (k.includes('express') || k.includes('simultaneous')) return 'Mani + Pedi Express';
  if (k.includes('mani') && k.includes('pedi')) {
    if (k.includes('2 or more')) return 'Manicure + Pedicure for 2 or more';
    if (k.includes('for 2') || k.includes('2 pax') || k.includes('2slots')) return 'Manicure + Pedicure for 2';
    if (k.includes('for 1') || k.includes('1 pax') || k.includes('3slots')) return 'Manicure + Pedicure for 1';
    return 'Manicure + Pedicure';
  }
  if (k.includes('pedicure')) return k.includes('2 or more') ? 'Pedicure for 2 or more' : (k.includes('for 2') ? 'Pedicure for 2' : 'Pedicure');
  if (k.includes('manicure')) return k.includes('2 or more') ? 'Manicure for 2 or more' : (k.includes('for 2') ? 'Manicure for 2' : 'Manicure');
  return getSlotServiceDisplay(service) || service.trim();
}
