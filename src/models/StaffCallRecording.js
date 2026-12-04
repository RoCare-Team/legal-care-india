import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * The audio of one StaffCall.
 *
 * In the database because the host's filesystem is read-only (the same reason
 * CallRecordingPart exists). One document per call — an upload is capped well
 * under the 16 MB document limit — and kept in its own collection so a report
 * query never drags audio across with it.
 */
const StaffCallRecordingSchema = new Schema(
  {
    call: { type: Schema.Types.ObjectId, ref: 'StaffCall', required: true, unique: true },
    contentType: { type: String, required: true },
    ext: { type: String, default: '' },
    data: { type: Buffer, required: true },
    size: { type: Number, default: 0 },
  },
  { timestamps: true }
);

export default mongoose.models.StaffCallRecording
  || mongoose.model('StaffCallRecording', StaffCallRecordingSchema);
