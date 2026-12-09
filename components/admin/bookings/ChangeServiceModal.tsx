'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { format } from 'date-fns';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Label } from '@/components/ui/Label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { getRequiredSlotCountForService } from '@/lib/serviceSlotCount';
import { mapServiceToStandardDisplay, CHOSEN_SERVICE_LABELS, getServiceTypeDisplayLabel } from '@/lib/serviceLabels';
import { useNailTechs } from '@/lib/hooks/useNailTechs';
import { formatTime12Hour } from '@/lib/utils';
import { normalizeSlotTime } from '@/lib/constants/slots';
import { findConsecutiveAvailableSlots } from '@/lib/utils/consecutiveSlots';
import type { ServiceType } from '@/lib/types';

const CHOSEN_SERVICE_OPTIONS = Object.entries(CHOSEN_SERVICE_LABELS).map(([value, label]) => ({ value, label }));

const SERVICE_TYPES: ServiceType[] = [
  'Manicure',
  'Pedicure',
  'Manicure + Pedicure',
  'Mani + Pedi Express',
  'Manicure for 2',
  'Pedicure for 2',
  'Manicure for 2 or more',
  'Pedicure for 2 or more',
  'Manicure + Pedicure for 1',
  'Manicure + Pedicure for 2',
  'Manicure + Pedicure for 2 or more',
];

interface Slot {
  _id: string;
  date: string;
  time: string;
  status: string;
  nailTechId: string;
}

interface ChangeServiceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bookingId?: string;
  /** Booking day (YYYY-MM-DD or parseable); slot picker is limited to this day */
  appointmentDate?: string;
  initialManicureTechId?: string;
  initialPedicureTechId?: string;
  currentService?: string;
  currentServiceLocation?: 'homebased_studio' | 'home_service';
  currentChosenServices?: string[];
  currentSlotCount?: number;
  onConfirm: (service: {
    type: string;
    location?: string;
    chosenServices?: string[];
    secondaryNailTechId?: string;
    newSlotIds?: string[];
  }) => Promise<void>;
  isLoading?: boolean;
}

function isSimultaneous(serviceType: string) {
  const k = serviceType.toLowerCase().trim();
  return k.includes('express') || k.includes('simultaneous');
}

function toYyyyMmDd(value: string | undefined): string {
  if (!value?.trim()) return '';
  const t = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  return format(d, 'yyyy-MM-dd');
}

export default function ChangeServiceModal({
  open,
  onOpenChange,
  bookingId,
  appointmentDate,
  initialManicureTechId,
  initialPedicureTechId,
  currentService,
  currentServiceLocation = 'homebased_studio',
  currentChosenServices = [],
  currentSlotCount = 1,
  onConfirm,
  isLoading = false,
}: ChangeServiceModalProps) {
  const { nailTechs, loading: nailTechsLoading } = useNailTechs();

  const appointmentDay = useMemo(() => toYyyyMmDd(appointmentDate), [appointmentDate]);

  const [selectedServiceType, setSelectedServiceType] = useState<string>(
    mapServiceToStandardDisplay(currentService)
  );
  const [selectedServiceLocation, setSelectedServiceLocation] = useState<'homebased_studio' | 'home_service'>(currentServiceLocation);
  const [chosenServices, setChosenServices] = useState<string[]>(currentChosenServices);
  const [error, setError] = useState<string | null>(null);

  // ── Dual-tech state (Two-Tech VIP Express) ─────────────────────
  const [manicureTechId, setManicureTechId] = useState('');
  const [pedicureTechId, setPedicureTechId] = useState('');
  const [maniSlots, setManiSlots] = useState<Slot[]>([]);
  const [pediSlots, setPediSlots] = useState<Slot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [selectedTime, setSelectedTime] = useState('');

  // ── Single-tech upgrade (needs more consecutive slots) ────────
  const [upgradeTechId, setUpgradeTechId] = useState('');
  const [allSlots, setAllSlots] = useState<Slot[]>([]);
  const [availableSlots, setAvailableSlots] = useState<Slot[]>([]);
  const [selectedSlotId, setSelectedSlotId] = useState('');

  const simultaneous = isSimultaneous(selectedServiceType);
  const requiredSlots = getRequiredSlotCountForService(selectedServiceType, selectedServiceLocation);
  const needsMoreSlots = !simultaneous && requiredSlots > currentSlotCount;
  const canChangeWithoutReschedule = !simultaneous && requiredSlots <= currentSlotCount;

  // Common times where both techs have an available slot
  const commonTimes = useMemo(() => {
    if (!simultaneous || maniSlots.length === 0 || pediSlots.length === 0) return [];
    const maniAvail = new Set(
      maniSlots.filter((s) => s.status === 'available').map((s) => s.time)
    );
    return pediSlots
      .filter((s) => s.status === 'available' && maniAvail.has(s.time))
      .map((s) => s.time)
      .sort((a, b) => normalizeSlotTime(a).localeCompare(normalizeSlotTime(b)));
  }, [simultaneous, maniSlots, pediSlots]);

  // The two slot IDs for selected common time
  const dualSlotIds = useMemo(() => {
    if (!simultaneous || !selectedTime) return [];
    const maniSlot = maniSlots.find((s) => s.time === selectedTime && s.status === 'available');
    const pediSlot = pediSlots.find((s) => s.time === selectedTime && s.status === 'available');
    if (!maniSlot || !pediSlot) return [];
    return [String(maniSlot._id), String(pediSlot._id)];
  }, [simultaneous, selectedTime, maniSlots, pediSlots]);

  const findNextConsecutiveAvailable = useCallback(
    (slots: Slot[], avail: Slot[], fromSlot: Slot, count: number): Slot[] => {
      return findConsecutiveAvailableSlots(slots, avail, fromSlot, count);
    },
    []
  );

  const compatibleSlots = useMemo(() => {
    if (!needsMoreSlots) return [];
    if (requiredSlots <= 1) return availableSlots;
    return availableSlots.filter((slot) => {
      const chain = findNextConsecutiveAvailable(allSlots, availableSlots, slot, requiredSlots);
      return chain.length >= requiredSlots;
    });
  }, [needsMoreSlots, availableSlots, allSlots, requiredSlots, findNextConsecutiveAvailable]);

  const upgradeSlotIds = useMemo(() => {
    if (!needsMoreSlots || !selectedSlotId || availableSlots.length === 0) return [];
    const first = availableSlots.find((s) => String(s._id) === selectedSlotId);
    if (!first) return [];
    if (requiredSlots === 1) return [String(first._id)];
    const chain = findNextConsecutiveAvailable(allSlots, availableSlots, first, requiredSlots);
    return chain.map((s) => String(s._id));
  }, [needsMoreSlots, selectedSlotId, availableSlots, allSlots, requiredSlots, findNextConsecutiveAvailable]);

  // Fetch slots for both techs (express)
  const fetchDualSlots = useCallback(async () => {
    if (!manicureTechId || !pedicureTechId || !appointmentDay) {
      setManiSlots([]);
      setPediSlots([]);
      setSelectedTime('');
      return;
    }
    try {
      setLoadingSlots(true);
      setError(null);
      const maniParams = new URLSearchParams({
        nailTechId: manicureTechId,
        startDate: appointmentDay,
        endDate: appointmentDay,
      });
      const pediParams = new URLSearchParams({
        nailTechId: pedicureTechId,
        startDate: appointmentDay,
        endDate: appointmentDay,
      });
      if (bookingId) {
        maniParams.set('excludeBookingId', bookingId);
        pediParams.set('excludeBookingId', bookingId);
      }
      const [maniRes, pediRes] = await Promise.all([
        fetch(`/api/slots?${maniParams.toString()}`),
        fetch(`/api/slots?${pediParams.toString()}`),
      ]);
      if (!maniRes.ok || !pediRes.ok) throw new Error('Failed to fetch slots');
      const [maniData, pediData] = await Promise.all([maniRes.json(), pediRes.json()]);
      setManiSlots(maniData.slots ?? []);
      setPediSlots(pediData.slots ?? []);
      setSelectedTime('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load slots');
      setManiSlots([]);
      setPediSlots([]);
      setSelectedTime('');
    } finally {
      setLoadingSlots(false);
    }
  }, [manicureTechId, pedicureTechId, appointmentDay, bookingId]);

  // Fetch consecutive slots for upgrade
  const fetchUpgradeSlots = useCallback(async () => {
    if (!upgradeTechId || !appointmentDay) {
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
      return;
    }
    try {
      setLoadingSlots(true);
      setError(null);
      const params = new URLSearchParams({
        nailTechId: upgradeTechId,
        startDate: appointmentDay,
        endDate: appointmentDay,
      });
      if (bookingId) params.set('excludeBookingId', bookingId);
      const res = await fetch(`/api/slots?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to fetch slots');
      const data = await res.json();
      const slots: Slot[] = data.slots ?? [];
      setAllSlots(slots);
      setAvailableSlots(slots.filter((s) => s.status === 'available'));
      setSelectedSlotId('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load slots');
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
    } finally {
      setLoadingSlots(false);
    }
  }, [upgradeTechId, appointmentDay, bookingId]);

  // Reset on open
  useEffect(() => {
    if (open) {
      const display = mapServiceToStandardDisplay(currentService);
      setSelectedServiceType(display);
      setSelectedServiceLocation(currentServiceLocation);
      setChosenServices(Array.isArray(currentChosenServices) ? currentChosenServices : []);
      setError(null);
      if (isSimultaneous(display)) {
        setManicureTechId(initialManicureTechId || '');
        setPedicureTechId(initialPedicureTechId || '');
      } else {
        setManicureTechId('');
        setPedicureTechId('');
      }
      setManiSlots([]);
      setPediSlots([]);
      setSelectedTime('');
      setUpgradeTechId(initialManicureTechId || '');
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, currentService, currentServiceLocation]);

  // Reset dual / upgrade state when service type changes
  useEffect(() => {
    if (isSimultaneous(selectedServiceType)) {
      setManicureTechId(initialManicureTechId || '');
      setPedicureTechId(initialPedicureTechId || '');
      setUpgradeTechId('');
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
    } else {
      setManicureTechId('');
      setPedicureTechId('');
      setUpgradeTechId(initialManicureTechId || '');
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
    }
    setManiSlots([]);
    setPediSlots([]);
    setSelectedTime('');
  }, [selectedServiceType, initialManicureTechId, initialPedicureTechId]);

  // Fetch dual slots
  useEffect(() => {
    if (simultaneous && manicureTechId && pedicureTechId && appointmentDay) {
      fetchDualSlots();
    }
  }, [simultaneous, manicureTechId, pedicureTechId, appointmentDay, fetchDualSlots]);

  // Fetch upgrade slots when needed
  useEffect(() => {
    if (needsMoreSlots && upgradeTechId && appointmentDay) {
      fetchUpgradeSlots();
    } else if (!needsMoreSlots) {
      setAllSlots([]);
      setAvailableSlots([]);
      setSelectedSlotId('');
    }
  }, [needsMoreSlots, upgradeTechId, appointmentDay, fetchUpgradeSlots]);

  const handleConfirm = async () => {
    setError(null);
    try {
      if (simultaneous) {
        if (!appointmentDay) {
          setError('Appointment date is missing. Re-open this booking from the bookings list or calendar.');
          return;
        }
        if (dualSlotIds.length < 2) return;
        await onConfirm({
          type: selectedServiceType,
          location: selectedServiceLocation,
          chosenServices: chosenServices.length > 0 ? chosenServices : undefined,
          secondaryNailTechId: pedicureTechId,
          newSlotIds: dualSlotIds,
        });
      } else if (needsMoreSlots) {
        if (!appointmentDay) {
          setError('Appointment date is missing. Re-open this booking from the bookings list or calendar.');
          return;
        }
        if (upgradeSlotIds.length < requiredSlots) return;
        await onConfirm({
          type: selectedServiceType,
          location: selectedServiceLocation,
          chosenServices: chosenServices.length > 0 ? chosenServices : undefined,
          newSlotIds: upgradeSlotIds,
        });
      } else {
        if (!canChangeWithoutReschedule) return;
        await onConfirm({
          type: selectedServiceType,
          location: selectedServiceLocation,
          chosenServices: chosenServices.length > 0 ? chosenServices : undefined,
        });
      }
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service');
    }
  };

  const canConfirm = simultaneous
    ? Boolean(appointmentDay) && dualSlotIds.length === 2
    : needsMoreSlots
      ? Boolean(appointmentDay) && upgradeSlotIds.length >= requiredSlots
      : canChangeWithoutReschedule;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[min(100%,36rem)] sm:max-w-xl flex flex-col">
        <DialogHeader className="shrink-0">
          <DialogTitle>Change service</DialogTitle>
          <DialogDescription>
            {simultaneous
              ? 'Update the service or tech pairing for this booking day only. Pick a time where both selected techs are available — use Reschedule if the client needs a different day.'
              : needsMoreSlots
                ? `This service needs ${requiredSlots} consecutive slots (booking currently has ${currentSlotCount}). Pick times on this appointment day.`
                : `Change the service type for this booking. Current booking has ${currentSlotCount} slot(s).`}
          </DialogDescription>
        </DialogHeader>

        <div className="overflow-y-auto flex-1 space-y-2.5 py-1 min-h-0">
          <div>
            <Label>Service location *</Label>
            <Select
              value={selectedServiceLocation}
              onValueChange={(value) => setSelectedServiceLocation(value as 'homebased_studio' | 'home_service')}
              disabled={isLoading}
            >
              <SelectTrigger className="h-9 mt-1">
                <SelectValue placeholder="Select location" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="homebased_studio">Studio</SelectItem>
                <SelectItem value="home_service">Home Service</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Service type */}
          <div>
            <Label>Service type *</Label>
            <Select value={selectedServiceType} onValueChange={setSelectedServiceType}>
              <SelectTrigger className="h-9 mt-1">
                <SelectValue placeholder="Select service" />
              </SelectTrigger>
              <SelectContent>
                {SERVICE_TYPES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {getServiceTypeDisplayLabel(s)}
                    {!isSimultaneous(s) && getRequiredSlotCountForService(s, selectedServiceLocation) > 1
                      ? ` (${getRequiredSlotCountForService(s, selectedServiceLocation)} slots)`
                      : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* ── UPGRADE: consecutive slots on appointment day ── */}
          {needsMoreSlots && (
            <>
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                Select a nail tech and the first of {requiredSlots} consecutive available slots on this day.
                If none fit, use <strong>Reschedule</strong> and choose this service there to pick another date.
              </div>

              <div>
                <Label>Nail tech *</Label>
                <Select
                  value={upgradeTechId}
                  onValueChange={setUpgradeTechId}
                  disabled={nailTechsLoading}
                >
                  <SelectTrigger className="h-9 mt-1">
                    <SelectValue placeholder="Select tech" />
                  </SelectTrigger>
                  <SelectContent>
                    {nailTechs.map((tech) => (
                      <SelectItem key={tech.id} value={tech.id}>
                        Ms. {tech.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <Label>Appointment day</Label>
                {appointmentDay ? (
                  <p className="mt-1 text-sm font-medium text-[#1c1917]">
                    {format(new Date(`${appointmentDay}T12:00:00`), 'MMM d, yyyy')}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-amber-700">
                    Appointment date is missing. Open this booking from the bookings list or calendar so the correct day
                    is loaded.
                  </p>
                )}
              </div>

              {upgradeTechId && appointmentDay && (
                <div>
                  <Label>Available time *</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Select the first slot — {requiredSlots} consecutive slots will be reserved.
                  </p>
                  {loadingSlots ? (
                    <p className="text-sm text-muted-foreground mt-1">Loading slots...</p>
                  ) : compatibleSlots.length === 0 ? (
                    <p className="text-sm text-amber-600 mt-1">
                      No {requiredSlots} consecutive available slots on this day. Use Reschedule and select{' '}
                      <strong>{getServiceTypeDisplayLabel(selectedServiceType)}</strong> to pick another date.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {compatibleSlots.map((slot) => {
                        const slotId = String(slot._id);
                        const isSelected = upgradeSlotIds.includes(slotId);
                        const isFirst = selectedSlotId === slotId;
                        return (
                          <button
                            key={slotId}
                            type="button"
                            onClick={() => setSelectedSlotId(isFirst ? '' : slotId)}
                            className={`h-9 px-3 rounded-lg border text-sm font-medium transition-all ${
                              isSelected
                                ? 'bg-[#1c1917] border-[#1c1917] text-white'
                                : 'border-[#e7e2db] bg-pearl text-[#1c1917] hover:border-[#1c1917]'
                            }`}
                          >
                            <span className="whitespace-nowrap">{formatTime12Hour(slot.time)}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* ── SIMULTANEOUS: dual tech selectors ── */}
          {simultaneous && (
            <>
              <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                Pick one nail tech for <strong>Manicure</strong> and a different one for <strong>Pedicure</strong>. Only times where both are free will appear.
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label>Manicure tech *</Label>
                  <Select
                    value={manicureTechId}
                    onValueChange={(v) => {
                      setManicureTechId(v);
                      if (v === pedicureTechId) setPedicureTechId('');
                    }}
                    disabled={nailTechsLoading}
                  >
                    <SelectTrigger className="h-9 mt-1">
                      <SelectValue placeholder="Select tech" />
                    </SelectTrigger>
                    <SelectContent>
                      {nailTechs.map((tech) => (
                        <SelectItem
                          key={tech.id}
                          value={tech.id}
                          disabled={tech.id === pedicureTechId}
                        >
                          Ms. {tech.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <Label>Pedicure tech *</Label>
                  <Select
                    value={pedicureTechId}
                    onValueChange={(v) => {
                      setPedicureTechId(v);
                      if (v === manicureTechId) setManicureTechId('');
                    }}
                    disabled={nailTechsLoading}
                  >
                    <SelectTrigger className="h-9 mt-1">
                      <SelectValue placeholder="Select tech" />
                    </SelectTrigger>
                    <SelectContent>
                      {nailTechs.map((tech) => (
                        <SelectItem
                          key={tech.id}
                          value={tech.id}
                          disabled={tech.id === manicureTechId}
                        >
                          Ms. {tech.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div>
                <Label>Appointment day</Label>
                {appointmentDay ? (
                  <p className="mt-1 text-sm font-medium text-[#1c1917]">
                    {format(new Date(`${appointmentDay}T12:00:00`), 'MMM d, yyyy')}
                  </p>
                ) : (
                  <p className="mt-1 text-xs text-amber-700">
                    Appointment date is missing. Open this booking from the bookings list or calendar so the correct day
                    is loaded.
                  </p>
                )}
              </div>

              {manicureTechId && pedicureTechId && appointmentDay && (
                <div>
                  <Label>Available time *</Label>
                  {loadingSlots ? (
                    <p className="text-sm text-muted-foreground mt-1">Loading slots...</p>
                  ) : commonTimes.length === 0 ? (
                    <p className="text-sm text-amber-600 mt-1">
                      No common available times for both techs on this date.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {commonTimes.map((time) => (
                        <button
                          key={time}
                          type="button"
                          onClick={() => setSelectedTime(selectedTime === time ? '' : time)}
                          className={`h-9 px-3 rounded-lg border text-sm font-medium transition-all ${
                            selectedTime === time
                              ? 'bg-[#1c1917] border-[#1c1917] text-white'
                              : 'border-[#e7e2db] bg-pearl text-[#1c1917] hover:border-[#1c1917]'
                          }`}
                        >
                          <span className="whitespace-nowrap">{formatTime12Hour(time)}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {selectedTime && dualSlotIds.length === 2 && (
                    <div className="mt-2 rounded-xl bg-ash-soft border border-border px-3 py-2 text-xs text-muted-foreground space-y-1">
                      <p><strong>Manicure:</strong> Ms. {nailTechs.find((t) => t.id === manicureTechId)?.name} — {formatTime12Hour(selectedTime)}</p>
                      <p><strong>Pedicure:</strong> Ms. {nailTechs.find((t) => t.id === pedicureTechId)?.name} — {formatTime12Hour(selectedTime)}</p>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {/* Specific / Add-ons (for non-simultaneous) */}
          {!simultaneous && (
            <div>
              <Label>Specific / Add-ons</Label>
              <div className="flex flex-wrap gap-2 mt-2">
                {CHOSEN_SERVICE_OPTIONS.map(({ value, label }) => (
                  <label
                    key={value}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#e7e2db] bg-pearl cursor-pointer hover:border-[#1c1917]/30 transition-colors"
                  >
                    <input
                      type="checkbox"
                      checked={chosenServices.includes(value)}
                      onChange={() =>
                        setChosenServices((prev) =>
                          prev.includes(value) ? prev.filter((s) => s !== value) : [...prev, value]
                        )
                      }
                      className="rounded border-border"
                    />
                    <span className="text-sm text-[#1c1917]">{label}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {error && (
            <p className="text-sm text-red-600" role="alert">
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="shrink-0 border-t border-border pt-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => onOpenChange(false)}
            disabled={isLoading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm || isLoading}
            loading={isLoading}
          >
            Update service
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
