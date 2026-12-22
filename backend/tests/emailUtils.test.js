import { describe, test, expect } from 'vitest';
const { translate } = require('../utils/emailUtils');
const emailTexts = require('../locales/emails.json');

const LANGUAGES = ['en', 'fr', 'de', 'it', 'es'];

describe('translate', () => {
    test('fills the variables', () => {
        expect(translate('en', 'invite_text', { name: 'Course', url: 'http://u' }))
            .toBe('You are invited to complete a questionnaire for Course: http://u');
    });

    test('inserts the values as they are, even when they contain replacement patterns', () => {
        const text = translate('en', 'invite_text', { name: 'A $& B $1 $$', url: 'U' });

        expect(text).toBe('You are invited to complete a questionnaire for A $& B $1 $$: U');
    });

    test('uses the language of the locale, and English when it is missing or not supported', () => {
        expect(translate('fr-CH', 'questionnaire')).toBe(emailTexts.questionnaire.fr);
        expect(translate('xx', 'questionnaire')).toBe(emailTexts.questionnaire.en);
        expect(translate(undefined, 'questionnaire')).toBe(emailTexts.questionnaire.en);
    });

    test('translates the name of an assessment type', () => {
        expect(translate('de', 'type_Learning')).toBe(emailTexts.label_assessment_type_learning.de);
    });

    test('returns the key itself when the term does not exist', () => {
        expect(translate('en', 'no_such_term')).toBe('no_such_term');
    });
});

describe('email texts', () => {
    test('every term is translated in the five languages', () => {
        const missing = Object.entries(emailTexts).flatMap(([term, texts]) =>
            LANGUAGES.filter((language) => !texts[language]).map((language) => `${term}.${language}`)
        );

        expect(missing).toEqual([]);
        Object.values(emailTexts).forEach((texts) => {
            expect(Object.keys(texts).sort()).toEqual([...LANGUAGES].sort());
        });
    });

    test('the same variables are used in every language of a term', () => {
        const variables = (text) => [...text.matchAll(/{{(\w+)}}/g)].map((match) => match[1]).sort();

        Object.entries(emailTexts).forEach(([term, texts]) => {
            LANGUAGES.forEach((language) => {
                expect({ term, language, variables: variables(texts[language]) })
                    .toEqual({ term, language, variables: variables(texts.en) });
            });
        });
    });
});
