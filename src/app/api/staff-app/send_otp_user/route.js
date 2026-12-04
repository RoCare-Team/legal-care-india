import crypto from 'crypto';
import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import { sendOtpSms } from '@/lib/sms';
import { readFields, reply, tokenOk, tenDigits, hashOtp, istDay, handle } from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/** Most OTPs one number can ask for in a day. */
const OTP_DAILY_LIMIT = 5;
/** How long a sent OTP stays usable. */
const OTP_TTL_MS = 10 * 60 * 1000;

/**
 * POST /api/staff-app/send_otp_user — staff login, step 1.
 *
 *   mobile                10-digit mobile of a staff member (Admin → Staff)
 *   security_token_check  the app's fixed token (STAFF_APP_TOKEN)
 *
 * {"error":false,"msg":"OTP Sent Successfully! Please wait while delivering."}
 * {"error":true,"msg":"..."}
 */
export async function POST(request) {
  return handle(async () => {
    const fields = await readFields(request);
    if (!tokenOk(fields.get('security_token_check'))) {
      return reply({ error: true, msg: 'Access Error!' });
    }

    const mobile = tenDigits(fields.get('mobile'));
    if (!mobile) {
      return reply({ error: true, msg: 'Please Enter 10 Digits Valid Mobile Number' });
    }

    await connectDB();
    const staff = await Staff.findOne({ mobile });
    if (!staff) {
      return reply({ error: true, msg: 'This mobile number is not registered. Please contact IT Department.' });
    }
    if (staff.status !== 'active') {
      return reply({ error: true, msg: 'Your account is blocked. Please contact IT Department.' });
    }

    const today = istDay();
    if (staff.otpDay === today && staff.otpCount >= OTP_DAILY_LIMIT) {
      return reply({ error: true, msg: "You have reached today's OTP limit. Please try again tomorrow." });
    }

    const otp = String(crypto.randomInt(1000, 10000));
    staff.otpHash = hashOtp(staff._id, otp);
    staff.otpExpiresAt = new Date(Date.now() + OTP_TTL_MS);
    staff.otpCount = staff.otpDay === today ? staff.otpCount + 1 : 1;
    staff.otpDay = today;
    await staff.save();

    await sendOtpSms({ phone: mobile, otp });
    return reply({ error: false, msg: 'OTP Sent Successfully! Please wait while delivering.' });
  });
}
