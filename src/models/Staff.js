import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Staff — a Justiceland team member (sales, support) who signs in to the call
 * tracker app with their mobile number and an OTP. Added and blocked from
 * Admin → Staff; never self-registers.
 *
 * The OTP is stored hashed, used once, and expires; `otpDay`/`otpCount` hold
 * the daily send limit.
 */
const StaffDeviceSchema = new Schema(
  {
    deviceId: { type: String, required: true },
    appType: { type: String, default: 'crm' },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const StaffSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    /** 10 digits, no country code. */
    mobile: { type: String, required: true, unique: true, trim: true },
    role: { type: String, default: 'sales', trim: true },
    status: { type: String, enum: ['active', 'blocked'], default: 'active' },

    otpHash: { type: String, default: '' },
    otpExpiresAt: { type: Date, default: null },
    otpDay: { type: String, default: '' },
    otpCount: { type: Number, default: 0 },

    /** One entry per app type, as verify_otp_user saves it. */
    devices: { type: [StaffDeviceSchema], default: [] },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.models.Staff || mongoose.model('Staff', StaffSchema);
