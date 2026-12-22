const OptionTypes = {
    DELETE: 'Delete',
    EDIT: 'Edit',
    PREVIEW: 'Preview',
    OPEN: 'Open',
    COPY: 'Copy',
    CLOSE: 'Close',
    DELETE_ALL_ANSWERS: 'Delete-answers',
    UNSHARE: 'Remove-monitoring',
};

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
}

// Consent/pre/post forms created automatically for research monitorings; never created by users.
// Kept out of `AssessmentType` on purpose: some screens list every entry of that enum (e.g. AddLog).
const RESEARCH_ASSESSMENT_TYPE = "Research";

const UserType = {
    TEACHER: "Teacher",
    TEACHER_TRAINER: "Teacher-trainer",
}

// Assessment types each kind of user can create / access, in display order
const ASSESSMENT_TYPES_BY_USER = {
    [UserType.TEACHER_TRAINER]: [
        AssessmentType.TRAINEE_CHARACTERISTICS,
        AssessmentType.TRAINING_CHARACTERISTICS,
        AssessmentType.IMMEDIATE_REACTIONS,
        AssessmentType.LEARNING,
        AssessmentType.ORGANIZATIONAL_CONDITIONS,
        AssessmentType.BEHAVIORAL_CHANGES,
        AssessmentType.SUSTAINABILITY_CONDITIONS,
        AssessmentType.STUDENT_CHARACTERISTICS,
        AssessmentType.STUDENT_LEARNING_OUTCOMES,
    ],
    [UserType.TEACHER]: [
        AssessmentType.STUDENT_CHARACTERISTICS,
        AssessmentType.IMMEDIATE_REACTIONS,
        AssessmentType.STUDENT_LEARNING_OUTCOMES,
    ],
};

// Types visible to teachers and answered by students. "Research" is included here, but not in
// ASSESSMENT_TYPES_BY_USER above (that one feeds the creation dropdown, and Research is never created manually).
const TEACHER_ASSESSMENT_TYPES = [...ASSESSMENT_TYPES_BY_USER[UserType.TEACHER], RESEARCH_ASSESSMENT_TYPE];

// Canonical display order of all assessment types (1-based)
const ASSESSMENT_TYPE_ORDER = Object.fromEntries(
    [...ASSESSMENT_TYPES_BY_USER[UserType.TEACHER_TRAINER], RESEARCH_ASSESSMENT_TYPE].map((type, index) => [type, index + 1])
);

// Assessment types that evaluate learning (knowledge / skills / attitudes)
const LEARNING_ASSESSMENT_TYPES = [
    AssessmentType.LEARNING,
    AssessmentType.STUDENT_LEARNING_OUTCOMES,
];

const CourseImprovementStatus = {
    PENDING: "pending",
    COMPLETED: "completed",
    FAILED: "failed",
    TIMEOUT: "timeout",
}

/** `source` of a course in the AI Beacon course overview. */
const CourseSource = {
    MANUAL: "manual",
    LMS: "lms",
    LMS_UNSYNCED: "lms_unsynced",
}

/** `kind` of a `comprehension` entry in the AI Beacon improvement report. */
const ComprehensionKind = {
    GRADED_CHOICE: "graded_choice",
    GRADED_TEXT: "graded_text",
}

const QuestionType = {
    TEXT: "text",
    RADIO_ORDERED: "radio-ordered",
    RADIO_UNORDERED: "radio-unordered",
    CHECKBOX: "checkbox",
    SINGLE_TEXT: "single-text",
}

const LogType = {
    OBSERVATION: "Observation",
    CHANGE: "Change",
    ASK_FOR_HELP: "Ask for help",
}

const AdoptionType = {
    ACTUAL_USE_TRAINING_CONTENT: "actual_use_training_content",
    TRANSFER_DIGITAL_SKILLS: "transfer_digital_skills",
}

const LearningType = {
    KNOWLEDGE: "Knowledge",
    SKILL: "Skill",
    ATTITUDE: "Attitude"
}

module.exports = {OptionTypes, AssessmentType, RESEARCH_ASSESSMENT_TYPE, ASSESSMENT_TYPES_BY_USER, TEACHER_ASSESSMENT_TYPES, ASSESSMENT_TYPE_ORDER, LEARNING_ASSESSMENT_TYPES, UserType, CourseImprovementStatus, CourseSource, ComprehensionKind, QuestionType, LogType, LearningType, AdoptionType};