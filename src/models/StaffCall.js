import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * StaffCall — one phone call a staff member made or received, as the call
 * tracker app reports it (POST /api/staff-app/save_call_details).
 *
 * `callId` is made by the app and unique across all staff: the same call sent
 * twice updates its row instead of adding one. The audio, when there is any,
 * is a StaffCallRecording keyed to this row.
 */
const StaffCallSchema = new Schema(
  {
    callId: { type: String, required: true, unique: true, trim: true },
    staff: { type: Schema.Types.ObjectId, ref: 'Staff', required: true, index: true },
    deviceId: { type: String, default: '' },

    userMobile: { type: String, default: null },
    customerMobile: { type: String, required: true },
    /** Last ten digits of the customer's number, for search. */
    customerKey: { type: String, default: '', index: true },
    customerName: { type: String, default: null },

    direction: { type: String, enum: ['incoming', 'outgoing', 'missed', 'rejected', 'other'], default: 'other' },
    callStatus: { type: String, enum: ['connected', 'not_connected', 'busy', 'no_answer', 'other'], default: 'other' },
    startTime: { type: Date, required: true },
    endTime: { type: Date, default: null },
    durationSec: { type: Number, default: 0, min: 0 },
    simSlot: { type: String, default: null },

    recordingStatus: { type: String, enum: ['found', 'missing', 'notNeeded'], default: 'notNeeded' },
    /** Set once the audio is on the server. `key` is its path in S3; empty means it is in StaffCallRecording. */
    recording: {
      key: { type: String, default: '' },
      ext: { type: String, default: '' },
      contentType: { type: String, default: '' },
      size: { type: Number, default: 0 },
      uploadedAt: { type: Date, default: null },
    },

    outcome: { type: String, default: null },
    note: { type: String, default: null },
    followUpAt: { type: Date, default: null },
  },
  { timestamps: true }
);

StaffCallSchema.index({ staff: 1, startTime: -1 });
StaffCallSchema.index({ startTime: -1 });

export default mongoose.models.StaffCall || mongoose.model('StaffCall', StaffCallSchema);
