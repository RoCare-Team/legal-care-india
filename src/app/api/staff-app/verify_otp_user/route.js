import crypto from 'crypto';
import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import { readFields, reply, tokenOk, tenDigits, hashOtp, handle } from '@/lib/staffApp';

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
 * user_id is the staff member's id (a 24-character string). The app sends it,
 * with the same device_id, on every call-tracker request.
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

    const expected = staff.otpHash || '';
    const given = hashOtp(staff._id, otp);
    const valid =
      expected.length === given.length &&
      crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given)) &&
      staff.otpExpiresAt && staff.otpExpiresAt > new Date();
    if (!valid) return reply({ error: true, msg: 'Invalid OTP!' });

    // One use only: cleared on the condition it is still the same code, so two
    // requests at once cannot both get in.
    const now = new Date();
    const cleared = await Staff.updateOne(
      { _id: staff._id, otpHash: expected },
      { $set: { otpHash: '', otpExpiresAt: null, lastLoginAt: now } }
    );
    if (cleared.modifiedCount !== 1) return reply({ error: true, msg: 'Invalid OTP!' });

    // Same staff + same app type: replace the device, otherwise add one.
    if (deviceId) {
      const devices = (staff.devices || []).filter((d) => d.appType !== appType);
      devices.push({ deviceId, appType, updatedAt: now });
      await Staff.updateOne({ _id: staff._id }, { $set: { devices } });
    }

    return reply({
      error: false,
      msg: 'OTP Verified Successfully',
      'User Details': {
        user_id: String(staff._id),
        user_name: staff.name,
        user_type: staff.role || 'sales',
        status: staff.status === 'active' ? '1' : '0',
        block_status: staff.status === 'blocked' ? '1' : '0',
      },
    });
  });
}
