import { Mic, MicOff } from 'lucide-react';

const LABELS = {
  on: 'Recorder on',
  off: 'Recorder off',
  some_calls: 'Some calls only',
  wrong_dialer: 'Wrong dialer',
  google_dialer_only: 'Google dialer only',
  unknown: 'Unknown',
};

/**
 * The staff phone's call-recorder state, as the call tracker app last
 * reported it with save_call_details: green when every call is recorded
 * ("on"), red for anything else. A phone on an older app that never reports
 * it shows a neutral "Not reported" instead of an alarm.
 *
 * @param {object} props
 * @param {object|null} props.device  phoneRecorder, dialerName, dialerApp, deviceBrand, deviceModel, androidVersion, phoneInfoUpdatedAt
 * @param {boolean} [props.details]   also print the dialer and phone under the badge
 */
export default function RecorderBadge({ device, details = false }) {
  const state = device?.phoneRecorder || '';
  const phone = [device?.deviceBrand, device?.deviceModel].filter(Boolean).join(' ');
  const dialer = device?.dialerName || device?.dialerApp || '';
  const title = [
    dialer && `Dialer: ${dialer}${device?.dialerApp && device?.dialerName ? ` (${device.dialerApp})` : ''}`,
    phone && `Phone: ${phone}`,
    device?.androidVersion && `Android ${device.androidVersion}`,
    device?.phoneInfoUpdatedAt && `Updated ${new Date(device.phoneInfoUpdatedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`,
  ].filter(Boolean).join('\n');

  if (!state) {
    return <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">Not reported</span>;
  }

  const on = state === 'on';
  const Icon = on ? Mic : MicOff;
  return (
    <span className="inline-flex flex-col items-start gap-0.5" title={title || undefined}>
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${
          on ? 'bg-emerald-50 text-emerald-700 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-rose-200'
        }`}
      >
        <Icon className="h-3 w-3" aria-hidden="true" />
        {LABELS[state] || state}
      </span>
      {details && (dialer || phone) && (
        <span className="text-[11px] leading-tight text-ink/45">
          {[dialer, phone, device?.androidVersion && `Android ${device.androidVersion}`].filter(Boolean).join(' · ')}
        </span>
      )}
    </span>
  );
}

/** The device whose report is newest — what a staff member's phone is doing now. */
export function latestReportedDevice(devices = []) {
  return [...devices]
    .filter((d) => d?.phoneInfoUpdatedAt)
    .sort((a, b) => new Date(b.phoneInfoUpdatedAt) - new Date(a.phoneInfoUpdatedAt))[0] || null;
}
