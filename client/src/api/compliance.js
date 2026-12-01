import { apiRequest } from './client.js';

export const complianceApi = {
  unsubscribeWithToken: (token) =>
    apiRequest(`/compliance/unsubscribe?token=${encodeURIComponent(token)}`),

  getMarketingPreferences: () => apiRequest('/compliance/marketing-preferences'),

  updateMarketingPreferences: (marketingOptIn) =>
    apiRequest('/compliance/marketing-preferences', {
      method: 'PUT',
      body: { marketingOptIn: Boolean(marketingOptIn) },
    }),

  recordPrivacyConsent: (payload) =>
    apiRequest('/compliance/privacy-consent', {
      method: 'POST',
      body: payload,
    }),

  reviewParentalConsent: (token) =>
    apiRequest(`/compliance/parental-consent/review?token=${encodeURIComponent(token)}`),

  withdrawParentalConsent: (token) =>
    apiRequest('/compliance/parental-consent/withdraw', {
      method: 'POST',
      body: { token },
    }),

  getAdminParentalConsents: () => apiRequest('/compliance/admin/parental-consents'),
};
