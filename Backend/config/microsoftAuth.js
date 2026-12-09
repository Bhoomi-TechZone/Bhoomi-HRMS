const axios = require('axios');

let cachedToken = null;
let tokenExpiresAt = 0;
let inFlightTokenPromise = null;

/**
 * Read Microsoft 365 Graph API credentials from environment variables.
 */
function getMicrosoftConfig() {
  return {
    tenantId: (process.env.MS_TENANT_ID || '').trim(),
    clientId: (process.env.MS_CLIENT_ID || '').trim(),
    clientSecret: (process.env.MS_CLIENT_SECRET || '').trim(),
    senderEmail: (process.env.MS_SENDER_EMAIL || '').trim(),
    graphBaseUrl: 'https://graph.microsoft.com/v1.0',
  };
}

/**
 * Check whether all required Microsoft 365 Graph API variables are present.
 */
function isMicrosoftMailConfigured() {
  const { tenantId, clientId, clientSecret, senderEmail } = getMicrosoftConfig();
  return Boolean(tenantId && clientId && clientSecret && senderEmail);
}

function clearTokenCache() {
  cachedToken = null;
  tokenExpiresAt = 0;
  inFlightTokenPromise = null;
}

/**
 * Acquire (and cache) an application access token via OAuth2 client credentials.
 * @param {boolean} forceRefresh
 * @returns {Promise<string>}
 */
async function getGraphAccessToken(forceRefresh = false) {
  const { tenantId, clientId, clientSecret, senderEmail } = getMicrosoftConfig();

  if (!tenantId || !clientId || !clientSecret || !senderEmail) {
    throw new Error(
      'Microsoft 365 Graph API credentials are missing in .env (MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET, MS_SENDER_EMAIL)'
    );
  }

  // Return cached token while more than 60s remain before expiry
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt - 60 * 1000) {
    return cachedToken;
  }

  if (inFlightTokenPromise && !forceRefresh) {
    return inFlightTokenPromise;
  }

  const tokenEndpoint = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  inFlightTokenPromise = axios
    .post(tokenEndpoint, params.toString(), {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 15000,
    })
    .then((response) => {
      const { access_token: accessToken, expires_in: expiresIn } = response.data || {};
      if (!accessToken) {
        throw new Error('Microsoft identity endpoint did not return an access token');
      }
      cachedToken = accessToken;
      const ttlSeconds = Number(expiresIn) || 3599;
      tokenExpiresAt = Date.now() + ttlSeconds * 1000;
      return cachedToken;
    })
    .catch((err) => {
      clearTokenCache();
      const desc =
        err.response?.data?.error_description ||
        err.response?.data?.error ||
        err.message;
      throw new Error(`Microsoft 365 authentication failed: ${desc}`);
    })
    .finally(() => {
      inFlightTokenPromise = null;
    });

  return inFlightTokenPromise;
}

module.exports = {
  getMicrosoftConfig,
  isMicrosoftMailConfigured,
  getGraphAccessToken,
  clearTokenCache,
};
