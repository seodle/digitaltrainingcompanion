const mongoose = require("mongoose");
const workshopSchema = require("./workshopSchema");
const { UserType } = require("./userModel");

// Allowed values, exported with the model for use across the backend. Mirrors the frontend
// `src/utils/enums.js`: keep them in sync. Not enforced with `enum:` on the schema fields:
// existing documents may hold other values.
const AssessmentType = {
    TRAINEE_CHARACTERISTICS: "Trainee characteristics",
    TRAINING_CHARACTERISTICS: "Training characteristics",
    IMMEDIATE_REACTIONS: "Immediate reactions",
    SUSTAINABILITY_CONDITIONS: "Sustainability conditions",
    STUDENT_CHARACTERISTICS: "Student characteristics",
    ORGANIZATIONAL_CONDITIONS: "Organizational conditions",
    LEARNING: "Learning",
    BEHAVIORAL_CHANGES: "Behavioral changes",
    STUDENT_LEARNING_OUTCOMES: "Student learning outcomes",
};

// Consent/pre/post forms created automatically for research monitorings; never created by users.
// Kept out of `AssessmentType` on purpose, so nothing that lists the regular types picks it up.
const RESEARCH_ASSESSMENT_TYPE = "Research";

/** Role of a "Research" assessment (`researchRole`). */
const ResearchRole = {
    CONSENT: "consent",
    PRE: "pre",
    POST: "post",
};

const AssessmentStatus = {
    DRAFT: "Draft",
    OPEN: "Open",
    CLOSE: "Close",
};

const QuestionType = {
    TEXT: "text",
    RADIO_ORDERED: "radio-ordered",
    RADIO_UNORDERED: "radio-unordered",
    CHECKBOX: "checkbox",
    SINGLE_TEXT: "single-text",
};

/** Assessment types for which questions have a "correct answer" (learning-type). */
const LEARNING_ASSESSMENT_TYPES = [
    AssessmentType.LEARNING,
    AssessmentType.STUDENT_LEARNING_OUTCOMES,
];

/** Assessment types answered by students (as opposed to teachers). */
const STUDENT_ASSESSMENT_TYPES = [
    AssessmentType.STUDENT_CHARACTERISTICS,
    AssessmentType.IMMEDIATE_REACTIONS,
    AssessmentType.STUDENT_LEARNING_OUTCOMES,
    RESEARCH_ASSESSMENT_TYPE,
];

/** Canonical display order of the assessment types (1-based). */
const ASSESSMENT_TYPE_ORDER = Object.fromEntries([
    AssessmentType.TRAINEE_CHARACTERISTICS,
    AssessmentType.TRAINING_CHARACTERISTICS,
    AssessmentType.IMMEDIATE_REACTIONS,
    AssessmentType.LEARNING,
    AssessmentType.ORGANIZATIONAL_CONDITIONS,
    AssessmentType.BEHAVIORAL_CHANGES,
    AssessmentType.SUSTAINABILITY_CONDITIONS,
    AssessmentType.STUDENT_CHARACTERISTICS,
    AssessmentType.STUDENT_LEARNING_OUTCOMES,
    RESEARCH_ASSESSMENT_TYPE,
].map((type, index) => [type, index + 1]));

/** Assessment types each kind of user can create. "Research" is created automatically, never by a user. */
const isUserCreatableType = (type) => type !== RESEARCH_ASSESSMENT_TYPE;
const ASSESSMENT_TYPES_BY_USER_TYPE = {
    [UserType.TEACHER_TRAINER]: Object.keys(ASSESSMENT_TYPE_ORDER).filter(isUserCreatableType),
    [UserType.TEACHER]: STUDENT_ASSESSMENT_TYPES.filter(isUserCreatableType),
};

/** Question types with a fixed set of choices (multiple-choice style). */
const MULTIPLE_CHOICE_QUESTION_TYPES = [
    QuestionType.RADIO_ORDERED,
    QuestionType.RADIO_UNORDERED,
    QuestionType.CHECKBOX,
];


// Question Schema
const questionSchema = new mongoose.Schema({
    questionId: { type: String, required: true }, // used for the position of a question within the assessment
    shortName: { type: String }, // used to identify the question. Should be replaced by a unique identifier!!!
    question: { type: String },
    context: { type: String },
    questionType: { type: String },
    organizationalType: { type: String },
    learningType: { type: String },
    adoptionType: { type: String },
    isMandatory: { type: Boolean, default: false },
    choices: [String],
    workshopId: { type: mongoose.Schema.Types.ObjectId, default: null }, // Reference to embedded workshop
    correctAnswer: { type: [String], default: [] },
    explanation: { type: String },
    framework: { type: String },
    competencies: [String],
    response: [String],
    matrixId: { type: String }, // Matrix unique identifier
    matrixPosition: { type: Number }, // Position of the question within the matrix
    matrixTitle: { type: String },
    creationDate: { type: Date }
});

// Assessment Schema
const assessmentSchema = new mongoose.Schema({
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "Users" },
    monitoringId: String,
    name: String,
    day: String,
    type: String,
    status: String,
    creationDate: { type: Date, default: Date.now() }, // should be createdAt
    lastModificationDate: Date, // should be updatedAt
    scheduledSendAt: { type: Date, default: null },
    scheduledSendStatus: { type: String, enum: ['pending', 'sending', 'sent', 'failed', null], default: null },
    /** Participants (ids of monitoring.participants) that already received the scheduled email: a retry skips them. */
    sentParticipantIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    /** Participants the owner unchecked for this assessment's scheduled send (default: none, i.e. everyone). */
    excludedParticipantIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    scheduledSendAttempts: { type: Number, default: 0 },
    /** When the send job claimed this assessment (status "sending"); a claim older than 15 minutes is released. */
    scheduledSendClaimedAt: { type: Date, default: null },
    /** Only for type "Research": which form it is. Such assessments are read-only and can't be deleted. */
    researchRole: { type: String, enum: [...Object.values(ResearchRole), null], default: null },
    position: Number,
    workshops: { type: [workshopSchema], default: [] },
    questions: [questionSchema],
});

const model = mongoose.model("Assessment", assessmentSchema);
module.exports = Object.assign(model, {
    AssessmentType,
    RESEARCH_ASSESSMENT_TYPE,
    ResearchRole,
    AssessmentStatus,
    QuestionType,
    LEARNING_ASSESSMENT_TYPES,
    STUDENT_ASSESSMENT_TYPES,
    MULTIPLE_CHOICE_QUESTION_TYPES,
    ASSESSMENT_TYPE_ORDER,
    ASSESSMENT_TYPES_BY_USER_TYPE,
});