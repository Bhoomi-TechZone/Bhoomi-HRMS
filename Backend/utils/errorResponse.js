/**
 * Escape special regular expression characters in dynamic query strings.
 * @param {string} value
 * @returns {string}
 */
function escapeRegex(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Ensure a fallback message is formatted as a complete, polite sentence.
 * @param {string} fallbackMessage
 * @returns {string}
 */
function formatProfessionalMessage(fallbackMessage) {
  const base = String(fallbackMessage || 'Something went wrong').trim().replace(/[.!?]+$/, '');
  return `${base}. Please try again.`;
}

/**
 * Map a caught error to a specific, professional user-facing HTTP status and message
 * without exposing raw database, stack, or internal driver errors.
 *
 * @param {import('express').Response} res
 * @param {any} error
 * @param {string} fallbackMessage
 * @param {Record<string, any>} [extra]
 */
function sendErrorResponse(res, error, fallbackMessage, extra = {}) {
  const cleanFallback = formatProfessionalMessage(fallbackMessage);

  if (!error) {
    return res.status(500).json({ ...extra, message: cleanFallback });
  }

  if (error.name === 'ValidationError') {
    const details = Object.values(error.errors || {})
      .map((e) => e?.message)
      .filter((msg) => msg && !msg.includes('Path `') && !msg.includes('Cast to '))
      .join(', ');
    return res.status(400).json({
      ...extra,
      message: details || 'Please verify the entered details and try again.'
    });
  }

  if (error.name === 'CastError') {
    return res.status(400).json({
      ...extra,
      message: 'The requested record reference is invalid. Please refresh the page and try again.'
    });
  }

  if (error.name === 'VersionError') {
    return res.status(409).json({
      ...extra,
      message: 'This record was just updated elsewhere. Please refresh and try again.'
    });
  }

  if (error.code === 11000) {
    const keys = Object.keys(error.keyPattern || error.keyValue || {});
    if (keys.includes('email')) {
      return res.status(409).json({
        ...extra,
        message: 'A record with this email address already exists.'
      });
    }
    if (keys.includes('employee') && keys.includes('date')) {
      return res.status(409).json({
        ...extra,
        message: 'An attendance record for this shift already exists.'
      });
    }
    return res.status(409).json({
      ...extra,
      message: 'A duplicate record already exists.'
    });
  }

  if (
    error.name === 'MongoNetworkError' ||
    error.name === 'MongooseServerSelectionError' ||
    error.code === 'ETIMEDOUT' ||
    error.code === 'ECONNRESET'
  ) {
    return res.status(503).json({
      ...extra,
      message: 'The service is temporarily busy. Please try again in a moment.'
    });
  }

  return res.status(500).json({
    ...extra,
    message: cleanFallback,
    error: error.message
  });
}

module.exports = {
  escapeRegex,
  sendErrorResponse
};
