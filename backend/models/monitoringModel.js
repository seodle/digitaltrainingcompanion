const mongoose = require("mongoose");

// Research participant (one per student email). `recordId` is the random, hidden identifier saved on
// the participant's responses; it must never be sent to a client nor linked to the email outside the DB.
const participantSchema = new mongoose.Schema({
    email: { type: String, required: true },
    recordId: { type: String, required: true },
    /** True once the participant consented (and until they are untracked). Decides if responses keep the recordId. */
    tracked: { type: Boolean, default: false },
    /** True once the consent form was submitted for this participant (it can only be answered once). */
    consentProcessed: { type: Boolean, default: false },
    /** When the consent form was submitted for this participant (null until then). */
    consentProcessedAt: { type: Date, default: null },
});

// Monitoring Schema
const monitoringSchema = new mongoose.Schema({
    orderId: Number,
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "Users" },
    name: String,
    description: String,
    /** AI Beacon internal course id (from sync response). */
    courseAiBeaconId: { type: String, default: null },
    /** Moodle / LMS course id (from available courses). */
    courseMoodleId: { type: String, default: null },
    courseName: { type: String, default: null },
    courseSyncedAt: { type: Date, default: null },
    /** AI Beacon content ids (from course contents), used for assessment generation. */
    courseContentIds: { type: [Number], default: [] },
    creationDate: { type: Date, default: Date.now }, // should be createdAt
    lastModificationDate: { type: Date, default: Date.now }, // should be updatedAt
    sharingCode: { type: String, default: null },
    scheduledEmailLanguage: { type: String, default: "en" },
    /** Research monitoring (linked to a course): consent/pre/post forms and participants tracking. Set at creation only. */
    researchEnabled: { type: Boolean, default: false },
    /**
     * `select: false`: never loaded by a normal query, so emails and record ids can't leak with a monitoring.
     * Only the participants service reads it, with `.select("+participants")`.
     */
    participants: { type: [participantSchema], default: [], select: false },
    /** Number of participants, kept in sync by the participants service (the list itself is hidden). */
    participantCount: { type: Number, default: 0 }
});

const model = mongoose.model("Monitoring", monitoringSchema);
// const monitoringSandbox = mongoose.model("MonitoringSandbox", monitoringSchema, "monitoring-sandbox");

module.exports = model;