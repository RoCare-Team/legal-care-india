import { connectDB } from '@/lib/db';
import Staff from '@/models/Staff';
import LoginOtp from '@/models/LoginOtp';
import { sendThrottledOtp } from '@/lib/loginOtp';
import { readFields, reply, tokenOk, tenDigits, handle } from '@/lib/staffApp';

export const dynamic = 'force-dynamic';

/**
 * POST /api/staff-app/send_otp_user — staff login, step 1.
 *
 *   mobile                10-digit mobile of a staff member (Admin → Staff)
 *   security_token_check  the app's fixed token (STAFF_APP_TOKEN)
 *
 * {"error":false,"msg":"OTP Sent Successfully! Please wait while delivering."}
 * {"error":true,"msg":"..."}
 *
 * The code goes out through the same OTP service the website's user and
 * lawyer logins use (lib/loginOtp), with the same limits: 30 seconds between
 * codes and five an hour per number.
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
    const staff = await Staff.findOne({ mobile }).select('status').lean();
    if (!staff) {
      return reply({ error: true, msg: 'This mobile number is not registered. Please contact IT Department.' });
    }
    if (staff.status !== 'active') {
      return reply({ error: true, msg: 'Your account is blocked. Please contact IT Department.' });
    }

    const sent = await sendThrottledOtp(LoginOtp, mobile);
    if (!sent.ok) {
      return reply({ error: true, msg: sent.body?.message || 'Something went wrong! Please try again.' });
    }
    return reply({ error: false, msg: 'OTP Sent Successfully! Please wait while delivering.' });
  });
}
