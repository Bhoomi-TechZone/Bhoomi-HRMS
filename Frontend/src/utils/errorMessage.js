const TECHNICAL_MESSAGE_PATTERNS = [
  /^server error$/i,
  /^internal server error/i,
  /^request failed with status code/i,
  /^network error$/i,
  /^timeout of \d+ms exceeded$/i,
  /cast to objectid failed/i,
  /e11000 duplicate key/i,
  /versionerror/i,
  /cannot read propert/i,
  /syntaxerror/i,
  /mongonetworkerror/i,
  /mongooseserverselectionerror/i
];

/**
 * Return a clean, professional user-facing message from an Axios/API error,
 * filtering out raw technical or generic "Server error" strings.
 *
 * @param {any} err
 * @param {string} fallback
 * @returns {string}
 */
export function getProfessionalErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (!err?.response) {
    const msg = String(err?.message || '').toLowerCase();
    if (err?.code === 'ECONNABORTED' || msg.includes('timeout')) {
      return 'The request took too long to respond. Please check your connection and try again.';
    }
    return 'Unable to connect to the server. Please check your internet connection and try again.';
  }

  const status = err.response.status;
  const rawMessage = String(err.response?.data?.message || err.response?.data?.errorMessage || '').trim();

  if (status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 413) {
    return 'The uploaded file is too large. Please capture or choose a smaller file.';
  }
  if (status === 502 || status === 503 || status === 504) {
    return rawMessage && !TECHNICAL_MESSAGE_PATTERNS.some((re) => re.test(rawMessage))
      ? rawMessage
      : 'The service is temporarily unavailable. Please try again in a moment.';
  }

  if (!rawMessage || TECHNICAL_MESSAGE_PATTERNS.some((re) => re.test(rawMessage))) {
    return fallback;
  }

  return rawMessage;
}
