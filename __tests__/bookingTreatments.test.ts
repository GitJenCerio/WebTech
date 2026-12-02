import {
  BOOKING_PACKAGES,
  PEDI_TREATMENTS,
  buildChosenTreatments,
  buildServiceLabel,
  getPediTreatment,
} from '@/lib/bookingTreatments';
import { getChosenServicesDisplay } from '@/lib/serviceLabels';

describe('booking treatments', () => {
  it('offers toenails reconstruction as a pedicure choice in the combo', () => {
    const combo = BOOKING_PACKAGES.find((pkg) => pkg.id === 'mani_pedi');
    const reconstructionPackage = BOOKING_PACKAGES.find((pkg) => pkg.id === 'pedi-nail-reconstruction');
    const treatment = PEDI_TREATMENTS.find((item) => item.id === 'pedi-nail-reconstruction');

    expect(combo).toBeDefined();
    expect(reconstructionPackage?.priceLabel).toBe('Price confirmed after assessment');
    expect(treatment?.priceLabel).toBe('Price confirmed after assessment');
    expect(
      buildChosenTreatments(combo!, 'cleaning', treatment!.id)
    ).toEqual(['cleaning', 'pedi-nail-reconstruction']);
    expect(buildServiceLabel(combo!, 'cleaning', treatment!.id)).toContain('Toenails Reconstruction');
    expect(getChosenServicesDisplay(['pedi-nail-reconstruction'])).toBe('Toenails Reconstruction');
  });

  it('keeps Russian pedicure cleaning-only at ₱1,200', () => {
    expect(getPediTreatment('pedi-cleaning')?.price).toBe(1200);
  });
});