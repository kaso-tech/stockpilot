// Synthetic defaults keep unit tests deterministic when no test environment is supplied.
// CI and integration environments may override these values explicitly.
process.env.JWT_SECRET ??= "kasocaisse-test-jwt-secret-only";
process.env.VITE_APP_ID ??= "kasocaisse-test-app";
process.env.OWNER_OPEN_ID ??= "kasocaisse-test-owner";
process.env.ADMIN_FALLBACK_EMAIL ??= "admin@example.test";
process.env.ADMIN_FALLBACK_PASSWORD ??= "kasocaisse-test-password-only";
process.env.ALLOW_LEGACY_ADMIN_FALLBACK ??= "true";
