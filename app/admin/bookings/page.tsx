'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { format } from 'date-fns';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import BookingDetailsModal from '@/components/admin/bookings/BookingDetailsModal';
import ClientProfileModal from '@/components/admin/ClientProfileModal';
import InvoiceModal from '@/components/admin/bookings/InvoiceModal';
import AddBookingModal from '@/components/admin/bookings/AddBookingModal';
import ReasonInputDialog from '@/components/admin/ReasonInputDialog';
import MarkCompleteModal from '@/components/admin/bookings/MarkCompleteModal';
import RescheduleSlotModal from '@/components/admin/bookings/RescheduleSlotModal';
import ChangeServiceModal from '@/components/admin/bookings/ChangeServiceModal';
import { BookingStatus } from '@/components/admin/StatusBadge';
import { DateRangePicker } from '@/components/admin/DateRangePicker';
import { Card, CardContent } from '@/components/ui/Card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/Select';
import { Search, X, ChevronLeft, ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { usePricing } from '@/lib/hooks/usePricing';
import { useNailTechs } from '@/lib/hooks/useNailTechs';
import { formatTime12Hour, sortTimesChronologically } from '@/lib/utils';
import { getSlotServiceDisplay } from '@/lib/serviceLabels';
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
import { cleanCurrencyValue } from '@/lib/utils/currency';
import { resolveReservationDeposit } from '@/lib/utils/bookingDeposit';

const PAGE_SIZE = 10;

function formatSlotTimes(slotTimes: string[] | undefined, fallback: string): string {
  if (!slotTimes?.length) return fallback ? formatTime12Hour(fallback) : '—';
  return sortTimesChronologically(slotTimes).map(formatTime12Hour).join(', ');
}

function locationBadge(loc?: 'homebased_studio' | 'home_service') {
  if (loc !== 'home_service' && loc !== 'homebased_studio') return null;
  const label = loc === 'home_service' ? 'HS' : 'ST';
  const isHS = loc === 'home_service';
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${isHS ? 'bg-amber-50 text-amber-700' : 'bg-blue-50 text-blue-700'}`}>
      {label}
    </span>
  );
}

interface ClientPhoto {
  url?: string;
  publicId?: string;
  uploadedAt?: string;
}

interface Booking {
  id: string;
  bookingCode?: string;
  customerId?: string;
  nailTechId?: string;
  secondaryNailTechId?: string;
  secondaryServiceType?: string;
  /** From booking.service.mode — required to recognize dual-tech when type is a display string */
  serviceMode?: 'single_tech' | 'simultaneous_two_techs';
  expressSegment?: 'manicure' | 'pedicure';
  date: string;
  time: string;
  clientName: string;
  service: string;
  chosenServices?: string[];
  serviceLocation?: 'homebased_studio' | 'home_service';
  serviceAddress?: string;
  status: BookingStatus;
  amount?: number;
  clientNotes?: string;
  adminNotes?: string;
  socialName?: string;
  clientPhone?: string;
  clientEmail?: string;
  customerIsVIP?: boolean;
  bookingCreatedAt?: string;
  amountPaid?: number;
  clientPhotos?: {
    inspiration: ClientPhoto[];
    currentState: ClientPhoto[];
    afterService?: ClientPhoto[];
  };
  paymentProofUrl?: string;
  completionMethod?: 'PNB' | 'CASH' | 'GCASH';
  completionReceiptUrl?: string;
  slotTimes?: string[];
  invoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
  secondaryInvoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
  completedAt?: string | null;
  slotType?: 'regular' | 'with_squeeze_fee' | null;
  pricing?: { total?: number; depositRequired?: number; paidAmount?: number; tipAmount?: number; discountAmount?: number };
  clientPhotoUploadUrl?: string | null;
  clientPhotoUploadExpiresAt?: string | null;
}

export default function BookingsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [showModal, setShowModal] = useState(false);
  const [reasonDialogOpen, setReasonDialogOpen] = useState(false);
  const [pendingBookingAction, setPendingBookingAction] = useState<'cancel' | 'reschedule' | 'mark_no_show' | null>(null);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [showChangeServiceModal, setShowChangeServiceModal] = useState(false);
  const [showMarkCompleteModal, setShowMarkCompleteModal] = useState(false);
  const [rescheduleLoading, setRescheduleLoading] = useState(false);
  const [changeServiceLoading, setChangeServiceLoading] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState<{
    id?: string;
    bookingCode?: string;
    customerId?: string;
    nailTechId?: string;
    /** Booking primary nail tech (mani side for express) */
    primaryNailTechId?: string;
    primaryNailTechName?: string;
    secondaryNailTechId?: string;
    nailTechName?: string;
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
    depositRequired?: number;
    paymentProofUrl?: string;
    completionMethod?: 'PNB' | 'CASH' | 'GCASH';
    completionReceiptUrl?: string;
    clientPhotos?: {
      inspiration: { url?: string }[];
      currentState: { url?: string }[];
      afterService?: { url?: string }[];
    };
    slotTimes?: string[];
    invoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    secondaryInvoice?: { quotationId?: string; total?: number; createdAt?: string } | null;
    completedAt?: string | null;
    pricing?: { total?: number; depositRequired?: number; paidAmount?: number; tipAmount?: number; discountAmount?: number };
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
  /** Which tech's invoice is being edited for Mani + Pedi Express */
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
  const [currentPage, setCurrentPage] = useState(1);
  const [lastFetchedAt, setLastFetchedAt] = useState<number | null>(null);
  const [lastUpdatedSeconds, setLastUpdatedSeconds] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [nailTechFilter, setNailTechFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [bookingsLoading, setBookingsLoading] = useState(false);
  const [bookingsError, setBookingsError] = useState<string | null>(null);
  const [showAddBookingModal, setShowAddBookingModal] = useState(false);

  const { getUnitPriceForService } = usePricing(pricingData, pricingHeaders);
  const { nailTechs, loading: nailTechsLoading } = useNailTechs();

  const [todayBookings, setTodayBookings] = useState<Booking[]>([]);
  const [weekBookings, setWeekBookings] = useState<Booking[]>([]);

  const mapApiToBooking = useCallback((booking: any): Booking => {
    const apptDate = booking.appointmentDate || booking.createdAt || '';
    const apptTime = booking.appointmentTime || '';
    return {
      id: booking.id,
      bookingCode: booking.bookingCode,
      customerId: booking.customerId,
      nailTechId: booking.nailTechId,
      date: apptDate,
      time: apptTime,
      clientName: booking.customerName || 'Unknown Client',
      socialName: booking.customerSocialMediaName || '',
      clientPhone: booking.customerPhone || '',
      clientEmail: booking.customerEmail || '',
      customerIsVIP: booking.customerIsVIP ?? false,
      bookingCreatedAt: booking.createdAt,
            service: booking.service?.type || 'Nail Service',
            chosenServices: booking.service?.chosenServices,
            serviceLocation: booking.service?.location,
            serviceAddress: booking.service?.address,
            secondaryNailTechId: booking.service?.secondaryNailTechId,
            secondaryServiceType: booking.service?.secondaryServiceType,
            serviceMode: booking.service?.mode,
            expressSegment: booking.service?.expressSegment,
      status: booking.status || 'booked',
      amount: hasAnyRealInvoice(booking) ? getCombinedInvoiceTotal(booking) : 0,
      amountPaid: booking.pricing?.paidAmount || 0,
      clientNotes: booking.clientNotes || '',
      adminNotes: booking.adminNotes || '',
      clientPhotos: booking.clientPhotos || { inspiration: [], currentState: [] },
      paymentProofUrl: booking.payment?.paymentProofUrl,
      completionMethod: booking.payment?.completionMethod,
      completionReceiptUrl: booking.payment?.completionReceiptUrl,
      slotTimes: booking.appointmentTimes || (apptTime ? [apptTime] : []),
      invoice: booking.invoice || null,
      secondaryInvoice: booking.secondaryInvoice || null,
      completedAt: booking.completedAt ?? null,
      slotType: booking.slotType ?? null,
      pricing: booking.pricing,
      clientPhotoUploadUrl: booking.clientPhotoUploadUrl ?? null,
      clientPhotoUploadExpiresAt: booking.clientPhotoUploadExpiresAt ?? null,
    };
  }, []);

  useEffect(() => {
    async function fetchTodayAndWeek() {
      try {
        const urlTechId = searchParams.get('techId') || searchParams.get('nailTechId');
        const techId = nailTechFilter !== 'all' ? nailTechFilter : urlTechId;
        const todayParams = new URLSearchParams();
        todayParams.set('range', 'today');
        if (techId) todayParams.set('nailTechId', techId);
        const weekParams = new URLSearchParams();
        weekParams.set('range', 'week');
        if (techId) weekParams.set('nailTechId', techId);
        const [todayRes, weekRes] = await Promise.all([
          fetch(`/api/bookings?${todayParams.toString()}`),
          fetch(`/api/bookings?${weekParams.toString()}`),
        ]);
        if (todayRes.ok) {
          const data = await todayRes.json();
          setTodayBookings((data.bookings || []).map(mapApiToBooking));
        }
        if (weekRes.ok) {
          const data = await weekRes.json();
          setWeekBookings((data.bookings || []).map(mapApiToBooking));
        }
      } catch (err) {
        console.error('Failed to fetch today/week bookings:', err);
      }
    }
    fetchTodayAndWeek();
  }, [nailTechFilter, searchParams, mapApiToBooking]);

  const activeInvoiceTechId = useMemo(() => {
    if (!selectedBooking?.nailTechId) return undefined;
    if (
      isManiPediExpressDualFromParts(
        selectedBooking.service,
        selectedBooking.secondaryNailTechId,
        selectedBooking.serviceMode
      )
    ) {
      return invoiceTarget === 'secondary'
        ? selectedBooking.secondaryNailTechId
        : selectedBooking.nailTechId;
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
        : selectedBooking.nailTechName;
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


  const fetchBookings = useCallback(async () => {
    try {
      setBookingsLoading(true);
      setBookingsError(null);
      const params = new URLSearchParams();
      const urlCustomerId = searchParams.get('customerId');
      const urlTechId = searchParams.get('techId') || searchParams.get('nailTechId');
      const techId = nailTechFilter !== 'all' ? nailTechFilter : urlTechId;
      if (urlCustomerId) params.set('customerId', urlCustomerId);
      if (techId) params.set('nailTechId', techId);
      if (statusFilter && statusFilter !== 'all') {
        params.set('status', statusFilter as any);
      }
      if (dateFrom) params.set('startDate', dateFrom);
      if (dateTo) params.set('endDate', dateTo);
      const response = await fetch(`/api/bookings?${params.toString()}`);
      if (!response.ok) throw new Error('Failed to fetch bookings');
      const data = await response.json();
      const rows: Booking[] = (data.bookings || []).map((booking: any) => {
        const apptDate = booking.appointmentDate || booking.createdAt || '';
        const apptTime = booking.appointmentTime || '';
        return {
          id: booking.id,
          bookingCode: booking.bookingCode,
          customerId: booking.customerId,
          nailTechId: booking.nailTechId,
          secondaryNailTechId: booking.service?.secondaryNailTechId,
          secondaryServiceType: booking.service?.secondaryServiceType,
          serviceMode: booking.service?.mode,
          date: apptDate,
          time: apptTime,
          clientName: booking.customerName || 'Unknown Client',
          socialName: booking.customerSocialMediaName || '',
          clientPhone: booking.customerPhone || '',
          clientEmail: booking.customerEmail || '',
          service: booking.service?.type || 'Nail Service',
          chosenServices: booking.service?.chosenServices,
          serviceLocation: booking.service?.location,
          serviceAddress: booking.service?.address,
          status: booking.status || 'booked',
          amount: hasAnyRealInvoice(booking) ? getCombinedInvoiceTotal(booking) : 0,
          amountPaid: booking.pricing?.paidAmount || 0,
          clientNotes: booking.clientNotes || '',
          adminNotes: booking.adminNotes || '',
          clientPhotos: booking.clientPhotos || { inspiration: [], currentState: [] },
          paymentProofUrl: booking.payment?.paymentProofUrl,
          slotTimes: booking.appointmentTimes || (apptTime ? [apptTime] : []),
          invoice: booking.invoice || null,
          secondaryInvoice: booking.secondaryInvoice || null,
          slotType: booking.slotType ?? null,
          completedAt: booking.completedAt ?? null,
          pricing: booking.pricing,
          clientPhotoUploadUrl: booking.clientPhotoUploadUrl ?? null,
          clientPhotoUploadExpiresAt: booking.clientPhotoUploadExpiresAt ?? null,
        };
      });
      setBookings(rows);
      setCurrentPage(1);
      setLastFetchedAt(Date.now());
      // Refresh today/week summaries
      const todayParams = new URLSearchParams();
      todayParams.set('range', 'today');
      if (techId) todayParams.set('nailTechId', techId);
      const weekParams = new URLSearchParams();
      weekParams.set('range', 'upcoming');
      if (techId) weekParams.set('nailTechId', techId);
      Promise.all([
        fetch(`/api/bookings?${todayParams}`).then((r) => r.ok ? r.json() : { bookings: [] }),
        fetch(`/api/bookings?${weekParams}`).then((r) => r.ok ? r.json() : { bookings: [] }),
      ]).then(([todayData, weekData]) => {
        setTodayBookings((todayData.bookings || []).map((b: any) => mapApiToBooking(b)));
        setWeekBookings((weekData.bookings || []).map((b: any) => mapApiToBooking(b)));
      }).catch(() => {});
    } catch (error: any) {
      console.error('Error fetching bookings:', error);
      setBookingsError(error.message || 'Failed to fetch bookings');
    } finally {
      setBookingsLoading(false);
    }
  }, [statusFilter, nailTechFilter, dateFrom, dateTo, searchParams, mapApiToBooking]);

  useEffect(() => {
    fetchBookings();
  }, [fetchBookings]);

  // Auto-refresh every 30s
  useEffect(() => {
    const interval = setInterval(fetchBookings, 30_000);
    return () => clearInterval(interval);
  }, [fetchBookings]);

  // Update "last updated X seconds ago" every second
  useEffect(() => {
    if (lastFetchedAt == null) return;
    const tick = () => setLastUpdatedSeconds(Math.floor((Date.now() - lastFetchedAt) / 1000));
    tick();
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [lastFetchedAt]);

  // Fetch latest booking when details modal opens so we have fresh invoice data and admin notes
  useEffect(() => {
    if (!showModal || !selectedBooking?.id) return;
    let cancelled = false;
    fetch(`/api/bookings/${selectedBooking.id}`)
      .then((res) => res.ok ? res.json() : null)
      .then((data) => {
        if (cancelled || !data?.booking) return;
        const b = data.booking;
        const freshAdminNotes = b.adminNotes ?? '';
        setAdminNotesDraft(freshAdminNotes);
        setSelectedBooking((prev) => prev ? {
          ...prev,
          invoice: b.invoice ?? prev.invoice,
          secondaryInvoice: b.secondaryInvoice ?? prev.secondaryInvoice,
          secondaryServiceType: b.service?.secondaryServiceType ?? prev.secondaryServiceType,
          pricing: b.pricing ?? prev.pricing,
          paymentStatus: b.paymentStatus ?? prev.paymentStatus,
          adminNotes: freshAdminNotes,
          completedAt: b.completedAt ?? prev.completedAt,
          chosenServices: b.service?.chosenServices ?? prev.chosenServices,
          clientPhotos: b.clientPhotos ?? prev.clientPhotos,
          paymentProofUrl: b.payment?.paymentProofUrl ?? prev.paymentProofUrl,
          completionMethod: b.payment?.completionMethod ?? prev.completionMethod,
          completionReceiptUrl: b.payment?.completionReceiptUrl ?? prev.completionReceiptUrl,
          clientPhotoUploadUrl: b.clientPhotoUploadUrl ?? prev.clientPhotoUploadUrl,
          clientPhotoUploadExpiresAt: b.clientPhotoUploadExpiresAt ?? prev.clientPhotoUploadExpiresAt,
        } : null);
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
      // Refresh bookings list
      const params = new URLSearchParams();
      const urlCustomerId = searchParams.get('customerId');
      const urlTechId = searchParams.get('techId') || searchParams.get('nailTechId');
      if (urlCustomerId) params.set('customerId', urlCustomerId);
      if (urlTechId) params.set('nailTechId', urlTechId);
      if (statusFilter && statusFilter !== 'all') {
        params.set('status', statusFilter as any);
      }
      if (dateFrom) params.set('startDate', dateFrom);
      if (dateTo) params.set('endDate', dateTo);

      const refreshResponse = await fetch(`/api/bookings?${params.toString()}`);
      if (refreshResponse.ok) {
        const data = await refreshResponse.json();
        const rows: Booking[] = (data.bookings || []).map((booking: any) => {
          const apptDate = booking.appointmentDate || booking.createdAt || '';
          const apptTime = booking.appointmentTime || '';
          return {
            id: booking.id,
            bookingCode: booking.bookingCode,
            customerId: booking.customerId,
            nailTechId: booking.nailTechId,
            date: apptDate,
            time: apptTime,
            clientName: booking.customerName || 'Unknown Client',
            socialName: booking.customerSocialMediaName || '',
            clientPhone: booking.customerPhone || '',
            clientEmail: booking.customerEmail || '',
            service: booking.service?.type || 'Nail Service',
            serviceLocation: booking.service?.location,
            serviceAddress: booking.service?.address,
            secondaryNailTechId: booking.service?.secondaryNailTechId,
            status: booking.status || 'booked',
            amount: (booking.invoice?.quotationId || booking.invoice?.total != null) ? (booking.invoice?.total ?? booking.pricing?.total ?? 0) : 0,
            amountPaid: booking.pricing?.paidAmount || 0,
            clientNotes: booking.clientNotes || '',
            adminNotes: booking.adminNotes || '',
            clientPhotos: booking.clientPhotos || { inspiration: [], currentState: [] },
            paymentProofUrl: booking.payment?.paymentProofUrl,
            slotTimes: booking.appointmentTimes || (booking.appointmentTime ? [booking.appointmentTime] : []),
            invoice: booking.invoice || null,
            completedAt: booking.completedAt || null,
            slotType: booking.slotType ?? null,
            pricing: booking.pricing,
          };
        });
        setBookings(rows);
      }
    } catch (error: any) {
      console.error(`Error performing booking action (${action}):`, error);
      toast.error(error.message || 'Failed to update booking');
    }
  };

  const [isMarkingComplete, setIsMarkingComplete] = useState(false);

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
      const [{ compressImageForUpload }] = await Promise.all([
        import('@/lib/utils/compressImageForUpload'),
      ]);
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
      const params = new URLSearchParams();
      const urlCustomerId = searchParams.get('customerId');
      const urlTechId = searchParams.get('techId') || searchParams.get('nailTechId');
      if (urlCustomerId) params.set('customerId', urlCustomerId);
      if (urlTechId) params.set('nailTechId', urlTechId);
      if (statusFilter && statusFilter !== 'all') params.set('status', statusFilter as any);
      if (dateFrom) params.set('startDate', dateFrom);
      if (dateTo) params.set('endDate', dateTo);
      const refreshResponse = await fetch(`/api/bookings?${params.toString()}`);
      if (refreshResponse.ok) {
        const data = await refreshResponse.json();
        const rows: Booking[] = (data.bookings || []).map((booking: any) => {
          const apptDate = booking.appointmentDate || booking.createdAt || '';
          const apptTime = booking.appointmentTime || '';
          return {
            id: booking.id,
            bookingCode: booking.bookingCode,
            customerId: booking.customerId,
            nailTechId: booking.nailTechId,
            date: apptDate,
            time: apptTime,
            clientName: booking.customerName || 'Unknown Client',
            socialName: booking.customerSocialMediaName || '',
            clientPhone: booking.customerPhone || '',
            clientEmail: booking.customerEmail || '',
            service: booking.service?.type || 'Nail Service',
            serviceLocation: booking.service?.location,
            serviceAddress: booking.service?.address,
            status: booking.status || 'booked',
            amount: (booking.invoice?.quotationId || booking.invoice?.total != null) ? (booking.invoice?.total ?? booking.pricing?.total ?? 0) : 0,
            amountPaid: booking.pricing?.paidAmount || 0,
            clientNotes: booking.clientNotes || '',
            adminNotes: booking.adminNotes || '',
            clientPhotos: booking.clientPhotos || { inspiration: [], currentState: [] },
            paymentProofUrl: booking.payment?.paymentProofUrl,
            slotTimes: booking.appointmentTimes || (booking.appointmentTime ? [booking.appointmentTime] : []),
            invoice: booking.invoice || null,
            completedAt: booking.completedAt || null,
            slotType: booking.slotType ?? null,
            pricing: booking.pricing,
          };
        });
        setBookings(rows);
      }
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
      const data = await response.json();
      setSelectedBooking((prev) => prev && data?.booking?.service ? { ...prev, service: data.booking.service?.type, chosenServices: data.booking.service?.chosenServices } : prev);
      setShowChangeServiceModal(false);
      setSelectedBooking(null);
      toast.success('Service updated');
      await fetchBookings();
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
      await fetchBookings();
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

      toast.success('Payment verified and booking confirmed');
      // Refresh bookings will happen via useEffect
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
      fetchBookings();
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
              pricing: { ...prev.pricing, paidAmount: data.booking?.pricing?.paidAmount ?? amountPaid },
            }
          : prev
      );
      toast.success('Booking confirmed. Amount paid set to PHP ' + amountPaid.toLocaleString());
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
      await fetchBookings();
    } catch (error: any) {
      console.error('Error saving notes:', error);
      toast.error(error.message || 'Failed to save notes');
    }
  };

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

    let loadedQuotation = false;
    try {
      const bookingRes = await fetch(`/api/bookings/${selectedBooking.id}`);
      if (bookingRes.ok) {
        const bookingData = await bookingRes.json();
        const b = bookingData?.booking;
        const quotationId = dualExpress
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
              if (dualExpress) {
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
      const nailTechIdForSave = dualExpress
        ? invoiceTarget === 'secondary'
          ? selectedBooking.secondaryNailTechId
          : selectedBooking.nailTechId
        : selectedBooking.nailTechId;
      const squeezeInFee =
        dualExpress && invoiceTarget === 'secondary'
          ? 0
          : selectedBooking?.slotType === 'with_squeeze_fee'
            ? 500
            : 0;

      const response = await fetch(`/api/bookings/${selectedBooking.id}/invoice`, {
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
      const newQuotationId = data?.quotation?._id || data?.quotation?.id || currentQuotationId;
      setCurrentQuotationId(newQuotationId);
      toast.success(currentQuotationId ? 'Invoice updated successfully.' : 'Invoice created successfully.');
      setShowInvoiceModal(false);
      if (selectedBooking && data?.booking) {
        setSelectedBooking({
          ...selectedBooking,
          invoice: data.booking.invoice ?? selectedBooking.invoice,
          secondaryInvoice: data.booking.secondaryInvoice ?? selectedBooking.secondaryInvoice,
          pricing: data.booking.pricing ?? selectedBooking.pricing,
        });
      }
      fetchBookings();
    } catch (error: any) {
      console.error('Error creating invoice:', error);
      setInvoiceError(error.message || 'Failed to create invoice');
    } finally {
      setInvoiceSaving(false);
    }
  };

  const filteredBookings = filterBookings(bookings, searchQuery);
  const sortedBookings = useMemo(
    () => [...filteredBookings].sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    [filteredBookings]
  );
  const totalPages = Math.max(1, Math.ceil(filteredBookings.length / PAGE_SIZE));
  const totalItems = filteredBookings.length;

  // Reset to page 1 when search changes; clamp page when filtered list shrinks
  useEffect(() => {
    setCurrentPage((p) => {
      if (p > totalPages && totalPages >= 1) return totalPages;
      return p;
    });
  }, [totalPages, totalItems]);
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery]);

  const paginatedBookings = paginateBookings(sortedBookings, currentPage, PAGE_SIZE);

  const getStatusBadge = (status: BookingStatus) => {
    const cls =
      status === 'completed' ? 'bg-orange-50 text-orange-700' :
      status === 'confirmed' ? 'bg-emerald-50 text-emerald-700' :
      status === 'pending' || status === 'booked' ? 'bg-amber-50 text-amber-700' :
      status === 'cancelled' ? 'bg-red-50 text-red-600' :
      status === 'no_show' ? 'bg-gray-100 text-gray-500' :
      'bg-gray-100 text-gray-500';
    return (
      <span className={`inline-flex items-center rounded-full px-1.5 py-px text-[10px] font-semibold ${cls}`}>
        {(status || '').replace(/_/g, ' ')}
      </span>
    );
  };

  const openBookingDetails = (item: Booking) => {
    const isExpress = item.service?.toLowerCase().includes('express');
    const manicureTechId =
      isExpress && item.expressSegment === 'pedicure' && item.secondaryNailTechId
        ? item.secondaryNailTechId
        : item.nailTechId;
    const pedicureTechId =
      isExpress && item.expressSegment === 'pedicure'
        ? item.nailTechId
        : item.secondaryNailTechId;

    setSelectedBooking({
      id: item.id,
      bookingCode: item.bookingCode,
      customerId: item.customerId,
      nailTechId: item.nailTechId,
      primaryNailTechId: manicureTechId,
      secondaryNailTechId: pedicureTechId,
      nailTechName: manicureTechId ? nailTechs.find((t) => t.id === manicureTechId)?.name : undefined,
      primaryNailTechName: manicureTechId ? nailTechs.find((t) => t.id === manicureTechId)?.name : undefined,
      secondaryNailTechName: pedicureTechId ? nailTechs.find((t) => t.id === pedicureTechId)?.name : undefined,
      date: item.date,
      time: item.time,
      clientName: item.clientName,
      clientPhone: item.clientPhone,
      clientEmail: item.clientEmail,
      clientSocialMediaName: item.socialName,
      clientIsVIP: item.customerIsVIP,
      bookingCreatedAt: item.bookingCreatedAt,
      service: item.service,
      secondaryServiceType: item.secondaryServiceType,
      serviceMode: item.serviceMode,
      chosenServices: item.chosenServices ?? [],
      serviceLocation: item.serviceLocation,
      serviceAddress: item.serviceAddress,
      slotType: item.slotType,
      status: item.status,
      slotCount: item.slotTimes?.length || 1,
      reservationAmount: 500,
      amount: item.amount,
      paidAmount: item.amountPaid ?? 0,
      notes: item.clientNotes,
      adminNotes: item.adminNotes,
      clientPhotos: item.clientPhotos,
      paymentProofUrl: item.paymentProofUrl,
      completionMethod: item.completionMethod,
      completionReceiptUrl: item.completionReceiptUrl,
      slotTimes: item.slotTimes,
      invoice: item.invoice,
      secondaryInvoice: item.secondaryInvoice,
      completedAt: item.completedAt,
      pricing: item.pricing,
      clientPhotoUploadUrl: item.clientPhotoUploadUrl ?? null,
      clientPhotoUploadExpiresAt: item.clientPhotoUploadExpiresAt ?? null,
    });
    setAdminNotesDraft(item.adminNotes || '');
    setShowModal(true);
  };

  const formatMiniDate = (dateStr: string | null) =>
    dateStr ? (() => {
      const d = new Date(dateStr);
      return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    })() : '—';

  const renderMiniBookingRow = (item: Booking) => (
    <tr
      key={item.id}
      onClick={() => openBookingDetails(item)}
      className="hover:bg-[#fffcfa] transition-colors duration-100 cursor-pointer border-b border-[#f7f6f4] last:border-0"
    >
      <td className="px-3 py-1.5 text-gray-500 text-xs whitespace-nowrap">{formatMiniDate(item.date)}</td>
      <td className="px-3 py-1.5 text-gray-500 text-xs whitespace-nowrap">{formatSlotTimes(item.slotTimes, item.time)}</td>
      <td className="px-3 py-1.5 font-medium text-[#1c1917] text-xs">{item.clientName}</td>
      <td className="px-3 py-1.5 text-gray-600 text-xs">{getSlotServiceDisplay(item.service)}</td>
      <td className="px-3 py-1.5 text-gray-600 text-xs">{item.nailTechId ? (nailTechs.find((t) => t.id === item.nailTechId)?.name ?? '—') : '—'}</td>
      <td className="px-3 py-1.5">{getStatusBadge(item.status)}</td>
    </tr>
  );

  const renderMiniBookingCard = (item: Booking) => (
    <button
      key={item.id}
      type="button"
      onClick={() => openBookingDetails(item)}
      className="w-full text-left px-3 py-2 border-b border-[#f7f6f4] last:border-0 hover:bg-[#fffcfa] transition-colors active:bg-[#f7f6f4]"
    >
      <div className="grid grid-cols-[5rem_1fr_auto] items-start gap-x-3 gap-y-0">
        <div className="text-[11px] text-gray-400 font-medium tabular-nums">
          {(item.slotTimes?.length ? sortTimesChronologically(item.slotTimes) : [item.time]).map((t, i) => (
            <span key={i} className="block whitespace-nowrap leading-5">{formatTime12Hour(t)}</span>
          ))}
        </div>
        <div className="min-w-0">
          <span className="text-xs font-medium text-[#1c1917] truncate block leading-5">{item.clientName}</span>
          <span className="text-[11px] text-gray-400 truncate block leading-5">
            {getSlotServiceDisplay(item.service)}{item.nailTechId ? ` · ${nailTechs.find((t) => t.id === item.nailTechId)?.name ?? '—'}` : ''}
          </span>
        </div>
        <div className="leading-5">{getStatusBadge(item.status)}</div>
      </div>
    </button>
  );

  return (
    <div className="space-y-4">
      <button
        onClick={() => setShowAddBookingModal(true)}
        className="w-fit px-6 h-10 mt-2 text-sm font-medium rounded-lg bg-[#1c1917] text-white hover:bg-[#2a2522] transition-colors flex items-center justify-center gap-2"
      >
        <Plus className="h-4 w-4" />
        Add Booking
      </button>

      {/* Filter Card */}
      <Card className="bg-white border border-[#e7e2db] shadow-sm rounded-xl">
        <CardContent className="p-4">
          <div className="flex flex-col gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 h-9 text-sm rounded-xl border border-[#e7e2db] bg-[#f7f6f4] text-[#1c1917] placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1c1917]/10 focus:border-[#1c1917] focus:bg-white transition-all"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 px-3 text-sm">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="confirmed">Confirmed</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="no_show">No Show</SelectItem>
                  <SelectItem value="cancelled">Cancelled</SelectItem>
                </SelectContent>
              </Select>
              <Select value={nailTechFilter} onValueChange={setNailTechFilter}>
                <SelectTrigger className="h-9 px-3 text-sm">
                  <SelectValue placeholder="All Nail Techs" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Nail Techs</SelectItem>
                  {nailTechs.map((n) => (
                    <SelectItem key={n.id} value={n.id}>
                      {n.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <label className="whitespace-nowrap shrink-0">Date range</label>
              <DateRangePicker
                dateFrom={dateFrom}
                dateTo={dateTo}
                onDateFromChange={setDateFrom}
                onDateToChange={setDateTo}
                placeholder="From – To"
                compact
                className="flex-1 min-w-0"
              />
            </div>
            <div className="flex items-center gap-2">
              {(searchQuery || statusFilter !== 'all' || nailTechFilter !== 'all' || dateFrom || dateTo) && (
                <button
                  onClick={() => {
                    setSearchQuery('');
                    setStatusFilter('all');
                    setNailTechFilter('all');
                    setDateFrom('');
                    setDateTo('');
                  }}
                  className="h-9 px-3 text-sm rounded-lg border border-[#e7e2db] bg-white text-gray-400 hover:text-[#1c1917] hover:border-[#1c1917] transition-all flex items-center gap-1.5"
                >
                  <X className="h-3.5 w-3.5" />
                  Clear
                </button>
              )}
              {lastFetchedAt != null && (
                <span className="text-xs text-gray-400 ml-auto">
                  Last updated {lastUpdatedSeconds != null ? `${lastUpdatedSeconds}s ago` : '…'}
                </span>
              )}
              <button
                type="button"
                onClick={() => fetchBookings()}
                disabled={bookingsLoading}
                className="h-9 px-3 text-sm rounded-lg border border-[#e7e2db] bg-white text-[#1c1917] hover:border-[#1c1917] hover:bg-[#fffcfa] transition-all flex items-center gap-2 disabled:opacity-60 ml-auto"
                title="Refresh"
              >
                <RefreshCw className={`h-4 w-4 ${bookingsLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>
        </CardContent>
      </Card>

      {bookingsError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {bookingsError}
        </div>
      )}

      {/* Today & Upcoming */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="bg-white border border-[#e7e2db] shadow-sm rounded-xl overflow-hidden">
          <CardContent className="p-0">
            <div className="px-3 py-2 border-b border-[#f0ebe4] flex items-center gap-2">
              <h3 className="text-xs font-semibold text-[#1c1917]">Today&apos;s Bookings ({format(new Date(), 'MMM d')})</h3>
              <span className="text-[11px] text-gray-400">{todayBookings.length} appt{todayBookings.length !== 1 ? 's' : ''}</span>
            </div>
            <div className="overflow-x-auto">
              {/* Mobile: cards */}
              <div className="sm:hidden">
                {todayBookings.length === 0 ? (
                  <div className="px-4 py-6 text-center text-gray-400 text-sm">No appointments today</div>
                ) : (
                  todayBookings.sort((a, b) => (a.time || '').localeCompare(b.time || '')).map(renderMiniBookingCard)
                )}
              </div>
              {/* Desktop: table */}
              <table className="w-full text-sm hidden sm:table">
                <thead className="sticky top-0 bg-[#fffcfa]">
                  <tr>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Date</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Time</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Client</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Service</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Tech</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {todayBookings.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400 text-sm">No appointments today</td></tr>
                  ) : (
                    todayBookings.sort((a, b) => (a.time || '').localeCompare(b.time || '')).map(renderMiniBookingRow)
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
        <Card className="bg-white border border-[#e7e2db] shadow-sm rounded-xl overflow-hidden">
          <CardContent className="p-0">
            <div className="px-3 py-2 border-b border-[#f0ebe4] flex items-center gap-2">
              <h3 className="text-xs font-semibold text-[#1c1917]">Upcoming Bookings</h3>
              <span className="text-[11px] text-gray-400">{weekBookings.length} appt{weekBookings.length !== 1 ? 's' : ''}</span>
            </div>
            <div className="overflow-x-auto">
              {/* Mobile: cards */}
              <div className="sm:hidden">
                {weekBookings.length === 0 ? (
                  <div className="px-4 py-6 text-center text-gray-400 text-sm">No upcoming appointments</div>
                ) : (
                  weekBookings.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')).map(renderMiniBookingCard)
                )}
              </div>
              {/* Desktop: table */}
              <table className="w-full text-sm hidden sm:table">
                <thead className="sticky top-0 bg-[#fffcfa]">
                  <tr>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Date</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Time</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Client</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Service</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Tech</th>
                    <th className="px-4 py-2 text-left text-[10px] font-semibold text-gray-400 uppercase">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {weekBookings.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-400 text-sm">No upcoming appointments</td></tr>
                  ) : (
                    weekBookings.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.time || '').localeCompare(b.time || '')).map(renderMiniBookingRow)
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Table Card */}
      <Card className="bg-white border border-[#e7e2db] shadow-sm rounded-xl overflow-hidden">
        <CardContent className="p-0">
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#f0ebe4]" style={{ background: 'linear-gradient(to right, #fffcfa, #f7f6f4)' }}>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Date</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Time</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Client</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Social Name</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Service</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Location</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Nail Tech</th>
                  <th className="px-5 py-3 text-left text-[11px] font-semibold text-gray-400 uppercase tracking-wider whitespace-nowrap">Status</th>
                  <th className="px-5 py-3 text-right text-[11px] font-semibold text-gray-400 uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f7f6f4]">
                {bookingsLoading ? (
                  <>
                    {Array.from({ length: 8 }).map((_, i) => (
                      <tr key={i}>
                        {Array.from({ length: 9 }).map((_, j) => (
                          <td key={j} className="px-5 py-3.5">
                            <div className="h-4 w-20 animate-pulse rounded bg-[#e7e2db]" />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </>
                ) : paginatedBookings.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-16 text-center">
                      <div className="flex flex-col items-center justify-center py-16 gap-3 text-center">
                        <div className="h-12 w-12 rounded-full bg-[#f7f6f4] flex items-center justify-center">
                          <Search className="h-6 w-6 text-gray-300" />
                        </div>
                        <p className="text-sm font-medium text-gray-500">
                          {statusFilter !== 'all' || dateFrom || dateTo ? 'No bookings match your current filters.' : 'No bookings yet.'}
                        </p>
                        <p className="text-xs text-gray-400 max-w-[240px]">
                          {statusFilter !== 'all' || dateFrom || dateTo ? 'Try adjusting the date range or clearing filters.' : "Click '+ Add Booking' to get started."}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedBookings.map((item) => (
                    <tr
                      key={item.id}
                      className={`${item.serviceLocation === 'home_service' ? 'home-service-booking-row' : ''} hover:bg-[#fffcfa] transition-colors duration-100 group`}
                    >
                      <td className="px-5 py-3.5 text-gray-500 whitespace-nowrap tabular-nums">
                        {item.date ? (() => {
                          const d = new Date(item.date);
                          return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                        })() : '—'}
                      </td>
                      <td className="px-5 py-3.5 text-gray-500 text-xs whitespace-nowrap">{formatSlotTimes(item.slotTimes, item.time)}</td>
                      <td className="px-5 py-3.5">
                        <span className="font-medium text-[#1c1917]">{item.clientName}</span>
                      </td>
                      <td className="px-5 py-3.5 text-gray-500">{item.socialName || '—'}</td>
                      <td className="px-5 py-3.5 text-[#1c1917]">{getSlotServiceDisplay(item.service)}</td>
                      <td className="px-5 py-3.5">{locationBadge(item.serviceLocation)}</td>
                      <td className="px-5 py-3.5 text-gray-600 text-sm">
                        {item.nailTechId ? (nailTechs.find((t) => t.id === item.nailTechId)?.name ?? '—') : '—'}
                      </td>
                      <td className="px-5 py-3.5">
                        {getStatusBadge(item.status)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            onClick={() => openBookingDetails(item)}
                            className="h-7 px-2.5 text-xs rounded-md border border-[#e7e2db] bg-white text-gray-500 hover:border-[#1c1917] hover:text-[#1c1917] transition-all"
                          >
                            View
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile card view */}
          <div className="sm:hidden p-4 space-y-3">
            {bookingsLoading ? (
              <>
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="rounded-xl border border-[#e7e2db] bg-white p-4 shadow-sm space-y-3">
                    <div className="flex justify-between">
                      <div className="h-5 w-32 animate-pulse rounded bg-[#e7e2db]" />
                      <div className="h-6 w-16 animate-pulse rounded-full bg-[#e7e2db]" />
                    </div>
                    <div className="h-4 w-24 animate-pulse rounded bg-[#e7e2db]" />
                    <div className="grid grid-cols-2 gap-2">
                      {[1, 2, 3, 4].map((j) => (
                        <div key={j} className="space-y-1">
                          <div className="h-3 w-12 animate-pulse rounded bg-[#e7e2db]" />
                          <div className="h-4 w-20 animate-pulse rounded bg-[#e7e2db]" />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </>
            ) : paginatedBookings.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 gap-3 text-center">
                <div className="h-12 w-12 rounded-full bg-[#f7f6f4] flex items-center justify-center">
                  <Search className="h-6 w-6 text-gray-300" />
                </div>
                <p className="text-sm font-medium text-gray-500">
                  {statusFilter !== 'all' || dateFrom || dateTo ? 'No bookings match your current filters.' : 'No bookings yet.'}
                </p>
                <p className="text-xs text-gray-400 max-w-[240px]">
                  {statusFilter !== 'all' || dateFrom || dateTo ? 'Try adjusting the date range or clearing filters.' : "Click '+ Add Booking' to get started."}
                </p>
              </div>
            ) : (
              paginatedBookings.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 shadow-sm space-y-3 ${item.serviceLocation === 'home_service' ? 'border-[#d6bd82] bg-[#f5dfb3]' : 'border-[#e7e2db] bg-white'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-[#1c1917]">{item.clientName}</p>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {item.date ? (() => {
                          const d = new Date(item.date);
                          return isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
                        })() : '—'} · <span className="whitespace-nowrap">{formatSlotTimes(item.slotTimes, item.time)}</span>
                        {item.slotType === 'with_squeeze_fee' && (
                          <span className="inline-flex items-center rounded-full bg-amber-50 text-amber-700 px-2 py-0.5 text-[10px] font-semibold ml-1">Squeeze</span>
                        )}
                      </p>
                    </div>
                    {getStatusBadge(item.status)}
                  </div>
                  <div className="text-sm space-y-1">
                    <div>
                      <span className="text-gray-400 text-xs">Service</span>
                      <p className="text-[#1c1917]">{getSlotServiceDisplay(item.service)}</p>
                    </div>
                    {item.socialName && (
                      <p className="text-xs text-gray-500 truncate">{item.socialName}</p>
                    )}
                    <div className="flex flex-wrap gap-2 items-center text-xs">
                      {locationBadge(item.serviceLocation)}
                      {item.nailTechId && (
                        <span className="text-gray-500">
                          Tech: {nailTechs.find((t) => t.id === item.nailTechId)?.name ?? '—'}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={() => openBookingDetails(item)}
                    className="w-full h-10 flex items-center justify-center rounded-lg border border-[#e7e2db] bg-white text-sm font-medium text-[#1c1917] hover:border-[#1c1917] hover:bg-[#fffcfa] transition-all"
                  >
                    View Details
                  </button>
                </div>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      {/* Pagination */}
      {totalItems > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-1">
          <p className="text-xs text-gray-400 order-2 sm:order-1">
            Showing {totalItems <= PAGE_SIZE ? 1 : (currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, totalItems)} of {totalItems}
          </p>
          <div className="flex items-center gap-2 w-full sm:w-auto justify-center sm:justify-end order-1 sm:order-2">
            <span className="sm:hidden text-xs text-gray-500">Page {currentPage} / {totalPages}</span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="h-9 min-w-[44px] flex items-center justify-center rounded-lg border border-[#e7e2db] bg-white text-gray-400 hover:border-[#1c1917] hover:text-[#1c1917] disabled:opacity-30 disabled:cursor-not-allowed transition-all text-sm px-2"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="hidden sm:flex items-center gap-1">
                {(() => {
                  const maxVisible = 5;
                  let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
                  let end = Math.min(totalPages, start + maxVisible - 1);
                  if (end - start + 1 < maxVisible) start = Math.max(1, end - maxVisible + 1);
                  return Array.from({ length: end - start + 1 }, (_, i) => start + i).map((page) => (
                    <button
                      key={page}
                      type="button"
                      onClick={() => setCurrentPage(page)}
                      className={`h-9 w-9 flex items-center justify-center rounded-lg border text-xs font-medium transition-all ${currentPage === page ? 'bg-[#1c1917] border-[#1c1917] text-white shadow-sm' : 'border-[#e7e2db] bg-white text-gray-400 hover:border-[#1c1917] hover:text-[#1c1917]'}`}
                      aria-label={`Page ${page}`}
                      aria-current={currentPage === page ? 'page' : undefined}
                    >
                      {page}
                    </button>
                  ));
                })()}
              </div>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="h-9 min-w-[44px] flex items-center justify-center rounded-lg border border-[#e7e2db] bg-white text-gray-400 hover:border-[#1c1917] hover:text-[#1c1917] disabled:opacity-30 disabled:cursor-not-allowed transition-all text-sm px-2"
                aria-label="Next page"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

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
        appointmentDate={selectedBooking?.date}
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

      <AddBookingModal
        open={showAddBookingModal}
        onClose={() => setShowAddBookingModal(false)}
        onSuccess={() => {
          toast.success('Booking created successfully');
          fetchBookings();
        }}
      />
    </div>
  );
}

function filterBookings(rows: Booking[], query: string): Booking[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((row) =>
    row.clientName.toLowerCase().includes(q) ||
    row.service.toLowerCase().includes(q) ||
    getSlotServiceDisplay(row.service).toLowerCase().includes(q) ||
    row.id.toLowerCase().includes(q)
  );
}

function paginateBookings(rows: Booking[], page: number, pageSize: number): Booking[] {
  const start = (page - 1) * pageSize;
  return rows.slice(start, start + pageSize);
}


