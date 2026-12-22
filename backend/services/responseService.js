const mongoose = require('mongoose');
const Response = require('../models/responseModel');
const User = require('../models/userModel');
const Assessment = require('../models/assessmentModel');
const Monitoring = require('../models/monitoringModel');
const { UserType } = User;
const { STUDENT_ASSESSMENT_TYPES, RESEARCH_ASSESSMENT_TYPE, ResearchRole } = Assessment;
const { httpError } = require('../utils/commonUtils');



/**
 * Ids of the research assessments matching a filter. Research answers belong to the researchers:
 * no user action (answers deletion, account deletion) deletes them.
 *
 * @param {Object} filter - Assessment filter, e.g. { monitoringId } or { userId }.
 * @returns {Promise<Array>} The research assessment ids.
 */
const findResearchAssessmentIds = async (filter) => {
  const researchAssessments = await Assessment.find({ ...filter, type: RESEARCH_ASSESSMENT_TYPE }).select('_id');
  return researchAssessments.map((assessment) => assessment._id);
};

/**
 * Get answers from a given assessmentId, filtered by requester role if needed.
 * - Teacher-trainer: all responses for the assessment (displayName hidden on student types)
 * - Teacher: only their own responses (displayName visible)
 * 
 * @param {string} assessmentId - The unique identifier of the assessment.
 * @param {string} requesterId - The unique identifier of the current user.
 * @returns {Promise<Array<Object>>} The list of responses.
 */
const getAnswersFromAssessmentId = async (assessmentId, requesterId) => {
  try {
    if (!requesterId) {
      throw new Error("Missing requesterId for response retrieval");
    }

    const requester = await User.findById(requesterId).select('userStatus');
    const status = String(requester?.userStatus || '');

    if (status === UserType.TEACHER_TRAINER) {
      const assessment = await Assessment.findById(assessmentId).select('type');
      if (!assessment) throw new Error('Assessment not found');

      const isStudentType = STUDENT_ASSESSMENT_TYPES.includes(assessment.type);

      const query = Response.find({ assessmentId });
      if (isStudentType) {
        query.select('-displayName');
      }
      const responses = await query.populate('userId');
      return responses;
    }
    
    if (status === UserType.TEACHER) {
      const ownResponses = await Response.find({ assessmentId, userId: requesterId })
      return ownResponses;
    }

    // Unknown or missing status
    throw new Error("Unauthorized: invalid user status");
  } catch (error) {
    console.error(error);
    throw new Error("An error occurred while getting the responses from the assessment");
  }
};


/**
 * Deletes every answers from a monitoring
 * 
 * @param {string} monitoringId - The unique identifier of the monitoring to delete.
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteAnswersFromMonitoring = async (monitoringId) => {
  try {
    const researchAssessmentIds = await findResearchAssessmentIds({ monitoringId });
    const deletedResponses = await Response.deleteMany({
      monitoringId: monitoringId,
      assessmentId: { $nin: researchAssessmentIds }
    });

    if (deletedResponses) {
      return { message: "All answers from monitoring deleted successfully" };
    } else {
      return { error: "No Answers found with the given monitoringId" };
    }
  } catch (error) {
    console.error("Error deleting answers from monitoring:", error);
    throw new Error("An error occurred while deleting the answers from the monitoring");
  }
};

/**
 * Deletes every answers from an assessment, for a current userId
 * 
 * @param {string} assessmentId - The unique identifier of the assessment to delete.
 * @param {string} userId - The userId.
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteAnswersFromAssessment = async (assessmentId, userId) => {
  // Research answers belong to the researchers: they are never deleted
  if (await Assessment.exists({ _id: assessmentId, type: RESEARCH_ASSESSMENT_TYPE })) {
    throw httpError(403, "Answers of research assessments cannot be deleted");
  }

  try {
    const deletedResponses = await Response.deleteMany({ assessmentId: assessmentId, userId: userId });

    if (deletedResponses) {
      return { message: "Answers from Assessment deleted successfully" };
    } else {
      return { error: "No Answers found with the given AssessmentId and userId" };
    }
  } catch (error) {
    console.error("Error deleting answers from assessment:", error);
    throw new Error("An error occurred while deleting the answers from the assessment");
  }
};

/**
 * Deletes every answers for a current userId
 * 
 * @param {string} userId - The userId.
 * @returns {Promise<Object>} A promise that resolves to an object containing a message indicating the deletion success or an error message.
 */
const deleteAnswersFromUserId = async (userId) => {
  try {
    const researchAssessmentIds = await findResearchAssessmentIds({ userId });
    const deletedResponses = await Response.deleteMany({ userId: userId, assessmentId: { $nin: researchAssessmentIds } });

    if (deletedResponses) {
      return { message: "Answers deleted successfully" };
    } else {
      return { message: "No Answers found with the given userId" };
    }
  } catch (error) {
    console.error("Error deleting answers from userId:", error);
    throw new Error("An error occurred while deleting the answers from the userId");
  }
};


/**
 * Get all unique display names from responses for given assessment IDs and user
 * 
 * @param {string[]} assessmentIds - Array of assessment IDs to query
 * @param {string} userId - The unique identifier of the current user.
 * @returns {Promise<Array<string>>} Array of unique display names from responses of the user
 */
const getPseudoByAssessmentIds = async (assessmentIds, userId) => {
  try {
    const responses = await Response.find({
      assessmentId: { $in: assessmentIds },
      userId: userId,
      displayName: { $exists: true, $ne: null, $ne: '' }
    }).distinct('displayName');

    return responses;
  } catch (error) {
    console.error('Error in getPseudoByAssessmentIds:', error);
    throw error;
  }
};

/**
 * Get the last response for a given userId
 * 
 * @param {string} userId - The unique identifier of the user.
 * @returns {Promise<Object|null>} A promise that resolves to the last response object or null if no responses are found.
 */
const getLastResponseByUserId = async (userId) => {
  try {
    // Validate userId
    if (!userId) {
      throw new Error("Invalid userId provided");
    }

    // Fetch the last response sorted by completionDate in descending order
    const response = await Response.findOne({ userId })
      .sort({ completionDate: -1 }) // Sort by most recent
      .exec(); // Execute the query

    // Return the response if found, otherwise return null
    return response || null;
  } catch (error) {
    console.error(`Error fetching last response for userId: ${userId}`, error);
    throw new Error("An error occurred while fetching the last response");
  }
};

/**
 * Whether a submitted consent form says "yes". The "yes" answer is the FIRST choice of the consent question
 * as stored in the database (not what the client sends), so it does not depend on the language of the form.
 * @param {Object} assessment - the consent assessment (with its questions)
 * @param {Array} survey - the submitted survey items
 * @returns {boolean} true for "yes", false for "no"
 * @throws 400 if the form was not answered with one of its choices
 */
const isConsentGiven = (assessment, survey) => {
    const [question] = assessment.questions || [];
    const answeredItem = (survey || []).find((item) => String(item.questionId) === String(question?.questionId));
    const answer = answeredItem?.response?.[0];
    if (!question || !question.choices.includes(answer)) {
        throw httpError(400, "The consent form was not answered");
    }
    return answer === question.choices[0];
};

/**
 * Applies the research tracking rules to a response about to be saved, and returns the `recordId` it
 * must be saved with (undefined = saved anonymously).
 *
 * - Monitoring without research: unchanged, the `recordId` of the link is kept (legacy behavior).
 * - Research monitoring: a response keeps its `recordId` only if the participant is tracked.
 *   The consent form is the exception: it can be answered once per participant, and its answer decides
 *   whether the participant is tracked from now on ("yes") or not ("no", saved without `recordId`).
 *
 * @throws 400 if a consent form has no valid answer, 409 if the consent was already completed
 */
const resolveRecordIdToStore = async ({ assessmentId, recordId, survey }) => {
    const assessment = await Assessment.findById(assessmentId);
    if (!assessment) {
        return recordId;
    }
    const monitoring = await Monitoring.findById(assessment.monitoringId).select("researchEnabled +participants");
    if (!monitoring || !monitoring.researchEnabled) {
        return recordId;
    }

    const participant = recordId && monitoring.participants.find((p) => p.recordId === recordId);
    if (!participant) {
        return undefined;
    }

    if (assessment.researchRole !== ResearchRole.CONSENT) {
        return participant.tracked ? recordId : undefined;
    }

    const consentGiven = isConsentGiven(assessment, survey);
    // atomic: of two simultaneous submissions only one can flip `consentProcessed`
    const updated = await Monitoring.findOneAndUpdate(
        { _id: monitoring._id, participants: { $elemMatch: { recordId, consentProcessed: false } } },
        {
            $set: {
                "participants.$.consentProcessed": true,
                "participants.$.consentProcessedAt": new Date(),
                "participants.$.tracked": consentGiven,
            },
        }
    );
    if (!updated) {
        throw httpError(409, "The consent form was already completed");
    }
    return consentGiven ? recordId : undefined;
};

/**
 * What the survey page needs to know about research before showing an assessment:
 * - `researchEnabled`: the assessment belongs to a research monitoring (the display name step is skipped).
 * - `alreadyCompleted`: it is a consent form and this participant already answered it (they are blocked).
 */
const getResearchStatus = async ({ assessmentId, recordId }) => {
    const notResearch = { researchEnabled: false, alreadyCompleted: false };
    if (!mongoose.isValidObjectId(assessmentId)) {
        return notResearch;
    }
    const assessment = await Assessment.findById(assessmentId).select("monitoringId researchRole");
    const monitoring = assessment && await Monitoring.findById(assessment.monitoringId).select("researchEnabled");
    if (!monitoring?.researchEnabled) {
        return notResearch;
    }

    const isConsentForm = assessment.researchRole === ResearchRole.CONSENT;
    const alreadyCompleted = isConsentForm && Boolean(recordId) && Boolean(await Monitoring.exists({
        _id: monitoring._id,
        participants: { $elemMatch: { recordId, consentProcessed: true } },
    }));
    return { researchEnabled: true, alreadyCompleted };
};

module.exports = { deleteAnswersFromMonitoring, deleteAnswersFromAssessment, deleteAnswersFromUserId, getAnswersFromAssessmentId, getPseudoByAssessmentIds, getLastResponseByUserId, isConsentGiven, resolveRecordIdToStore, getResearchStatus };