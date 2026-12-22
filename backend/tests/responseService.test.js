import { beforeAll, afterAll, beforeEach, describe, test, expect } from 'vitest';
const mongoose = require('mongoose');
const { ObjectId } = require('mongodb');
const MonitoringService = require('../services/monitoringService');
const AssessmentService = require('../services/assessmentService');
const { updateAssessmentSurvey } = require('../services/assessmentService');
const ResponseService = require('../services/responseService');
const Monitoring = require('../models/monitoringModel');
const Assessment = require('../models/assessmentModel');
const Response = require("../models/responseModel");
const User = require('../models/userModel');
const { UserType } = User;
const { STUDENT_ASSESSMENT_TYPES, RESEARCH_ASSESSMENT_TYPE, ResearchRole } = Assessment;

// parameters
const userId = "67dd633041a25940eabca458"; // UPDATE this with yours


// Array of possible display names
const displayNames = [
    "John Doe", "Jane Smith", "Marco Polo", "Alice Wonderland",
    "Bob Builder", "Charlie Brown", "Dora Explorer", "Harry Potter",
    "Sherlock Holmes", "Tom Sawyer"
];
// Array of possible emails
const emails = [
    "superman@krypton.com", "wonderwoman@themyscira.com", "flash@centralcity.com", "aquaman@atlantis.com",
    "cyborg@starcity.com", "greenlantern@oa.com", "martianmanhunter@mars.com", "blackcanary@starcity.com",
    "hawkman@thanagar.com", "ironman@starkindustries.com", "spiderman@dailybugle.com", "captainamerica@shield.com",
    "thor@asgard.com", "hulk@avengers.com", "blackwidow@shield.com", "doctorstrange@sanctum.com",
    "scarletwitch@avengers.com", "vision@avengers.com", "antman@pymtech.com"
];
// all assessment types
const assessmentsTypes = ["Trainee characteristics", "Training characteristics", "Immediate reactions",
    "Sustainability conditions", "Student characteristics", "Organizational conditions", "Learning",
    "Behavioral changes", "Student learning outcomes"
]
// Array of possible responses
const possibleResponses = ["Very Weak", "Weak", "Neutral", "Strong", "Very Strong"];

let monitoring;

function randomElementFromArray(array) {
    return array[Math.floor(Math.random() * array.length)];
}

let assessments = [];

const createAssessmentAndReponsesForType = async (assessmentType, monitoringId) => {
    
    const assessmentData = {
        monitoringId: monitoring._Id,
        name: 'Test Assessment',
        day: 1,
        type: assessmentType,
        status: 'Draft',
        position: 1,
    };
    const assessment = await AssessmentService.createAssessment(assessmentData, { userStatus: UserType.TEACHER_TRAINER });

    assessments.push(assessment);

    // create a questionnaire
    const questionnaire = {
        questionId: "0",
        shortName: "Questionnaire test",
        question: "To what extent do you intend to use what you've seen to conduct a classroom activity?",
        questionType: "radio-ordered",
        isMandatory: false,
        choices: possibleResponses,
        workshopId: null,
        competencies: [],
        response: [],
    };

    // questions can only be edited in Draft status, so open the assessment afterwards
    await updateAssessmentSurvey(assessment._id, [questionnaire]);
    await AssessmentService.updateAssessment(assessment._id, { status: 'Open' });


    // add different answers
    for (let i = 0; i < 100; i++) {
        // Select a random response
        questionnaire.response = randomElementFromArray(possibleResponses);

        // Create a new response using the chosen model
        const responseData = {
            userId: userId,
            email: randomElementFromArray(emails),
            monitoringId: monitoringId,
            assessmentId: assessment._id,
            assessmentType: assessment.type,
            survey: [questionnaire],
            displayName: randomElementFromArray(displayNames)
        };

        // Save the new response to the database
        const savedResponse = await new Response(responseData).save();
    }
}

// Establish a MongoDB memory server connection
// Connect to the database before running any tests
beforeAll(async () => {
    const localUri = "mongodb://localhost:27017/test_digitaltrainingcompanion";
    await mongoose.connect(localUri);

    await User.create({
        _id: userId,
        firstName: 'Test',
        lastName: 'Trainer',
        email: 'trainer@example.com',
        password: 'secret',
        termsAccepted: true,
        userStatus: UserType.TEACHER_TRAINER,
        isVerified: true
    });

    const monitoringData = {
        orderId: 1,
        userId: userId,
        name: 'Test Monitoring',
        description: 'This is a test monitoring',
        creationDate: new Date(),
        lastModification: new Date(),
    };
    monitoring = await MonitoringService.createMonitoring(monitoringData);
    // create for each type questionnaire and questions
    for (const assessmentsType of assessmentsTypes) {
        await createAssessmentAndReponsesForType(assessmentsType, monitoring._id);
    }

    
});

// Disconnect and stop memory server
afterAll(async () => {
    // remove all monitoring for the userid
    await Monitoring.deleteMany({ });
    await Assessment.deleteMany({ });
    await Response.deleteMany({ });
    await User.deleteOne({ _id: userId });

    // disconnect the db
    await mongoose.disconnect();
});


describe('Create Reponses', () => {

    test('get responses from assessment', async () => {
        // Iterate over all assessment types
        for (const assessment of assessments) {
            // Retrieve responses for this specific assessment
            const responses = await ResponseService.getAnswersFromAssessmentId(assessment._id, userId);

            // Check that there are 100 responses for this assessment
            expect(responses.length).toBe(100);

            // Optionally, validate other properties for each response
            responses.forEach(response => {
                const questionnaire0 = response.survey[0];
                const responseChoice0 = questionnaire0.response;
                
                expect(userId).toBe(response.userId._id.toString());
                expect(emails).toContain(response.email);
                expect(String(monitoring._id)).toBe(String(response.monitoringId));
                expect(String(assessment._id)).toBe(String(response.assessmentId));
                expect(assessment.type).toBe(response.assessmentType);
                expect(possibleResponses).toContain(responseChoice0[0]);

                const isTeacherAssessmentType = STUDENT_ASSESSMENT_TYPES.includes(assessment.type);
                if (isTeacherAssessmentType) {
                    expect(response.displayName).toBeUndefined();
                } else {
                    expect(displayNames).toContain(response.displayName);
                }
            });
        }

    });

    test('delete responses from assessment', async () => {
        const assessment = assessments[0];
        console.log(assessment._id)

        const initialCount = await Response.countDocuments({ assessmentId: assessment._id, userId: userId });
        expect(initialCount).toBeGreaterThan(0);

        const deletionResult = await ResponseService.deleteAnswersFromAssessment(assessment._id, userId);

        expect(deletionResult).toBeDefined();
        expect(deletionResult.message).toContain('deleted successfully');

        const finalCount = await Response.countDocuments({ assessmentId: assessment._id, userId: userId });
        expect(finalCount).toBe(0);
    });
    
});

describe('Research response tracking', () => {
    const userId = new mongoose.Types.ObjectId();
    const createdMonitoringIds = [];

    let monitoring;
    let consentAssessment;
    let preAssessment;
    // record ids of the three participants, in the order of the emails below
    let recordIds;

    const loadParticipants = async () => (await Monitoring.findById(monitoring._id).select('+participants')).participants;

    const answerSurvey = (answer) => [{ questionId: '1', questionType: 'radio-unordered', response: answer ? [answer] : [] }];

    const createAssessment = (monitoringId, researchRole, type = RESEARCH_ASSESSMENT_TYPE) =>
        Assessment.create({
            monitoringId: String(monitoringId),
            name: `Assessment ${researchRole}`,
            type,
            status: 'Open',
            researchRole,
            questions: [{ questionId: '1', question: 'Do you consent?', questionType: 'radio-unordered', choices: ['Yes', 'No'] }],
        });

    beforeEach(async () => {
        monitoring = await new Monitoring({ userId, name: 'Research test', researchEnabled: true }).save();
        createdMonitoringIds.push(monitoring._id);
        await MonitoringService.addParticipants(String(monitoring._id), 'a@x.ch, b@x.ch, c@x.ch');
        recordIds = (await loadParticipants()).map((p) => p.recordId);
        consentAssessment = await createAssessment(monitoring._id, ResearchRole.CONSENT);
        preAssessment = await createAssessment(monitoring._id, ResearchRole.PRE);
    });

    afterAll(async () => {
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
    });

    const submitConsent = (recordId, answer) =>
        ResponseService.resolveRecordIdToStore({
            assessmentId: String(consentAssessment._id),
            recordId,
            survey: answerSurvey(answer),
        });

    const submitPre = (recordId) =>
        ResponseService.resolveRecordIdToStore({ assessmentId: String(preAssessment._id), recordId, survey: [] });

    describe('isConsentGiven', () => {
        test('"yes" is the first choice stored in the database, whatever the language', () => {
            const assessment = { questions: [{ questionId: '1', choices: ['Oui', 'Non'] }] };
            expect(ResponseService.isConsentGiven(assessment, answerSurvey('Oui'))).toBe(true);
            expect(ResponseService.isConsentGiven(assessment, answerSurvey('Non'))).toBe(false);
        });

        test('refuses a missing answer or one that is not a choice', () => {
            const assessment = { questions: [{ questionId: '1', choices: ['Yes', 'No'] }] };
            expect(() => ResponseService.isConsentGiven(assessment, answerSurvey(null))).toThrow();
            expect(() => ResponseService.isConsentGiven(assessment, answerSurvey('Maybe'))).toThrow();
            expect(() => ResponseService.isConsentGiven(assessment, [])).toThrow();
        });
    });

    describe('resolveRecordIdToStore', () => {
        test('monitoring without research: the record id is left as it is', async () => {
            const plain = await new Monitoring({ userId, name: 'Plain' }).save();
            createdMonitoringIds.push(plain._id);
            const assessment = await createAssessment(plain._id, null, 'Immediate reactions');

            const result = await ResponseService.resolveRecordIdToStore({
                assessmentId: String(assessment._id), recordId: 'from-the-url', survey: [],
            });
            expect(result).toBe('from-the-url');
        });

        test('research monitoring: a missing or unknown record id is dropped', async () => {
            expect(await submitPre(undefined)).toBeUndefined();
            expect(await submitPre('not-a-participant')).toBeUndefined();
        });

        test('consent "yes": the participant becomes tracked and the response keeps the record id', async () => {
            expect(await submitConsent(recordIds[0], 'Yes')).toBe(recordIds[0]);

            const [a, b] = await loadParticipants();
            expect(a).toMatchObject({ tracked: true, consentProcessed: true });
            expect(a.consentProcessedAt).toBeInstanceOf(Date);
            expect(b).toMatchObject({ tracked: false, consentProcessed: false });
        });

        test('consent "no": not tracked, the response is saved without record id, the participant keeps theirs', async () => {
            expect(await submitConsent(recordIds[0], 'No')).toBeUndefined();

            const [a] = await loadParticipants();
            expect(a).toMatchObject({ tracked: false, consentProcessed: true, recordId: recordIds[0] });
        });

        test('the consent form can only be completed once, whatever the answers', async () => {
            await submitConsent(recordIds[0], 'No');
            await expect(submitConsent(recordIds[0], 'Yes')).rejects.toMatchObject({ status: 409 });
            await expect(submitConsent(recordIds[0], 'No')).rejects.toMatchObject({ status: 409 });

            await submitConsent(recordIds[1], 'Yes');
            await expect(submitConsent(recordIds[1], 'No')).rejects.toMatchObject({ status: 409 });

            const [a, b] = await loadParticipants();
            expect(a.tracked).toBe(false); // the late "yes" did not track them
            expect(b.tracked).toBe(true); // the late "no" did not untrack them
        });

        test('two simultaneous submissions: only one is accepted', async () => {
            const results = await Promise.allSettled([
                submitConsent(recordIds[0], 'Yes'),
                submitConsent(recordIds[0], 'Yes'),
            ]);
            expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            expect(results.filter((r) => r.status === 'rejected')[0].reason.status).toBe(409);
        });

        test('an invalid consent answer is refused and does not use up the consent', async () => {
            await expect(submitConsent(recordIds[0], 'Maybe')).rejects.toMatchObject({ status: 400 });
            expect(await submitConsent(recordIds[0], 'Yes')).toBe(recordIds[0]);
        });

        test('other assessments keep the record id of tracked participants only', async () => {
            await submitConsent(recordIds[0], 'Yes');
            await submitConsent(recordIds[1], 'No');

            expect(await submitPre(recordIds[0])).toBe(recordIds[0]); // tracked
            expect(await submitPre(recordIds[1])).toBeUndefined(); // said no
            expect(await submitPre(recordIds[2])).toBeUndefined(); // never answered
        });

        test('an untracked participant is not tracked any more, even with their old link', async () => {
            await submitConsent(recordIds[0], 'Yes');
            const [a] = await loadParticipants();
            await MonitoringService.untrackParticipant(String(monitoring._id), String(a._id));

            expect(await submitPre(recordIds[0])).toBeUndefined();
        });
    });

    describe('getResearchStatus', () => {
        const status = (assessment, recordId) =>
            ResponseService.getResearchStatus({ assessmentId: String(assessment._id), recordId });

        test('tells if the assessment belongs to a research monitoring', async () => {
            expect(await status(preAssessment, recordIds[0])).toEqual({ researchEnabled: true, alreadyCompleted: false });

            const plain = await new Monitoring({ userId, name: 'Plain' }).save();
            createdMonitoringIds.push(plain._id);
            const plainAssessment = await createAssessment(plain._id, null, 'Immediate reactions');
            expect(await status(plainAssessment, recordIds[0])).toEqual({ researchEnabled: false, alreadyCompleted: false });
        });

        test('flags a consent form the participant already completed, and only that one', async () => {
            expect((await status(consentAssessment, recordIds[0])).alreadyCompleted).toBe(false);

            await submitConsent(recordIds[0], 'No');

            expect((await status(consentAssessment, recordIds[0])).alreadyCompleted).toBe(true);
            expect((await status(consentAssessment, recordIds[1])).alreadyCompleted).toBe(false);
            expect((await status(consentAssessment, undefined)).alreadyCompleted).toBe(false);
            expect((await status(preAssessment, recordIds[0])).alreadyCompleted).toBe(false);
        });

        test('an invalid or unknown assessment id is simply not research', async () => {
            const notResearch = { researchEnabled: false, alreadyCompleted: false };
            expect(await ResponseService.getResearchStatus({ assessmentId: 'abc' })).toEqual(notResearch);
            expect(await ResponseService.getResearchStatus({
                assessmentId: String(new mongoose.Types.ObjectId()),
            })).toEqual(notResearch);
        });
    });
});

describe('Answers deletion', () => {
    const userId = new mongoose.Types.ObjectId();
    const createdMonitoringIds = [];

    let monitoring;
    let researchAssessment;
    let standardAssessment;

    const createResponse = (assessment) =>
        Response.create({ monitoringId: monitoring._id, assessmentId: assessment._id, userId, displayName: 'anonymous', survey: [] });

    beforeEach(async () => {
        monitoring = await new Monitoring({ userId, name: 'Deletion test', researchEnabled: true }).save();
        createdMonitoringIds.push(monitoring._id);
        researchAssessment = await Assessment.create({
            monitoringId: String(monitoring._id), userId, name: 'Consent', type: RESEARCH_ASSESSMENT_TYPE,
            status: 'Open', researchRole: ResearchRole.CONSENT, questions: [],
        });
        standardAssessment = await Assessment.create({
            monitoringId: String(monitoring._id), userId, name: 'Standard', type: 'Immediate reactions', status: 'Open', questions: [],
        });
        await createResponse(researchAssessment);
        await createResponse(standardAssessment);
    });

    afterAll(async () => {
        await Response.deleteMany({ monitoringId: { $in: createdMonitoringIds } });
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
    });

    describe('Deleting answers never touches research assessments', () => {
        test('assessment level: refused with a 403 for a research assessment, nothing deleted', async () => {
            await expect(ResponseService.deleteAnswersFromAssessment(researchAssessment._id, userId))
                .rejects.toMatchObject({ status: 403 });
            expect(await Response.countDocuments({ assessmentId: researchAssessment._id })).toBe(1);
        });

        test('assessment level: still works for a standard assessment', async () => {
            await ResponseService.deleteAnswersFromAssessment(standardAssessment._id, userId);
            expect(await Response.countDocuments({ assessmentId: standardAssessment._id })).toBe(0);
        });

        test('monitoring level: deletes the standard answers and keeps the research ones', async () => {
            await ResponseService.deleteAnswersFromMonitoring(String(monitoring._id));
            expect(await Response.countDocuments({ assessmentId: standardAssessment._id })).toBe(0);
            expect(await Response.countDocuments({ assessmentId: researchAssessment._id })).toBe(1);
        });

        test('account deletion: deletes the standard answers of the user and keeps the research ones', async () => {
            await ResponseService.deleteAnswersFromUserId(userId);
            expect(await Response.countDocuments({ assessmentId: standardAssessment._id })).toBe(0);
            expect(await Response.countDocuments({ assessmentId: researchAssessment._id })).toBe(1);
        });
    });
});
