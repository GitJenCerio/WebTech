import { NextResponse } from 'next/server';
import { z } from 'zod';
import mongoose from 'mongoose';
import { getCombinedInvoiceTotal, hasAnyRealInvoice, isExpressManiPediServiceType, resolveExpressTechPair } from '@/lib/utils/bookingInvoice';
import { resolveReservationDeposit } from '@/lib/utils/bookingDeposit';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import { createBooking, listBookings, type CreateBookingInput } from '@/lib/services/bookingService';
import type { BookingStatus, PaymentStatus, ServiceType } from '@/lib/types';
import { sendBookingPendingEmail } from '@/lib/email';
import Customer from '@/lib/models/Customer';
import NailTech from '@/lib/models/NailTech';
import Slot from '@/lib/models/Slot';
import { createUploadProofToken, createPhotoUploadToken } from '@/lib/uploadProofToken';
import { syncBookingToSheet } from '@/lib/services/googleSheetsService';
import { sendPushToAll } from '@/lib/services/pushNotificationService';
import connectDB from '@/lib/mongodb';
import Booking from '@/lib/models/Booking';
import { getClientIp, sendMetaCapiEvent } from '@/lib/metaConversions';
import { metaScheduleEventId } from '@/lib/metaPixel';
import { assertNotBanned } from '@/lib/services/clientBanService';
import { ApiError, handleApiError } from '@/lib/apiError';

// Mark this route as dynamic to prevent static analysis during build
export const dynamic = 'force-dynamic';

/**
 * POST /api/bookings
 * Create a new booking
 */
export async function POST(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const assignedNailTechId = session?.user?.assignedNailTechId;

    const body = await request.json();

    const createBookingSchema = z.object({
      slotIds: z.array(z.string()).min(1),
      nailTechId: z.string().min(1),
      customerId: z.string().optional(),
      customerUpdates: z.object({
        name: z.string().optional(),
        email: z.string().email().optional().or(z.literal('')),
        phone: z.string().optional(),
        socialMediaName: z.string().optional(),
      }).optional(),
      customer: z.object({
        name: z.string().min(1),
        email: z.string().email().optional(),
        phone: z.string().optional(),
        socialMediaName: z.string().optional(),
      }).optional(),
      service: z.object({
        type: z.string().min(1),
        location: z.enum(['homebased_studio', 'home_service']),
        clientType: z.enum(['NEW', 'REPEAT', 'new', 'repeat']),
        chosenServices: z.array(z.string()).optional(),
        address: z.string().max(500).optional(),
        mode: z.enum(['single_tech', 'simultaneous_two_techs']).optional(),
        secondaryNailTechId: z.string().optional(),
        secondaryServiceType: z.enum(['Manicure', 'Pedicure']).optional(),
      }),
      pricing: z.object({
        total: z.number().min(0),
        depositRequired: z.number().min(0),
      }).optional(),
      clientNotes: z.string().max(1000).optional(),
      adminNotes: z.string().max(1000).optional(),
    });
    const parsed = createBookingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { slotIds, nailTechId, service } = parsed.data;
    const pricing = parsed.data.pricing ?? body.pricing;
    const clientNotes = parsed.data.clientNotes ?? body.clientNotes;
    const adminNotes = parsed.data.adminNotes ?? body.adminNotes;
    const customerId = body.customerId;
    const customerUpdates = body.customerUpdates;
    const customer = body.customer;
    const customerEmail = body.customerEmail;

    await connectDB();

    let existingCustomer = null;
    if (customerId) {
      existingCustomer = await Customer.findById(customerId);
    }

    await assertNotBanned(
      {
        customerId: customerId || undefined,
        name: customerUpdates?.name ?? customer?.name ?? existingCustomer?.name,
        email: customerUpdates?.email ?? customer?.email ?? customerEmail ?? existingCustomer?.email,
        phone: customerUpdates?.phone ?? customer?.phone ?? existingCustomer?.phone,
        socialMediaName: customerUpdates?.socialMediaName ?? customer?.socialMediaName ?? existingCustomer?.socialMediaName,
      },
      { admin: Boolean(session?.user) }
    );

    let resolvedCustomerId = customerId;
    if (!resolvedCustomerId) {
      if (!customer || !customer.name || !String(customer.name).trim()) {
        return NextResponse.json({ error: 'Customer ID or customer details are required' }, { status: 400 });
      }
      const createdCustomer = await Customer.create({
        name: String(customer.name).trim(),
        firstName: customer.firstName?.trim(),
        lastName: customer.lastName?.trim(),
        email: customer.email ? String(customer.email).toLowerCase().trim() : undefined,
        phone: customer.phone?.trim(),
        socialMediaName: customer.socialMediaName?.trim(),
        referralSource: customer.referralSource?.trim() || customer.howDidYouFindUs?.trim(),
        referralSourceOther: customer.referralSourceOther?.trim() || customer.howDidYouFindUsOther?.trim(),
        clientType: customer.clientType?.toUpperCase() === 'REPEAT' ? 'REPEAT' : 'NEW',
        totalBookings: 0,
        completedBookings: 0,
        totalSpent: 0,
        totalTips: 0,
        totalDiscounts: 0,
        lastVisit: null,
        notes: customer.notes?.trim(),
        nailHistory: customer.nailHistory,
        healthInfo: customer.healthInfo,
        inspoDescription: customer.inspoDescription?.trim(),
        waiverAccepted: typeof customer.waiverAccepted === 'boolean'
          ? customer.waiverAccepted
          : customer.waiverAccepted === 'accept',
        isActive: customer.isActive !== undefined ? Boolean(customer.isActive) : true,
      });
      resolvedCustomerId = createdCustomer._id.toString();
    } else if (customerUpdates && Object.keys(customerUpdates).length > 0) {
      if (existingCustomer) {
        if (customerUpdates.name !== undefined) existingCustomer.name = String(customerUpdates.name).trim();
        if (customerUpdates.email !== undefined) existingCustomer.email = customerUpdates.email ? String(customerUpdates.email).toLowerCase().trim() : undefined;
        if (customerUpdates.phone !== undefined) existingCustomer.phone = customerUpdates.phone?.trim();
        if (customerUpdates.socialMediaName !== undefined) existingCustomer.socialMediaName = customerUpdates.socialMediaName?.trim();
        await existingCustomer.save();
      }
    }

    if (!nailTechId) {
      return NextResponse.json({ error: 'Nail tech ID is required' }, { status: 400 });
    }
    if (assignedNailTechId && nailTechId !== assignedNailTechId) {
      return NextResponse.json({ error: 'You can only create bookings for your assigned nail tech' }, { status: 403 });
    }

    if (!service || !service.type || !service.location || !service.clientType) {
      return NextResponse.json({ 
        error: 'Service information is required (type, location, clientType)' 
      }, { status: 400 });
    }

    const pricingTotal = typeof pricing?.total === 'number' ? pricing.total : 0;
    const pricingDeposit = resolveReservationDeposit(slotIds.length);

    const isExpress = isExpressManiPediServiceType(service.type);
    if (isExpress) {
      if (!service.secondaryNailTechId?.trim()) {
        return NextResponse.json({ error: 'A pedicure nail tech is required for Mani + Pedi Express' }, { status: 400 });
      }
      if (slotIds.length !== 2) {
        return NextResponse.json({ error: 'Mani + Pedi Express requires exactly 2 slots (one per nail tech)' }, { status: 400 });
      }
    }

    const input: CreateBookingInput = {
      slotIds,
      customerId: resolvedCustomerId,
      nailTechId,
      service: {
        type: service.type as ServiceType,
        location: service.location,
        clientType: (service.clientType || '').toLowerCase() === 'repeat' ? 'repeat' : 'new',
        chosenServices: Array.isArray(service.chosenServices) && service.chosenServices.length > 0 ? service.chosenServices : undefined,
        address: service.location === 'home_service' && service.address?.trim() ? service.address.trim() : undefined,
        mode: isExpress || service.mode === 'simultaneous_two_techs' ? 'simultaneous_two_techs' : 'single_tech',
        secondaryNailTechId: typeof service.secondaryNailTechId === 'string' && service.secondaryNailTechId.trim()
          ? service.secondaryNailTechId.trim()
          : undefined,
        secondaryServiceType: service.secondaryServiceType === 'Manicure' || service.secondaryServiceType === 'Pedicure'
          ? service.secondaryServiceType
          : undefined,
      },
      pricing: {
        total: pricingTotal,
        depositRequired: pricingDeposit,
      },
      clientNotes: typeof clientNotes === 'string' ? clientNotes.trim() : undefined,
      adminNotes: typeof adminNotes === 'string' ? adminNotes.trim() : undefined,
    };

    const normalizedCustomerEmail =
      typeof customerEmail === 'string' ? customerEmail.trim().toLowerCase() : '';

    const booking = await createBooking(input);

    let partnerBooking: InstanceType<typeof Booking> | null = null;
    if (booking.expressGroupId) {
      await connectDB();
      partnerBooking = await Booking.findOne({
        expressGroupId: booking.expressGroupId,
        _id: { $ne: booking._id },
      });
    }

    const baseUrl = process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXTAUTH_URL || '';
    const uploadProofToken = createUploadProofToken(booking._id.toString());
    const uploadProofPath = `/booking/upload-proof?token=${encodeURIComponent(uploadProofToken)}`;
    const uploadProofLink = baseUrl ? `${baseUrl}${uploadProofPath}` : uploadProofPath;

    // Send confirmation email and backup to Google Sheets (non-blocking)
    Customer.findById(resolvedCustomerId)
      .then(customer => {
        if (customer) {
          const emailToUse = customer.email || normalizedCustomerEmail;
          if (!emailToUse) {
            console.warn(`Skipping booking confirmation email for ${booking.bookingCode}: no customer email`);
            return;
          }

          if (!customer.email && normalizedCustomerEmail) {
            customer.email = normalizedCustomerEmail;
            customer.save().catch(err =>
              console.error('Failed to save customer fallback email:', err)
            );
          }

          sendBookingPendingEmail(booking, { ...customer.toObject(), email: emailToUse }).catch(err =>
            console.error('Failed to send booking confirmation email:', err)
          );
        }
      })
      .catch(err => console.error('Failed to fetch customer for email:', err));

    // Send push notification to all admins (non-blocking)
    sendPushToAll({
      title: 'New Booking Request',
      body: partnerBooking
        ? `Bookings ${booking.bookingCode} + ${partnerBooking.bookingCode} — Mani + Pedi Express`
        : `Booking ${booking.bookingCode} — ${input.service.type}`,
      tag: 'new-booking',
      requireInteraction: true,
      data: { url: `/admin/bookings` },
    }).catch(err => console.error('[Push] Failed to send new booking notification:', err));

    (async () => {
      try {
        const cust = await Customer.findById(resolvedCustomerId).select('name socialMediaName').lean();
        const rows = partnerBooking ? [booking, partnerBooking] : [booking];
        for (const row of rows) {
          const [tech, slotList] = await Promise.all([
            NailTech.findById(row.nailTechId).select('name').lean(),
            Slot.find({ _id: { $in: row.slotIds } }).sort({ date: 1, time: 1 }).lean(),
          ]);
          const slots = slotList as { date?: string; time?: string }[] | undefined;
          const appointmentDate = slots?.[0]?.date ?? '';
          const appointmentTimes = (slots ?? []).map(s => s.time).filter(Boolean) as string[];
          const nailTechName = (tech as { name?: string })?.name
            ? `Ms. ${(tech as { name: string }).name}`
            : '';
          await syncBookingToSheet(
            row,
            (cust as { name?: string })?.name ?? 'Unknown',
            (cust as { socialMediaName?: string })?.socialMediaName ?? '',
            nailTechName,
            appointmentDate,
            appointmentTimes
          );
        }
      } catch (e) {
        console.error('[Sheets] Booking sync failed:', e);
      }
    })();

    const photoUploadToken = createPhotoUploadToken(booking._id.toString());

    const bookingId = booking._id.toString();
    const eventSourceUrl = baseUrl ? `${baseUrl.replace(/\/$/, '')}/booking` : undefined;
    Customer.findById(resolvedCustomerId)
      .select('email phone')
      .lean()
      .then((cust) => {
        const customer = cust as { email?: string; phone?: string } | null;
        return sendMetaCapiEvent({
          eventName: 'Schedule',
          eventId: metaScheduleEventId(bookingId),
          eventSourceUrl,
          userData: {
            email: customer?.email || normalizedCustomerEmail,
            phone: customer?.phone,
            clientIpAddress: getClientIp(request),
            clientUserAgent: request.headers.get('user-agent'),
          },
          customData: {
            content_ids: [bookingId],
            content_type: 'booking',
            currency: 'PHP',
            value: booking.pricing?.depositRequired ?? 0,
          },
        });
      })
      .catch((err) => console.error('[Meta CAPI] Schedule event failed:', err));

    return NextResponse.json({
      booking: {
        id: booking._id.toString(),
        bookingCode: booking.bookingCode,
        customerId: booking.customerId,
        nailTechId: booking.nailTechId,
        slotIds: booking.slotIds,
        service: booking.service,
        expressGroupId: booking.expressGroupId ?? null,
        status: booking.status,
        paymentStatus: booking.paymentStatus,
        pricing: booking.pricing,
        payment: booking.payment,
        completedAt: booking.completedAt?.toISOString() || null,
        confirmedAt: booking.confirmedAt?.toISOString() || null,
        invoice: booking.invoice || null,
        secondaryInvoice: booking.secondaryInvoice || null,
        clientNotes: booking.clientNotes || '',
        adminNotes: booking.adminNotes || '',
        createdAt: booking.createdAt.toISOString(),
        updatedAt: booking.updatedAt.toISOString(),
      },
      partnerBooking: partnerBooking
        ? {
            id: partnerBooking._id.toString(),
            bookingCode: partnerBooking.bookingCode,
            nailTechId: partnerBooking.nailTechId,
            slotIds: partnerBooking.slotIds,
            service: partnerBooking.service,
          }
        : null,
      uploadProofLink: uploadProofLink || undefined,
      photoUploadToken,
    }, { status: 201 });
  } catch (error: any) {
    if (error instanceof ApiError) {
      return handleApiError(error, request);
    }
    console.error('Error creating booking:', error);
    return NextResponse.json({ 
      error: error.message || 'Failed to create booking' 
    }, { status: 400 });
  }
}

/**
 * GET /api/bookings
 * List bookings with optional filters
 */
export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const assignedNailTechId = session?.user?.assignedNailTechId;

    const { searchParams } = new URL(request.url);
    
    const filters: {
      customerId?: string;
      nailTechId?: string;
      status?: BookingStatus;
      paymentStatus?: PaymentStatus;
      startDate?: Date;
      endDate?: Date;
      limit?: number;
    } = {};

    const range = searchParams.get('range');
    if (range && !searchParams.get('startDate') && !searchParams.get('endDate')) {
      const rangeLower = range.toLowerCase();
      const { startDate, endDate } = getManilaRange(rangeLower);
      if (startDate && endDate) {
        filters.startDate = startDate;
        filters.endDate = endDate;
      }
    }

    if (searchParams.get('customerId')) {
      filters.customerId = searchParams.get('customerId')!;
    }

    if (searchParams.get('nailTechId')) {
      filters.nailTechId = searchParams.get('nailTechId')!;
    }
    // Staff with assigned nail tech: restrict to their tech only
    if (assignedNailTechId) {
      filters.nailTechId = assignedNailTechId;
    }

    if (searchParams.get('status')) {
      filters.status = searchParams.get('status') as BookingStatus;
    }

    if (searchParams.get('paymentStatus')) {
      filters.paymentStatus = searchParams.get('paymentStatus') as PaymentStatus;
    }

    if (searchParams.get('startDate')) {
      filters.startDate = new Date(searchParams.get('startDate')!);
    }

    if (searchParams.get('endDate')) {
      filters.endDate = new Date(searchParams.get('endDate')!);
    }

    if (searchParams.get('limit')) {
      filters.limit = parseInt(searchParams.get('limit')!, 10);
    }

    const bookings = await listBookings(filters);

    const expressGroupIds = Array.from(
      new Set(
        bookings
          .map((b) => (b as { expressGroupId?: string }).expressGroupId)
          .filter((gid): gid is string => Boolean(gid))
      )
    );
    const expressMembersByGroup = new Map<string, Array<{ _id: unknown; nailTechId?: string; service?: { expressSegment?: string } }>>();
    if (expressGroupIds.length > 0) {
      const expressMembers = await Booking.find({ expressGroupId: { $in: expressGroupIds } })
        .select('expressGroupId nailTechId service')
        .lean();
      for (const gid of expressGroupIds) {
        expressMembersByGroup.set(
          gid,
          expressMembers.filter((member: { expressGroupId?: string }) => member.expressGroupId === gid)
        );
      }
    }

    const rawCustomerIds = Array.from(new Set(bookings.map(b => String(b.customerId)).filter(Boolean)));
    const customerIds = rawCustomerIds.filter((id) => mongoose.Types.ObjectId.isValid(id) && String(id).length === 24);
    const rawSlotIds = Array.from(new Set(bookings.flatMap((b) => (b.slotIds || []).map(String))));
    const slotIds = rawSlotIds.filter((id) => mongoose.Types.ObjectId.isValid(id) && String(id).length === 24);
    const customers = customerIds.length
      ? await Customer.find({ _id: { $in: customerIds } })
          .select('_id name email phone socialMediaName isVIP')
          .lean()
      : [];
    const customerById = new Map(
      customers.map((customer: any) => [
        String(customer._id),
        {
          name: customer.name,
          email: customer.email,
          phone: customer.phone,
          socialMediaName: customer.socialMediaName,
          isVIP: customer.isVIP ?? false,
        },
      ])
    );

    const SlotModel = (await import('@/lib/models/Slot')).default;
    const slots = slotIds.length
      ? await SlotModel.find({ _id: { $in: slotIds } })
          .select('_id date time slotType')
          .lean()
      : [];
    const slotById = new Map(slots.map((slot: any) => [String(slot._id), { date: slot.date, time: slot.time, slotType: slot.slotType ?? null }]));

    return NextResponse.json({
      bookings: bookings.map((booking) => {
        const bidSlotIds = booking.slotIds || [];
        const firstSlotId = bidSlotIds[0];
        const slotInfo = firstSlotId ? slotById.get(String(firstSlotId)) : undefined;
        const appointmentTimes = bidSlotIds
          .map((sid) => slotById.get(String(sid))?.time)
          .filter((t): t is string => !!t)
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

        const invoiceTotal = hasAnyRealInvoice(booking)
          ? getCombinedInvoiceTotal(booking)
          : Number(booking.pricing?.total ?? 0);
        const paidAmount = Number(booking.pricing?.paidAmount ?? 0);
        const depositRequired = Number(booking.pricing?.depositRequired ?? 0);
        const tipAmount = Number(booking.pricing?.tipAmount ?? 0);
        const discountAmount = Number(booking.pricing?.discountAmount ?? 0);
        const balance = Math.max(0, invoiceTotal - paidAmount);
        const paymentMethod = booking.payment?.method ?? null;
        const depositPaidAt = booking.payment?.depositPaidAt ?? null;
        const fullyPaidAt = booking.payment?.fullyPaidAt ?? null;

        let service = booking.service ? { ...booking.service } : booking.service;
        const expressGroupId = (booking as { expressGroupId?: string }).expressGroupId;
        if (expressGroupId && service) {
          const pair = resolveExpressTechPair(expressMembersByGroup.get(expressGroupId) || []);
          if (pair) {
            service = {
              ...service,
              mode: 'simultaneous_two_techs',
              secondaryNailTechId:
                String(booking._id) === String(
                  (expressMembersByGroup.get(expressGroupId) || []).find(
                    (m) => m.service?.expressSegment === 'manicure'
                  )?._id
                )
                  ? pair.pedicureTechId
                  : pair.manicureTechId,
            };
          }
        }

        // Derive payment status: no real invoice yet → never "paid", only "partial" at best
        const hasRealInvoice = hasAnyRealInvoice(booking);
        const paymentStatus = hasRealInvoice && balance <= 0
          ? 'paid'
          : paidAmount > 0
            ? 'partial'
            : 'pending';
        const resolvedStatus =
          paymentStatus === 'paid' && fullyPaidAt != null
            ? 'completed'
            : paymentStatus === 'partial'
              ? 'confirmed'
              : (booking.status ?? 'pending');

        return {
          id: booking._id.toString(),
          bookingCode: booking.bookingCode,
          expressGroupId: (booking as { expressGroupId?: string }).expressGroupId ?? null,
          customerId: booking.customerId,
          customerName: customerById.get(String(booking.customerId))?.name || 'Unknown Client',
          customerEmail: customerById.get(String(booking.customerId))?.email || '',
          customerPhone: customerById.get(String(booking.customerId))?.phone || '',
          customerSocialMediaName: customerById.get(String(booking.customerId))?.socialMediaName || '',
          customerIsVIP: customerById.get(String(booking.customerId))?.isVIP || false,
          nailTechId: booking.nailTechId,
          slotIds: booking.slotIds,
          appointmentDate: slotInfo?.date || null,
          appointmentTime: slotInfo?.time || null,
          appointmentTimes: appointmentTimes.length > 0 ? appointmentTimes : (slotInfo?.time ? [slotInfo.time] : []),
          slotType: slotInfo?.slotType ?? null,
          service,
          status: resolvedStatus,
          paymentStatus,
          pricing: booking.pricing,
          payment: booking.payment,
          completedAt: booking.completedAt?.toISOString() || null,
          confirmedAt: booking.confirmedAt?.toISOString() || null,
          invoice: booking.invoice || null,
          secondaryInvoice: booking.secondaryInvoice || null,
          clientNotes: booking.clientNotes || '',
          adminNotes: booking.adminNotes || '',
          clientPhotos: booking.clientPhotos || { inspiration: [], currentState: [] },
          clientPhotoUploadUrl: booking.clientPhotoUploadUrl || null,
          clientPhotoUploadExpiresAt: booking.clientPhotoUploadExpiresAt ? (booking.clientPhotoUploadExpiresAt instanceof Date ? booking.clientPhotoUploadExpiresAt.toISOString() : String(booking.clientPhotoUploadExpiresAt)) : null,
          createdAt: booking.createdAt.toISOString(),
          updatedAt: booking.updatedAt.toISOString(),
          invoiceTotal,
          paidAmount,
          depositRequired,
          tipAmount,
          discountAmount,
          balance,
          paymentMethod,
          depositPaidAt: depositPaidAt ? (depositPaidAt instanceof Date ? depositPaidAt.toISOString() : String(depositPaidAt)) : null,
          fullyPaidAt: fullyPaidAt ? (fullyPaidAt instanceof Date ? fullyPaidAt.toISOString() : String(fullyPaidAt)) : null,
        };
      }),
    });
  } catch (error: any) {
    console.error('Error listing bookings:', error);
    return NextResponse.json({ 
      error: error.message || 'Failed to list bookings' 
    }, { status: 500 });
  }
}

function getManilaRange(range: string): { startDate?: Date; endDate?: Date } {
  const manilaNow = new Date();
  const { year, month, day } = getManilaDateParts(manilaNow);
  if (!year || !month || !day) return {};

  if (range === 'today') {
    return getManilaDayRange(year, month, day);
  }

  if (range === 'week') {
    const startOfWeek = getManilaWeekStart(year, month, day);
    return getManilaRangeFromStart(startOfWeek.year, startOfWeek.month, startOfWeek.day, 7);
  }

  if (range === 'upcoming') {
    const todayStart = manilaMidnightToUtc(year, month, day);
    const tomorrowStart = new Date(todayStart.getTime() + 24 * 60 * 60 * 1000);
    const { year: ty, month: tm, day: td } = getManilaDateParts(tomorrowStart);
    return getManilaRangeFromStart(ty, tm, td, 7);
  }

  if (range === 'month') {
    const startDate = getManilaStartOfMonth(year, month);
    const endDate = getManilaStartOfMonth(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1);
    return { startDate, endDate };
  }

  return {};
}

function getManilaDateParts(date: Date): { year: number; month: number; day: number } {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const year = Number(parts.find(p => p.type === 'year')?.value);
  const month = Number(parts.find(p => p.type === 'month')?.value);
  const day = Number(parts.find(p => p.type === 'day')?.value);
  return { year, month, day };
}

function manilaMidnightToUtc(year: number, month: number, day: number): Date {
  const utcMidnight = Date.UTC(year, month - 1, day, 0, 0, 0);
  const manilaOffsetMs = 8 * 60 * 60 * 1000;
  return new Date(utcMidnight - manilaOffsetMs);
}

function getManilaDayRange(year: number, month: number, day: number): { startDate: Date; endDate: Date } {
  const startDate = manilaMidnightToUtc(year, month, day);
  // End 1ms before next day so toDateStr() yields same day (excludes tomorrow's slots)
  const endDate = new Date(startDate.getTime() + 24 * 60 * 60 * 1000 - 1);
  return { startDate, endDate };
}

function getManilaRangeFromStart(year: number, month: number, day: number, days: number): { startDate: Date; endDate: Date } {
  const startDate = manilaMidnightToUtc(year, month, day);
  const endDate = new Date(startDate.getTime() + days * 24 * 60 * 60 * 1000);
  return { startDate, endDate };
}

function getManilaWeekStart(year: number, month: number, day: number): { year: number; month: number; day: number } {
  const dateUtc = new Date(Date.UTC(year, month - 1, day));
  const dow = dateUtc.getUTCDay(); // 0 Sun ... 6 Sat
  const offset = (dow + 6) % 7; // Monday = 0
  const startDate = new Date(Date.UTC(year, month - 1, day - offset));
  return { year: startDate.getUTCFullYear(), month: startDate.getUTCMonth() + 1, day: startDate.getUTCDate() };
}

function getManilaStartOfMonth(year: number, month: number): Date {
  return manilaMidnightToUtc(year, month, 1);
}
