import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * [assign-lawyer] TRIAL FEATURE — branch `feature/admin-assign-lawyer`.
 * Added so an admin can hand a registered user (client) to a lawyer from the
 * admin Users page. To remove the feature, delete this file together with the
 * other files listed in docs/ASSIGN_LAWYER_FEATURE.md.
 *
 * LawyerAssignment — one client matter given to one lawyer by an admin.
 *
 * It is a REFERRAL only: no money moves. The lawyer sees the client's name,
 * phone and matter in their dashboard ("Assigned Clients") and contacts them.
 *
 * A separate record (not a field on User) so one client can have several
 * matters — e.g. a divorce with one lawyer and a property dispute with
 * another.
 *
 * status
 *   assigned  — live; the lawyer should contact the client
 *   closed    — admin marked the matter as done
 *   cancelled — admin withdrew it (wrong lawyer, client no longer interested)
 *
 * Reassigning keeps the same record and swaps the lawyer; every change is
 * written to `history` so the admin can see who had it before.
 *
 * Name/phone fields are snapshots taken when assigned, so the lawyer's list
 * still reads correctly if the client edits or deletes their account later.
 */

const HistorySchema = new Schema(
  {
    action: { type: String, enum: ['assigned', 'reassigned', 'closed', 'cancelled'], required: true },
    advocateId: { type: Schema.Types.ObjectId, ref: 'Advocate', default: null },
    advocateName: { type: String, default: '' },
    note: { type: String, default: '' },
    by: { type: String, default: '' }, // admin email
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const LawyerAssignmentSchema = new Schema(
  {
    // The client.
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    userName: { type: String, default: '' },
    userPhone: { type: String, default: '' },
    userEmail: { type: String, default: '' },
    userCity: { type: String, default: '' },

    // What the client needs — names from CATEGORIES / SUB_SERVICES in
    // src/data/categories.js, the same names lawyers pick as specializations.
    category: { type: String, required: true, trim: true },
    subCategory: { type: String, default: '', trim: true },
    note: { type: String, default: '', trim: true, maxlength: 2000 },

    // The lawyer it is given to.
    advocateId: { type: Schema.Types.ObjectId, ref: 'Advocate', required: true, index: true },
    advocateName: { type: String, default: '' },
    advocateLegalCareId: { type: String, default: '' },

    status: { type: String, enum: ['assigned', 'closed', 'cancelled'], default: 'assigned', index: true },
    assignedBy: { type: String, default: '' }, // admin email
    assignedAt: { type: Date, default: Date.now },
    closedAt: { type: Date, default: null },

    history: { type: [HistorySchema], default: [] },
  },
  { timestamps: true }
);

LawyerAssignmentSchema.index({ advocateId: 1, assignedAt: -1 });
LawyerAssignmentSchema.index({ userId: 1, assignedAt: -1 });

export default mongoose.models.LawyerAssignment || mongoose.model('LawyerAssignment', LawyerAssignmentSchema);
