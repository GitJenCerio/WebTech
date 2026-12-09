'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import CalendarPanel from '@/components/admin/bookings/CalendarPanel';
import SlotList from '@/components/admin/bookings/SlotList';
import AvailableSlotsExport from '@/components/admin/bookings/AvailableSlotsExport';
import BookingDetailsModal from '@/components/admin/bookings/BookingDetailsModal';
import ClientProfileModal from '@/components/admin/ClientProfileModal';
import InvoiceModal from '@/components/admin/bookings/InvoiceModal';
import AddSlotModal from '@/components/admin/bookings/AddSlotModal';
import BulkManageSlotsModal, { type BulkSlotAction } from '@/components/admin/bookings/BulkManageSlotsModal';
import EditSlotModal from '@/components/admin/bookings/EditSlotModal';
import DeleteConfirmationModal from '@/components/admin/DeleteConfirmationModal';
import ReasonInputDialog from '@/components/admin/ReasonInputDialog';
import MarkCompleteModal from '@/components/admin/bookings/MarkCompleteModal';
import RescheduleSlotModal from '@/components/admin/bookings/RescheduleSlotModal';
import ChangeServiceModal from '@/components/admin/bookings/ChangeServiceModal';
import { BookingStatus } from '@/components/admin/StatusBadge';
import { useUserRole } from '@/lib/hooks/useUserRole';
import { usePricing } from '@/lib/hooks/usePricing';
import { useNailTechs } from '@/lib/hooks/useNailTechs';
import { format } from 'date-fns';
import { cleanCurrencyValue } from '@/lib/utils/currency';
import { resolveReservationDeposit } from '@/lib/utils/bookingDeposit';
import {
  getCombinedInvoiceTotal,
  hasAnyRealInvoice,
  isExpressManiPediServiceType,
  isManiPediExpressDualFromParts,
  discountAppliesToLocation,
} from '@/lib/utils/bookingInvoice';
import {
  buildExpressSegmentInvoiceItems,
  buildManiPediExpressInvoiceItems,
  expressBrandedLineDescription,
  filterInvoiceItemsToExpressSegment,
  getExpressSegmentLabels,
  maybeNormalizeManiPediExpressInvoiceItems,
} from '@/lib/utils/pricing';

function getTechIdFromQuery(searchParams: URLSearchParams): string | null {
  return searchParams.get('techId');
}

interface Slot {
  id: string;
  date?: string;
  time: string;
  status: BookingStatus;
  type?: 'regular' | 'with_squeeze_fee';
  nailTechId?: string;
  nailTechName?: string;
  primaryNailTechId?: string;
  secondaryNailTechId?: string;
  secondaryNailTechName?: string;
  clientName?: string;
  clientEmail?: string;
  clientPhone?: string;
  clientSocialMediaName?: string;
  serviceLocation?: 'homebased_studio' | 'home_service';
  service?: string;
  serviceMode?: 'single_tech' | 'simultaneous_two_techs';
  expressSegment?: 'manicure' | 'pedicure' | null;
  expressGroupId?: string | null;
  isHidden?: boolean;
  notes?: string;
  booking?: {
    id: string;
    bookingCode: string;
    customerId?: string;
    customerName?: string;
    customerEmail?: string;
    customerPhone?: string;
    customerSocialMediaName?: string;
    customerIsVIP?: boolean;
    createdAt?: string | null;
    nailTechId?: string;
    slotIds?: string[];
    expressGroupId?: string | null;
    expressSegment?: 'manicure' | 'pedicure' | null;
    partnerBookingId?: string | null;
    partnerInvoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    service?: {
      type?: string;
      mode?: 'single_tech' | 'simultaneous_two_techs';
      location?: 'homebased_studio' | 'home_service';
      chosenServices?: string[];
      secondaryNailTechId?: string;
      secondaryServiceType?: string;
      expressSegment?: 'manicure' | 'pedicure';
      address?: string;
    };
    status: string;
    paymentStatus?: string;
    pricing?: { total?: number; depositRequired?: number; paidAmount?: number };
    payment?: {
      paymentProofUrl?: string;
      completionMethod?: 'PNB' | 'CASH' | 'GCASH';
      completionReceiptUrl?: string;
    };
    clientNotes?: string;
    adminNotes?: string;
    clientPhotos?: { inspiration?: Array<{ url?: string }>; currentState?: Array<{ url?: string }> };
    clientPhotoUploadUrl?: string | null;
    clientPhotoUploadExpiresAt?: string | null;
    invoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    secondaryInvoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    completedAt?: string | null;
  } | null;
}

export default function CalendarPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const userRole = useUserRole();
  const [selectedDate, setSelectedDate] = useState(new Date());
  const [reasonDialogOpen, setReasonDialogOpen] = useState(false);
  const [pendingBookingAction, setPendingBookingAction] = useState<'cancel' | 'reschedule' | 'mark_no_show' | null>(null);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [showChangeServiceModal, setShowChangeServiceModal] = useState(false);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [changeServiceLoading, setChangeServiceLoading] = useState(false);
  const [showMarkCompleteModal, setShowMarkCompleteModal] = useState(false);
  const [isMarkingComplete, setIsMarkingComplete] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showAddSlotModal, setShowAddSlotModal] = useState(false);
  const [selectedNailTechId, setSelectedNailTechId] = useState<string>('all');

  // Sync selected tech when staff has assigned nail tech (session loads async)
  useEffect(() => {
    if (userRole.assignedNailTechId) {
      setSelectedNailTechId(userRole.assignedNailTechId);
    } else if (!userRole.assignedNailTechId && userRole.canManageAllTechs) {
      const fromQuery = searchParams.get('techId');
      if (fromQuery) setSelectedNailTechId(fromQuery);
    }
  }, [userRole.assignedNailTechId, userRole.canManageAllTechs, searchParams]);
  const [selectedBooking, setSelectedBooking] = useState<{
    id?: string;
    bookingCode?: string;
    customerId?: string;
    nailTechId?: string;
    /** YYYY-MM-DD from slot row — use for modals that must not change appointment day */
    appointmentDateIso?: string;
    nailTechName?: string;
    primaryNailTechId?: string;
    primaryNailTechName?: string;
    secondaryNailTechId?: string;
    secondaryNailTechName?: string;
    slotType?: 'regular' | 'with_squeeze_fee' | null;
    date: string;
    time: string;
    clientName: string;
    clientEmail?: string;
    clientPhone?: string;
    clientSocialMediaName?: string;
    clientIsVIP?: boolean;
    bookingCreatedAt?: string;
    service: string;
    secondaryServiceType?: string;
    serviceMode?: 'single_tech' | 'simultaneous_two_techs';
    expressSegment?: 'manicure' | 'pedicure' | null;
    expressGroupId?: string | null;
    /** Booking doc that owns manicure invoice (paired Express) */
    manicureBookingId?: string;
    /** Booking doc that owns pedicure invoice (paired Express) */
    pedicureBookingId?: string;
    chosenServices?: string[];
    serviceLocation?: 'homebased_studio' | 'home_service';
    serviceAddress?: string;
    status: BookingStatus;
    notes?: string;
    adminNotes?: string;
    paymentStatus?: string;
    slotCount?: number;
    reservationAmount?: number;
    amount?: number;
    paidAmount?: number;
    amountPaid?: number;
    depositRequired?: number;
    paymentProofUrl?: string;
    completionMethod?: 'PNB' | 'CASH' | 'GCASH';
    completionReceiptUrl?: string;
    pricing?: { total?: number; depositRequired?: number; paidAmount?: number; tipAmount?: number };
    clientPhotos?: {
      inspiration?: Array<{ url?: string }>;
      currentState?: Array<{ url?: string }>;
      afterService?: Array<{ url?: string }>;
    };
    slotTimes?: string[];
    /** Manicure invoice (canonical for Express dual UI) */
    invoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    /** Pedicure invoice (canonical for Express dual UI) */
    secondaryInvoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    completedAt?: string | null;
    clientPhotoUploadUrl?: string | null;
    clientPhotoUploadExpiresAt?: string | null;
    serviceClientType?: 'new' | 'repeat';
    clientNailHistory?: {
      hasRussianManicure?: boolean;
      hasGelOverlay?: boolean;
      hasSoftgelExtensions?: boolean;
    };
    clientHealthInfo?: {
      allergies?: string;
      nailConcerns?: string;
      nailDamageHistory?: string;
    };
    clientInspoDescription?: string;
    clientTotalBookings?: number;
  } | null>(null);
  const [showClientProfileModal, setShowClientProfileModal] = useState(false);
  const [isVerifyingPaymentProof, setIsVerifyingPaymentProof] = useState(false);
  const [isManualConfirming, setIsManualConfirming] = useState(false);
  const [isUpdatingPayment, setIsUpdatingPayment] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [invoiceTarget, setInvoiceTarget] = useState<'primary' | 'secondary'>('primary');
  const [invoiceItems, setInvoiceItems] = useState<Array<{ description: string; quantity: number; unitPrice: number; total: number }>>([]);
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceDiscountAmount, setInvoiceDiscountAmount] = useState<number>(0);
  const [discountManuallySet, setDiscountManuallySet] = useState(false);
  const [adminNotesDraft, setAdminNotesDraft] = useState('');
  const [pricingData, setPricingData] = useState<any[]>([]);
  const [pricingHeaders, setPricingHeaders] = useState<string[]>([]);
  const [pricingLoading, setPricingLoading] = useState(false);
  const [pricingError, setPricingError] = useState<string | null>(null);
  const [selectedPricingService, setSelectedPricingService] = useState('');
  const [currentQuotationId, setCurrentQuotationId] = useState<string | null>(null);

  const { getUnitPriceForService } = usePricing(pricingData, pricingHeaders);
  const { nailTechs, loading: nailTechsLoading } = useNailTechs();

  // State for slots
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState<string | null>(null);

  // State for monthly slots (for calendar display)
  const [monthlySlots, setMonthlySlots] = useState<Slot[]>([]);
  const [currentMonth, setCurrentMonth] = useState(new Date());

  // State for add slot operation
  const [addingSlots, setAddingSlots] = useState(false);
  const [addSlotsError, setAddSlotsError] = useState<string | null>(null);

  // State for editing slots
  const [showEditSlotModal, setShowEditSlotModal] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<Slot | null>(null);
  const [editingSlot, setEditingSlot] = useState(false);
  const [editSlotError, setEditSlotError] = useState<string | null>(null);

  // State for delete confirmation
  const [showDeleteConfirmation, setShowDeleteConfirmation] = useState(false);
  const [slotToDelete, setSlotToDelete] = useState<Slot | null>(null);
  const [isDeletingSlot, setIsDeletingSlot] = useState(false);

  const [showBulkManageModal, setShowBulkManageModal] = useState(false);
  const [bulkSlotsLoading, setBulkSlotsLoading] = useState(false);
  const [bulkSlotsError, setBulkSlotsError] = useState<string | null>(null);

  const [calendarView, setCalendarView] = useState<'month' | 'week' | 'day'>('month');

  const mapSlotStatus = useCallback((slot: any): BookingStatus => {
    if (slot.booking?.status === 'completed' || slot.booking?.completedAt) return 'completed';
    if (slot.booking?.status === 'pending') return 'PENDING_PAYMENT';
    if (slot.booking?.status === 'confirmed') return 'CONFIRMED';
    if (slot.booking?.status === 'cancelled') return 'CANCELLED';
    if (slot.booking?.status === 'no_show') return 'NO_SHOW';
    if (slot.status === 'blocked') return 'blocked';
    if (slot.status === 'available') return 'available';
    if (slot.status === 'confirmed') return 'CONFIRMED';
    if (slot.status === 'pending') return 'pending';
    return 'booked';
  }, []);

  const mapApiSlotToViewSlot = useCallback((slot: any): Slot => {
    const expressSegment =
      (slot.booking?.expressSegment as 'manicure' | 'pedicure' | null | undefined) ||
      (slot.booking?.service?.expressSegment as 'manicure' | 'pedicure' | undefined) ||
      null;
    const thisTechId = slot.booking?.nailTechId ? String(slot.booking.nailTechId) : undefined;
    const partnerTechId = slot.booking?.service?.secondaryNailTechId
      ? String(slot.booking.service.secondaryNailTechId)
      : undefined;
    // Always expose manicure as primary and pedicure as secondary for UI
    const manicureTechId =
      expressSegment === 'pedicure' ? partnerTechId : thisTechId;
    const pedicureTechId =
      expressSegment === 'pedicure' ? thisTechId : partnerTechId;

    return {
      id: slot.id || slot._id,
      date: slot.date,
      time: slot.time,
      status: mapSlotStatus(slot),
      type: slot.slotType,
      nailTechId: slot.nailTechId,
      primaryNailTechId: manicureTechId,
      secondaryNailTechId: pedicureTechId,
      expressSegment,
      expressGroupId: slot.booking?.expressGroupId || null,
      nailTechName: nailTechs.find((t) => t.id === slot.nailTechId)?.name,
      secondaryNailTechName: pedicureTechId
        ? nailTechs.find((t) => t.id === pedicureTechId)?.name
        : undefined,
      clientName: slot.booking?.customerName,
      clientEmail: slot.booking?.customerEmail,
      clientPhone: slot.booking?.customerPhone,
      clientSocialMediaName: slot.booking?.customerSocialMediaName,
      serviceLocation: slot.booking?.service?.location,
      service: slot.booking?.service?.type,
      serviceMode: slot.booking?.service?.mode,
      isHidden: slot.isHidden || false,
      notes: slot.notes || '',
      booking: slot.booking
        ? {
            id: slot.booking.id,
            bookingCode: slot.booking.bookingCode,
            customerId: slot.booking.customerId,
            customerName: slot.booking.customerName,
            customerEmail: slot.booking.customerEmail,
            customerPhone: slot.booking.customerPhone,
            customerSocialMediaName: slot.booking.customerSocialMediaName,
            customerIsVIP: slot.booking.customerIsVIP,
            createdAt: slot.booking.createdAt,
            nailTechId: slot.booking.nailTechId,
            slotIds: slot.booking.slotIds,
            expressGroupId: slot.booking.expressGroupId || null,
            expressSegment,
            partnerBookingId: slot.booking.partnerBookingId || null,
            partnerInvoice: slot.booking.partnerInvoice || null,
            service: slot.booking.service,
            status: slot.booking.status,
            paymentStatus: slot.booking.paymentStatus,
            pricing: slot.booking.pricing,
            payment: slot.booking.payment,
            clientPhotos: slot.booking.clientPhotos,
            clientNotes: slot.booking.clientNotes,
            adminNotes: slot.booking.adminNotes,
            clientPhotoUploadUrl: slot.booking.clientPhotoUploadUrl,
            clientPhotoUploadExpiresAt: slot.booking.clientPhotoUploadExpiresAt,
            invoice: slot.booking.invoice,
            secondaryInvoice: slot.booking.secondaryInvoice,
            completedAt: slot.booking.completedAt,
          }
        : null,
    };
  }, [mapSlotStatus, nailTechs]);

  useEffect(() => {
    const techId = getTechIdFromQuery(searchParams);
    if (techId && techId !== selectedNailTechId) {
      setSelectedNailTechId(techId);
    }
  }, [selectedNailTechId, searchParams]);

  // Fetch slots when date or nail tech changes
  useEffect(() => {
    async function fetchSlots() {
      try {
        setSlotsLoading(true);
        setSlotsError(null);
        
        const dateStr = format(selectedDate, 'yyyy-MM-dd');
        const params = new URLSearchParams({ date: dateStr });
        
        if (selectedNailTechId && selectedNailTechId !== 'all') {
          params.append('nailTechId', selectedNailTechId);
        }
        
        const response = await fetch(`/api/slots?${params}`);
        if (!response.ok) throw new Error('Failed to fetch slots');
        
        const data = await response.json();
        setSlots(data.slots.map(mapApiSlotToViewSlot));
      } catch (error: any) {
        console.error('Error fetching slots:', error);
        setSlotsError(error.message);
      } finally {
        setSlotsLoading(false);
      }
    }

    if (!nailTechsLoading) {
      fetchSlots();
    }
  }, [selectedDate, selectedNailTechId, nailTechsLoading, nailTechs, mapApiSlotToViewSlot]);

  // Fetch monthly slots for calendar display
  useEffect(() => {
    async function fetchMonthlySlots() {
      try {
        const year = currentMonth.getFullYear();
        const month = currentMonth.getMonth();
        const startDate = format(new Date(year, month, 1), 'yyyy-MM-dd');
        const endDate = format(new Date(year, month + 1, 0), 'yyyy-MM-dd');
        
        const params = new URLSearchParams({ startDate, endDate });
        
        if (selectedNailTechId && selectedNailTechId !== 'all') {
          params.append('nailTechId', selectedNailTechId);
        }
        
        const response = await fetch(`/api/slots?${params}`);
        if (!response.ok) throw new Error('Failed to fetch monthly slots');
        
        const data = await response.json();
        setMonthlySlots(data.slots.map((slot: any) => ({
          ...mapApiSlotToViewSlot(slot),
          nailTechName: undefined,
          service: undefined,
          booking: null,
        })));
      } catch (error: any) {
        console.error('Error fetching monthly slots:', error);
      }
    }

    if (!nailTechsLoading) {
      fetchMonthlySlots();
    }
  }, [currentMonth, selectedNailTechId, nailTechsLoading, mapApiSlotToViewSlot]);

  const refreshSelectedDateSlots = useCallback(async () => {
    const dateStr = format(selectedDate, 'yyyy-MM-dd');
    const params = new URLSearchParams({ date: dateStr });
    if (selectedNailTechId && selectedNailTechId !== 'all') {
      params.append('nailTechId', selectedNailTechId);
    }

    const refreshResponse = await fetch(`/api/slots?${params}`);
    if (refreshResponse.ok) {
      const refreshData = await refreshResponse.json();
      setSlots(refreshData.slots.map(mapApiSlotToViewSlot));
    }
  }, [selectedDate, selectedNailTechId, mapApiSlotToViewSlot]);

  const refreshMonthlySlots = useCallback(async () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const startDate = format(new Date(year, month, 1), 'yyyy-MM-dd');
    const endDate = format(new Date(year, month + 1, 0), 'yyyy-MM-dd');
    const params = new URLSearchParams({ startDate, endDate });
    if (selectedNailTechId && selectedNailTechId !== 'all') {
      params.append('nailTechId', selectedNailTechId);
    }
    const response = await fetch(`/api/slots?${params}`);
    if (response.ok) {
      const data = await response.json();
      setMonthlySlots(data.slots.map((slot: any) => ({
        ...mapApiSlotToViewSlot(slot),
        nailTechName: undefined,
        service: undefined,
        booking: null,
      })));
    }
  }, [currentMonth, selectedNailTechId, mapApiSlotToViewSlot]);

  const handleAddSlot = async (slotsData: Array<{
    date: string;
    time: string;
    status: BookingStatus;
    type: 'regular' | 'with_squeeze_fee';
    nailTechId: string;
    notes?: string;
  }>) => {
    try {
      setAddingSlots(true);
      setAddSlotsError(null);

      const dates = [...new Set(slotsData.map(s => s.date))];
      const times = [...new Set(slotsData.map(s => s.time))];
      const nailTechId = slotsData[0].nailTechId;
      const status = slotsData[0].status;
      const slotType = slotsData[0].type;
      const notes = slotsData[0].notes;

      const response = await fetch('/api/slots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dates,
          times,
          nailTechId,
          status,
          slotType,
          notes,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to create slots');
      }

      await refreshSelectedDateSlots();

      const year = currentMonth.getFullYear();
      const month = currentMonth.getMonth();
      const startDate = format(new Date(year, month, 1), 'yyyy-MM-dd');
      const endDate = format(new Date(year, month + 1, 0), 'yyyy-MM-dd');
      
      const monthParams = new URLSearchParams({ startDate, endDate });
      if (selectedNailTechId && selectedNailTechId !== 'all') {
        monthParams.append('nailTechId', selectedNailTechId);
      }
      
      const monthResponse = await fetch(`/api/slots?${monthParams}`);
      if (monthResponse.ok) {
        const monthData = await monthResponse.json();
        setMonthlySlots(monthData.slots.map((slot: any) => ({
          ...mapApiSlotToViewSlot(slot),
          nailTechName: undefined,
          service: undefined,
          booking: null,
        })));
      }

      setShowAddSlotModal(false);
    } catch (error: any) {
      console.error('Error creating slots:', error);
      setAddSlotsError(error.message);
    } finally {
      setAddingSlots(false);
    }
  };

  const handleEditSlot = async (slotId: string, updates: {
    date?: string;
    time?: string;
    status?: BookingStatus;
    slotType?: 'regular' | 'with_squeeze_fee';
    notes?: string;
    isHidden?: boolean;
    nailTechId?: string;
  }) => {
    try {
      setEditingSlot(true);
      setEditSlotError(null);

      const response = await fetch(`/api/slots/${slotId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || 'Failed to update slot');
      }

      const dateChanged = Boolean(updates.date && updates.date !== selectedSlot?.date);
      if (dateChanged && updates.date) {
        const [year, month, day] = updates.date.split('-').map(Number);
        const nextDate = new Date(year, month - 1, day);
        setSelectedDate(nextDate);
        if (
          nextDate.getMonth() !== currentMonth.getMonth() ||
          nextDate.getFullYear() !== currentMonth.getFullYear()
        ) {
          setCurrentMonth(new Date(year, month - 1, 1));
        }
        await refreshMonthlySlots();
      } else {
        await refreshSelectedDateSlots();
        await refreshMonthlySlots();
      }
      setShowEditSlotModal(false);
      setSelectedSlot(null);
    } catch (error: any) {
      console.error('Error updating slot:', error);
      setEditSlotError(error.message);
      throw error;
    } finally {
      setEditingSlot(false);
    }
  };

  const handleBulkSlots = async (action: BulkSlotAction, ids: string[]) => {
    try {
      setBulkSlotsLoading(true);
      setBulkSlotsError(null);

      const response = await fetch('/api/slots/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, action }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to update slots');
      }

      await refreshSelectedDateSlots();
      await refreshMonthlySlots();

      const count = data.deleted ?? data.updated ?? 0;
      const skipped = data.skipped ?? 0;
      const verb = action === 'delete' ? 'Deleted' : action === 'hide' ? 'Hidden' : 'Unhid';
      toast.success(
        skipped > 0
          ? `${verb} ${count} slot${count === 1 ? '' : 's'}. Skipped ${skipped}.`
          : `${verb} ${count} slot${count === 1 ? '' : 's'}.`
      );
      return { updated: data.updated, deleted: data.deleted, skipped };
    } catch (error: any) {
      console.error('Error applying bulk slot action:', error);
      setBulkSlotsError(error.message);
      throw error;
    } finally {
      setBulkSlotsLoading(false);
    }
  };

  const handleDeleteSlot = (slot: Slot) => {
    setSlotToDelete(slot);
    setShowDeleteConfirmation(true);
    setEditSlotError(null);
  };

  const handleConfirmDelete = async () => {
    if (!slotToDelete) return;

    try {
      setIsDeletingSlot(true);

      const response = await fetch(`/api/slots/${slotToDelete.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
      });

      if (!response.ok) {
        let error: any;
        try {
          error = await response.json();
        } catch (e) {
          error = { error: `HTTP ${response.status}` };
        }
        throw new Error(error.error || 'Failed to delete slot');
      }

      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
      setShowDeleteConfirmation(false);
      setSlotToDelete(null);
      setShowEditSlotModal(false);
      setSelectedSlot(null);
    } catch (error: any) {
      console.error('Error deleting slot:', error);
      setEditSlotError(error.message);
    } finally {
      setIsDeletingSlot(false);
    }
  };

  const handleSlotClick = (slot: Slot, slotTimesOverride?: string[]) => {
    if (slot.booking?.id && slot.clientName) {
      const bookingSlotTimes = slotTimesOverride ?? slots
        .filter((s) => s.booking?.id === slot.booking?.id)
        .map((s) => s.time)
        .filter(Boolean)
        .sort((a, b) => (a || '').localeCompare(b || '', undefined, { numeric: true }));
      const displayDate = slot.date
        ? new Date(slot.date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })
        : selectedDate.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

      const expressSegment =
        slot.expressSegment ||
        slot.booking.expressSegment ||
        slot.booking.service?.expressSegment ||
        null;
      const partnerBookingId = slot.booking.partnerBookingId || null;
      const thisTechId = slot.booking.nailTechId ? String(slot.booking.nailTechId) : slot.nailTechId;
      const partnerTechId = slot.booking.service?.secondaryNailTechId
        ? String(slot.booking.service.secondaryNailTechId)
        : slot.secondaryNailTechId;
      const manicureTechId =
        expressSegment === 'pedicure' ? partnerTechId : thisTechId;
      const pedicureTechId =
        expressSegment === 'pedicure' ? thisTechId : partnerTechId;
      const manicureBookingId =
        expressSegment === 'pedicure' && partnerBookingId
          ? partnerBookingId
          : slot.booking.id;
      const pedicureBookingId =
        expressSegment === 'pedicure'
          ? slot.booking.id
          : partnerBookingId || undefined;

      // Canonical dual invoices: invoice = manicure, secondaryInvoice = pedicure
      const thisInvoice = slot.booking.invoice || null;
      const partnerInvoice = slot.booking.partnerInvoice || null;
      const manicureInvoice =
        expressSegment === 'pedicure' ? partnerInvoice : thisInvoice;
      const pedicureInvoice =
        expressSegment === 'pedicure' ? thisInvoice : partnerInvoice;

      setSelectedBooking({
        id: slot.booking.id,
        bookingCode: slot.booking.bookingCode,
        customerId: slot.booking.customerId,
        appointmentDateIso: slot.date,
        nailTechId: thisTechId,
        nailTechName: thisTechId ? nailTechs.find((t) => t.id === thisTechId)?.name : undefined,
        primaryNailTechId: manicureTechId,
        primaryNailTechName: manicureTechId
          ? nailTechs.find((t) => t.id === manicureTechId)?.name
          : undefined,
        secondaryNailTechId: pedicureTechId,
        secondaryNailTechName: pedicureTechId
          ? nailTechs.find((t) => t.id === pedicureTechId)?.name
          : undefined,
        expressSegment,
        expressGroupId: slot.booking.expressGroupId || null,
        manicureBookingId,
        pedicureBookingId,
        date: displayDate,
        time: slot.time,
        slotTimes: bookingSlotTimes.length > 0 ? bookingSlotTimes : undefined,
        clientName: slot.clientName,
        clientEmail: slot.booking?.customerEmail,
        clientPhone: slot.booking?.customerPhone,
        clientSocialMediaName: slot.booking?.customerSocialMediaName,
        clientIsVIP: slot.booking?.customerIsVIP,
        bookingCreatedAt: slot.booking?.createdAt || undefined,
        service: slot.booking?.service?.type || slot.service || 'Nail Service',
        secondaryServiceType: slot.booking?.service?.secondaryServiceType || 'Pedicure',
        serviceMode: slot.booking?.service?.mode || (expressSegment ? 'simultaneous_two_techs' : undefined),
        chosenServices: slot.booking?.service?.chosenServices,
        serviceLocation: slot.booking?.service?.location,
        serviceAddress: slot.booking?.service?.address,
        status: slot.status,
        slotType: slot.type,
        notes: slot.booking?.clientNotes || undefined,
        paymentStatus: slot.booking.paymentStatus,
        slotCount: (slot.booking.slotIds || []).length || 1,
        reservationAmount:
          slot.booking.pricing?.depositRequired ?? resolveReservationDeposit((slot.booking.slotIds || []).length || 1),
        amount: slot.booking.pricing?.total ?? slot.booking.pricing?.paidAmount,
        paidAmount: slot.booking.pricing?.paidAmount ?? 0,
        depositRequired: slot.booking.pricing?.depositRequired,
        pricing: slot.booking.pricing,
        paymentProofUrl: slot.booking.payment?.paymentProofUrl,
        completionMethod: slot.booking.payment?.completionMethod,
        completionReceiptUrl: slot.booking.payment?.completionReceiptUrl,
        adminNotes: slot.booking?.adminNotes || '',
        clientPhotos: slot.booking?.clientPhotos,
        clientPhotoUploadUrl: slot.booking?.clientPhotoUploadUrl ?? null,
        clientPhotoUploadExpiresAt: slot.booking?.clientPhotoUploadExpiresAt ?? null,
        invoice: manicureInvoice,
        secondaryInvoice: pedicureInvoice ?? slot.booking?.secondaryInvoice ?? null,
        completedAt: (slot.booking as { completedAt?: string | null } | null)?.completedAt ?? null,
      });
      setAdminNotesDraft(slot.booking?.adminNotes || '');
      setShowModal(true);
    }
  };

  const handleViewClientProfile = () => {
    if (!selectedBooking?.customerId) return;
    setShowModal(false);
    setShowClientProfileModal(true);
  };

  const openReasonDialog = (action: 'cancel' | 'reschedule' | 'mark_no_show') => {
    setPendingBookingAction(action);
    setReasonDialogOpen(true);
  };

  const handleReasonConfirm = (reason: string) => {
    if (pendingBookingAction && selectedBooking?.id) {
      handleBookingActionWithReason(pendingBookingAction, reason);
    }
    setPendingBookingAction(null);
  };

  const handleBookingActionWithReason = async (
    action: 'cancel' | 'reschedule' | 'mark_no_show',
    reason: string
  ) => {
    if (!selectedBooking?.id) return;
    try {
      const response = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          reason,
          adminOverride: action === 'cancel',
        }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to update booking status' }));
        throw new Error(errorData.error || 'Failed to update booking status');
      }
      setShowModal(false);
      setSelectedBooking(null);
      toast.success('Booking updated');
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      console.error(`Error performing booking action (${action}):`, error);
      toast.error(error.message || 'Failed to update booking');
    }
  };

  const handleMarkCompleted = async (payload: {
    amountPaid: number;
    tipAmount: number;
    paymentMethod: 'PNB' | 'CASH' | 'GCASH';
    receiptFile: File | null;
    nailFiles: File[];
  }) => {
    if (!selectedBooking?.id) return;
    const bookingInv = {
      service: {
        type: selectedBooking.service,
        mode: selectedBooking.serviceMode,
        secondaryNailTechId: selectedBooking.secondaryNailTechId,
      },
      invoice: selectedBooking.invoice,
      secondaryInvoice: selectedBooking.secondaryInvoice,
    };
    const hasInv = hasAnyRealInvoice(bookingInv);
    const total = hasInv ? getCombinedInvoiceTotal(bookingInv) : 0;
    const currentPaid = selectedBooking.paidAmount ?? 0;
    const remaining = Math.max(0, total - currentPaid);
    const appliedToBalance = Math.min(payload.amountPaid, remaining);
    const finalPaidAmount = currentPaid + appliedToBalance;
    const currentTip = (selectedBooking as { tipAmount?: number }).tipAmount ?? 0;
    const finalTipAmount = currentTip + payload.tipAmount;
    try {
      setIsMarkingComplete(true);
      const { compressImageForUpload } = await import('@/lib/utils/compressImageForUpload');
      const receiptFile = payload.receiptFile
        ? await compressImageForUpload(payload.receiptFile)
        : null;
      const nailFiles = await Promise.all(
        payload.nailFiles.map((f) => compressImageForUpload(f))
      );

      const formData = new FormData();
      formData.append('paymentMethod', payload.paymentMethod);
      formData.append('paidAmount', String(finalPaidAmount));
      formData.append('tipAmount', String(finalTipAmount));
      if (receiptFile) {
        formData.append('receipt', receiptFile);
      }
      nailFiles.forEach((file) => formData.append('nails', file));

      const response = await fetch(`/api/bookings/${selectedBooking.id}/complete`, {
        method: 'POST',
        body: formData,
      });
      if (!response.ok) {
        const raw = await response.text();
        let message = `Failed to mark completed (${response.status})`;
        try {
          const errorData = JSON.parse(raw) as { error?: string };
          if (errorData?.error) message = errorData.error;
        } catch {
          if (raw?.trim()) message = raw.slice(0, 200);
        }
        throw new Error(message);
      }
      setShowMarkCompleteModal(false);
      setShowModal(false);
      setSelectedBooking(null);
      toast.success('Booking marked as completed');
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      toast.error(error.message || 'Failed to mark completed');
    } finally {
      setIsMarkingComplete(false);
    }
  };

  const handleBookingAction = (action: 'cancel' | 'reschedule' | 'mark_no_show' | 'mark_completed') => {
    if (action === 'mark_completed') {
      setShowMarkCompleteModal(true);
    } else if (action === 'reschedule') {
      setShowModal(false);
      setShowRescheduleModal(true);
    } else {
      openReasonDialog(action);
    }
  };

  const handleChangeService = () => {
    setShowModal(false);
    setShowChangeServiceModal(true);
  };

  const handleChangeServiceConfirm = async (service: { type: string; location?: string; chosenServices?: string[]; secondaryNailTechId?: string; newSlotIds?: string[] }) => {
    if (!selectedBooking?.id) return;
    setChangeServiceLoading(true);
    try {
      const response = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_service',
          service: { type: service.type, location: service.location, chosenServices: service.chosenServices },
          secondaryNailTechId: service.secondaryNailTechId || undefined,
          newSlotIds: service.newSlotIds || undefined,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to update service');
      }
      toast.success('Service updated');
      setShowChangeServiceModal(false);
      setSelectedBooking(null);
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (e: any) {
      toast.error(e.message || 'Failed to update service');
      throw e;
    } finally {
      setChangeServiceLoading(false);
    }
  };

  const handleRescheduleConfirm = async (
    newSlotIds: string[],
    reason?: string,
    opts?: { primaryNailTechId?: string; secondaryNailTechId?: string; serviceType?: string }
  ) => {
    if (!selectedBooking?.id) return;
    setRescheduleLoading(true);
    try {
      const response = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reschedule_to',
          newSlotIds,
          reason: reason || undefined,
          primaryNailTechId: opts?.primaryNailTechId || undefined,
          secondaryNailTechId: opts?.secondaryNailTechId || undefined,
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to reschedule');
      }

      if (opts?.serviceType) {
        const isExpress =
          opts.serviceType.toLowerCase().includes('express') ||
          opts.serviceType.toLowerCase().includes('simultaneous');
        const serviceRes = await fetch(`/api/bookings/${selectedBooking.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'update_service',
            service: {
              type: opts.serviceType,
              location: selectedBooking.serviceLocation,
            },
            secondaryNailTechId: isExpress ? opts.secondaryNailTechId : undefined,
            newSlotIds: isExpress ? newSlotIds : undefined,
          }),
        });
        if (!serviceRes.ok) {
          const data = await serviceRes.json().catch(() => ({}));
          throw new Error(data.error || 'Rescheduled, but failed to update service type');
        }
      }

      toast.success(opts?.serviceType ? 'Booking rescheduled and service updated' : 'Booking rescheduled');
      setShowRescheduleModal(false);
      setSelectedBooking(null);
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (e: any) {
      toast.error(e.message || 'Failed to reschedule');
      throw e;
    } finally {
      setRescheduleLoading(false);
    }
  };

  const handleVerifyPaymentProof = async () => {
    if (!selectedBooking?.id) return;

    try {
      setIsVerifyingPaymentProof(true);

      const depositAmount = selectedBooking.reservationAmount ?? resolveReservationDeposit(selectedBooking.slotCount || 1);
      const paymentRes = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_payment',
          paidAmount: depositAmount,
          tipAmount: 0,
        }),
      });

      if (!paymentRes.ok) {
        const errorData = await paymentRes.json().catch(() => ({ error: 'Failed to update payment' }));
        throw new Error(errorData.error || 'Failed to update payment');
      }

      const confirmRes = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'confirm' }),
      });

      if (!confirmRes.ok) {
        const errorData = await confirmRes.json().catch(() => ({ error: 'Failed to confirm booking' }));
        throw new Error(errorData.error || 'Failed to confirm booking');
      }

      setSelectedBooking((prev) =>
        prev
          ? {
              ...prev,
              status: 'CONFIRMED',
              paymentStatus: 'paid',
            }
          : prev
      );

      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      console.error('Error verifying payment proof:', error);
      toast.error(error.message || 'Failed to verify payment proof');
    } finally {
      setIsVerifyingPaymentProof(false);
    }
  };

  const handleUpdatePayment = async (paidAmount: number, tipAmount: number) => {
    if (!selectedBooking?.id) return;
    try {
      setIsUpdatingPayment(true);
      const res = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_payment',
          paidAmount,
          tipAmount,
        }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: 'Failed to update payment' }));
        throw new Error(errorData.error || 'Failed to update payment');
      }
      const data = await res.json();
      setSelectedBooking((prev) =>
        prev
          ? {
              ...prev,
              paymentStatus: data.booking?.paymentStatus ?? prev.paymentStatus,
              amountPaid: data.booking?.pricing?.paidAmount ?? paidAmount,
              pricing: {
                ...prev.pricing,
                paidAmount: data.booking?.pricing?.paidAmount ?? paidAmount,
                tipAmount: data.booking?.pricing?.tipAmount ?? tipAmount,
              },
            }
          : prev
      );
      toast.success('Payment updated');
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      toast.error(error.message || 'Failed to update payment');
      throw error;
    } finally {
      setIsUpdatingPayment(false);
    }
  };

  const handleManualConfirmPayment = async (amountPaid: number) => {
    if (!selectedBooking?.id) return;
    try {
      setIsManualConfirming(true);
      const res = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'manual_confirm',
          paidAmount: amountPaid,
          tipAmount: 0,
        }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ error: 'Failed to confirm' }));
        throw new Error(errorData.error || 'Failed to confirm');
      }
      const data = await res.json();
      setSelectedBooking((prev) =>
        prev
          ? {
              ...prev,
              status: 'CONFIRMED',
              paymentStatus: data.booking?.paymentStatus ?? 'paid',
              paidAmount: data.booking?.pricing?.paidAmount ?? amountPaid,
            }
          : prev
      );
      toast.success('Booking confirmed. Amount paid set to PHP ' + amountPaid.toLocaleString());
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      toast.error(error.message || 'Failed to confirm');
    } finally {
      setIsManualConfirming(false);
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedBooking?.id) return;
    try {
      const response = await fetch(`/api/bookings/${selectedBooking.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_notes',
          adminNotes: adminNotesDraft,
        }),
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to save notes' }));
        throw new Error(errorData.error || 'Failed to save notes');
      }
      setSelectedBooking((prev) =>
        prev ? { ...prev, adminNotes: adminNotesDraft } : prev
      );
      toast.success('Notes saved');
      await refreshSelectedDateSlots();
    } catch (error: any) {
      console.error('Error saving notes:', error);
      toast.error(error.message || 'Failed to save notes');
    }
  };

  const activeInvoiceTechId = useMemo(() => {
    if (!selectedBooking) return undefined;
    if (
      isManiPediExpressDualFromParts(
        selectedBooking.service,
        selectedBooking.secondaryNailTechId,
        selectedBooking.serviceMode
      )
    ) {
      return invoiceTarget === 'secondary'
        ? selectedBooking.secondaryNailTechId
        : selectedBooking.primaryNailTechId || selectedBooking.nailTechId;
    }
    return selectedBooking.nailTechId;
  }, [selectedBooking, invoiceTarget]);

  const invoiceSubtitle = useMemo(() => {
    if (
      !selectedBooking ||
      !isManiPediExpressDualFromParts(
        selectedBooking.service,
        selectedBooking.secondaryNailTechId,
        selectedBooking.serviceMode
      )
    ) {
      return undefined;
    }
    const { primary, secondary } = getExpressSegmentLabels(selectedBooking.secondaryServiceType);
    const base = invoiceTarget === 'secondary' ? secondary : primary;
    const label = expressBrandedLineDescription(base);
    const techName =
      invoiceTarget === 'secondary'
        ? selectedBooking.secondaryNailTechName
        : selectedBooking.primaryNailTechName || selectedBooking.nailTechName;
    return `${label} · Ms. ${techName || '—'}`;
  }, [selectedBooking, invoiceTarget]);

  const suggestedDiscountAmount = useMemo(() => {
    if (!discountAppliesToLocation(selectedBooking?.serviceLocation)) return 0;
    const subtotal = invoiceItems.reduce((sum, item) => sum + (item.total || 0), 0);
    const rate =
      typeof activeInvoiceTechId === 'string'
        ? (nailTechs.find((t) => t.id === activeInvoiceTechId)?.discount || 0)
        : 0;
    return Math.round(subtotal * (rate / 100));
  }, [invoiceItems, nailTechs, activeInvoiceTechId, selectedBooking?.serviceLocation]);

  useEffect(() => {
    if (discountManuallySet) return;
    if (invoiceDiscountAmount !== suggestedDiscountAmount) {
      setInvoiceDiscountAmount(suggestedDiscountAmount);
    }
  }, [invoiceItems, nailTechs, activeInvoiceTechId, suggestedDiscountAmount, discountManuallySet, invoiceDiscountAmount]);

  // Fetch latest booking when details modal opens so we have fresh invoice data and admin notes
  useEffect(() => {
    if (!showModal || !selectedBooking?.id) return;
    let cancelled = false;
    fetch(`/api/bookings/${selectedBooking.id}`)
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (cancelled || !data?.booking) return;
        const b = data.booking;
        const partner = data.partnerBooking;
        const freshAdminNotes = b.adminNotes ?? '';
        setAdminNotesDraft(freshAdminNotes);
        setSelectedBooking((prev) => {
          if (!prev) return null;
          const segment =
            prev.expressSegment ||
            b.service?.expressSegment ||
            null;
          const paired = Boolean(b.expressGroupId && partner?.id);
          const manicureInvoice = paired
            ? segment === 'pedicure'
              ? partner?.invoice ?? prev.invoice
              : b.invoice ?? prev.invoice
            : b.invoice ?? prev.invoice;
          const pedicureInvoice = paired
            ? segment === 'pedicure'
              ? b.invoice ?? prev.secondaryInvoice
              : partner?.invoice ?? prev.secondaryInvoice
            : b.secondaryInvoice ?? prev.secondaryInvoice;
          const manicureBookingId = paired
            ? segment === 'pedicure'
              ? partner.id
              : b.id
            : prev.manicureBookingId;
          const pedicureBookingId = paired
            ? segment === 'pedicure'
              ? b.id
              : partner.id
            : prev.pedicureBookingId;

          return {
            ...prev,
            expressSegment: segment,
            expressGroupId: b.expressGroupId ?? prev.expressGroupId,
            manicureBookingId,
            pedicureBookingId,
            invoice: manicureInvoice,
            secondaryInvoice: pedicureInvoice,
            secondaryServiceType: b.service?.secondaryServiceType ?? prev.secondaryServiceType,
            serviceMode: b.service?.mode ?? prev.serviceMode ?? (paired ? 'simultaneous_two_techs' : prev.serviceMode),
            paymentStatus: b.paymentStatus ?? prev.paymentStatus,
            adminNotes: freshAdminNotes,
            completedAt: b.completedAt ?? prev.completedAt,
            clientPhotoUploadUrl: b.clientPhotoUploadUrl ?? prev.clientPhotoUploadUrl,
            clientPhotoUploadExpiresAt: b.clientPhotoUploadExpiresAt ?? prev.clientPhotoUploadExpiresAt,
            amountPaid: b.pricing?.paidAmount ?? prev.amountPaid ?? prev.paidAmount ?? prev.pricing?.paidAmount,
            pricing: b.pricing ?? prev.pricing,
            serviceAddress: b.service?.address ?? prev.serviceAddress,
          };
        });
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [showModal, selectedBooking?.id]);

  // Fetch customer profile data when modal opens to show new/repeat status and nail history
  useEffect(() => {
    if (!showModal || !selectedBooking?.customerId) return;
    let cancelled = false;
    fetch(`/api/customers/${selectedBooking.customerId}`)
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (cancelled || !data?.customer) return;
        const c = data.customer;
        setSelectedBooking((prev) => prev ? {
          ...prev,
          serviceClientType: c.clientType === 'NEW' ? 'new' : c.clientType === 'REPEAT' ? 'repeat' : prev.serviceClientType,
          clientNailHistory: c.nailHistory ?? prev.clientNailHistory,
          clientHealthInfo: c.healthInfo ?? prev.clientHealthInfo,
          clientInspoDescription: c.inspoDescription ?? prev.clientInspoDescription,
          clientTotalBookings: c.totalBookings ?? prev.clientTotalBookings,
        } : null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [showModal, selectedBooking?.customerId]);

  const handleCreateInvoice = async (target: 'primary' | 'secondary' = 'primary') => {
    if (!selectedBooking?.id) return;
    setInvoiceTarget(target);
    setInvoiceError(null);
    setInvoiceNotes('');
    setInvoiceDiscountAmount(0);
    setDiscountManuallySet(false);
    setInvoiceItems([]);
    setCurrentQuotationId(null);
    setSelectedPricingService('');
    setShowInvoiceModal(true);

    let pricingRows: any[] = [];
    let pricingHdrs: string[] = [];

    try {
      setPricingLoading(true);
      setPricingError(null);
      const pricingRes = await fetch('/api/quotation/pricing');
      const pricingJson = await pricingRes.json();
      if (pricingRes.ok && pricingJson.available) {
        pricingRows = pricingJson.pricing || [];
        pricingHdrs = pricingJson.headers || [];
        setPricingData(pricingRows);
        setPricingHeaders(pricingHdrs);
      } else {
        setPricingError(pricingJson.error || 'Pricing data not available');
      }
    } catch (error: any) {
      setPricingError(error.message || 'Failed to load pricing');
    } finally {
      setPricingLoading(false);
    }

    const dualExpress = isManiPediExpressDualFromParts(
      selectedBooking.service,
      selectedBooking.secondaryNailTechId,
      selectedBooking.serviceMode
    );
    const segment = dualExpress && target === 'secondary' ? 'secondary' : 'primary';
    const pairedExpress = Boolean(
      selectedBooking.expressGroupId &&
        selectedBooking.manicureBookingId &&
        selectedBooking.pedicureBookingId
    );
    const bookingIdForInvoice = pairedExpress
      ? target === 'secondary'
        ? selectedBooking.pedicureBookingId!
        : selectedBooking.manicureBookingId!
      : selectedBooking.id!;

    let loadedQuotation = false;
    try {
      const bookingRes = await fetch(`/api/bookings/${bookingIdForInvoice}`);
      if (bookingRes.ok) {
        const bookingData = await bookingRes.json();
        const b = bookingData?.booking;
        // Paired Express: each booking doc has its own invoice slice only
        const quotationId = pairedExpress
          ? b?.invoice?.quotationId
          : dualExpress
            ? target === 'secondary'
              ? b?.secondaryInvoice?.quotationId
              : b?.invoice?.quotationId
            : b?.invoice?.quotationId;
        if (quotationId) {
          const quoteRes = await fetch(`/api/quotations/${quotationId}`);
          if (quoteRes.ok) {
            const quoteData = await quoteRes.json();
            const quotation = quoteData?.quotation;
            if (quotation) {
              loadedQuotation = true;
              setCurrentQuotationId(quotation._id || quotation.id);
              let rawItems = (quotation.items || []).map((item: any) => ({
                description: item.description || '',
                quantity: item.quantity || 1,
                unitPrice: item.unitPrice || 0,
                total: item.total || 0,
              }));
              if (dualExpress && !pairedExpress) {
                rawItems = maybeNormalizeManiPediExpressInvoiceItems(
                  selectedBooking.service,
                  rawItems,
                  pricingRows,
                  pricingHdrs,
                  cleanCurrencyValue
                );
                rawItems = filterInvoiceItemsToExpressSegment(
                  rawItems,
                  segment,
                  b?.service?.secondaryServiceType ?? selectedBooking.secondaryServiceType
                );
              }
              setInvoiceItems(rawItems);
              setInvoiceNotes(quotation.notes || '');
              setInvoiceDiscountAmount(quotation.discountAmount || 0);
              setDiscountManuallySet(true);
            }
          }
        }
      }
    } catch (error: any) {
      console.error('Failed to load existing quotation:', error);
    }

    if (!loadedQuotation && dualExpress) {
      const segItems = buildExpressSegmentInvoiceItems(
        pricingRows,
        pricingHdrs,
        cleanCurrencyValue,
        segment,
        selectedBooking.secondaryServiceType
      );
      if (segItems.length > 0) setInvoiceItems(segItems);
    } else if (
      !loadedQuotation &&
      isExpressManiPediServiceType(selectedBooking.service) &&
      pricingRows.length > 0 &&
      !dualExpress
    ) {
      const split = buildManiPediExpressInvoiceItems(pricingRows, pricingHdrs, cleanCurrencyValue);
      if (split.length > 0) setInvoiceItems(split);
    }
  };

  const handleAddInvoiceItemFromPricing = (serviceName?: string) => {
    const name = serviceName ?? selectedPricingService;
    if (!name) return;
    const unitPrice = getUnitPriceForService(name) ?? 0;
    const description = name;
    setInvoiceItems([
      ...invoiceItems,
      { description, quantity: 1, unitPrice, total: unitPrice },
    ]);
    setSelectedPricingService('');
  };

  const handleSaveInvoice = async () => {
    if (!selectedBooking?.id) return;
    if (invoiceItems.length === 0 || invoiceItems.some((i) => !i.description.trim())) {
      setInvoiceError('Please add at least one item with a description.');
      return;
    }

    try {
      setInvoiceSaving(true);
      setInvoiceError(null);

      const dualExpress = isManiPediExpressDualFromParts(
        selectedBooking.service,
        selectedBooking.secondaryNailTechId,
        selectedBooking.serviceMode
      );
      const pairedExpress = Boolean(
        selectedBooking.expressGroupId &&
          selectedBooking.manicureBookingId &&
          selectedBooking.pedicureBookingId
      );
      const nailTechIdForSave = dualExpress
        ? invoiceTarget === 'secondary'
          ? selectedBooking.secondaryNailTechId
          : selectedBooking.primaryNailTechId || selectedBooking.nailTechId
        : selectedBooking.nailTechId;
      const bookingIdForSave = pairedExpress
        ? invoiceTarget === 'secondary'
          ? selectedBooking.pedicureBookingId!
          : selectedBooking.manicureBookingId!
        : selectedBooking.id!;
      const squeezeInFee =
        dualExpress && invoiceTarget === 'secondary'
          ? 0
          : selectedBooking?.slotType === 'with_squeeze_fee'
            ? 500
            : 0;

      const response = await fetch(`/api/bookings/${bookingIdForSave}/invoice`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nailTechId: nailTechIdForSave,
          items: invoiceItems.map((item) => ({
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            total: item.total,
          })),
          notes: invoiceNotes,
          discountRate:
            discountAppliesToLocation(selectedBooking?.serviceLocation) &&
            typeof nailTechIdForSave === 'string'
              ? (nailTechs.find((t) => t.id === nailTechIdForSave)?.discount || 0)
              : 0,
          discountAmount: discountAppliesToLocation(selectedBooking?.serviceLocation)
            ? invoiceDiscountAmount
            : 0,
          squeezeInFee,
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to create invoice' }));
        throw new Error(errorData.error || 'Failed to create invoice');
      }

      const data = await response.json();
      setCurrentQuotationId(data?.quotation?._id || data?.quotation?.id || currentQuotationId);
      toast.success(currentQuotationId ? 'Invoice updated successfully.' : 'Invoice created successfully.');
      setShowInvoiceModal(false);
      if (selectedBooking && data?.booking) {
        const savedInvoice = data.booking.invoice ?? null;
        if (pairedExpress) {
          setSelectedBooking({
            ...selectedBooking,
            invoice:
              invoiceTarget === 'primary'
                ? savedInvoice
                : selectedBooking.invoice,
            secondaryInvoice:
              invoiceTarget === 'secondary'
                ? savedInvoice
                : selectedBooking.secondaryInvoice,
          });
        } else {
          setSelectedBooking({
            ...selectedBooking,
            invoice: data.booking.invoice ?? selectedBooking.invoice,
            secondaryInvoice: data.booking.secondaryInvoice ?? selectedBooking.secondaryInvoice,
            pricing: data.booking.pricing ?? selectedBooking.pricing,
          });
        }
      }
      await refreshSelectedDateSlots();
      await refreshMonthlySlots();
    } catch (error: any) {
      console.error('Error creating invoice:', error);
      setInvoiceError(error.message || 'Failed to create invoice');
    } finally {
      setInvoiceSaving(false);
    }
  };

  return (
    <div className="w-full min-w-0 overflow-x-hidden">
      {/* Error Message */}
      {slotsError && (
        <div className="alert alert-danger alert-dismissible fade show" role="alert">
          <i className="bi bi-exclamation-triangle me-2"></i>
          {slotsError}
          <button type="button" className="btn-close" onClick={() => setSlotsError(null)}></button>
        </div>
      )}

      {/* Calendar Panel + Slot List - stack on xs/sm, side-by-side on lg+ */}
      <div className="flex flex-col lg:flex-row gap-4 lg:gap-3" style={{ alignItems: 'stretch' }}>
        <div className="w-full lg:flex-[2] xl:flex-[3] flex min-w-0 order-2 lg:order-1">
          <div className="w-full" style={{ minHeight: 0 }}>
          <CalendarPanel
            selectedDate={selectedDate}
            onDateSelect={setSelectedDate}
            onViewChange={setCalendarView}
            currentMonth={currentMonth}
            onMonthChange={setCurrentMonth}
            slots={monthlySlots}
            daySlots={slots}
            onSlotClick={(slot) => {
              const s = slot as Slot;
              if (s.booking?.id && s.clientName) {
                handleSlotClick(s);
                return;
              }
              setSelectedSlot(s);
              setShowEditSlotModal(true);
              setEditSlotError(null);
            }}
            onAddAvailability={userRole.canManageSlots ? () => {
              setAddSlotsError(null);
              setShowAddSlotModal(true);
            } : undefined}
            onBulkManage={userRole.canManageSlots ? () => {
              setBulkSlotsError(null);
              setShowBulkManageModal(true);
            } : undefined}
            nailTechs={nailTechs}
            selectedNailTechId={selectedNailTechId}
            onNailTechChange={setSelectedNailTechId}
            showNailTechFilter={userRole.canManageAllTechs && !nailTechsLoading}
          />
          </div>
        </div>

        {/* Slot List - hidden in day view (slots shown in calendar panel) */}
        {calendarView !== 'day' && (
        <div className="w-full lg:flex-1 flex min-w-0 order-1 lg:order-2">
          <div className="w-full" style={{ minHeight: 0 }}>
          {slotsLoading ? (
            <div className="rounded-2xl border border-[#e7e2db] bg-white flex items-center justify-center min-h-[400px]">
              <div className="text-center py-5">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#1c1917] border-t-transparent mx-auto" role="status" aria-label="Loading" />
                <p className="mt-2 text-sm text-gray-500">Loading slots...</p>
              </div>
            </div>
          ) : (
            <SlotList
              date={selectedDate}
              emptyStateFiltered={!!(selectedNailTechId && selectedNailTechId !== 'all')}
              slots={slots.map((slot) => ({
                ...slot,
                slotType: slot.type,
                nailTechRole: nailTechs.find((t) => t.id === slot.nailTechId)?.role,
                serviceLocation: (slot as Slot).booking?.service?.location as 'homebased_studio' | 'home_service' | undefined,
              }))}
              onSlotClick={(slot) => handleSlotClick(slot as Slot)}
              onView={(slot) => handleSlotClick(slot as Slot)}
              onEdit={(slot) => {
                setSelectedSlot(slot as Slot);
                setShowEditSlotModal(true);
                setEditSlotError(null);
              }}
              onCancel={userRole.canManageSlots ? (slot) => {
                const s = slot as Slot;
                const bookingStatus = s.booking?.status;
                if (s.booking?.id && (bookingStatus === 'pending' || bookingStatus === 'confirmed')) {
                  handleSlotClick(s);
                  return;
                }

                if (s.status !== 'available') {
                  setEditSlotError('Only available slots can be deleted. Use booking actions for active bookings.');
                  return;
                }

                handleDeleteSlot(s);
              } : undefined}
              onBulkManage={userRole.canManageSlots ? () => {
                setBulkSlotsError(null);
                setShowBulkManageModal(true);
              } : undefined}
            />
          )}
          </div>
        </div>
        )}
      </div>

      {/* Shareable Available Slots - downloadable summary to send to clients */}
      <AvailableSlotsExport />

      {/* Booking Details Modal */}
      <BookingDetailsModal
        show={showModal}
        onHide={() => {
          setShowModal(false);
          setSelectedBooking(null);
        }}
        booking={selectedBooking}
        onViewClient={selectedBooking?.customerId ? handleViewClientProfile : undefined}
        adminNotesDraft={adminNotesDraft}
        onAdminNotesChange={setAdminNotesDraft}
        onSaveNotes={handleSaveNotes}
        onMarkComplete={() => {
          handleBookingAction('mark_completed');
        }}
        onCancel={() => {
          handleBookingAction('cancel');
        }}
        onReschedule={() => {
          handleBookingAction('reschedule');
        }}
        onChangeService={handleChangeService}
        onMarkNoShow={() => {
          handleBookingAction('mark_no_show');
        }}
        onCreateInvoice={handleCreateInvoice}
        onVerifyPaymentProof={handleVerifyPaymentProof}
        isVerifyingPaymentProof={isVerifyingPaymentProof}
        onManualConfirmPayment={handleManualConfirmPayment}
        isManualConfirming={isManualConfirming}
        onUpdatePayment={handleUpdatePayment}
        isUpdatingPayment={isUpdatingPayment}
        onLinkGenerated={(url, expiresAt) => {
          setSelectedBooking((prev) => prev ? { ...prev, clientPhotoUploadUrl: url, clientPhotoUploadExpiresAt: expiresAt } : prev);
        }}
      />

      <ClientProfileModal
        open={showClientProfileModal}
        onOpenChange={(open) => {
          setShowClientProfileModal(open);
          if (!open && selectedBooking) setShowModal(true);
        }}
        customerId={selectedBooking?.customerId}
      />

      <RescheduleSlotModal
        open={showRescheduleModal}
        onOpenChange={setShowRescheduleModal}
        bookingId={selectedBooking?.id ?? ''}
        nailTechId={selectedBooking?.nailTechId ?? ''}
        initialManicureNailTechId={selectedBooking?.primaryNailTechId ?? selectedBooking?.nailTechId}
        initialPedicureNailTechId={selectedBooking?.secondaryNailTechId}
        currentService={selectedBooking?.service}
        currentServiceLocation={selectedBooking?.serviceLocation}
        onConfirm={handleRescheduleConfirm}
        isLoading={rescheduleLoading}
      />
      <ChangeServiceModal
        open={showChangeServiceModal}
        onOpenChange={(o) => {
          setShowChangeServiceModal(o);
          if (!o && selectedBooking) setShowModal(true);
        }}
        bookingId={selectedBooking?.id}
        appointmentDate={selectedBooking?.appointmentDateIso}
        initialManicureTechId={selectedBooking?.primaryNailTechId ?? selectedBooking?.nailTechId}
        initialPedicureTechId={selectedBooking?.secondaryNailTechId}
        currentService={selectedBooking?.service}
        currentServiceLocation={selectedBooking?.serviceLocation}
        currentChosenServices={selectedBooking?.chosenServices}
        currentSlotCount={selectedBooking?.slotCount ?? 1}
        onConfirm={handleChangeServiceConfirm}
        isLoading={changeServiceLoading}
      />

      <ReasonInputDialog
        open={reasonDialogOpen}
        onOpenChange={(open) => {
          setReasonDialogOpen(open);
          if (!open) setPendingBookingAction(null);
        }}
        title={
          pendingBookingAction === 'cancel'
            ? 'Cancel booking'
            : pendingBookingAction === 'reschedule'
              ? 'Reschedule booking'
              : 'Mark as no show'
        }
        description={
          pendingBookingAction === 'cancel'
            ? 'Please enter the reason for cancelling this booking.'
            : pendingBookingAction === 'reschedule'
              ? 'Please enter the reason for rescheduling this booking.'
              : 'Please enter the reason for marking this as no show.'
        }
        placeholder="Enter reason..."
        confirmLabel={pendingBookingAction === 'reschedule' ? 'Reschedule' : 'Confirm'}
        onConfirm={handleReasonConfirm}
      />

      <MarkCompleteModal
        open={showMarkCompleteModal}
        onOpenChange={setShowMarkCompleteModal}
        balanceDue={
          selectedBooking
            ? Math.max(
                0,
                getCombinedInvoiceTotal({
                  service: {
                    type: selectedBooking.service,
                    mode: selectedBooking.serviceMode,
                    secondaryNailTechId: selectedBooking.secondaryNailTechId,
                  },
                  invoice: selectedBooking.invoice,
                  secondaryInvoice: selectedBooking.secondaryInvoice,
                }) - (selectedBooking.paidAmount ?? 0)
              )
            : 0
        }
        onConfirm={handleMarkCompleted}
        isLoading={isMarkingComplete}
      />

      <InvoiceModal
        show={showInvoiceModal}
        booking={selectedBooking}
        invoiceError={invoiceError}
        invoiceItems={invoiceItems}
        invoiceNotes={invoiceNotes}
        invoiceSaving={invoiceSaving}
        currentQuotationId={currentQuotationId}
        invoiceDiscountAmount={invoiceDiscountAmount}
        suggestedDiscountAmount={suggestedDiscountAmount}
        invoiceSubtitle={invoiceSubtitle}
        includeDepositPaid={invoiceTarget !== 'secondary'}
        pricingData={pricingData}
        selectedPricingService={selectedPricingService}
        pricingLoading={pricingLoading}
        pricingError={pricingError}
        onClose={() => setShowInvoiceModal(false)}
        onSelectedPricingServiceChange={setSelectedPricingService}
        onInvoiceItemsChange={setInvoiceItems}
        onInvoiceNotesChange={setInvoiceNotes}
        onInvoiceDiscountAmountChange={(amount) => {
          setInvoiceDiscountAmount(amount);
          setDiscountManuallySet(true);
        }}
        onAddFromPricing={handleAddInvoiceItemFromPricing}
        onSave={handleSaveInvoice}
      />

      <BulkManageSlotsModal
        show={showBulkManageModal}
        onHide={() => {
          if (!bulkSlotsLoading) {
            setShowBulkManageModal(false);
            setBulkSlotsError(null);
          }
        }}
        onApply={handleBulkSlots}
        selectedDate={selectedDate}
        nailTechs={userRole.canManageAllTechs ? nailTechs : nailTechs.filter((t) => t.id === userRole.assignedNailTechId)}
        defaultNailTechId={selectedNailTechId}
        isLoading={bulkSlotsLoading}
        error={bulkSlotsError}
      />

      {/* Add Slot Modal */}
      {showAddSlotModal && (
        <>
          <AddSlotModal
            show={showAddSlotModal}
            onHide={() => {
              if (!addingSlots) {
                setShowAddSlotModal(false);
                setAddSlotsError(null);
              }
            }}
            onAdd={handleAddSlot}
            selectedDate={selectedDate}
            nailTechs={userRole.canManageAllTechs ? nailTechs : nailTechs.filter((t) => t.id === userRole.assignedNailTechId)}
            defaultNailTechId={userRole.assignedNailTechId ?? undefined}
            existingSlots={slots
              .filter((slot): slot is Slot & { date: string; nailTechId: string } =>
                !!slot.date && !!slot.nailTechId
              )
              .map((slot) => ({
                date: slot.date,
                time: slot.time,
                nailTechId: slot.nailTechId,
              }))}
          />
          {addingSlots && (
            <div 
              style={{
                position: 'fixed',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                backgroundColor: 'rgba(0,0,0,0.7)',
                zIndex: 2000,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <div className="text-center text-white">
                <div className="spinner-border" role="status" style={{ width: '3rem', height: '3rem' }}>
                  <span className="visually-hidden">Creating slots...</span>
                </div>
                <p className="mt-3 fs-5">Creating slots...</p>
              </div>
            </div>
          )}
          {addSlotsError && (
            <div 
              className="position-fixed top-0 start-50 translate-middle-x mt-3"
              style={{ zIndex: 2001 }}
            >
              <div className="alert alert-danger alert-dismissible fade show shadow-lg" role="alert">
                <i className="bi bi-exclamation-triangle me-2"></i>
                {addSlotsError}
                <button 
                  type="button" 
                  className="btn-close" 
                  onClick={() => setAddSlotsError(null)}
                ></button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Edit Slot Modal */}
      <EditSlotModal
        show={showEditSlotModal}
        onHide={() => {
          if (!editingSlot) {
            setShowEditSlotModal(false);
            setSelectedSlot(null);
            setEditSlotError(null);
          }
        }}
        onUpdate={handleEditSlot}
        onDelete={userRole.canManageSlots ? async () => {
          if (!selectedSlot) return;
          if (selectedSlot.status !== 'available') {
            setEditSlotError('Only available slots can be deleted. Use booking actions for active bookings.');
            return;
          }
          handleDeleteSlot(selectedSlot);
        } : undefined}
        slot={selectedSlot ? {
          id: selectedSlot.id,
          date: selectedSlot.date || format(selectedDate, 'yyyy-MM-dd'),
          time: selectedSlot.time,
          status: selectedSlot.status,
          type: selectedSlot.type as 'regular' | 'with_squeeze_fee',
          nailTechId: selectedSlot.nailTechId,
          nailTechName: selectedSlot.nailTechName,
          notes: selectedSlot.notes,
          isHidden: selectedSlot.isHidden,
        } : undefined}
        nailTechs={userRole.canManageAllTechs ? nailTechs : nailTechs.filter((t) => t.id === userRole.assignedNailTechId)}
        isLoading={editingSlot}
        error={editSlotError}
      />

      {/* Delete Confirmation Modal */}
      <DeleteConfirmationModal
        show={showDeleteConfirmation}
        title="Delete Slot"
        message="Are you sure you want to delete this slot?"
        slotDate={slotToDelete?.date}
        slotTime={slotToDelete?.time}
        nailTechName={slotToDelete?.nailTechName}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          setShowDeleteConfirmation(false);
          setSlotToDelete(null);
          setEditSlotError(null);
        }}
        isLoading={isDeletingSlot}
      />
    </div>
  );
}
