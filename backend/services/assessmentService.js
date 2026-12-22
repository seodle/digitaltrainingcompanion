const Assessment = require('../models/assessmentModel');
const Monitoring = require('../models/monitoringModel');
const mongoose = require('mongoose');
const { ASSESSMENT_TYPES_BY_USER_TYPE, LEARNING_ASSESSMENT_TYPES, STUDENT_ASSESSMENT_TYPES, RESEARCH_ASSESSMENT_TYPE } = Assessment;
const { UserType } = require('../models/userModel');
const { pickFields } = require('../utils/commonUtils');

/** Whether a user with the given role may create/access assessments of the given type */
const isAssessmentTypeAllowed = (type, userStatus) =>
    (ASSESSMENT_TYPES_BY_USER_TYPE[String(userStatus)] || []).includes(type);

class ForbiddenAssessmentTypeError extends Error {
    constructor(type, userStatus) {
        super(`Assessment type "${type}" is not allowed for user status "${userStatus}"`);
        this.name = 'ForbiddenAssessmentTypeError';
    }
}

/** Allowed one-way status transitions: Draft → Open → Close */
const ALLOWED_STATUS_TRANSITIONS = {
    Draft: ['Open'],
    Open: ['Close'],
    Close: [],
};

/**
 * Create an assessement and add it to the db
 * @param {Object} assessmentData - The assessment object to be created.
 * @param {Object} options
 * @param {string} [options.requesterId] - Authenticated user id; used as assessment owner when provided.
 * @return {Promise<Object>} A promise that resolves to an object containing the ID of the newly created assessment.
 * @throws {Error} Throws an error if the monitoring document is not found or if there is an error saving the updates to the database.
 */
const createAssessment = async (assessmentData, { requesterId, userStatus } = {}) => {

    // The requester's role must be allowed to create this assessment type
    if (!isAssessmentTypeAllowed(assessmentData.type, userStatus)) {
        throw new ForbiddenAssessmentTypeError(assessmentData.type, userStatus);
    }

    try {
        // Compute next position on the server to avoid relying on client-side counts
        const nextPosition = (await Assessment.countDocuments({ monitoringId: assessmentData.monitoringId })) + 1;

        let newAssessment = new Assessment({
            userId: requesterId || assessmentData.userId,
            monitoringId: assessmentData.monitoringId,
            position: nextPosition,
            name: assessmentData.name,
            day: assessmentData.day,
            type: assessmentData.type,
            status: assessmentData.status,
            creationDate: Date.now(),
            lastModificationDate: Date.now(),
            scheduledSendAt: null,
            scheduledSendStatus: null,
            questions: assessmentData.questions || [],
            workshops: assessmentData.workshops || [], 
        });

        // save it to the db
        const createdAssessement = await newAssessment.save();
        console.log("New Assessement created successfully");

        return createdAssessement;

    } catch (error) {
        console.error(error);
        throw new Error("An error occurred while creating the assessment");
    }
};

/**
 * Resequence positions 1..N for assessments within a monitoring.
 *
 * Behavior:
 * - If orderedAssessmentIds is provided and non-empty:
 *   - It must contain exactly all assessment _ids for the given monitoring (no extras, no missing, no duplicates).
 *   - Positions are recalculated to 1..N in the order provided.
 *   - On mismatch, a validation error is thrown.
 * - If orderedAssessmentIds is omitted or empty:
 *   - All assessments are resequenced in their current persisted order
 *     (by position, creationDate, _id) to ensure positions 1..N with no gaps.
 *
 * Note: Only the `position` field is updated; `lastModificationDate` is not modified.
 *
 * @param {string} monitoringId
 * @param {string[]=} orderedAssessmentIds
 * @returns {Promise<Array<{ _id: string, position: number }>>}
 */
const resequenceAssessments = async (monitoringId, orderedAssessmentIds = []) => {
  if (!monitoringId) return [];

  // Load all existing assessments for this monitoring in a stable, persisted order
  const assessmentsInMonitoring = await Assessment.find({ monitoringId })
    .sort({ position: 1, creationDate: 1, _id: 1 })
    .select({ _id: 1 })
    .lean();

  const assessmentIdsInPersistedOrder = assessmentsInMonitoring.map(a => a._id.toString());
  if (assessmentIdsInPersistedOrder.length === 0) return [];

  let finalAssessmentIds;

  if (Array.isArray(orderedAssessmentIds) && orderedAssessmentIds.length > 0) {
    const requestedIds = orderedAssessmentIds.map(String);

    const requestedIdsSet = new Set(requestedIds);
    const monitoringAssessmentIdsSet = new Set(assessmentIdsInPersistedOrder);

    // Any mismatch (duplicates, size, or membership) → single validation error
    const hasDuplicates = requestedIdsSet.size !== requestedIds.length;
    const differentSizes = requestedIdsSet.size !== monitoringAssessmentIdsSet.size;
    let differentMembers = false;
    if (!hasDuplicates && !differentSizes) {
      for (const id of requestedIdsSet) {
        if (!monitoringAssessmentIdsSet.has(id)) {
          differentMembers = true;
          break;
        }
      }
    }

    if (hasDuplicates || differentSizes || differentMembers) {
      throw new Error('ValidationError: orderedAssessmentIds must exactly match assessments of this monitoring');
    }

    // Use requested order directly
    finalAssessmentIds = requestedIds;
  } else {
    // No explicit order provided: resequence everyone by current persisted order
    finalAssessmentIds = assessmentIdsInPersistedOrder;
  }

  // Persist positions 1..N for the computed final order (only update `position`)
  await Assessment.bulkWrite(
    finalAssessmentIds.map((assessmentId, index) => ({
      updateOne: {
        filter: { _id: assessmentId, monitoringId },
        update: { $set: { position: index + 1 } }
      }
    }))
  );

  return finalAssessmentIds.map((assessmentId, index) => ({ _id: assessmentId, position: index + 1 }));
};


/**
 * Updates the survey questions for a specific assessment.
 * 
 * @param {string} assessmentId - The unique identifier of the assessment to update.
 * @param {Array} updatedQuestions - The new set of questions to update the assessment with.
 * @returns {Promise<Object>} A promise that resolves with the updated assessment document.
 * @throws {Error} If no assessment is found with the given ID or if there's a database error during the update.
 */
const updateAssessmentSurvey = async (assessmentId, updatedQuestions, workshops) => {
    try {
        // Find the assessment by its ID
        const assessment = await Assessment.findById(assessmentId);
        if (!assessment) {
            throw new Error('No assessment found with the given ID');
        }

        if (assessment.status !== 'Draft') {
            const error = new Error('Questions can only be edited when the assessment is in Draft status');
            error.statusCode = 403;
            throw error;
        }

        // Build a lookup of existing creationDates by _id to preserve them
        const existingCreationDates = new Map(
            assessment.questions.map(q => [q._id.toString(), q.creationDate])
        );

        const getCreationDate = (q) => {
            const id = q._id?.toString();
            if (id && existingCreationDates.has(id)) return existingCreationDates.get(id);
            return new Date();
        };

        // Update assessment with workshops if provided
        if (workshops && Array.isArray(workshops)) {
            // If sections were explicitly disabled, clear workshops and all workshop links
            if (workshops.length === 0) {
                assessment.workshops = [];
                // Force-clear workshopId on all questions from payload (defensive copy)
                assessment.questions = (updatedQuestions || []).map(q => q ? { ...q, workshopId: null, creationDate: getCreationDate(q) } : q);
            } else {
                // Build a map from temporary workshop _id (string) to normalized mongoose ObjectId
                const idMap = new Map();

                const normalizedWorkshops = workshops.map(w => {
                    const originalId = w._id ? w._id.toString() : undefined;
                    let normalizedId;
                    if (originalId && mongoose.Types.ObjectId.isValid(originalId)) {
                        normalizedId = new mongoose.Types.ObjectId(originalId);
                    } else {
                        normalizedId = new mongoose.Types.ObjectId();
                    }
                    if (originalId) {
                        idMap.set(originalId, normalizedId);
                    }
                    return { ...w, _id: normalizedId };
                });

                // Save workshops with mongoose ObjectId
                assessment.workshops = normalizedWorkshops;

                // Replace question temporary workshopId values (uuid/string) with normalized mongoose ObjectIds
                const updatedQuestionsWithRealIds = (updatedQuestions || []).map(q => {
                    if (!q) return q;
                    const currentId = q.workshopId ? q.workshopId.toString() : undefined;
                    if (currentId && idMap.has(currentId)) {
                        return { ...q, workshopId: idMap.get(currentId) };
                    }
                    if (currentId && mongoose.Types.ObjectId.isValid(currentId) && typeof q.workshopId === 'string') {
                        return { ...q, workshopId: new mongoose.Types.ObjectId(currentId) };
                    }
                    return q;
                });

                assessment.questions = updatedQuestionsWithRealIds.map(q => q ? { ...q, creationDate: getCreationDate(q) } : q);
            }
        } else {
            // Update the questions of the assessment without workshop changes
            assessment.questions = (updatedQuestions || []).map(q => q ? { ...q, creationDate: getCreationDate(q) } : q);
        }

        // Update the last modification date of the assessment
        assessment.lastModificationDate = new Date();

        // Save the updated assessment
        await assessment.save();

        // Return the updated assessment document
        return assessment.questions;
    } catch (error) {
        console.error('Error updating assessment survey:', error);
        throw error; // Rethrow the error to be handled by the calling function
    }
};

/**
 * List assessments for a monitoring, optionally filtered by assessmentType.
 * @param {string} monitoringId
 * @param {string=} assessmentType
 * @returns {Promise<Array>}
 */
const getAssessmentsByMonitoringId = async (monitoringId, assessmentType) => {
    try {
        const filter = { monitoringId };
        if (assessmentType) {
            filter.type = assessmentType;
        }
        // Populate owner minimal identity to avoid an extra roundtrip on the client
        return await Assessment.find(filter)
            .populate({ path: 'userId', select: 'firstName lastName' });
    } catch (error) {
        console.error(error);
        throw new Error("An error occurred while getting the assessments");
    }
};

/**
 * Copies all assessments associated with a specific monitoring ID and saves them as new assessments.
 * @param {string} monitoringId - The unique identifier of the monitoring whose assessments are to be copied.
 * @param {string} newMonitoringId - The unique identifier of the new monitoring to which the copied assessments will belong.
 * @return {Promise<Array>} A promise that resolves to an array of newly created assessment documents.
 * @throws {Error} Throws an error if there's an issue executing the query or saving the copies.
 */
const copyAssessmentsByMonitoringId = async (monitoringId, newMonitoringId, requesterId, userStatus) => {
    try {
        // Build filter: if requester is a Teacher, restrict to the assessment types Teachers have access to
        const filter = { monitoringId: monitoringId };
        if (String(userStatus) === UserType.TEACHER) {
            filter.type = { $in: STUDENT_ASSESSMENT_TYPES }; // the types of the teachers, plus the research forms
        }

        // Retrieve all assessments associated with the original monitoringId (optionally filtered)
        const assessmentsToCopy = await Assessment.find(filter);

        // Map over the retrieved assessments and create new assessment objects with the same properties but a new monitoringId
        const copiedAssessmentsPromises = assessmentsToCopy.map(assessment => {
            const copiedAssessment = new Assessment({
                ...assessment.toObject(), // Convert the mongoose document to a plain object
                _id: undefined,
                userId: requesterId, // Set owner to current user
                monitoringId: newMonitoringId, // Associate the new assessments with the new monitoring
                creationDate: new Date(), // Set a new creation date
                lastModificationDate: new Date(), // Set a new last modification date
                scheduledSendAt: null,
                scheduledSendStatus: null,
                sentParticipantIds: [],
                scheduledSendAttempts: 0,
                // the research forms are always Open in a copy, even if they were closed in the original
                ...(assessment.type === RESEARCH_ASSESSMENT_TYPE && { status: 'Open' }),
            });

            return copiedAssessment.save(); // Save each copied assessment
        });

        // Resolve all promises to save all copied assessments
        const copiedAssessments = await Promise.all(copiedAssessmentsPromises);

        // A monitoring that got research forms is a research monitoring (it gets its own participants)
        if (copiedAssessments.some((assessment) => assessment.type === RESEARCH_ASSESSMENT_TYPE)) {
            await Monitoring.updateOne({ _id: newMonitoringId }, { $set: { researchEnabled: true } });
        }

        return copiedAssessments; // Return the array of new assessment documents
    } catch (error) {
        console.error("Error copying assessments:", error);
        throw new Error("An error occurred while copying the assessments");
    }
};


const EDITABLE_ASSESSMENT_FIELDS = ["name", "day", "status", "lastModificationDate"];
const RESEARCH_EDITABLE_ASSESSMENT_FIELDS = ["status"];

/**
 * Updates am assessment document in the database.
 *
 * @param {string} assessmentId - The unique identifier of the assessment to update.
 * @param {Object} updatedAssessmentData - The new values; only the fields in EDITABLE_ASSESSMENT_FIELDS are used.
 * @returns {Promise<Object>} The updated assessment document.
 * @throws {Error} If no assessment is found with the given ID or if there's a database error.
 */
const updateAssessment = async (assessmentId, updatedAssessmentData) => {
    try {
        const existingAssessment = await Assessment.findById(assessmentId);
        if (!existingAssessment) {
            throw new Error('No assessment found with the given ID');
        }

        // The frontend sends back the whole assessment: only the editable fields are used, everything else
        // (owner, type, schedule and send state, research role...) is ignored.
        // A research assessment is read-only: only its status can change (Open → Close).
        const editableData = pickFields(
            updatedAssessmentData,
            existingAssessment.type === RESEARCH_ASSESSMENT_TYPE
                ? RESEARCH_EDITABLE_ASSESSMENT_FIELDS
                : EDITABLE_ASSESSMENT_FIELDS
        );

        // Enforce one-way status transitions: Draft → Open → Close
        if (editableData.status !== undefined
            && editableData.status !== existingAssessment.status) {
            const allowedNext = ALLOWED_STATUS_TRANSITIONS[existingAssessment.status] || [];
            if (!allowedNext.includes(editableData.status)) {
                const error = new Error(
                    `Invalid status transition from ${existingAssessment.status} to ${editableData.status}`
                );
                error.statusCode = 400;
                throw error;
            }
        }

        // Finds an assessment document by its ID and updates it with the editable data
        const updatedAssessment = await Assessment.findByIdAndUpdate(
            assessmentId,
            editableData,
            { new: true } // Return the modified document rather than the original
        );

        if (!updatedAssessment) {
            throw new Error('No assessment found with the given ID');
        }

        return updatedAssessment;
    } catch (error) {
        console.error('Error updating assessment:', error);
        throw error; // Rethrow the error to be handled by the calling function
    }
};

/**
 * Deletes a specific assessment by its ID.
 * 
 * @param {string} assessmentId - The unique identifier of the assessment to delete.
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteAssessment = async (assessmentId) => {
    // The research assessments (consent, pre, post) stay as long as their monitoring exists
    const assessmentToDelete = await Assessment.findById(assessmentId).select('type');
    if (assessmentToDelete?.type === RESEARCH_ASSESSMENT_TYPE) {
        const error = new Error('Research assessments cannot be deleted');
        error.statusCode = 403;
        throw error;
    }

    try {
        // Find the monitoring by ID and remove it
        const deletedAssessment = await Assessment.findByIdAndRemove(assessmentId);

        if (deletedAssessment) {
            // Resequence the entire monitoring after deletion
            await resequenceAssessments(deletedAssessment.monitoringId);
            return { message: "Assessment deleted successfully" };
        } else {
            return { error: "No assessment found with the given id" };
        }
    } catch (error) {
        console.error("Error deleting assessment:", error);
        throw new Error("An error occurred while deleting the assessment");
    }
};

/**
 * Deletes all assessments belonging to a given monitoringId
 * 
 * @param {string} monitoringId - The unique identifier of the monitoring
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteAssessmentsFromMonitoring = async (monitoringId) => {
    try {
        // Use Mongoose to find and delete all assessments with the given monitoringId
        const deleteResult = await Assessment.deleteMany({ monitoringId });

        // Check if any assessments were deleted
        if (deleteResult.deletedCount > 0) {
            return { message: `${deleteResult.deletedCount} assessments deleted successfully` };
        } else {
            return { message: "No assessments found with the given monitoring ID" };
        }
    } catch (error) {
        console.error("Error deleting assessments:", error);
        throw new Error("An error occurred while deleting assessments from monitoring");
    }
};


/**
 * Asynchronously fetches survey data based on the given assessment IDs. This function first determines the appropriate collection to use based on the sandbox parameter. 
 *
 * @param {string} currentAssessmentServerId - The unique identifier for the specific assessment
 * @param {string} sandbox - A flag indicating whether to use the sandbox environment, affecting the choice of collection for the query
 * @return {Promise<Object>} An object containing the status of the operation ('success' or 'error'), and depending on that, either the survey data (including questions, type, name, and status) or an error message
 * @throws {Error} Throws an error if an unexpected condition is encountered during the survey data retrieval process
 */
const fetchSurveyData = async (currentAssessmentServerId, sandbox) => {

    try {
        // add condition if `sandbox` affects the query
        const assessment = await Assessment.findOne({
            _id: currentAssessmentServerId,
        });

        if (!assessment) {
            return { status: 'error', message: 'No assessment found with the provided ID' };
        }

        let courseAiBeaconId = null;
        let courseSyncedAt = null;
        if (assessment.monitoringId) {
            const monitoring = await Monitoring.findById(assessment.monitoringId)
                .select('courseAiBeaconId courseSyncedAt')
                .lean();
            if (monitoring) {
                courseAiBeaconId = monitoring.courseAiBeaconId ?? null;
                courseSyncedAt = monitoring.courseSyncedAt ?? null;
            }
        }

        const coachFeedbackEnabled =
            !!courseAiBeaconId &&
            !LEARNING_ASSESSMENT_TYPES.includes(assessment.type);

        // If assessment is found, return the survey and additional details
        return {
            status: 'success',
            data: {
                survey: assessment.questions,
                type: assessment.type,
                name: assessment.name,
                status: assessment.status,
                workshops: assessment.workshops,
                monitoringId: assessment.monitoringId,
                courseAiBeaconId,
                courseSyncedAt,
                coachFeedbackEnabled,
            }
        };
    } catch (error) {
        console.error(error);
        return { status: 'error', message: 'An error occurred while fetching the survey data' };
    }
};


module.exports = {
    createAssessment,
    ForbiddenAssessmentTypeError,
    deleteAssessment,
    updateAssessmentSurvey,
    updateAssessment,
    deleteAssessmentsFromMonitoring,
    fetchSurveyData,
    copyAssessmentsByMonitoringId,
    resequenceAssessments,
    getAssessmentsByMonitoringId
};