import { beforeAll, afterAll, beforeEach, afterEach, describe, test, expect, vi } from 'vitest';
const mongoose = require('mongoose');
const Monitoring = require('../models/monitoringModel');
const Assessment = require('../models/assessmentModel');
const Response = require('../models/responseModel');
const MonitoringService = require('../services/monitoringService');
const emailService = require('../utils/emailUtils');
const { requireMonitoringOrAssessmentOwner } = require('../middleware/authorization');
const User = require('../models/userModel');

const { RESEARCH_ASSESSMENT_TYPE, ResearchRole } = Assessment;

// parameters
const userId = "67dd633041a25940eabca458"; // UPDATE this with yours
let monitoring;

// Establish a MongoDB memory server connection
// Connect to the database before running any tests
beforeAll(async () => {
    const localUri = "mongodb://localhost:27017/test_digitaltrainingcompanion";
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
            userStatus: 'Teacher',
            isVerified: true
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // create a monitoring
    const monitoringData = {
        orderId: 1,
        userId: userId,
        name: 'Test Monitoring',
        description: 'This is a test monitoring',
        creationDate: new Date(),
        lastModification: new Date(),
    };
    monitoring = await new Monitoring(monitoringData).save();
});

// Disconnect and stop memory server
afterAll(async () => {
    await Monitoring.deleteMany({});
    await User.deleteOne({ _id: userId });
    // disconnect the db
    await mongoose.disconnect();
});


describe('Monitoring Service', () => {
    
    test('createMonitoring adds a monitoring to the database', async () => {
        const createdMonitoringData = {
            orderId: 2,
            userId: userId,
            name: 'Test Monitoring 2',
            description: 'This is another test monitoring',
            creationDate: new Date(),
            lastModification: new Date(),
        };
    
        const createdMonitoring = await MonitoringService.createMonitoring(createdMonitoringData);
        expect(createdMonitoring).toBeDefined();
        expect(createdMonitoring.name).toEqual(createdMonitoringData.name);
    });
    
    // Test for fetching monitorings by user ID
    test('getMonitoringsByUserId fetches monitorings for a specific user', async () => {
        const monitorings = await MonitoringService.getMonitoringsByUserId(userId);

        expect(monitorings).toBeDefined();
    });

    // Updating a monitoring document
    test('updateMonitoringDetails updates a monitoring document', async () => {
        // Assume we have an existing monitoringId
        const updatedMonitoringData = { name: 'Updated Monitoring Name' };

        const updatedMonitoring = await MonitoringService.updateMonitoringDetails(monitoring._id, updatedMonitoringData);
        expect(updatedMonitoring).toBeDefined();
        expect(updatedMonitoring.name).toBe(updatedMonitoringData.name);
    });

    test('updateMonitoringDetails only changes the name and the description', async () => {
        const otherUserId = new mongoose.Types.ObjectId();

        await MonitoringService.updateMonitoringDetails(monitoring._id, {
            description: 'New description',
            userId: otherUserId,
            sharingCode: 'HACKED',
            researchEnabled: true,
            participantCount: 99,
            participants: [{ email: 'a@x.ch', recordId: 'abc' }],
        });

        const stored = await Monitoring.findById(monitoring._id).select('+participants');
        expect(stored.description).toBe('New description');
        expect(String(stored.userId)).toBe(userId);
        expect(stored.sharingCode).not.toBe('HACKED');
        expect(stored.researchEnabled).toBe(false);
        expect(stored.participantCount).toBe(0);
        expect(stored.participants).toHaveLength(0);
    });

    // Deleting a monitoringq document
    test('deleteMonitoring deletes a monitoring document', async () => {
        // First, let's verify that the monitoring exists
        expect(monitoring).toBeDefined();

        // Then, let's delete the monitoring and verify that it was deleted successfully
        await MonitoringService.deleteMonitoring(monitoring._id);
        const monitoringPostDeletion = await Monitoring.findById(monitoring._id);
        expect(monitoringPostDeletion).toBeNull(); // This verifies the monitoring was actually deleted
    });
});

describe('Participants', () => {
    const userId = new mongoose.Types.ObjectId();
    const createdMonitoringIds = [];
    let monitoring;
    let monitoringId;

    const loadStored = (id = monitoringId) => Monitoring.findById(id).select('+participants');

    const createResponse = (recordId) =>
        Response.create({ monitoringId, assessmentId: new mongoose.Types.ObjectId(), recordId, survey: [] });

    const expectRejectsWithStatus = async (promise, status) => {
        await expect(promise).rejects.toMatchObject({ status });
    };

    beforeEach(async () => {
        monitoring = await new Monitoring({ userId, name: 'Research test', researchEnabled: true }).save();
        monitoringId = String(monitoring._id);
        createdMonitoringIds.push(monitoring._id);
    });

    afterAll(async () => {
        await Response.deleteMany({ monitoringId: { $in: createdMonitoringIds } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
    });

    describe('addParticipants', () => {
        test('accepts emails separated by commas, semicolons, spaces, tabs and line breaks, and lowercases them', async () => {
            const text = 'Anna@Uni.ch; bob@uni.ch,\tcarol@uni.ch\ndave@uni.ch  eve@uni.ch';
            const result = await MonitoringService.addParticipants(monitoringId, text);

            expect(result.addedCount).toBe(5);
            expect(result.participants.map((p) => p.email)).toEqual([
                'anna@uni.ch', 'bob@uni.ch', 'carol@uni.ch', 'dave@uni.ch', 'eve@uni.ch',
            ]);
            expect(result.participants.every((p) => p.tracked === false)).toBe(true);
        });

        test('reports invalid emails and duplicates instead of adding them', async () => {
            const first = await MonitoringService.addParticipants(monitoringId, 'a@x.ch, not-an-email, a@x.ch, b@x.ch');
            expect(first.addedCount).toBe(2);
            expect(first.invalid).toEqual(['not-an-email']);
            expect(first.duplicates).toEqual(['a@x.ch']);

            const second = await MonitoringService.addParticipants(monitoringId, 'B@x.ch, c@x.ch');
            expect(second.addedCount).toBe(1);
            expect(second.duplicates).toEqual(['b@x.ch']);
            expect(second.participants).toHaveLength(3);
        });

        test('keeps participantCount in sync', async () => {
            await MonitoringService.addParticipants(monitoringId, 'a@x.ch, b@x.ch, c@x.ch');
            expect((await loadStored()).participantCount).toBe(3);
        });

        test('refuses a monitoring that does not track participants', async () => {
            const plain = await new Monitoring({ userId, name: 'Plain' }).save();
            createdMonitoringIds.push(plain._id);
            await expectRejectsWithStatus(MonitoringService.addParticipants(String(plain._id), 'a@x.ch'), 400);
        });

        test('refuses a monitoring that does not exist', async () => {
            await expectRejectsWithStatus(
                MonitoringService.listParticipants(String(new mongoose.Types.ObjectId())),
                404
            );
        });
    });

    describe('record ids', () => {
        test('are random, unique, and never part of what is returned to a client', async () => {
            const emails = Array.from({ length: 20 }, (_, i) => `student${i}@uni.ch`).join(',');
            const added = await MonitoringService.addParticipants(monitoringId, emails);
            const listed = await MonitoringService.listParticipants(monitoringId);

            const stored = (await loadStored()).participants;
            const recordIds = stored.map((p) => p.recordId);
            expect(recordIds.every((id) => /^[0-9a-f]{16}$/.test(id))).toBe(true);
            expect(new Set(recordIds).size).toBe(20);
            expect(recordIds.some((id, i) => id === String(stored[i]._id))).toBe(false);

            [added.participants, listed].forEach((output) => {
                expect(Object.keys(output[0]).sort()).toEqual(['email', 'id', 'tracked']);
                const serialized = JSON.stringify(output);
                recordIds.forEach((id) => expect(serialized).not.toContain(id));
            });
        });
    });

    describe('updateParticipantEmail', () => {
        test('changes the email, and refuses invalid or already used ones', async () => {
            const { participants } = await MonitoringService.addParticipants(monitoringId, 'a@x.ch, b@x.ch');
            const [a, b] = participants;

            const updated = await MonitoringService.updateParticipantEmail(monitoringId, a.id, ' New@X.ch ');
            expect(updated.email).toBe('new@x.ch');

            await expectRejectsWithStatus(MonitoringService.updateParticipantEmail(monitoringId, a.id, 'nope'), 400);
            await expectRejectsWithStatus(MonitoringService.updateParticipantEmail(monitoringId, a.id, b.email), 409);
            await expectRejectsWithStatus(
                MonitoringService.updateParticipantEmail(monitoringId, String(new mongoose.Types.ObjectId()), 'z@x.ch'),
                404
            );
        });
    });

    describe('untrackParticipant', () => {
        test('anonymizes their responses without deleting any, and keeps their record id', async () => {
            const { participants } = await MonitoringService.addParticipants(monitoringId, 'a@x.ch, b@x.ch');
            const [a, b] = participants;
            await Monitoring.updateOne({ _id: monitoringId }, { $set: { 'participants.$[].tracked': true } });
            const stored = (await loadStored()).participants;
            const recordIdA = stored[0].recordId;
            const recordIdB = stored[1].recordId;

            await createResponse(recordIdA);
            await createResponse(recordIdA);
            await createResponse(recordIdB);

            const result = await MonitoringService.untrackParticipant(monitoringId, a.id);
            expect(result.tracked).toBe(false);

            const responses = await Response.find({ monitoringId });
            expect(responses).toHaveLength(3);
            expect(responses.filter((r) => r.recordId === recordIdA)).toHaveLength(0);
            expect(responses.filter((r) => r.recordId === recordIdB)).toHaveLength(1);

            const after = (await loadStored()).participants;
            expect(after.find((p) => String(p._id) === a.id)).toMatchObject({ tracked: false, recordId: recordIdA });
            expect(after.find((p) => String(p._id) === b.id)).toMatchObject({ tracked: true, recordId: recordIdB });
        });
    });

    describe('deleteParticipant', () => {
        test('removes the participant, keeps their responses anonymized, and updates the count', async () => {
            const { participants } = await MonitoringService.addParticipants(monitoringId, 'a@x.ch, b@x.ch');
            const recordIdA = (await loadStored()).participants[0].recordId;
            await createResponse(recordIdA);

            await MonitoringService.deleteParticipant(monitoringId, participants[0].id);

            const stored = await loadStored();
            expect(stored.participants).toHaveLength(1);
            expect(stored.participantCount).toBe(1);
            const responses = await Response.find({ monitoringId });
            expect(responses).toHaveLength(1);
            expect(responses[0].recordId).toBeUndefined();
        });
    });

    describe('monitoring output', () => {
        test('the monitoring JSON never contains the participants, only their count', async () => {
            await MonitoringService.addParticipants(monitoringId, 'a@x.ch, b@x.ch');

            const byId = (await MonitoringService.getMonitoringById(monitoringId)).toJSON();
            const [found] = await Monitoring.find({ _id: monitoringId });

            [byId, found.toJSON()].forEach((json) => {
                expect(json).not.toHaveProperty('participants');
                expect(json.participantCount).toBe(2);
            });
        });
    });
});

describe('Research assessments of a monitoring', () => {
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

    const { ensureResearchAssessments } = MonitoringService;

    afterAll(async () => {
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
    });

    describe('ensureResearchAssessments', () => {
        let monitoring;

        beforeEach(async () => {
            monitoring = await newMonitoring();
        });

        test('creates the consent, pre and post forms, Open, in this order', async () => {
            const created = await ensureResearchAssessments(monitoring, 'en');
            expect(created).toHaveLength(3);

            const forms = await findForms(monitoring._id);
            expect(forms.map((form) => form.researchRole)).toEqual([ResearchRole.CONSENT, ResearchRole.PRE, ResearchRole.POST]);
            expect(forms.map((form) => form.position)).toEqual([1, 2, 3]);
            expect(forms.every((form) => form.status === 'Open')).toBe(true);
            expect(forms.every((form) => String(form.userId) === String(userId))).toBe(true);
            expect(forms.map((form) => form.name)).toEqual(['Research consent', 'Pre-test survey', 'Post-test survey']);
        });

        test('the consent form is a mandatory yes/no question where the first choice is "yes"', async () => {
            await ensureResearchAssessments(monitoring, 'fr');
            const consent = await formWithRole(monitoring._id, ResearchRole.CONSENT);

            expect(consent.questions).toHaveLength(1);
            expect(consent.questions[0]).toMatchObject({ questionId: '1', isMandatory: true });
            expect(Array.from(consent.questions[0].choices)).toEqual(['Oui', 'Non']);
        });

        test('uses the language of the owner, English if it is not supported', async () => {
            await ensureResearchAssessments(monitoring, 'de-CH');
            expect((await formWithRole(monitoring._id, ResearchRole.PRE)).name).toBe('Umfrage vor dem Test');

            const other = await newMonitoring();
            await ensureResearchAssessments(other, 'xx');
            expect((await formWithRole(other._id, ResearchRole.PRE)).name).toBe('Pre-test survey');
        });

        test('never creates a form twice, and only creates the missing ones', async () => {
            await ensureResearchAssessments(monitoring, 'en');
            expect(await ensureResearchAssessments(monitoring, 'en')).toHaveLength(0);

            await Assessment.deleteOne({ monitoringId: String(monitoring._id), researchRole: ResearchRole.PRE });
            const created = await ensureResearchAssessments(monitoring, 'en');
            expect(created.map((form) => form.researchRole)).toEqual([ResearchRole.PRE]);
            expect(await findForms(monitoring._id)).toHaveLength(3);
        });

        test('puts the forms after the assessments that already exist', async () => {
            await Assessment.create({ monitoringId: String(monitoring._id), name: 'Existing', type: 'Learning', position: 1 });
            await ensureResearchAssessments(monitoring, 'en');
            expect((await findForms(monitoring._id)).map((form) => form.position)).toEqual([2, 3, 4]);
        });
    });

    describe('createMonitoring', () => {
        test('a monitoring created with a Moodle course is a research monitoring with its three forms', async () => {
            const monitoring = await newMonitoring({ courseMoodleId: '42', courseName: 'Course' });
            expect(monitoring.researchEnabled).toBe(true);
            expect(await findForms(monitoring._id)).toHaveLength(3);
        });

        test('so is a monitoring created with a manual course (already known by AI Beacon)', async () => {
            const monitoring = await newMonitoring({ courseAiBeaconId: 'abc' });
            expect(monitoring.researchEnabled).toBe(true);
            expect(await findForms(monitoring._id)).toHaveLength(3);
        });

        test('a monitoring without course has no research forms', async () => {
            const monitoring = await newMonitoring();
            expect(monitoring.researchEnabled).toBe(false);
            expect(await findForms(monitoring._id)).toHaveLength(0);
        });
    });
});

describe('Email schedule', () => {
    const { getEmailSchedule, updateEmailSchedule, cancelEmailSchedule } = MonitoringService;
    const originalFrontendUrl = emailService.FRONTEND_URL;
    const createdUserIds = [];
    const createdMonitoringIds = [];

    let owner;
    let monitoring;
    let participants;
    let sendMail;

    const idOf = (document) => String(document._id);
    const inOneHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const createMonitoring = async ({ withParticipants = true, userId = owner._id } = {}) => {
        const created = await new Monitoring({ userId, name: 'Course', researchEnabled: true }).save();
        createdMonitoringIds.push(created._id);
        if (withParticipants) {
            await MonitoringService.addParticipants(idOf(created), 'a@x.ch, b@x.ch, c@x.ch');
        }
        return created;
    };

    const createAssessment = (fields = {}, monitoringId = monitoring._id) =>
        Assessment.create({
            monitoringId: String(monitoringId),
            userId: owner._id,
            name: 'Questionnaire',
            type: 'Immediate reactions',
            status: 'Open',
            ...fields,
        });

    const reload = (assessment) => Assessment.findById(assessment._id);
    const schedule = (assessments, fields = {}, requesterId = owner._id) =>
        updateEmailSchedule(
            idOf(monitoring),
            { assessmentIds: assessments.map(idOf), scheduledSendAt: inOneHour(), ...fields },
            requesterId
        );
    const expectStatus = async (promise, status) => {
        await expect(promise).rejects.toMatchObject({ status });
    };

    beforeEach(async () => {
        owner = await User.create({
            firstName: 'Owner',
            lastName: 'Test',
            email: `owner-${new mongoose.Types.ObjectId()}@x.ch`,
            password: 'not-used',
        });
        createdUserIds.push(owner._id);
        monitoring = await createMonitoring();
        participants = (await Monitoring.findById(monitoring._id).select('+participants')).participants;

        emailService.FRONTEND_URL = 'http://frontend.test';
        sendMail = vi.spyOn(emailService, 'sendMail').mockResolvedValue(undefined);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        emailService.FRONTEND_URL = originalFrontendUrl;
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
        await User.deleteMany({ _id: { $in: createdUserIds } });
    });

    describe('updateEmailSchedule', () => {
        test('schedules the assessments and keeps the language of the mail', async () => {
            const first = await createAssessment();
            const second = await createAssessment();
            const sendAt = inOneHour();

            const result = await schedule([first, second], { scheduledSendAt: sendAt, language: 'fr-CH' });

            expect(result.language).toBe('fr');
            expect(result.assessments).toHaveLength(2);
            for (const assessment of [first, second]) {
                const saved = await reload(assessment);
                expect(saved.scheduledSendStatus).toBe('pending');
                expect(saved.scheduledSendAt.toISOString()).toBe(sendAt);
                expect(saved.scheduledSendAttempts).toBe(0);
            }
            expect((await Monitoring.findById(monitoring._id)).scheduledEmailLanguage).toBe('fr');
        });

        test('accepts the same assessment twice in the request', async () => {
            const assessment = await createAssessment();

            const result = await updateEmailSchedule(
                idOf(monitoring),
                { assessmentIds: [idOf(assessment), idOf(assessment)], scheduledSendAt: inOneHour() },
                owner._id
            );

            expect(result.assessments).toHaveLength(1);
        });

        test('refuses invalid requests', async () => {
            const assessment = await createAssessment();
            const otherMonitoring = await createMonitoring();
            const elsewhere = await createAssessment({}, otherMonitoring._id);

            await expectStatus(updateEmailSchedule(idOf(monitoring), { scheduledSendAt: inOneHour() }, owner._id), 400);
            await expectStatus(schedule([assessment], { assessmentIds: ['not-an-id'] }), 400);
            await expectStatus(schedule([assessment], { scheduledSendAt: undefined }), 400);
            await expectStatus(schedule([assessment], { scheduledSendAt: 'tomorrow-ish' }), 400);
            await expectStatus(schedule([assessment], { scheduledSendAt: new Date(Date.now() - 1000).toISOString() }), 400);
            await expectStatus(schedule([assessment], { language: 'pt' }), 400);
            await expectStatus(schedule([assessment, elsewhere]), 400); // one belongs to another monitoring
            await expectStatus(updateEmailSchedule(String(new mongoose.Types.ObjectId()), {
                assessmentIds: [idOf(assessment)],
                scheduledSendAt: inOneHour(),
            }, owner._id), 404);
            expect((await reload(assessment)).scheduledSendStatus).toBeNull();
        });

        test('refuses a monitoring without participants', async () => {
            monitoring = await createMonitoring({ withParticipants: false });
            const assessment = await createAssessment();

            await expectStatus(schedule([assessment]), 400);
        });

        test('only schedules open assessments, and refuses one that is being sent right now', async () => {
            const draft = await createAssessment({ status: 'Draft' });
            const closed = await createAssessment({ status: 'Close' });
            const sending = await createAssessment({ scheduledSendStatus: 'sending' });

            await expectStatus(schedule([draft]), 400);
            await expectStatus(schedule([closed]), 400);
            await expectStatus(schedule([sending]), 409);
            expect((await reload(sending)).scheduledSendStatus).toBe('sending');
        });

        test('the monitoring owner can exclude participants, and omitting the list keeps the previous choice', async () => {
            const assessment = await createAssessment();
            const excluded = [idOf(participants[1])];

            await schedule([assessment], { excludedParticipantIds: excluded });
            expect((await reload(assessment)).excludedParticipantIds.map(String)).toEqual(excluded);

            await schedule([assessment]); // no list: unchanged
            expect((await reload(assessment)).excludedParticipantIds.map(String)).toEqual(excluded);

            await schedule([assessment], { excludedParticipantIds: [] }); // empty list: everybody again
            expect((await reload(assessment)).excludedParticipantIds).toHaveLength(0);
        });

        test('only the monitoring owner can choose the recipients, and only among the participants', async () => {
            const assessment = await createAssessment();
            const someoneElse = new mongoose.Types.ObjectId();

            await expectStatus(schedule([assessment], { excludedParticipantIds: [idOf(participants[0])] }, someoneElse), 403);
            await expectStatus(schedule([assessment], { excludedParticipantIds: [String(new mongoose.Types.ObjectId())] }), 400);
            await expectStatus(schedule([assessment], { excludedParticipantIds: 'everybody' }), 400);
            expect((await reload(assessment)).scheduledSendStatus).toBeNull();

            // without choosing the recipients, someone else can still schedule
            await schedule([assessment], {}, someoneElse);
            expect((await reload(assessment)).scheduledSendStatus).toBe('pending');
        });

        test('scheduling again a sent assessment sends it to everybody again, a pending one keeps its record', async () => {
            const served = [participants[0]._id];
            const sent = await createAssessment({ scheduledSendStatus: 'sent', sentParticipantIds: served });
            const pending = await createAssessment({ scheduledSendStatus: 'pending', sentParticipantIds: served });

            await schedule([sent, pending]);

            expect((await reload(sent)).sentParticipantIds).toHaveLength(0);
            expect((await reload(pending)).sentParticipantIds.map(String)).toEqual(served.map(String));
        });

        test('"send now" sends in the background, without a date', async () => {
            const assessment = await createAssessment();

            const result = await updateEmailSchedule(
                idOf(monitoring),
                { assessmentIds: [idOf(assessment)], sendNow: true },
                owner._id
            );

            expect(result.assessments).toHaveLength(1);
            await vi.waitFor(async () => {
                expect((await reload(assessment)).scheduledSendStatus).toBe('sent');
            });
            const mailed = sendMail.mock.calls.map(([mail]) => mail.to).sort();
            expect(mailed).toEqual(['a@x.ch', 'b@x.ch', 'c@x.ch', owner.email].sort());
        });
    });

    describe('cancelEmailSchedule', () => {
        test('cancels the pending assessments and leaves the others as they are', async () => {
            const pending = await createAssessment({ scheduledSendStatus: 'pending', scheduledSendAt: new Date(Date.now() + 3600000) });
            const sent = await createAssessment({ scheduledSendStatus: 'sent' });

            await cancelEmailSchedule(idOf(monitoring), [idOf(pending), idOf(sent)]);

            const savedPending = await reload(pending);
            expect(savedPending.scheduledSendStatus).toBeNull();
            expect(savedPending.scheduledSendAt).toBeNull();
            expect((await reload(sent)).scheduledSendStatus).toBe('sent');
        });

        test('refuses invalid requests', async () => {
            const otherMonitoring = await createMonitoring();
            const elsewhere = await createAssessment({}, otherMonitoring._id);

            await expectStatus(cancelEmailSchedule(idOf(monitoring), []), 400);
            await expectStatus(cancelEmailSchedule(idOf(monitoring), ['nope']), 400);
            await expectStatus(cancelEmailSchedule(idOf(monitoring), [idOf(elsewhere)]), 400);
            await expectStatus(cancelEmailSchedule(String(new mongoose.Types.ObjectId()), [idOf(elsewhere)]), 404);
        });
    });

    describe('getEmailSchedule', () => {
        test('returns the language, the number of participants and the schedule of the assessments, but no email', async () => {
            const assessment = await createAssessment({ excludedParticipantIds: [participants[0]._id] });

            const result = await getEmailSchedule(idOf(monitoring));

            expect(result.language).toBe('en');
            expect(result.participantCount).toBe(3);
            expect(result.assessments.map(idOf)).toEqual([idOf(assessment)]);
            expect(result.assessments[0].excludedParticipantIds.map(String)).toEqual([idOf(participants[0])]);
            expect(JSON.stringify(result)).not.toContain('@x.ch');
            expect(result.emails).toBeUndefined();
            await expectStatus(getEmailSchedule(String(new mongoose.Types.ObjectId())), 404);
        });
    });

    describe('requireMonitoringOrAssessmentOwner', () => {
        const guard = requireMonitoringOrAssessmentOwner('monitoringId');
        const strangerId = new mongoose.Types.ObjectId();
        const assessmentOwnerId = new mongoose.Types.ObjectId();

        // Runs the guard and tells how it answered: 'next', or the status code of the response.
        const run = async ({ userId, monitoringId = idOf(monitoring), body }) => {
            const result = {};
            const response = {
                status(code) {
                    result.status = code;
                    return this;
                },
                json() {
                    return this;
                },
            };
            const request = { user: userId ? { _id: userId } : undefined, params: { monitoringId }, body };
            await guard(request, response, () => { result.next = true; });
            return result;
        };

        test('the monitoring owner passes, with or without assessments', async () => {
            const assessment = await createAssessment();

            expect(await run({ userId: owner._id })).toEqual({ next: true });
            expect(await run({ userId: owner._id, body: { assessmentIds: [idOf(assessment)] } })).toEqual({ next: true });
        });

        test('the owner of at least one of the assessments passes, even if others belong to somebody else', async () => {
            const ownAssessment = await createAssessment({ userId: assessmentOwnerId });
            const otherAssessment = await createAssessment();

            const result = await run({
                userId: assessmentOwnerId,
                body: { assessmentIds: [idOf(ownAssessment), idOf(otherAssessment)] },
            });

            expect(result).toEqual({ next: true });
        });

        test('without assessments in the request (reading the schedule), the owner of one assessment of the monitoring passes', async () => {
            await createAssessment({ userId: assessmentOwnerId });

            expect(await run({ userId: assessmentOwnerId })).toEqual({ next: true });
            expect(await run({ userId: strangerId })).toEqual({ status: 403 });
        });

        test('somebody who owns none of the assessments, or only an assessment of another monitoring, is refused', async () => {
            const assessment = await createAssessment();
            const otherMonitoring = await createMonitoring();
            await createAssessment({ userId: strangerId }, otherMonitoring._id);

            expect(await run({ userId: strangerId, body: { assessmentIds: [idOf(assessment)] } })).toEqual({ status: 403 });
            expect(await run({ userId: strangerId })).toEqual({ status: 403 });
        });

        test('refuses a missing user, an unknown monitoring and an empty list of assessments', async () => {
            expect(await run({ userId: undefined })).toEqual({ status: 401 });
            expect(await run({ userId: owner._id, monitoringId: String(new mongoose.Types.ObjectId()) })).toEqual({ status: 404 });
            expect(await run({ userId: strangerId, body: { assessmentIds: [] } })).toEqual({ status: 400 });
            expect(await run({ userId: strangerId, body: { assessmentIds: 'one' } })).toEqual({ status: 400 });
        });
    });
});

describe('Questionnaire sending', () => {
    const { sendQuestionnaires, MAX_SEND_ATTEMPTS, processDueScheduledEmails } = MonitoringService;
    const originalFrontendUrl = emailService.FRONTEND_URL;
    const createdUserIds = [];
    const createdMonitoringIds = [];

    let owner;
    let monitoring;
    let participants; // [a (tracked), b (tracked), c (not tracked)]
    let sendMail;

    const idOf = (document) => String(document._id);

    // Participants a and b are tracked, c is not.
    const createMonitoring = async ({ withParticipants = true } = {}) => {
        const created = await new Monitoring({ userId: owner._id, name: 'Course', researchEnabled: true }).save();
        createdMonitoringIds.push(created._id);
        if (withParticipants) {
            await MonitoringService.addParticipants(idOf(created), 'a@x.ch, b@x.ch, c@x.ch');
            const withList = await Monitoring.findById(created._id).select('+participants');
            withList.participants[0].tracked = true;
            withList.participants[1].tracked = true;
            await withList.save();
        }
        return created;
    };

    const loadParticipants = async () =>
        (await Monitoring.findById(monitoring._id).select('+participants')).participants;

    // A claimed assessment: what the job hands over to sendQuestionnaires.
    const createAssessment = (fields = {}, monitoringId = monitoring._id) =>
        Assessment.create({
            monitoringId: String(monitoringId),
            name: 'Questionnaire',
            type: 'Immediate reactions',
            status: 'Open',
            scheduledSendStatus: 'sending',
            ...fields,
        });

    const createResearchAssessment = (researchRole, fields = {}) =>
        createAssessment({ type: RESEARCH_ASSESSMENT_TYPE, name: researchRole, researchRole, ...fields });

    const reload = (assessment) => Assessment.findById(assessment._id);
    const send = (assessments) => sendQuestionnaires(idOf(monitoring), assessments);
    const mailsTo = (email) => sendMail.mock.calls.map(([mail]) => mail).filter((mail) => mail.to === email);
    const participantByEmail = (email) => participants.find((participant) => participant.email === email);

    beforeEach(async () => {
        owner = await User.create({
            firstName: 'Owner',
            lastName: 'Test',
            email: `owner-${new mongoose.Types.ObjectId()}@x.ch`,
            password: 'not-used',
        });
        createdUserIds.push(owner._id);
        monitoring = await createMonitoring();
        participants = await loadParticipants();

        emailService.FRONTEND_URL = 'http://frontend.test';
        sendMail = vi.spyOn(emailService, 'sendMail').mockResolvedValue(undefined);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        emailService.FRONTEND_URL = originalFrontendUrl;
        await Assessment.deleteMany({ monitoringId: { $in: createdMonitoringIds.map(String) } });
        await Monitoring.deleteMany({ _id: { $in: createdMonitoringIds } });
        await User.deleteMany({ _id: { $in: createdUserIds } });
    });

    describe('sendQuestionnaires', () => {
        test('sends one personal mail per participant, with only the questionnaires that apply to them', async () => {
            const regular = await createAssessment();
            const pre = await createResearchAssessment(ResearchRole.PRE);

            await send([regular, pre]);

            // tracked participants get both, the other one only the regular questionnaire (pre/post: tracked only)
            for (const email of ['a@x.ch', 'b@x.ch']) {
                const [mail] = mailsTo(email);
                expect(mailsTo(email)).toHaveLength(1);
                expect(mail.text).toContain(`assessment[]=${idOf(regular)}`);
                expect(mail.text).toContain(`assessment[]=${idOf(pre)}`);
            }
            const [mailToUntracked] = mailsTo('c@x.ch');
            expect(mailsTo('c@x.ch')).toHaveLength(1);
            expect(mailToUntracked.text).toContain(`assessment[]=${idOf(regular)}`);
            expect(mailToUntracked.text).not.toContain(idOf(pre));
        });

        test('adds the record id to the link only for tracked participants, or when the mail contains the consent form', async () => {
            const regular = await createAssessment();
            await send([regular]);

            expect(mailsTo('a@x.ch')[0].text).toContain(`record_id=${participantByEmail('a@x.ch').recordId}`);
            expect(mailsTo('c@x.ch')[0].text).not.toContain('record_id');

            sendMail.mockClear();
            const consent = await createResearchAssessment(ResearchRole.CONSENT);
            await send([consent]);

            // the consent link carries the record id of everybody, tracked or not
            for (const email of ['a@x.ch', 'b@x.ch', 'c@x.ch']) {
                expect(mailsTo(email)[0].text).toContain(`record_id=${participantByEmail(email).recordId}`);
            }
        });

        test('never sends the pre or post form to a participant who is not tracked, not even alone', async () => {
            const post = await createResearchAssessment(ResearchRole.POST);

            await send([post]);

            expect(mailsTo('a@x.ch')).toHaveLength(1);
            expect(mailsTo('b@x.ch')).toHaveLength(1);
            expect(mailsTo('c@x.ch')).toHaveLength(0);
        });

        test('skips the participants excluded for an assessment', async () => {
            const regular = await createAssessment({ excludedParticipantIds: [participantByEmail('b@x.ch')._id] });

            await send([regular]);

            expect(mailsTo('a@x.ch')).toHaveLength(1);
            expect(mailsTo('b@x.ch')).toHaveLength(0);
            expect(mailsTo('c@x.ch')).toHaveLength(1);
        });

        test('marks the assessments as sent and records who was served', async () => {
            const regular = await createAssessment();

            await send([regular]);

            const saved = await reload(regular);
            expect(saved.scheduledSendStatus).toBe('sent');
            expect(saved.scheduledSendClaimedAt).toBeNull();
            expect(saved.sentParticipantIds.map(String).sort()).toEqual(participants.map(idOf).sort());
        });

        test('tells the owner how many participants got the mail, without listing them', async () => {
            const regular = await createAssessment();

            await send([regular]);

            const [confirmation] = mailsTo(owner.email);
            expect(mailsTo(owner.email)).toHaveLength(1);
            expect(confirmation.text).toContain('sent to 3 participants');
            expect(confirmation.html).not.toContain('a@x.ch');
        });

        test('a failure for one participant is retried later, only for the participants not served yet', async () => {
            const regular = await createAssessment();
            sendMail.mockImplementation(async ({ to }) => {
                if (to === 'b@x.ch') throw new Error('smtp down');
            });

            await send([regular]);

            const afterFailure = await reload(regular);
            expect(afterFailure.scheduledSendStatus).toBe('pending');
            expect(afterFailure.scheduledSendAttempts).toBe(1);
            expect(afterFailure.sentParticipantIds.map(String).sort())
                .toEqual([participantByEmail('a@x.ch'), participantByEmail('c@x.ch')].map(idOf).sort());
            expect(mailsTo(owner.email)).toHaveLength(0); // no confirmation before everybody got the mail

            // retry (the job claims it again)
            sendMail.mockClear();
            sendMail.mockResolvedValue(undefined);
            await Assessment.updateOne({ _id: regular._id }, { $set: { scheduledSendStatus: 'sending' } });
            await send([await reload(regular)]);

            expect(mailsTo('a@x.ch')).toHaveLength(0);
            expect(mailsTo('c@x.ch')).toHaveLength(0);
            expect(mailsTo('b@x.ch')).toHaveLength(1);
            const afterRetry = await reload(regular);
            expect(afterRetry.scheduledSendStatus).toBe('sent');
            expect(mailsTo(owner.email)[0].text).toContain('sent to 3 participants');
        });

        test(`becomes failed after ${MAX_SEND_ATTEMPTS} unsuccessful attempts`, async () => {
            const regular = await createAssessment({ scheduledSendAttempts: MAX_SEND_ATTEMPTS - 1 });
            sendMail.mockRejectedValue(new Error('smtp down'));

            await send([regular]);

            const saved = await reload(regular);
            expect(saved.scheduledSendStatus).toBe('failed');
            expect(saved.scheduledSendAttempts).toBe(MAX_SEND_ATTEMPTS);
        });

        test('fails right away, without sending anything, when the monitoring has no participants', async () => {
            monitoring = await createMonitoring({ withParticipants: false });
            const regular = await createAssessment();

            await send([regular]);

            expect((await reload(regular)).scheduledSendStatus).toBe('failed');
            expect(sendMail).not.toHaveBeenCalled();
        });

        test('counts an attempt, and sends nothing, when the frontend url is not configured', async () => {
            emailService.FRONTEND_URL = undefined;
            const regular = await createAssessment();

            await send([regular]);

            const saved = await reload(regular);
            expect(saved.scheduledSendStatus).toBe('pending');
            expect(saved.scheduledSendAttempts).toBe(1);
            expect(sendMail).not.toHaveBeenCalled();
        });
    });

    describe('processDueScheduledEmails', () => {
        const inThePast = () => new Date(Date.now() - 60 * 1000);
        const inTheFuture = () => new Date(Date.now() + 60 * 60 * 1000);

        test('sends the due assessments and leaves the ones scheduled later', async () => {
            const due = await createAssessment({ scheduledSendStatus: 'pending', scheduledSendAt: inThePast() });
            const later = await createAssessment({ scheduledSendStatus: 'pending', scheduledSendAt: inTheFuture() });

            await processDueScheduledEmails();

            expect((await reload(due)).scheduledSendStatus).toBe('sent');
            expect((await reload(later)).scheduledSendStatus).toBe('pending');
            expect(mailsTo('a@x.ch')).toHaveLength(1);
        });

        test('drops the schedule of a closed assessment and fails one that is not open', async () => {
            const closed = await createAssessment({ status: 'Close', scheduledSendStatus: 'pending', scheduledSendAt: inThePast() });
            const draft = await createAssessment({ status: 'Draft', scheduledSendStatus: 'pending', scheduledSendAt: inThePast() });

            await processDueScheduledEmails();

            const savedClosed = await reload(closed);
            expect(savedClosed.scheduledSendStatus).toBeNull();
            expect(savedClosed.scheduledSendAt).toBeNull();
            expect((await reload(draft)).scheduledSendStatus).toBe('failed');
            expect(sendMail).not.toHaveBeenCalled();
        });

        test('releases a claim stuck for more than 15 minutes, and leaves a recent one alone', async () => {
            const stuck = await createAssessment({
                scheduledSendAt: inThePast(),
                scheduledSendClaimedAt: new Date(Date.now() - 20 * 60 * 1000),
            });
            const running = await createAssessment({ scheduledSendAt: inThePast(), scheduledSendClaimedAt: new Date() });

            await processDueScheduledEmails();

            expect((await reload(stuck)).scheduledSendStatus).toBe('sent');
            expect((await reload(running)).scheduledSendStatus).toBe('sending');
        });

        test('two runs at the same time send each questionnaire only once', async () => {
            await createAssessment({ scheduledSendStatus: 'pending', scheduledSendAt: inThePast() });

            await Promise.all([processDueScheduledEmails(), processDueScheduledEmails()]);

            for (const email of ['a@x.ch', 'b@x.ch', 'c@x.ch']) {
                expect(mailsTo(email)).toHaveLength(1);
            }
            expect(mailsTo(owner.email)).toHaveLength(1);
        });
    });
});
