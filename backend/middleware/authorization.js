const jwt = require('jsonwebtoken');
const Monitoring = require('../models/monitoringModel');
const User = require('../models/userModel');
const Assessment = require('../models/assessmentModel');
const Log = require('../models/logModel');
const ApiKey = require('../models/apiKeysModel');
const Response = require('../models/responseModel');
const { LEARNING_ASSESSMENT_TYPES } = Assessment;
const { UserType } = User;

// Get user token
const getUser = (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
        return res.status(401).send('Access denied. No token provided.');
    }

    try {
        const decoded = jwt.verify(token, process.env.JWTPRIVATEKEY);
        req.user = decoded; // Set the entire decoded token as req.user
        next();
    } catch (ex) {
        res.status(400).send('Invalid token.');
    }
};

// Admin gate (replace with roles/env later)
const requireAdmin = (req, res, next) => {
    const adminEmails = (process.env.ADMIN_EMAILS || '')
        .split(',')
        .map(e => e.trim())
        .filter(Boolean);
    const userEmail = (req.user && req.user.email) ? req.user.email.toLowerCase() : null;
    const allowed = userEmail && adminEmails.map(e => e.toLowerCase()).includes(userEmail);
    if (!allowed) {
        return res.status(403).json({ error: "Forbidden" });
    }
    next();
};

// Restrict access to Teacher-trainers only
const requireTeacherTrainer = (req, res, next) => {
    try {
        const requester = req.user || {};
        if (!requester || !requester._id) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        if (String(requester.userStatus) !== UserType.TEACHER_TRAINER) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        return next();
    } catch (err) {
        console.error('Teacher-trainer check failed:', err);
        return res.status(500).json({ error: 'Server error' });
    }
};

// Ensure the authenticated user owns the monitoring (factory; default param 'monitoringId')
// Infers whether the param references an assessment or a monitoring by paramName
const requireMonitoringOwner = (paramName = 'monitoringId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const rawId = String(req.params?.[paramName] || '').trim();
            if (!rawId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }
            let monitoringId;
            const monitoringParam = String(paramName).toLowerCase().includes('monitoring');
            const assessmentParam = String(paramName).toLowerCase().includes('assessment');
            if (monitoringParam) {
                monitoringId = rawId;
            } else if (assessmentParam) {
                const assessment = await Assessment.findById(rawId).select('monitoringId');
                if (!assessment) {
                    return res.status(404).json({ error: 'Assessment not found' });
                }
                monitoringId = String(assessment.monitoringId || '').trim();
                if (!monitoringId) {
                    return res.status(403).json({ error: 'Forbidden' });
                }
            } else {
                return res.status(400).json({ error: `Unsupported param name '${paramName}' for guard` });
            }
            const monitoring = await Monitoring.findById(monitoringId).select('userId');
            if (!monitoring) {
                return res.status(404).json({ error: 'Monitoring not found' });
            }
            if (String(monitoring.userId) !== String(requesterId)) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            return next();
        } catch (err) {
            console.error('Ownership check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Owner-or-redeemer guard for monitoring-scoped routes (factory; default param 'monitoringId')
// Infers whether the param references an assessment or a monitoring by paramName
const requireMonitoringOwnerOrRedeemer = (paramName = 'monitoringId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const rawId = String(req.params?.[paramName] || '').trim();
            if (!rawId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }
            let monitoringId;
            const monitoringParam = String(paramName).toLowerCase().includes('monitoring');
            const assessmentParam = String(paramName).toLowerCase().includes('assessment');
            if (monitoringParam) {
                monitoringId = rawId;
            } else if (assessmentParam) {
                const assessment = await Assessment.findById(rawId).select('monitoringId');
                if (!assessment) {
                    return res.status(404).json({ error: 'Assessment not found' });
                }
                monitoringId = String(assessment.monitoringId || '').trim();
                if (!monitoringId) {
                    return res.status(403).json({ error: 'Forbidden' });
                }
            } else {
                return res.status(400).json({ error: `Unsupported param name '${paramName}' for guard` });
            }
            const monitoring = await Monitoring.findById(monitoringId).select('userId sharingCode');
            if (!monitoring) {
                return res.status(404).json({ error: 'Monitoring not found' });
            }
            if (String(monitoring.userId) === String(requesterId)) {
                return next();
            }
            const code = monitoring.sharingCode || null;
            if (!code) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            const requester = await User.findById(requesterId).select('sharingCodeRedeemed');
            const isRedeemer = Array.isArray(requester?.sharingCodeRedeemed) &&
                               requester.sharingCodeRedeemed.includes(code);
            if (!isRedeemer) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            return next();
        } catch (err) {
            console.error('Owner-or-redeemer check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// passes for the monitoring owner, or for the owner of AT LEAST ONE of the assessments listed in
// req.body.assessmentIds (in case of several linked assessments which can have different owners, so one is enough).
// Without assessmentIds in the body (GET status), an owner of at least one assessment of the
// monitoring passes. The service still checks that every listed assessment belongs to the monitoring.
const requireMonitoringOrAssessmentOwner = (paramName = 'monitoringId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const monitoringId = String(req.params?.[paramName] || '').trim();
            if (!monitoringId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }
            const monitoring = await Monitoring.findById(monitoringId).select('userId');
            if (!monitoring) {
                return res.status(404).json({ error: 'Monitoring not found' });
            }
            if (String(monitoring.userId) === String(requesterId)) {
                return next();
            }

            const rawIds = req.body?.assessmentIds;
            if (rawIds === undefined) {
                const ownsOne = await Assessment.exists({ monitoringId, userId: requesterId });
                return ownsOne ? next() : res.status(403).json({ error: 'Forbidden' });
            }
            const ids = Array.isArray(rawIds) ? rawIds.map((id) => String(id || '').trim()).filter(Boolean) : [];
            if (ids.length === 0) {
                return res.status(400).json({ error: 'At least one assessment is required' });
            }
            const ownsOne = await Assessment.exists({ _id: { $in: ids }, monitoringId, userId: requesterId });
            return ownsOne ? next() : res.status(403).json({ error: 'Forbidden' });
        } catch (err) {
            console.error('Monitoring/assessment ownership check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Ensure the authenticated user owns the assessment (factory; supports 'assessmentId' or 'responseId')
const requireAssessmentOwner = (paramName = 'assessmentId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const rawId = String(req.params?.[paramName] || '').trim();
            if (!rawId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }

            let assessmentId;
            const assessmentParam = String(paramName).toLowerCase().includes('assessment');
            const responseParam = String(paramName).toLowerCase().includes('response');
            if (assessmentParam) {
                assessmentId = rawId;
            } else if (responseParam) {
                const response = await Response.findById(rawId).select('assessmentId');
                if (!response) {
                    return res.status(404).json({ error: 'Response not found' });
                }
                assessmentId = String(response.assessmentId || '').trim();
                if (!assessmentId) {
                    return res.status(404).json({ error: 'Forbidden' });
                }
            } else {
                return res.status(400).json({ error: `Unsupported param name '${paramName}' for guard` });
            }

            const assessment = await Assessment.findById(assessmentId).select('userId');
            if (!assessment) {
                return res.status(404).json({ error: 'Assessment not found' });
            }
            if (String(assessment.userId) !== String(requesterId)) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            return next();
        } catch (err) {
            console.error('Assessment ownership check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Assessment owner, or a Teacher-trainer who owns/follows the monitoring
const requireAssessmentOwnerOrTrainerOnMonitoring = (paramName = 'assessmentId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const rawId = String(req.params?.[paramName] || '').trim();
            if (!rawId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }

            let assessmentId;
            const assessmentParam = String(paramName).toLowerCase().includes('assessment');
            const responseParam = String(paramName).toLowerCase().includes('response');
            if (assessmentParam) {
                assessmentId = rawId;
            } else if (responseParam) {
                const response = await Response.findById(rawId).select('assessmentId');
                if (!response) {
                    return res.status(404).json({ error: 'Response not found' });
                }
                assessmentId = String(response.assessmentId || '').trim();
                if (!assessmentId) {
                    return res.status(404).json({ error: 'Forbidden' });
                }
            } else {
                return res.status(400).json({ error: `Unsupported param name '${paramName}' for guard` });
            }

            const assessment = await Assessment.findById(assessmentId).select('userId monitoringId');
            if (!assessment) {
                return res.status(404).json({ error: 'Assessment not found' });
            }
            if (String(assessment.userId) === String(requesterId)) {
                return next();
            }
            if (String(req.user.userStatus) !== UserType.TEACHER_TRAINER) {
                return res.status(403).json({ error: 'Forbidden' });
            }

            const monitoringId = String(assessment.monitoringId || '').trim();
            if (!monitoringId) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            const monitoring = await Monitoring.findById(monitoringId).select('userId sharingCode');
            if (!monitoring) {
                return res.status(404).json({ error: 'Monitoring not found' });
            }
            if (String(monitoring.userId) === String(requesterId)) {
                return next();
            }
            const code = monitoring.sharingCode || null;
            if (!code) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            const requester = await User.findById(requesterId).select('sharingCodeRedeemed');
            const isRedeemer = Array.isArray(requester?.sharingCodeRedeemed) &&
                               requester.sharingCodeRedeemed.includes(code);
            if (!isRedeemer) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            return next();
        } catch (err) {
            console.error('Assessment owner-or-trainer check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Ensure authenticated user owns the log (param 'logId')
const requireLogOwner = async (req, res, next) => {
    try {
        const requesterId = req.user && req.user._id;
        if (!requesterId) {
            return res.status(401).json({ error: 'Authentication required' });
        }
        const logId = String(req.params?.logId || '').trim();
        if (!logId) {
            return res.status(400).json({ error: 'Missing logId' });
        }
        const log = await Log.findById(logId).select('userId');
        if (!log) {
            return res.status(404).json({ error: 'Log not found' });
        }
        if (String(log.userId) !== String(requesterId)) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        return next();
    } catch (err) {
        console.error('Log ownership check failed:', err);
        return res.status(500).json({ error: 'Server error' });
    }
};

// Ensure authenticated user owns the API key (param 'apiKeyId' by default)
const requireApiKeyOwner = (paramName = 'apiKeyId') => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }
            const apiKeyId = String(req.params?.[paramName] || '').trim();
            if (!apiKeyId) {
                return res.status(400).json({ error: `Missing ${paramName}` });
            }
            const apiKey = await ApiKey.findById(apiKeyId).select('userId');
            if (!apiKey) {
                return res.status(404).json({ error: 'API key not found' });
            }
            if (String(apiKey.userId) !== String(requesterId)) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            return next();
        } catch (err) {
            console.error('API key ownership check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Ensure authenticated user has aiBeacon API key configured.
// We use the createdAt timestamp since the encrypted key field is usually `select: false`.
const requireAiBeaconApiKey = () => {
    return async (req, res, next) => {
        try {
            const requesterId = req.user && req.user._id;
            if (!requesterId) {
                return res.status(401).json({ error: 'Authentication required' });
            }

            // The actual key fields are `select: false`, so explicitly include them.
            const user = await User.findById(requesterId).select(
                '+aiBeaconApiKey aiBeaconApiKeyCreatedAt'
            );
            if (!user) {
                return res.status(404).json({ error: 'User not found' });
            }

            const aiBeaconKey = typeof user.getAiBeaconApiKey === 'function'
                ? String(user.getAiBeaconApiKey() || '').trim()
                : String(user.aiBeaconApiKey || '').trim();
            // Prefer checking real key; fall back to timestamp if needed.
            const hasAiBeacon = !!aiBeaconKey || !!user.aiBeaconApiKeyCreatedAt;
            if (!hasAiBeacon) {
                return res.status(403).json({
                    error: 'Missing AI Beacon API key',
                });
            }

            return next();
        } catch (err) {
            console.error('AI Beacon key check failed:', err);
            return res.status(500).json({ error: 'Server error' });
        }
    };
};

// Validate public survey context for coach-feedback enrichment (no JWT).
const requirePublicCoachFeedbackContext = async (req, res, next) => {
    try {
        const assessmentId = String(req.params?.assessmentId || '').trim();
        if (!assessmentId) {
            return res.status(400).json({ error: 'Missing assessmentId' });
        }

        const userId = String(req.body?.userId || '').trim();
        const monitoringId = String(req.body?.monitoringId || '').trim();
        const feedbackText = String(
            req.body?.feedback_text ?? req.body?.feedbackText ?? ''
        ).trim();
        const question = String(req.body?.question ?? '').trim();

        if (!userId) {
            return res.status(400).json({ error: 'userId is required' });
        }
        if (!monitoringId) {
            return res.status(400).json({ error: 'monitoringId is required' });
        }
        if (!feedbackText) {
            return res.status(400).json({ error: 'feedback_text is required' });
        }

        const assessment = await Assessment.findById(assessmentId).select(
            'monitoringId type'
        );
        if (!assessment) {
            return res.status(404).json({ error: 'Assessment not found' });
        }
        if (String(assessment.monitoringId || '') !== monitoringId) {
            return res.status(403).json({ error: 'Forbidden' });
        }
        if (LEARNING_ASSESSMENT_TYPES.includes(assessment.type)) {
            return res.status(403).json({
                error: 'Coach feedback is not available for this assessment type',
            });
        }

        const monitoring = await Monitoring.findById(monitoringId).select(
            'userId courseAiBeaconId'
        );
        if (!monitoring) {
            return res.status(404).json({ error: 'Monitoring not found' });
        }
        if (String(monitoring.userId) !== userId) {
            return res.status(403).json({ error: 'Forbidden' });
        }

        const courseId = String(monitoring.courseAiBeaconId || '').trim();
        if (!courseId) {
            return res.status(403).json({
                error: 'Monitoring is not linked to a synced course',
            });
        }

        const owner = await User.findById(userId).select(
            '+aiBeaconReadOnlyApiKey aiBeaconReadOnlyApiKeyCreatedAt'
        );
        if (!owner) {
            return res.status(404).json({ error: 'User not found' });
        }

        const readOnlyKey = typeof owner.getAiBeaconReadOnlyApiKey === 'function'
            ? String(owner.getAiBeaconReadOnlyApiKey() || '').trim()
            : '';
        if (!readOnlyKey && !owner.aiBeaconReadOnlyApiKeyCreatedAt) {
            return res.status(403).json({
                error: 'Missing AI Beacon read-only API key',
            });
        }

        req.coachFeedbackContext = {
            userId,
            monitoring,
            assessment,
            courseId,
            feedbackText,
            question,
        };

        return next();
    } catch (err) {
        console.error('Public coach feedback context check failed:', err);
        return res.status(500).json({ error: 'Server error' });
    }
};

module.exports = {
    getUser,
    requireAdmin,
    requireTeacherTrainer,
    requireMonitoringOwner,
    requireMonitoringOwnerOrRedeemer,
    requireMonitoringOrAssessmentOwner,
    requireAssessmentOwner,
    requireAssessmentOwnerOrTrainerOnMonitoring,
    requireLogOwner,
    requireApiKeyOwner,
    requireAiBeaconApiKey,
    requirePublicCoachFeedbackContext,
};


