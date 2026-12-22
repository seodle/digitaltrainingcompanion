const cron = require("node-cron");
const { processDueScheduledEmails } = require("../services/monitoringService");

const startScheduledQuestionnaireJob = () => {
    cron.schedule("* * * * *", async () => {
        try {
            await processDueScheduledEmails();
        } catch (error) {
            console.error("Scheduled questionnaire job failed:", error);
        }
    });
    console.log("Scheduled questionnaire email job started (every minute).");
};

module.exports = {
    startScheduledQuestionnaireJob,
};
