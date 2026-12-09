import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import LoginOtp from '@/models/LoginOtp';
import { checkThrottledOtp } from '@/lib/loginOtp';
import { readFields, reply, tokenOk, tenDigits, handle } from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/**
 * POST /api/staff-app/verify_otp_user — staff login, step 2.
 *
 *   mobile                10-digit mobile
 *   otp                   the code from the SMS
 *   device_id             the app's device / FCM token
 *   app_type              optional, default "crm"
 *   security_token_check  the app's fixed token
 *
 * {"error":false,"msg":"OTP Verified Successfully",
 *  "User Details":{"user_id":"..","user_name":"..","user_type":"..","status":"..","block_status":".."}}
 *
 * The code is checked by the same OTP service that sent it (lib/loginOtp),
 * five wrong tries per code. user_id is the staff member's id (a
 * 24-character string); the app sends it, with the same device_id, on every
 * call-tracker request.
 */
export async function POST(request) {
  return handle(async () => {
    const fields = await readFields(request);
    if (!tokenOk(fields.get('security_token_check'))) {
      return reply({ error: true, msg: 'Access Error!' });
    }

    const mobile = tenDigits(fields.get('mobile'));
    const otp = fields.get('otp');
    const deviceId = fields.get('device_id');
    const appType = fields.get('app_type') || 'crm';
    if (!mobile || !/^\d{4,6}$/.test(otp)) {
      return reply({ error: true, msg: 'Required parameter missing' });
    }

    await connectDB();
    const staff = await Staff.findOne({ mobile });
    if (!staff) {
      return reply({ error: true, msg: 'This mobile number is not registered. Please contact IT Department.' });
    }
    if (staff.status !== 'active') {
      return reply({ error: true, msg: 'Your account is blocked. Please contact IT Department.' });
    }

    const checked = await checkThrottledOtp(LoginOtp, mobile, otp);
    if (!checked.ok) {
      const locked = checked.body?.error === 'locked';
      return reply({ error: true, msg: locked ? checked.body.message : 'Invalid OTP!' });
    }

    // Same staff + same app type: replace the device, otherwise add one.
    const now = new Date();
    // The same phone signing in again keeps what it last reported about itself.
    const previous = (staff.devices || []).find((d) => d.deviceId === deviceId);
    const devices = (staff.devices || []).filter((d) => d.appType !== appType && d.deviceId !== deviceId);
    if (deviceId) {
      const kept = previous?.toObject ? previous.toObject() : previous || {};
      devices.push({ ...kept, deviceId, appType, updatedAt: now });
    }
    await Staff.updateOne({ _id: staff._id }, { $set: { devices, lastLoginAt: now } });

    return reply({
      error: false,
      msg: 'OTP Verified Successfully',
      'User Details': {
        user_id: String(staff._id),
        user_name: staff.name,
        user_type: staff.role || 'sales',
        status: '1',
        block_status: '0',
      },
    });
  });
}
