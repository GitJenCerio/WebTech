import { getBookingDepositDue, resolveReservationDeposit } from '@/lib/utils/bookingDeposit';

describe('booking deposit', () => {
  it('charges 1,000 per service slot', () => {
    expect(resolveReservationDeposit(1)).toBe(1000);
    expect(resolveReservationDeposit(2)).toBe(2000);
  });

  it('uses the fixed rate for new booking deposit calculations', () => {
    expect(getBookingDepositDue({ slotIds: ['slot-1', 'slot-2'] })).toBe(2000);
  });
});