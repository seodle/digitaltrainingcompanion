const path = require("path");
const nodemailer = require("nodemailer");
require("dotenv").config();

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Splits free text into candidate emails. Accepts any mix of commas, semicolons, spaces, tabs and
 * line breaks, so a column or a row copy-pasted from Excel works as well as a comma separated list.
 * Candidates are trimmed (including surrounding quotes or angle brackets) and lowercased; empty ones are dropped.
 * @param {string} text
 * @returns {string[]} candidates, in order, duplicates included
 */
const splitEmails = (text) =>
    String(text || "")
        .split(/[\s,;]+/)
        .map((candidate) => candidate.replace(/^[<"']+|[>"']+$/g, "").trim().toLowerCase())
        .filter(Boolean);

const SUPPORTED_LANGS = ["en", "fr", "de", "it", "es"];
const TYPE_LABEL_TERMS = {
    "type_Trainee characteristics": "label_assessment_type_trainee_characteristics",
    "type_Training characteristics": "label_assessment_type_training_characteristics",
    "type_Immediate reactions": "label_assessment_type_immediate_reactions",
    "type_Sustainability conditions": "label_assessment_type_sustainability_conditions",
    "type_Student characteristics": "label_assessment_type_student_characteristics",
    "type_Organizational conditions": "label_assessment_type_organizational_conditions",
    "type_Learning": "label_assessment_type_learning",
    "type_Behavioral changes": "label_assessment_type_behavioral_changes",
    "type_Student learning outcomes": "label_assessment_type_student_learning_outcomes",
    "type_Research": "label_assessment_type_research",
};

// Email texts live in the backend (backend/locales/emails.json: { term: { en, fr, de, it, es } }),
// independent from the frontend translations.
const emailTexts = require(path.join(__dirname, "../locales/emails.json"));
const loadCatalog = (lang) => new Map(Object.entries(emailTexts).map(([term, texts]) => [term, texts[lang]]));

const catalogs = Object.fromEntries(SUPPORTED_LANGS.map((lang) => [lang, loadCatalog(lang)]));

const langCode = (value) => {
    const code = String(value || "").toLowerCase().slice(0, 2);
    return SUPPORTED_LANGS.includes(code) ? code : "en";
};

const translate = (lang, key, vars = {}) => {
    const code = langCode(lang);
    const term = TYPE_LABEL_TERMS[key] || key;
    let text = catalogs[code].get(term) || catalogs.en.get(term) || key;
    Object.entries(vars).forEach(([name, value]) => {
        // A function replacer inserts the value as is (a string would interpret `$&`, `$1`...).
        text = text.replace(new RegExp(`{{${name}}}`, "g"), () => String(value ?? ""));
    });
    return text;
};

const EMAIL_USER = process.env.EMAIL_USER;
const EMAIL_PASS = process.env.EMAIL_PASS;
const FRONTEND_URL = process.env.NODE_ENV === "production"
    ? process.env.FRONTEND_URL_PRODUCTION
    : process.env.FRONTEND_URL_DEVELOPMENT;
const LOGO_URL = "https://digitaltrainingcompanion.ch/static/media/logo.f1c87519c7fdc5afd373433868125e44.svg";

const createTransporter = () => nodemailer.createTransport({
    host: "mail.infomaniak.com",
    port: 465,
    secure: true,
    requireTLS: true,
    auth: { user: EMAIL_USER, pass: EMAIL_PASS },
});

const sendMail = async ({ to, subject, html, text }) => {
    const transporter = createTransporter();
    await transporter.sendMail({
        from: `"The Digital Training Companion" <${EMAIL_USER}>`,
        to,
        subject,
        html,
        text,
    });
};

const escapeHtml = (value) => String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const wrapEmail = (innerHtml, lang = "en") => `
<!DOCTYPE html>
<html lang="${langCode(lang)}">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>The Digital Training Companion</title>
</head>
<body style="margin:0;padding:0;background-color:#eef1f6;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#eef1f6;padding:40px 16px;">
        <tr>
            <td align="center">
                <table role="presentation" width="720" cellpadding="0" cellspacing="0" style="max-width:720px;width:100%;background-color:#ffffff;border-radius:20px;overflow:hidden;">
                    <tr>
                        <td style="font-size:0;line-height:0;">
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                                <tr>
                                    <td width="50%" height="10" bgcolor="#4cceac" style="height:10px;background-color:#4cceac;font-size:0;line-height:0;">&nbsp;</td>
                                    <td width="50%" height="10" bgcolor="#6870fa" style="height:10px;background-color:#6870fa;font-size:0;line-height:0;">&nbsp;</td>
                                </tr>
                            </table>
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:40px 48px 16px;text-align:center;">
                            <img src="${LOGO_URL}" alt="The Digital Training Companion" width="280" style="display:block;margin:0 auto;max-width:280px;height:auto;border:0;">
                        </td>
                    </tr>
                    <tr>
                        <td style="padding:8px 48px 48px;font-family:Arial,Helvetica,sans-serif;color:#141b2d;">
                            ${innerHtml}
                        </td>
                    </tr>
                </table>
            </td>
        </tr>
    </table>
</body>
</html>
`;

const ctaButton = (href, label) => `
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px auto 0;">
        <tr>
            <td align="center" bgcolor="#4cceac" style="border-radius:12px;background-color:#4cceac;">
                <a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:18px 36px;font-family:Arial,Helvetica,sans-serif;font-size:18px;font-weight:bold;color:#141b2d;text-decoration:none;">
                    ${escapeHtml(label)}
                </a>
            </td>
        </tr>
    </table>
`;

const questionnaireCard = (assessment, index, total, lang) => {
    const purpose = translate(lang, `purpose_${assessment.type}`) || translate(lang, "default_purpose");
    const typeLabel = escapeHtml(translate(lang, `type_${assessment.type}`) || assessment.type || translate(lang, "questionnaire"));
    const pageLabel = total > 1
        ? `<div style="font-size:13px;font-weight:bold;letter-spacing:0.4px;text-transform:uppercase;color:#6870fa;margin-bottom:6px;">${escapeHtml(translate(lang, "page", { n: index + 1 }))}</div>`
        : "";
    return `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background-color:#f7f8fc;border-radius:12px;border-left:6px solid #4cceac;">
            <tr>
                <td style="padding:20px 24px;">
                    ${pageLabel}
                    <div style="font-size:18px;font-weight:bold;color:#141b2d;line-height:26px;">${escapeHtml(assessment.name)}</div>
                    <div style="display:inline-block;margin:10px 0 8px;padding:4px 12px;background-color:#e1e2fe;color:#3e4396;font-size:13px;font-weight:bold;letter-spacing:0.3px;border-radius:999px;">${typeLabel}</div>
                    <div style="font-size:16px;line-height:24px;color:#525252;">${escapeHtml(purpose)}</div>
                </td>
            </tr>
        </table>
    `;
};

const buildParticipantHtml = (monitoring, assessments, surveyUrl, lang) => {
    const cards = assessments
        .map((assessment, index) => questionnaireCard(assessment, index, assessments.length, lang))
        .join("");
    const inner = `
        <p style="margin:0 0 10px;font-size:15px;letter-spacing:0.5px;text-transform:uppercase;color:#6870fa;font-weight:bold;">${escapeHtml(translate(lang, "invitation"))}</p>
        <h1 style="margin:0 0 20px;font-size:28px;line-height:38px;font-weight:bold;color:#141b2d;">${escapeHtml(translate(lang, "invite_title"))}</h1>
        <p style="margin:0 0 28px;font-size:18px;line-height:28px;color:#525252;">
            ${escapeHtml(translate(lang, "invite_body"))}
            <strong style="color:#141b2d;">${escapeHtml(monitoring.name)}</strong>.
        </p>
        ${cards}
        <div style="text-align:center;padding:20px 0 8px;">
            ${ctaButton(surveyUrl, translate(lang, "open_questionnaire"))}
        </div>
        <p style="margin:28px 0 0;font-size:14px;line-height:22px;color:#858585;text-align:center;">
            ${escapeHtml(translate(lang, "copy_link"))}<br>
            <a href="${escapeHtml(surveyUrl)}" style="color:#535ac8;word-break:break-all;">${escapeHtml(surveyUrl)}</a>
        </p>
    `;
    return wrapEmail(inner, lang);
};

const buildOwnerHtml = (monitoring, assessments, recipientCount, lang) => {
    const names = assessments.map((assessment) => `
        <tr>
            <td style="padding:12px 0;border-bottom:1px solid #eef1f6;font-size:17px;line-height:26px;color:#141b2d;">
                ${escapeHtml(assessment.name)}
                <span style="color:#858585;"> · ${escapeHtml(translate(lang, `type_${assessment.type}`) || assessment.type || translate(lang, "questionnaire"))}</span>
            </td>
        </tr>
    `).join("");
    const inner = `
        <p style="margin:0 0 10px;font-size:15px;letter-spacing:0.5px;text-transform:uppercase;color:#3da58a;font-weight:bold;">${escapeHtml(translate(lang, "sent"))}</p>
        <h1 style="margin:0 0 20px;font-size:28px;line-height:38px;font-weight:bold;color:#141b2d;">${escapeHtml(translate(lang, "sent_title"))}</h1>
        <p style="margin:0 0 28px;font-size:18px;line-height:28px;color:#525252;">
            ${escapeHtml(translate(lang, "sent_body"))}
            <strong style="color:#141b2d;">${escapeHtml(monitoring.name)}</strong>
            ${escapeHtml(translate(lang, "sent_body_end"))}
        </p>
        <p style="margin:0 0 10px;font-size:14px;font-weight:bold;letter-spacing:0.3px;text-transform:uppercase;color:#858585;">${escapeHtml(translate(lang, "pages"))}</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
            ${names}
        </table>
        <p style="margin:0;font-size:14px;font-weight:bold;letter-spacing:0.3px;text-transform:uppercase;color:#858585;">
            ${escapeHtml(translate(lang, "recipients", { n: recipientCount }))}
        </p>
    `;
    return wrapEmail(inner, lang);
};

const buildLogbookNoticeHtml = ({ titleKey, bodyKey, ctaKey, actorName, monitoringName, description, url, lang }) => {
    const inner = `
            <p style="margin:0 0 10px;font-size:15px;letter-spacing:0.5px;text-transform:uppercase;color:#6870fa;font-weight:bold;">${escapeHtml(translate(lang, "logbook"))}</p>
            <h1 style="margin:0 0 20px;font-size:28px;line-height:38px;font-weight:bold;color:#141b2d;">${escapeHtml(translate(lang, titleKey))}</h1>
            <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#525252;">
                <strong style="color:#141b2d;">${escapeHtml(actorName)}</strong>
                ${escapeHtml(translate(lang, bodyKey))}
                <strong style="color:#141b2d;">${escapeHtml(monitoringName)}</strong>.
            </p>
            <p style="margin:0 0 24px;font-size:16px;line-height:24px;color:#525252;">${escapeHtml(description || "")}</p>
            <div style="text-align:center;">${ctaButton(url, translate(lang, ctaKey))}</div>
        `;
    return wrapEmail(inner, lang);
};

const buildHelpRequestHtml = (monitoring, teacherName, description, logUrl, lang) =>
    buildLogbookNoticeHtml({
        titleKey: "help_title",
        bodyKey: "help_body",
        ctaKey: "open_logbook",
        actorName: teacherName,
        monitoringName: monitoring.name,
        description,
        url: logUrl,
        lang,
    });

const buildTrainerContactHtml = (monitoring, trainerName, description, logUrl, lang) =>
    buildLogbookNoticeHtml({
        titleKey: "contact_title",
        bodyKey: "contact_body",
        ctaKey: "open_logbook",
        actorName: trainerName,
        monitoringName: monitoring.name,
        description,
        url: logUrl,
        lang,
    });

const buildChatReminderHtml = (monitoring, senderName, preview, logUrl, lang) => {
    const inner = `
            <p style="margin:0 0 10px;font-size:15px;letter-spacing:0.5px;text-transform:uppercase;color:#6870fa;font-weight:bold;">${escapeHtml(translate(lang, "logbook"))}</p>
            <h1 style="margin:0 0 20px;font-size:28px;line-height:38px;font-weight:bold;color:#141b2d;">${escapeHtml(translate(lang, "reminder_title"))}</h1>
            <p style="margin:0 0 16px;font-size:18px;line-height:28px;color:#525252;">
                <strong style="color:#141b2d;">${escapeHtml(senderName)}</strong>
                ${escapeHtml(translate(lang, "reminder_body_start"))}
                <strong style="color:#141b2d;">${escapeHtml(monitoring.name)}</strong>.
            </p>
            ${preview ? `<p style="margin:0 0 24px;font-size:16px;line-height:24px;color:#525252;">${escapeHtml(preview)}</p>` : ""}
            <div style="text-align:center;">${ctaButton(logUrl, translate(lang, "open_discussion"))}</div>
        `;
    return wrapEmail(inner, lang);
};

const buildVerifyEmailHtml = (verifyUrl, lang) => `${translate(lang, "verify_html", { url: verifyUrl })}
                        <p><img src="${LOGO_URL}" alt="The Digital Training Companion" width="200px" height="auto"></p>`;

const buildResetPasswordHtml = (resetUrl, lang) => translate(lang, "reset_html", { url: resetUrl });

module.exports = {
    EMAIL_REGEX,
    splitEmails,
    sendMail,
    wrapEmail,
    ctaButton,
    escapeHtml,
    translate,
    FRONTEND_URL,
    LOGO_URL,
    EMAIL_USER,
    buildParticipantHtml,
    buildOwnerHtml,
    buildHelpRequestHtml,
    buildTrainerContactHtml,
    buildChatReminderHtml,
    buildVerifyEmailHtml,
    buildResetPasswordHtml,
};
