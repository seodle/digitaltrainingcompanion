/**
 * Creates an Error carrying an HTTP status, so a route can answer with `error.status`.
 * @param {number} status
 * @param {string} message
 * @returns {Error}
 */
const httpError = (status, message) => {
    const error = new Error(message);
    error.status = status;
    return error;
};

/**
 * Returns a new object with only the listed fields that are present in `data` (like Rails' `permit`).
 * Used for update requests, so a client that sends back a whole document can't overwrite server-managed fields.
 * @param {Object} data - e.g. the request body
 * @param {string[]} allowedFields
 * @returns {Object}
 */
const pickFields = (data, allowedFields) => Object.fromEntries(
    allowedFields
        .filter((field) => data && field in data)
        .map((field) => [field, data[field]])
);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { httpError, pickFields, sleep };
