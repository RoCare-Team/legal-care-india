import mongoose from 'mongoose';
import { STAFF_ROLE_KEYS, DEFAULT_STAFF_ROLE } from '@/constants/staffRoles';

const { Schema } = mongoose;

/**
 * Staff — a Justiceland team member (sales, support) who signs in to the call
 * tracker app with their mobile number and an OTP. Added and blocked from
 * Admin → Staff; never self-registers.
 *
 * The OTP itself is sent and checked by the site's login OTP service
 * (lib/loginOtp), like the user and lawyer logins.
 */
const StaffDeviceSchema = new Schema(
  {
    deviceId: { type: String, required: true },
    appType: { type: String, default: 'crm' },
    updatedAt: { type: Date, default: Date.now },

    // The phone, as save_call_details last reported it. All optional: an
    // older app never sends them.
    /** Default dialer package, e.g. com.android.contacts */
    dialerApp: { type: String, default: null },
    /** e.g. Phone */
    dialerName: { type: String, default: null },
    /** on / off / some_calls / wrong_dialer / google_dialer_only / unknown */
    phoneRecorder: { type: String, default: null },
    deviceBrand: { type: String, default: null },
    deviceModel: { type: String, default: null },
    androidVersion: { type: String, default: null },
    /** When the six fields above were last sent. */
    phoneInfoUpdatedAt: { type: Date, default: null },
  },
  { _id: false }
);

const StaffSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    /** 10 digits, no country code. */
    mobile: { type: String, required: true, unique: true, trim: true },
    /** See constants/staffRoles. */
    role: { type: String, enum: STAFF_ROLE_KEYS, default: DEFAULT_STAFF_ROLE },
    status: { type: String, enum: ['active', 'blocked'], default: 'active' },

    /** One entry per app type, as verify_otp_user saves it. */
    devices: { type: [StaffDeviceSchema], default: [] },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.models.Staff || mongoose.model('Staff', StaffSchema);
