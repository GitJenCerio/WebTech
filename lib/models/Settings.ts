import mongoose from 'mongoose';

export interface ISettings extends mongoose.Document {
  businessName: string;
  reservationFee: number;
  adminCommissionRate: number;
  emailNotifications: boolean;
  smsNotifications: boolean;
  reminderHoursBefore: number;
  googleSheetsId: string;
  googleSheetsEnabled: boolean;
}

const SettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: 'global' },
    businessName: { type: String, default: 'Glammed Nails by Jhen' },
    reservationFee: { type: Number, default: 1000 },
    adminCommissionRate: { type: Number, default: 10, min: 0, max: 100 },
    emailNotifications: { type: Boolean, default: true },
    smsNotifications: { type: Boolean, default: false },
    reminderHoursBefore: { type: Number, default: 24 },
    googleSheetsId: { type: String, default: '' },
    googleSheetsEnabled: { type: Boolean, default: false },
  },
  { timestamps: true }
);

const Settings = mongoose.models.Settings || mongoose.model<ISettings>('Settings', SettingsSchema);
export default Settings;
