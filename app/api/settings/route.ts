import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth-options';
import { handleApiError } from '@/lib/apiError';

export const dynamic = 'force-dynamic';
import connectDB from '@/lib/mongodb';
import Settings from '@/lib/models/Settings';
import { requireCanManageSettings } from '@/lib/api-rbac';

const patchSettingsSchema = z.object({
  businessName: z.string().max(200).optional(),
  reservationFee: z.number().min(0).optional(),
  adminCommissionRate: z.number().min(0).max(100).optional(),
  emailNotifications: z.boolean().optional(),
  smsNotifications: z.boolean().optional(),
  reminderHoursBefore: z.number().min(0).max(168).optional(),
  googleSheetsId: z.string().max(500).optional(),
  googleSheetsEnabled: z.boolean().optional(),
}).strict();

export async function GET(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const forbid = await requireCanManageSettings(session, request);
    if (forbid) return forbid;

    await connectDB();
    let settings = await Settings.findById('global').lean();

    if (!settings) {
      const defaultSettings = await Settings.create({
        _id: 'global',
        businessName: 'Glammed Nails by Jhen',
        reservationFee: 1000,
        emailNotifications: true,
        smsNotifications: false,
        reminderHoursBefore: 24,
      });
      settings = defaultSettings.toObject();
    }

    return NextResponse.json({
      businessName: settings.businessName,
      reservationFee: settings.reservationFee,
      adminCommissionRate: (settings as { adminCommissionRate?: number }).adminCommissionRate ?? 10,
      emailNotifications: settings.emailNotifications,
      smsNotifications: settings.smsNotifications,
      reminderHoursBefore: settings.reminderHoursBefore,
      googleSheetsId: (settings as { googleSheetsId?: string }).googleSheetsId ?? '',
      googleSheetsEnabled: (settings as { googleSheetsEnabled?: boolean }).googleSheetsEnabled ?? false,
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await getServerSession(authOptions);
    const previewBody = await request.clone().json().catch(() => undefined);
    const changedKeys =
      previewBody && typeof previewBody === 'object' && !Array.isArray(previewBody)
        ? Object.keys(previewBody as Record<string, unknown>)
        : undefined;
    const forbid = await requireCanManageSettings(session, request, {
      changedKeys,
    });
    if (forbid) return forbid;

    const body = await request.json();
    const parsed = patchSettingsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: parsed.error.flatten() },
        { status: 400 }
      );
    }
    await connectDB();

    const update: Record<string, unknown> = {};
    const data = parsed.data;
    if (data.businessName !== undefined) update.businessName = data.businessName;
    if (data.reservationFee !== undefined) update.reservationFee = data.reservationFee;
    if (data.adminCommissionRate !== undefined) update.adminCommissionRate = data.adminCommissionRate;
    if (data.emailNotifications !== undefined) update.emailNotifications = data.emailNotifications;
    if (data.smsNotifications !== undefined) update.smsNotifications = data.smsNotifications;
    if (data.reminderHoursBefore !== undefined) update.reminderHoursBefore = data.reminderHoursBefore;
    if (data.googleSheetsId !== undefined) update.googleSheetsId = data.googleSheetsId;
    if (data.googleSheetsEnabled !== undefined) update.googleSheetsEnabled = data.googleSheetsEnabled;

    const settings = await Settings.findByIdAndUpdate(
      'global',
      { $set: update },
      { new: true, upsert: true }
    ).lean();

    return NextResponse.json({
      businessName: settings.businessName,
      reservationFee: settings.reservationFee,
      adminCommissionRate: (settings as { adminCommissionRate?: number }).adminCommissionRate ?? 10,
      emailNotifications: settings.emailNotifications,
      smsNotifications: settings.smsNotifications,
      reminderHoursBefore: settings.reminderHoursBefore,
      googleSheetsId: (settings as { googleSheetsId?: string }).googleSheetsId ?? '',
      googleSheetsEnabled: (settings as { googleSheetsEnabled?: boolean }).googleSheetsEnabled ?? false,
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
