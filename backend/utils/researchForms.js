const { ResearchRole } = require("../models/assessmentModel");

/**
 * Hardcoded content of the "Research" assessments created for every research monitoring
 * (a monitoring created with a course). The forms are never edited by users.
 *
 * TO DO before release:
 * - consent: the wording must be validated by the research team in every language.
 * - pre / post: placeholders until the questions are defined with the research team.
 */

const SUPPORTED_LANGUAGES = ["en", "fr", "de", "it", "es"];
const FALLBACK_LANGUAGE = "en";

/** First two letters of the user language if supported, English otherwise. */
const pickLanguage = (language) => {
    const code = String(language || "").slice(0, 2).toLowerCase();
    return SUPPORTED_LANGUAGES.includes(code) ? code : FALLBACK_LANGUAGE;
};

// For the consent form, the FIRST choice must be "yes": the tracking code relies on it
// (see isConsentGiven in responseService).
const CONSENT_FORM = {
    name: {
        en: "Research consent",
        fr: "Consentement à la recherche",
        de: "Einwilligung zur Forschung",
        it: "Consenso alla ricerca",
        es: "Consentimiento para la investigación",
    },
    question: {
        en: "I consent to my anonymized answers to the questionnaires of this course being used for research purposes.",
        fr: "J'accepte que mes réponses anonymisées aux questionnaires de ce cours soient utilisées à des fins de recherche.",
        de: "Ich bin damit einverstanden, dass meine anonymisierten Antworten auf die Fragebögen dieses Kurses für Forschungszwecke verwendet werden.",
        it: "Acconsento all'utilizzo delle mie risposte anonimizzate ai questionari di questo corso a fini di ricerca.",
        es: "Acepto que mis respuestas anonimizadas a los cuestionarios de este curso se utilicen con fines de investigación.",
    },
    choices: {
        en: ["Yes", "No"],
        fr: ["Oui", "Non"],
        de: ["Ja", "Nein"],
        it: ["Sì", "No"],
        es: ["Sí", "No"],
    },
};

const PLACEHOLDER_QUESTION = "[Placeholder] Question to be defined with the research team.";

const PRE_FORM = {
    name: {
        en: "Pre-test survey",
        fr: "Enquête pré-test",
        de: "Umfrage vor dem Test",
        it: "Sondaggio pre-test",
        es: "Encuesta previa a la prueba",
    },
};
const POST_FORM = {
    name: {
        en: "Post-test survey",
        fr: "Enquête post-test",
        de: "Umfrage nach dem Test",
        it: "Sondaggio post-test",
        es: "Encuesta posterior a la prueba",
    },
};

/**
 * The research forms in the order they are created (and displayed).
 * @param {string} language - user language, any value (see pickLanguage)
 * @returns {Array<{researchRole: string, name: string, questions: Array}>}
 */
const getResearchForms = (language) => {
    const lang = pickLanguage(language);
    return [
        {
            researchRole: ResearchRole.CONSENT,
            name: CONSENT_FORM.name[lang],
            questions: [{
                shortName: "Consent",
                question: CONSENT_FORM.question[lang],
                questionType: "radio-unordered",
                isMandatory: true,
                choices: CONSENT_FORM.choices[lang],
            }],
        },
        {
            researchRole: ResearchRole.PRE,
            name: PRE_FORM.name[lang],
            questions: [{ shortName: "Placeholder", question: PLACEHOLDER_QUESTION, questionType: "text", isMandatory: false, choices: [] }],
        },
        {
            researchRole: ResearchRole.POST,
            name: POST_FORM.name[lang],
            questions: [{ shortName: "Placeholder", question: PLACEHOLDER_QUESTION, questionType: "text", isMandatory: false, choices: [] }],
        },
    ];
};

module.exports = { getResearchForms, pickLanguage };
