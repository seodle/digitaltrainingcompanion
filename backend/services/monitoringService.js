const crypto = require("crypto");
const mongoose = require("mongoose");
const Monitoring = require('../models/monitoringModel');
const Response = require("../models/responseModel");
const User = require("../models/userModel");
const Assessment = require("../models/assessmentModel");
const { getResearchForms } = require("../utils/researchForms");
const { pickFields, httpError } = require("../utils/commonUtils");
const { EMAIL_REGEX, splitEmails } = require("../utils/emailUtils");
// Accessed as `emailService.sendMail` (not destructured) so tests can spy on it.
const emailService = require("../utils/emailUtils");
const { buildParticipantHtml, buildOwnerHtml } = require("../utils/emailUtils");

const { AssessmentStatus, RESEARCH_ASSESSMENT_TYPE, ResearchRole } = Assessment;

/**
 * Gets all users who have redeemed a specific sharing code and the owner info.
 * 
 * @param {string} code - The sharing code to look up
 * @returns {Promise<Object>} { result: { usersRedeemed, owner }, status } or { error, status }
 */
const getUsersByRedeemedCode = async (code) => {
  try {
    // Get users who redeemed the code
    const usersRedeemed = await User.find(
      { sharingCodeRedeemed: code },
      'firstName lastName'
    ).lean();

    // Find the monitoring with this sharing code to get the owner's ID
    const monitoring = await Monitoring.findOne({ sharingCode: code });

    if (!monitoring) {
      return { error: 'Monitoring not found', status: 404 };
    }

    // Get the owner's information
    const owner = await User.findById(monitoring.userId, 'firstName lastName -_id').lean();

    return {
      result: {
        usersRedeemed,
        owner: owner ? {
          firstName: owner.firstName,
          lastName: owner.lastName,
          isOwner: true
        } : null
      },
      status: 200
    };
  } catch (error) {
    console.error('Error fetching users by redeemed code:', error);
    return { error: 'Server error during operation', status: 500 };
  }
};

/**
 * Stops sharing for a monitoring: removes the sharing code from all users and clears it on the monitoring.
 * @param {string} monitoringId
 * @returns {Promise<Object>} { message } or { error, status }
 */
const stopSharingMonitoring = async (monitoringId) => {
  try {
    const monitoring = await Monitoring.findById(monitoringId).select('sharingCode');
    if (!monitoring || !monitoring.sharingCode) {
      return { error: 'Monitoring not found or no sharing code', status: 404 };
    }
    const codeToRemove = monitoring.sharingCode;
    // Remove code from all users who redeemed it
    await User.updateMany(
      { sharingCodeRedeemed: codeToRemove },
      { $pull: { sharingCodeRedeemed: codeToRemove } }
    );
    // Clear the sharing code on the monitoring
    await Monitoring.updateOne(
      { _id: monitoringId },
      { $set: { sharingCode: null } }
    );
    return { message: 'Sharing stopped successfully', status: 200 };
  } catch (error) {
    console.error('Error in stopSharingMonitoring:', error);
    return { error: 'Server error during operation', status: 500 };
  }
};

/**
 * Starts sharing for a monitoring by setting a provided sharing code.
 * @param {string} monitoringId
 * @param {string} sharingCode
 * @returns {Promise<Object>} { result } or { error, status }
 */
const startSharingMonitoring = async (monitoringId, sharingCode) => {
  try {
    if (!sharingCode || typeof sharingCode !== 'string' || !sharingCode.trim()) {
      return { error: 'Missing or invalid sharing code', status: 400 };
    }

    const updatedMonitoring = await Monitoring.findByIdAndUpdate(
      monitoringId,
      { $set: { sharingCode } },
      { new: true }
    );

    if (!updatedMonitoring) {
      return { error: 'No monitoring found with the given ID', status: 404 };
    }

    return { result: updatedMonitoring, status: 200 };
  } catch (error) {
    console.error('Error in startSharingMonitoring:', error);
    return { error: 'Server error during operation', status: 500 };
  }
};
/**
 * Creates the research assessments (consent, pre, post) of a monitoring. They are created Open and are
 * read-only afterwards. Idempotent: a form that already exists (same `researchRole`) is not created again.
 *
 * @param {Object} monitoring - the monitoring (needs `_id` and `userId`)
 * @param {string} language - language of the forms, usually the language of the monitoring owner
 * @returns {Promise<Array>} the assessments that were created
 */
const ensureResearchAssessments = async (monitoring, language) => {
    const monitoringId = String(monitoring._id);

    const existing = await Assessment.find({
        monitoringId,
        researchRole: { $in: Object.values(ResearchRole) },
    }).select("researchRole");
    const existingRoles = new Set(existing.map((assessment) => assessment.researchRole));

    const missingForms = getResearchForms(language).filter((form) => !existingRoles.has(form.researchRole));
    if (missingForms.length === 0) {
        return [];
    }

    const firstPosition = (await Assessment.countDocuments({ monitoringId })) + 1;
    const now = new Date();

    // one after the other, so that the creation order (consent, pre, post) is the display order
    const created = [];
    for (const [index, form] of missingForms.entries()) {
        created.push(await Assessment.create({
            userId: monitoring.userId,
            monitoringId,
            position: firstPosition + index,
            name: form.name,
            type: RESEARCH_ASSESSMENT_TYPE,
            status: AssessmentStatus.OPEN,
            researchRole: form.researchRole,
            creationDate: now,
            lastModificationDate: now,
            questions: form.questions.map((question, questionIndex) => ({
                ...question,
                questionId: String(questionIndex + 1),
            })),
        }));
    }
    return created;
};

/**
 * Asynchronously creates a new monitoring document in the database with the provided monitoring data. 
 * @param {Object} monitoringData - An object containing the necessary data to create a monitoring document, including userId, name, description, creationDate, and lastModification.
 * @return {Promise<Object>} A promise that resolves to the newly created monitoring document.
 * @throws {Error} Throws an error if the document cannot be saved to the database, encapsulating any underlying database errors.
 */
const createMonitoring = async (monitoringData) => {
  try {

    // create new Monitoring
    let newMonitoring = new Monitoring({
      orderId: monitoringData.orderId,
      userId: monitoringData.userId,
      name: monitoringData.name,
      description: monitoringData.description,
      courseAiBeaconId: monitoringData.courseAiBeaconId ?? null,
      courseMoodleId: monitoringData.courseMoodleId ?? null,
      courseName: monitoringData.courseName ?? null,
      courseSyncedAt: monitoringData.courseSyncedAt ?? null,
      courseContentIds: Array.isArray(monitoringData.courseContentIds)
        ? monitoringData.courseContentIds
        : [],
      creationDate: monitoringData.creationDate,
      lastModification: monitoringData.lastModification,
      sharingCode: monitoringData.sharingCode,
      // A monitoring created with a course (Moodle or manual) is a research monitoring
      researchEnabled: Boolean(monitoringData.courseMoodleId || monitoringData.courseAiBeaconId),
    });

    // save it to the db
    const createdMonitoring = await newMonitoring.save();
    console.log("New monitoring created successfully");

    // consent / pre / post forms, in the language of the owner
    if (createdMonitoring.researchEnabled) {
      const owner = await User.findById(createdMonitoring.userId).select("language");
      await ensureResearchAssessments(createdMonitoring, owner?.language);
    }
    return createdMonitoring; // Return the created monitoring document
  } catch (error) {
    console.error(error);
    throw new Error("An error occurred while creating the monitoring");
  }
};

/**
 * Fetches monitorings for a user including those accessible via redeemed sharing codes.
 * @param {string} userId - The user's ID.
 * @returns {Promise<Array>} A promise that resolves to an array of monitoring documents.
 */
const getMonitoringsByUserId = async (userId) => {
  try {
    // First, retrieve the user to access their redeemed sharing codes
    const user = await User.findById(userId);
    if (!user) {
      throw new Error("User not found");
    }

    // Array of sharing codes that the user has redeemed
    const redeemedCodes = user.sharingCodeRedeemed || [];

    // Query for monitorings that belong to the user or are linked by a redeemed sharing code
    const monitorings = await Monitoring.find({
      $or: [
        { userId: userId },
        { sharingCode: { $in: redeemedCodes } }
      ]
    });

    return monitorings;
  } catch (error) {
    console.error(error);
    throw new Error("An error occurred while getting the monitorings");
  }
};

/**
 * Fetches a monitoring document by monitoringId.
 * @param {string} monitoringId - The monitoring's ID.
 * @returns {Promise<Object>} A promise that resolves to a monitoring document.
 */
const getMonitoringById = async (monitoringId) => {
  try {
    const monitoring = await Monitoring.findById(monitoringId)
      .populate({
        path: "userId",
        select: "firstName lastName",
      });
    if (!monitoring) {
      throw new Error("Monitoring not found");
    }
    return monitoring;
  } catch (error) {
    console.error(error);
    throw new Error("An error occurred while getting the monitoring");
  }
};



/**
 * Fetches a monitoring document based on its creation date.
 * @param {Date} creationDate - The creation date of the monitoring to be retrieved.
 * @return {Promise<Object>} A promise that resolves to the monitoring document if found.
 * @throws {Error} Throws an error if no monitoring is found or if there is a failure in executing the query.
 */
const getMonitoringByCreationDate = async (creationDate) => {
  try {
    const monitoring = await Monitoring.findOne({ creationDate: creationDate });

    if (!monitoring) {
      throw new Error("No monitoring found with the given creation date");
    }

    return monitoring;
  } catch (error) {
    console.error(error);
    throw new Error("An error occurred while getting the monitoring");
  }
};

// The only monitoring fields a user can change with the regular update. Anything else the client sends
// (it sends back the whole monitoring) is ignored, so e.g. the owner, the sharing code or the research
// fields can never be overwritten by it.
const EDITABLE_MONITORING_FIELDS = ["name", "description"];

/**
 * Updates the name and/or the description of a monitoring. Any other field in the data is ignored.
 *
 * @param {string} monitoringId - The unique identifier of the monitoring to update.
 * @param {Object} updatedMonitoringData - The new values; only the fields in EDITABLE_MONITORING_FIELDS are used.
 * @returns {Promise<Object>} The updated monitoring document.
 * @throws {Error} If no monitoring is found with the given ID or if there's a database error.
 */
const updateMonitoringDetails = async (monitoringId, updatedMonitoringData) => {
  try {
    const editableData = pickFields(updatedMonitoringData, EDITABLE_MONITORING_FIELDS);

    // Finds a monitoring document by its ID and updates it with the editable data
    const updatedMonitoring = await Monitoring.findByIdAndUpdate(
      monitoringId,
      editableData,
      { new: true } // Return the modified document rather than the original
    );

    if (!updatedMonitoring) {
      throw new Error('No monitoring found with the given ID');
    }

    return updatedMonitoring;
  } catch (error) {
    console.error('Error updating monitoring:', error);
    throw error; // Rethrow the error to be handled by the calling function
  }
};

/**
 * Deletes a specific monitoring by its ID.
 * 
 * @param {string} monitoringId - The unique identifier of the monitoring to delete.
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteMonitoring = async (monitoringId) => {
  try {
    // Find the monitoring by ID and remove it
    const deletedMonitoring = await Monitoring.findByIdAndRemove(monitoringId);

    if (deletedMonitoring) {
      return { message: "Monitoring deleted successfully" };
    } else {
      return { error: "No monitoring found with the given id" };
    }
  } catch (error) {
    console.error("Error deleting monitoring:", error);
    throw new Error("An error occurred while deleting the monitoring");
  }
};
const MAX_PARTICIPANTS = 1000;

/**
 * What a client is allowed to see of a participant. The `recordId` is deliberately left out here and
 * everywhere else: nothing sent to a client may link an email to a record id.
 */
const toPublicParticipant = (participant) => ({
    id: String(participant._id),
    email: participant.email,
    tracked: participant.tracked,
});

const newRecordId = () => crypto.randomBytes(8).toString("hex");

/**
 * Loads a research monitoring together with its (normally hidden) participants.
 * @throws 404 if the monitoring does not exist, 400 if it is not a research monitoring.
 */
const loadResearchMonitoring = async (monitoringId) => {
    const monitoring = await Monitoring.findById(monitoringId).select("+participants");
    if (!monitoring) {
        throw httpError(404, "Monitoring not found");
    }
    if (!monitoring.researchEnabled) {
        throw httpError(400, "This monitoring does not track participants");
    }
    return monitoring;
};

const findParticipant = (monitoring, participantId) => {
    const participant = monitoring.participants.id(participantId);
    if (!participant) {
        throw httpError(404, "Participant not found");
    }
    return participant;
};

const saveParticipants = async (monitoring) => {
    monitoring.participantCount = monitoring.participants.length;
    await monitoring.save();
};

/**
 * Makes the responses of a participant anonymous: their record id is unset. Responses are never deleted.
 * Must run BEFORE the participant is untracked or deleted, while their record id is still known.
 */
const stripRecordIdFromResponses = (monitoring, participant) =>
    Response.updateMany(
        { monitoringId: monitoring._id, recordId: participant.recordId },
        { $unset: { recordId: 1 } }
    );

const listParticipants = async (monitoringId) => {
    const monitoring = await loadResearchMonitoring(monitoringId);
    return monitoring.participants.map(toPublicParticipant);
};

/**
 * Adds participants from free text (see `splitEmails`). Invalid emails, and emails already in the
 * monitoring (or repeated in the text), are skipped and reported back.
 * @returns {Promise<{participants: Array, addedCount: number, invalid: string[], duplicates: string[]}>}
 */
const addParticipants = async (monitoringId, text) => {
    const monitoring = await loadResearchMonitoring(monitoringId);

    const knownEmails = new Set(monitoring.participants.map((participant) => participant.email));
    const usedRecordIds = new Set(monitoring.participants.map((participant) => participant.recordId));
    const invalid = [];
    const duplicates = [];
    const toAdd = [];

    splitEmails(text).forEach((email) => {
        if (!EMAIL_REGEX.test(email)) {
            invalid.push(email);
        } else if (knownEmails.has(email)) {
            duplicates.push(email);
        } else {
            knownEmails.add(email);
            toAdd.push(email);
        }
    });

    if (monitoring.participants.length + toAdd.length > MAX_PARTICIPANTS) {
        throw httpError(400, `A monitoring can have at most ${MAX_PARTICIPANTS} participants`);
    }

    toAdd.forEach((email) => {
        // purely random: never derived from the position, the order or the time of insertion
        let recordId = newRecordId();
        while (usedRecordIds.has(recordId)) {
            recordId = newRecordId();
        }
        usedRecordIds.add(recordId);
        monitoring.participants.push({ email, recordId });
    });

    if (toAdd.length > 0) {
        await saveParticipants(monitoring);
    }

    return {
        participants: monitoring.participants.map(toPublicParticipant),
        addedCount: toAdd.length,
        invalid,
        duplicates,
    };
};

const updateParticipantEmail = async (monitoringId, participantId, rawEmail) => {
    const monitoring = await loadResearchMonitoring(monitoringId);
    const participant = findParticipant(monitoring, participantId);

    const [email] = splitEmails(rawEmail);
    if (!email || !EMAIL_REGEX.test(email)) {
        throw httpError(400, "Invalid email address");
    }
    const isUsedByAnother = monitoring.participants.some(
        (other) => String(other._id) !== String(participant._id) && other.email === email
    );
    if (isUsedByAnother) {
        throw httpError(409, "This email is already in the list");
    }

    participant.email = email;
    await saveParticipants(monitoring);
    return toPublicParticipant(participant);
};

/**
 * Withdraws tracking for a participant. Their past responses stay but become anonymous, then the
 * participant is flagged as not tracked (their own record id is kept). If anonymizing the responses
 * fails, nothing else changes, so the teacher can simply retry.
 */
const untrackParticipant = async (monitoringId, participantId) => {
    const monitoring = await loadResearchMonitoring(monitoringId);
    const participant = findParticipant(monitoring, participantId);

    await stripRecordIdFromResponses(monitoring, participant);
    participant.tracked = false;
    await saveParticipants(monitoring);
    return toPublicParticipant(participant);
};

/** Removes a participant from the list. Their responses stay, anonymized like in `untrackParticipant`. */
const deleteParticipant = async (monitoringId, participantId) => {
    const monitoring = await loadResearchMonitoring(monitoringId);
    const participant = findParticipant(monitoring, participantId);

    await stripRecordIdFromResponses(monitoring, participant);
    monitoring.participants.pull(participant._id);
    await saveParticipants(monitoring);
};

const MAX_SEND_ATTEMPTS = 5;
const TRACKED_ONLY_ROLES = [ResearchRole.PRE, ResearchRole.POST];

const containsId = (ids, id) => (ids || []).some((value) => String(value) === String(id));

// Pre/post forms only go to tracked participants; participants excluded for this assessment
// or already served by a previous (partially failed) run are skipped.
const isRecipient = (participant, assessment) => {
    if (containsId(assessment.excludedParticipantIds, participant._id)) return false;
    if (containsId(assessment.sentParticipantIds, participant._id)) return false;
    if (TRACKED_ONLY_ROLES.includes(assessment.researchRole) && !participant.tracked) return false;
    return true;
};

const buildSurveyUrl = (owner, monitoringId, assessments, lang) => {
    const assessmentsQuery = assessments
        .map((assessment) => `assessment[]=${assessment._id}`)
        .join("&");
    const sandbox = owner && owner.sandbox ? "true" : "false";
    return `${emailService.FRONTEND_URL}/completeSurvey?userId=${owner._id}&monitoring=${monitoringId}&${assessmentsQuery}&link=false&lng=${lang}&sandbox=${sandbox}`;
};

// The record id is added to the link only for tracked participants, or when the mail contains the
// consent form (its answer is what links the participant). The server applies the same rules on save.
const addRecordId = (surveyUrl, participant, assessments) => {
    const withRecordId = participant.tracked
        || assessments.some((assessment) => assessment.researchRole === ResearchRole.CONSENT);
    return withRecordId ? `${surveyUrl}&record_id=${participant.recordId}` : surveyUrl;
};

// Sent state is kept per participant, so a retry only mails the people not served yet.
const markFailedAttempt = async (assessmentIds) => {
    await Assessment.updateMany(
        { _id: { $in: assessmentIds } },
        { $inc: { scheduledSendAttempts: 1 }, $set: { scheduledSendStatus: "pending", scheduledSendClaimedAt: null } }
    );
    await Assessment.updateMany(
        { _id: { $in: assessmentIds }, scheduledSendAttempts: { $gte: MAX_SEND_ATTEMPTS } },
        { $set: { scheduledSendStatus: "failed" } }
    );
};

const markFailed = (assessmentIds) => Assessment.updateMany(
    { _id: { $in: assessmentIds } },
    { $set: { scheduledSendStatus: "failed", scheduledSendClaimedAt: null } }
);

/**
 * Sends the claimed (status "sending"), Open assessments of one monitoring to its participants,
 * one personal mail per participant, then stores the outcome on the assessments:
 * "sent", back to "pending" for a retry (attempts + 1), or "failed" (no participants, or too many attempts).
 * @param {string} monitoringId
 * @param {Array} assessments - claimed assessment documents of this monitoring
 */
const sendQuestionnaires = async (monitoringId, assessments) => {
    const assessmentIds = assessments.map((assessment) => assessment._id);
    try {
        if (!emailService.FRONTEND_URL) {
            throw new Error("FRONTEND_URL is not configured");
        }

        const monitoring = await Monitoring.findById(monitoringId)
            .select("name userId scheduledEmailLanguage +participants");
        const owner = monitoring && await User.findById(monitoring.userId).select("email sandbox language");
        if (!monitoring || !owner) {
            console.warn(`Scheduled send failed for monitoring ${monitoringId}: monitoring or owner not found`);
            await markFailed(assessmentIds);
            return;
        }
        if ((monitoring.participants || []).length === 0) {
            console.warn(`Scheduled send failed for monitoring ${monitoringId}: no participants`);
            await markFailed(assessmentIds);
            return;
        }

        const lang = monitoring.scheduledEmailLanguage || owner.language;
        let failures = 0;
        for (const participant of monitoring.participants) {
            const toSend = assessments.filter((assessment) => isRecipient(participant, assessment));
            if (toSend.length === 0) continue;

            const surveyUrl = addRecordId(buildSurveyUrl(owner, monitoringId, toSend, lang), participant, toSend);
            try {
                await emailService.sendMail({
                    to: participant.email,
                    subject: emailService.translate(lang, "invite_subject", { name: monitoring.name }),
                    html: buildParticipantHtml(monitoring, toSend, surveyUrl, lang),
                    text: emailService.translate(lang, "invite_text", { name: monitoring.name, url: surveyUrl }),
                });
                await Assessment.updateMany(
                    { _id: { $in: toSend.map((assessment) => assessment._id) } },
                    { $addToSet: { sentParticipantIds: participant._id } }
                );
            } catch (error) {
                failures += 1;
                console.error(`Could not send the questionnaire to a participant of monitoring ${monitoringId}:`, error.message);
            }
        }

        if (failures > 0) {
            await markFailedAttempt(assessmentIds);
            return;
        }

        await Assessment.updateMany(
            { _id: { $in: assessmentIds } },
            { $set: { scheduledSendStatus: "sent", scheduledSendClaimedAt: null } }
        );

        // Confirmation to the owner (a failure here must not change the sent state).
        try {
            const sentIds = await Assessment.find({ _id: { $in: assessmentIds } }).select("sentParticipantIds");
            const recipientCount = new Set(sentIds.flatMap((assessment) => assessment.sentParticipantIds.map(String))).size;
            if (owner.email) {
                await emailService.sendMail({
                    to: owner.email,
                    subject: emailService.translate(lang, "sent_subject", { name: monitoring.name }),
                    html: buildOwnerHtml(monitoring, assessments, recipientCount, lang),
                    text: emailService.translate(lang, "sent_text", { name: monitoring.name, n: recipientCount }),
                });
            }
        } catch (error) {
            console.error(`Could not send the confirmation for monitoring ${monitoringId}:`, error.message);
        }
    } catch (error) {
        console.error(`Error sending scheduled questionnaires for monitoring ${monitoringId}:`, error);
        await markFailedAttempt(assessmentIds);
    }
};

const STALE_CLAIM_MS = 15 * 60 * 1000;

// A claim left in "sending" (e.g. the server stopped mid-send) goes back to "pending".
// Participants already served are kept in sentParticipantIds, so they are not mailed twice.
const releaseStaleClaims = () => Assessment.updateMany(
    { scheduledSendStatus: "sending", scheduledSendClaimedAt: { $lt: new Date(Date.now() - STALE_CLAIM_MS) } },
    { $set: { scheduledSendStatus: "pending", scheduledSendClaimedAt: null } }
);

// Atomic pending -> sending, assessment by assessment: `findOneAndUpdate` only returns the document to the
// run that switched it, so two runs (cron tick + "Send now") never send the same assessment.
const claimDueAssessments = async () => {
    const now = new Date();
    const due = await Assessment.find({ scheduledSendStatus: "pending", scheduledSendAt: { $lte: now } }).select("_id");
    const claimed = await Promise.all(due.map(({ _id }) => Assessment.findOneAndUpdate(
        { _id, scheduledSendStatus: "pending" },
        { $set: { scheduledSendStatus: "sending", scheduledSendClaimedAt: now } },
        { new: true }
    )));
    return claimed.filter(Boolean);
};

const processDueScheduledEmails = async () => {
    await releaseStaleClaims();
    const claimed = await claimDueAssessments();
    if (claimed.length === 0) {
        return;
    }

    const byMonitoring = new Map();
    const orphanIds = [];
    claimed.forEach((assessment) => {
        const monitoringId = String(assessment.monitoringId || "");
        if (!monitoringId) {
            orphanIds.push(assessment._id);
            return;
        }
        if (!byMonitoring.has(monitoringId)) {
            byMonitoring.set(monitoringId, []);
        }
        byMonitoring.get(monitoringId).push(assessment);
    });

    if (orphanIds.length > 0) {
        await Assessment.updateMany(
            { _id: { $in: orphanIds } },
            { $set: { scheduledSendStatus: "failed", scheduledSendClaimedAt: null } }
        );
    }

    for (const [monitoringId, assessments] of byMonitoring.entries()) {
        // A closed assessment no longer collects answers: its schedule is dropped.
        const closedIds = assessments.filter((assessment) => assessment.status === "Close").map((assessment) => assessment._id);
        const otherIds = assessments
            .filter((assessment) => assessment.status !== "Close" && assessment.status !== "Open")
            .map((assessment) => assessment._id);
        if (closedIds.length > 0) {
            await Assessment.updateMany(
                { _id: { $in: closedIds } },
                { $set: { scheduledSendAt: null, scheduledSendStatus: null, scheduledSendClaimedAt: null } }
            );
        }
        if (otherIds.length > 0) {
            await Assessment.updateMany(
                { _id: { $in: otherIds } },
                { $set: { scheduledSendStatus: "failed", scheduledSendClaimedAt: null } }
            );
        }

        const openAssessments = assessments.filter((assessment) => assessment.status === "Open");
        if (openAssessments.length > 0) {
            await sendQuestionnaires(monitoringId, openAssessments);
        }
    }
};

const EMAIL_LANGS = ["en", "fr", "de", "it", "es"];
const SCHEDULE_FIELDS = "_id name status scheduledSendAt scheduledSendStatus excludedParticipantIds";

// Trims, dedupes and validates the assessment ids of a request.
const normalizeAssessmentIds = (assessmentIds) => {
    const ids = [...new Set(
        (Array.isArray(assessmentIds) ? assessmentIds : [])
            .map((id) => String(id || "").trim())
            .filter(Boolean)
    )];
    if (ids.length === 0) {
        throw httpError(400, "At least one assessment is required");
    }
    if (!ids.every((id) => mongoose.isValidObjectId(id))) {
        throw httpError(400, "Invalid assessment id");
    }
    return ids;
};

const findMonitoringAssessments = async (monitoringId, ids, fields) => {
    const assessments = await Assessment.find({
        _id: { $in: ids },
        monitoringId: String(monitoringId),
    }).select(fields);
    if (assessments.length !== ids.length) {
        throw httpError(400, "One or more assessments do not belong to this monitoring");
    }
    return assessments;
};

const getEmailSchedule = async (monitoringId) => {
    const monitoring = await Monitoring.findById(monitoringId)
        .select("scheduledEmailLanguage participantCount");
    if (!monitoring) {
        throw httpError(404, "Monitoring not found");
    }

    const assessments = await Assessment.find({ monitoringId: String(monitoringId) })
        .select(SCHEDULE_FIELDS);

    return {
        language: monitoring.scheduledEmailLanguage || "en",
        participantCount: monitoring.participantCount || 0,
        assessments,
    };
};

/**
 * Schedules (or sends right now with `sendNow`) the questionnaires of the given assessments.
 * Recipients are the participants of the monitoring at send time, minus the excluded ones of each assessment.
 * `excludedParticipantIds` can only be set by the monitoring owner; when omitted the stored exclusions are kept.
 */
const updateEmailSchedule = async (
    monitoringId,
    { assessmentIds, scheduledSendAt, language, excludedParticipantIds, sendNow },
    requesterId
) => {
    const ids = normalizeAssessmentIds(assessmentIds);

    let sendAt = new Date();
    if (!sendNow) {
        sendAt = scheduledSendAt ? new Date(scheduledSendAt) : null;
        if (!sendAt || Number.isNaN(sendAt.getTime())) {
            throw httpError(400, "A valid date and time is required");
        }
        if (sendAt.getTime() <= Date.now()) {
            throw httpError(400, "The scheduled date must be in the future");
        }
    }

    const choosesRecipients = excludedParticipantIds !== undefined;
    const monitoring = await Monitoring.findById(monitoringId)
        .select(`userId participantCount scheduledEmailLanguage${choosesRecipients ? " +participants" : ""}`);
    if (!monitoring) {
        throw httpError(404, "Monitoring not found");
    }
    if (!monitoring.participantCount) {
        throw httpError(400, "This monitoring has no participants to send to");
    }

    const scheduledLanguage = String(language || monitoring.scheduledEmailLanguage || "en").toLowerCase().slice(0, 2);
    if (!EMAIL_LANGS.includes(scheduledLanguage)) {
        throw httpError(400, "language must be one of: en, fr, de, it, es");
    }

    let excludedIds;
    if (choosesRecipients) {
        if (String(monitoring.userId) !== String(requesterId)) {
            throw httpError(403, "Only the monitoring owner can choose the recipients");
        }
        if (!Array.isArray(excludedParticipantIds)) {
            throw httpError(400, "excludedParticipantIds must be a list");
        }
        excludedIds = [...new Set(excludedParticipantIds.map((id) => String(id)))];
        const knownIds = new Set(monitoring.participants.map((participant) => String(participant._id)));
        if (!excludedIds.every((id) => knownIds.has(id))) {
            throw httpError(400, "Unknown participant");
        }
    }

    const assessments = await findMonitoringAssessments(monitoringId, ids, "status scheduledSendStatus");
    if (assessments.some((assessment) => assessment.status !== "Open")) {
        throw httpError(400, "Only open assessments can be scheduled");
    }
    if (assessments.some((assessment) => assessment.scheduledSendStatus === "sending")) {
        throw httpError(409, "These questionnaires are being sent right now");
    }

    // Scheduling again an assessment that was already sent is a deliberate new send: everyone gets it again.
    // A pending or failed one keeps its record, so participants already served are not mailed twice.
    await Assessment.updateMany(
        { _id: { $in: ids }, scheduledSendStatus: "sent" },
        { $set: { sentParticipantIds: [] } }
    );
    const update = {
        scheduledSendAt: sendAt,
        scheduledSendStatus: "pending",
        scheduledSendAttempts: 0,
        scheduledSendClaimedAt: null,
    };
    if (excludedIds) {
        update.excludedParticipantIds = excludedIds;
    }
    await Assessment.updateMany({ _id: { $in: ids } }, { $set: update });
    await Monitoring.updateOne({ _id: monitoringId }, { $set: { scheduledEmailLanguage: scheduledLanguage } });

    if (sendNow) {
        // The send can take a while: it runs in the background, the response does not wait for it.
        processDueScheduledEmails().catch((error) => console.error("Send now failed:", error));
    }

    return {
        language: scheduledLanguage,
        assessments: await Assessment.find({ _id: { $in: ids } }).select(SCHEDULE_FIELDS),
    };
};

const cancelEmailSchedule = async (monitoringId, assessmentIds) => {
    const ids = normalizeAssessmentIds(assessmentIds);

    if (!(await Monitoring.exists({ _id: monitoringId }))) {
        throw httpError(404, "Monitoring not found");
    }
    await findMonitoringAssessments(monitoringId, ids, "_id");

    await Assessment.updateMany(
        { _id: { $in: ids }, scheduledSendStatus: "pending" },
        { $set: { scheduledSendAt: null, scheduledSendStatus: null } }
    );

    return {
        assessments: await Assessment.find({ _id: { $in: ids } }).select(SCHEDULE_FIELDS),
    };
};

module.exports = {
  createMonitoring, getMonitoringsByUserId, getMonitoringByCreationDate, getMonitoringById,
  updateMonitoringDetails, deleteMonitoring, stopSharingMonitoring, startSharingMonitoring, getUsersByRedeemedCode,
  ensureResearchAssessments,
  MAX_PARTICIPANTS, listParticipants, addParticipants, updateParticipantEmail, untrackParticipant, deleteParticipant,
  getEmailSchedule, updateEmailSchedule, cancelEmailSchedule, sendQuestionnaires, MAX_SEND_ATTEMPTS, processDueScheduledEmails
};