import { beforeAll, afterAll, beforeEach, describe, test, expect } from 'vitest';
const mongoose = require('mongoose');
const AssessmentService = require('../services/assessmentService');
const MonitoringService = require('../services/monitoringService');
const Assessment = require('../models/assessmentModel');
const Monitoring = require('../models/monitoringModel');
const User = require('../models/userModel');
const { AssessmentType, RESEARCH_ASSESSMENT_TYPE, ResearchRole } = Assessment;
const { UserType } = User;

const userId = "67dd633041a25940eabca458"; // UPDATE this with yours
const possibleResponses = ["Very Weak", "Weak", "Neutral", "Strong", "Very Strong"];

let monitoring;
let assessment;
let questionnaire;

beforeAll(async () => {
    const localUri = "mongodb://localhost:27017/test_digitaltrainingcompanion"; // TODO: add this in a config file
    await mongoose.connect(localUri);
    await User.findByIdAndUpdate(
        userId,
        {
            _id: userId,
            firstName: 'Test',
            lastName: 'User',
            email: 'test.user@example.com',
            password: 'secret',
            termsAccepted: true,
            userStatus: UserType.TEACHER,
            isVerified: true
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    
    const monitoringData = {
        orderId: 1,
        userId: userId,
        name: 'Test Monitoring',
        description: 'This is a test monitoring',
        creationDate: new Date(),
        lastModification: new Date(),
    };
    monitoring = await MonitoringService.createMonitoring(monitoringData);

    questionnaire = {
        questionId: "0",
        shortName: "Questionnaire test",
        question: "To what extent do you intend to use what you've seen to conduct a classroom activity?",
        questionType: "radio-ordered",
        isMandatory: false,
        choices: possibleResponses,
        workshopId: null,
        correctAnswer: [],
        competencies: [],
        response: [],
    };

    const assessmentData = {
        monitoringId: monitoring._id,
        name: 'Test Assessment',
        day: 1,
        type: AssessmentType.TRAINEE_CHARACTERISTICS,
        status: 'Draft',
        questions: [questionnaire]
    };
    assessment = await new Assessment(assessmentData).save();
});

// Disconnect and stop memory server
afterAll(async () => {
    await Monitoring.deleteMany({});
    await Assessment.deleteMany({});
    await User.deleteOne({ _id: userId });
    // disconnect the db
    await mongoose.disconnect();
});

describe('Assessment Service', () => {
    // Test for creating an assessment
    test('createAssessment adds an assessment to the database', async () => {
        const assessmentData = {
            monitoringId: monitoring._id,
            name: 'Test Assessment 2',
            day: 1,
            type: AssessmentType.TRAINEE_CHARACTERISTICS,
            status: 'Draft',
        };

        const createdAssessment = await AssessmentService.createAssessment(assessmentData, { userStatus: UserType.TEACHER_TRAINER });

        expect(createdAssessment).toBeDefined();
        expect(createdAssessment.name).toEqual(assessmentData.name);
    });

    test('createAssessment rejects assessment types not allowed for the user status', async () => {
        const assessmentData = {
            monitoringId: monitoring._id,
            name: 'Forbidden Assessment',
            day: 1,
            type: AssessmentType.TRAINEE_CHARACTERISTICS,
            status: 'Draft',
        };

        await expect(
            AssessmentService.createAssessment(assessmentData, { userStatus: UserType.TEACHER })
        ).rejects.toBeInstanceOf(AssessmentService.ForbiddenAssessmentTypeError);
    });

    test('createAssessment allows Immediate reactions for Teachers', async () => {
        const created = await AssessmentService.createAssessment(
            { monitoringId: monitoring._id, name: 'Teacher IR', day: 1, type: AssessmentType.IMMEDIATE_REACTIONS, status: 'Draft' },
            { userStatus: UserType.TEACHER }
        );
        expect(created.type).toEqual(AssessmentType.IMMEDIATE_REACTIONS);
    });

    // Test for fetching an assessment by ID
    test('getAssessments retrieves assessments for a given monitoringId', async () => {
        const assessments = await AssessmentService.getAssessmentsByMonitoringId(assessment.monitoringId);

        expect(assessments).toBeDefined();
        expect(assessments.length).toBeGreaterThan(0);
        expect(assessments[0].name).toEqual(assessment.name);
    });

    // Test for updating an assessment
    test('updateAssessment updates an assessment', async () => {
        const updatedData = { name: 'Updated Assessment' };
        const updatedAssessment = await AssessmentService.updateAssessment(assessment._id, updatedData);

        expect(updatedAssessment).toBeDefined();
        expect(updatedAssessment.name).toEqual(updatedData.name);
    });

    test('updateAssessment stores the day and the modification date sent by the table when a cell is edited', async () => {
        const modifiedAt = new Date('2026-01-02T03:04:05.000Z');

        const updated = await AssessmentService.updateAssessment(assessment._id, { day: '7', lastModificationDate: modifiedAt });

        expect(updated.day).toBe('7');
        expect(updated.lastModificationDate.toISOString()).toBe(modifiedAt.toISOString());
    });

    test('updateAssessment ignores the fields that are not editable, like the owner or the send state', async () => {
        const before = await Assessment.findById(assessment._id);

        await AssessmentService.updateAssessment(assessment._id, {
            // what the frontend sends back (the whole assessment) plus fields only the server may write
            id: 'client-side-id',
            name: before.name,
            userId: new mongoose.Types.ObjectId(),
            monitoringId: 'another-monitoring',
            type: AssessmentType.LEARNING,
            scheduledSendAt: new Date(),
            scheduledSendStatus: 'sent',
            scheduledSendAttempts: 3,
            scheduledSendClaimedAt: new Date(),
            sentParticipantIds: [new mongoose.Types.ObjectId()],
            excludedParticipantIds: [new mongoose.Types.ObjectId()],
            researchRole: 'consent',
        });

        const after = await Assessment.findById(assessment._id);
        expect(String(after.userId)).toBe(String(before.userId));
        expect(after.monitoringId).toBe(before.monitoringId);
        expect(after.type).toBe(before.type);
        expect(after.scheduledSendAt).toEqual(before.scheduledSendAt);
        expect(after.scheduledSendStatus).toEqual(before.scheduledSendStatus);
        expect(after.scheduledSendAttempts).toBe(before.scheduledSendAttempts);
        expect(after.scheduledSendClaimedAt).toEqual(before.scheduledSendClaimedAt);
        expect(after.sentParticipantIds).toHaveLength(0);
        expect(after.excludedParticipantIds).toHaveLength(0);
        expect(after.researchRole).toBeNull();
    });

    test('Retrieving survey data linked to an assessment', async () => {
        const surveyData = await AssessmentService.fetchSurveyData(assessment._id);
    
        // Assertions to verify the questionnaire was retrieved correctly
        expect(surveyData).toBeDefined();
        expect(surveyData.data.survey[0].shortName).toBe(questionnaire.shortName);
    });

    test('Update survey data linked to an assessment', async () => {
        questionnaire.shortName = "Questionnaire test 2";
        
        const updatedSurveyData = await AssessmentService.updateAssessmentSurvey(assessment._id, [questionnaire]);

        expect(updatedSurveyData).toBeDefined();
        expect(updatedSurveyData[0].shortName).toBe(questionnaire.shortName);
    });

    // Test for deleting an assessment
    test('deleteAssessment deletes an assessment', async () => {
        const deletionResult = await AssessmentService.deleteAssessment(assessment._id);
        const assessmentPostDeletion = await Assessment.findById(assessment._id);

        expect(deletionResult).toBeDefined();
        expect(deletionResult.message).toContain('successfully');
        expect(assessmentPostDeletion).toBeNull();
    });

    // Test for deleting all assessments associated with a specific monitoring ID
    test('deleteAssessmentsFromMonitoring deletes all assessments for a monitoringId', async () => {
        const monitoringId = assessment.monitoringId; // Use the monitoringId from the createdAssessment

        const assessmentsPreDeletion = await AssessmentService.getAssessmentsByMonitoringId(monitoringId);
        expect(assessmentsPreDeletion.length).toBeGreaterThan(0);

        const deletionResult = await AssessmentService.deleteAssessmentsFromMonitoring(monitoringId);
        expect(deletionResult).toBeDefined();

        const assessmentsPostDeletion = await AssessmentService.getAssessmentsByMonitoringId(monitoringId);
        expect(assessmentsPostDeletion.length).toBe(0);
    });
});

describe('Research assessments', () => {
    const userId = new mongoose.Types.ObjectId();
    const createdMonitoringIds = [];

    const newMonitoring = async (course = {}) => {
        const monitoring = await MonitoringService.createMonitoring({ userId, name: 'Test', description: 'Test', ...course });
        createdMonitoringIds.push(monitoring._id);
        return monitoring;
    };

    const findForms = (monitoringId) =>
        Assessment.find({ monitoringId: String(monitoringId), type: RESEARCH_ASSESSMENT_TYPE }).sort({ position: 1 });

    const formWithRole = (monitoringId, researchRole) =>
        Assessment.findOne({ monitoringId: String(monitoringId), researchRole });

    afterAll(async () => {
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
    });

    describe('research assessments are read-only', () => {
        let consent;

        beforeEach(async () => {
            const monitoring = await newMonitoring({ courseMoodleId: '42' });
            consent = await formWithRole(monitoring._id, ResearchRole.CONSENT);
        });

        test('only their status can be changed', async () => {
            const updated = await AssessmentService.updateAssessment(consent._id, {
                name: 'Hacked',
                type: 'Learning',
                researchRole: ResearchRole.POST,
                questions: [],
                status: 'Close',
            });

            expect(updated.status).toBe('Close');
            expect(updated.name).toBe(consent.name);
            expect(updated.type).toBe(RESEARCH_ASSESSMENT_TYPE);
            expect(updated.researchRole).toBe(ResearchRole.CONSENT);
            expect(updated.questions).toHaveLength(1);
        });

        test('an update without status changes nothing', async () => {
            const updated = await AssessmentService.updateAssessment(consent._id, { name: 'Hacked' });
            expect(updated.name).toBe(consent.name);
            expect(updated.status).toBe('Open');
        });

        test('the survey cannot be edited', async () => {
            await expect(AssessmentService.updateAssessmentSurvey(consent._id, [])).rejects.toBeDefined();
            expect((await Assessment.findById(consent._id)).questions).toHaveLength(1);
        });

        test('they cannot be deleted, a regular assessment still can', async () => {
            await expect(AssessmentService.deleteAssessment(consent._id)).rejects.toMatchObject({ statusCode: 403 });
            expect(await Assessment.findById(consent._id)).not.toBeNull();

            const regular = await Assessment.create({ monitoringId: consent.monitoringId, name: 'Regular', type: 'Learning' });
            await AssessmentService.deleteAssessment(regular._id);
            expect(await Assessment.findById(regular._id)).toBeNull();
        });

        test('a regular assessment cannot be given a research role', async () => {
            const regular = await Assessment.create({ monitoringId: consent.monitoringId, name: 'Regular', type: 'Learning', status: 'Draft' });
            const updated = await AssessmentService.updateAssessment(regular._id, { researchRole: ResearchRole.CONSENT });
            expect(updated.researchRole).toBeNull();
        });
    });

    describe('copyAssessmentsByMonitoringId', () => {
        let source;

        beforeEach(async () => {
            source = await newMonitoring({ courseMoodleId: '42' });
            await MonitoringService.addParticipants(String(source._id), 'a@x.ch');
            await Assessment.create({ monitoringId: String(source._id), name: 'Learning', type: 'Learning', status: 'Draft' });
            await Assessment.create({ monitoringId: String(source._id), name: 'Reactions', type: 'Immediate reactions', status: 'Draft' });
            await Assessment.updateOne(
                { monitoringId: String(source._id), researchRole: ResearchRole.CONSENT },
                { $set: { status: 'Close', sentParticipantIds: [new mongoose.Types.ObjectId()], scheduledSendAttempts: 3 } }
            );
        });

        test('copies the research forms as Open, resets their send state, and makes the copy a research monitoring', async () => {
            const target = await newMonitoring();
            await AssessmentService.copyAssessmentsByMonitoringId(String(source._id), String(target._id), userId, 'Teacher-trainer');

            const forms = await findForms(target._id);
            expect(forms.map((form) => form.researchRole).sort()).toEqual(['consent', 'post', 'pre']);
            expect(forms.every((form) => form.status === 'Open')).toBe(true);
            expect(forms.every((form) => form.sentParticipantIds.length === 0 && form.scheduledSendAttempts === 0)).toBe(true);
            expect(await Assessment.countDocuments({ monitoringId: String(target._id) })).toBe(5);

            const copy = await Monitoring.findById(target._id).select('+participants');
            expect(copy.researchEnabled).toBe(true);
            expect(copy.participants).toHaveLength(0); // the participants are not copied
            expect(copy.participantCount).toBe(0);
        });

        test('the original keeps its closed consent form', async () => {
            const target = await newMonitoring();
            await AssessmentService.copyAssessmentsByMonitoringId(String(source._id), String(target._id), userId, 'Teacher-trainer');
            expect((await formWithRole(source._id, ResearchRole.CONSENT)).status).toBe('Close');
        });

        test('a teacher copies the research forms and the student assessments, not the others', async () => {
            const target = await newMonitoring();
            await AssessmentService.copyAssessmentsByMonitoringId(String(source._id), String(target._id), userId, 'Teacher');

            const types = (await Assessment.find({ monitoringId: String(target._id) })).map((assessment) => assessment.type).sort();
            expect(types).toEqual(['Immediate reactions', RESEARCH_ASSESSMENT_TYPE, RESEARCH_ASSESSMENT_TYPE, RESEARCH_ASSESSMENT_TYPE]);
        });

        test('a monitoring without research forms stays a regular monitoring when copied', async () => {
            const plain = await newMonitoring();
            await Assessment.create({ monitoringId: String(plain._id), name: 'Reactions', type: 'Immediate reactions', status: 'Draft' });
            const target = await newMonitoring();

            await AssessmentService.copyAssessmentsByMonitoringId(String(plain._id), String(target._id), userId, 'Teacher-trainer');
            expect((await Monitoring.findById(target._id)).researchEnabled).toBe(false);
        });
    });
});
