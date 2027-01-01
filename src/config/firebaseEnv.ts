import fallbackConfig from '../../firebase-applet-config.json';

export interface ResolvedFirebaseWebConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  storageBucket: string;
  messagingSenderId: string;
  measurementId: string;
  firestoreDatabaseId: string;
  oAuthClientId: string;
  recaptchaSiteKey: string;
  source: 'env' | 'applet-config';
}

function readEnv(key: string): string {
  const value = (import.meta.env as Record<string, string | undefined>)[key];
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Resolves Firebase Web App configuration for TASKPAY.COM.
 *
 * Production / Staging cutover (TASKPAY-PRODUCTION):
 *   Set VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_API_KEY, VITE_FIREBASE_APP_ID,
 *   VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_STORAGE_BUCKET, and
 *   VITE_FIREBASE_MESSAGING_SENDER_ID in Vercel / .env. When set, those values
 *   completely override firebase-applet-config.json so the app never connects
 *   to any previous project.
 *
 *   For a newly created standard Firebase project whose database is "(default)",
 *   leave VITE_FIREBASE_DATABASE_ID empty or set it to "(default)".
 */
export function resolveFirebaseWebConfig(): ResolvedFirebaseWebConfig {
  const envProjectId = readEnv('VITE_FIREBASE_PROJECT_ID');
  const envApiKey = readEnv('VITE_FIREBASE_API_KEY');
  const envAppId = readEnv('VITE_FIREBASE_APP_ID');

  const usingEnv = Boolean(envProjectId && envApiKey && envAppId);

  if (usingEnv) {
    const envDatabaseId = readEnv('VITE_FIREBASE_DATABASE_ID');
    const resolvedDatabaseId = envDatabaseId
      ? envDatabaseId
      : envProjectId === fallbackConfig.projectId
        ? fallbackConfig.firestoreDatabaseId || '(default)'
        : '(default)';

    return {
      projectId: envProjectId,
      appId: envAppId,
      apiKey: envApiKey,
      authDomain: readEnv('VITE_FIREBASE_AUTH_DOMAIN') || `${envProjectId}.firebaseapp.com`,
      storageBucket: readEnv('VITE_FIREBASE_STORAGE_BUCKET') || `${envProjectId}.firebasestorage.app`,
      messagingSenderId: readEnv('VITE_FIREBASE_MESSAGING_SENDER_ID'),
      measurementId: readEnv('VITE_FIREBASE_MEASUREMENT_ID'),
      firestoreDatabaseId: resolvedDatabaseId,
      oAuthClientId: readEnv('VITE_GOOGLE_CLIENT_ID') || readEnv('VITE_FIREBASE_OAUTH_CLIENT_ID'),
      recaptchaSiteKey: readEnv('VITE_FIREBASE_RECAPTCHA_SITE_KEY'),
      source: 'env',
    };
  }

  return {
    projectId: fallbackConfig.projectId,
    appId: fallbackConfig.appId,
    apiKey: fallbackConfig.apiKey,
    authDomain: fallbackConfig.authDomain,
    storageBucket: fallbackConfig.storageBucket,
    messagingSenderId: fallbackConfig.messagingSenderId,
    measurementId: fallbackConfig.measurementId || '',
    firestoreDatabaseId: fallbackConfig.firestoreDatabaseId || '(default)',
    oAuthClientId: fallbackConfig.oAuthClientId || '',
    recaptchaSiteKey: fallbackConfig.recaptchaSiteKey || '',
    source: 'applet-config',
  };
}

export const ACTIVE_FIREBASE_CONFIG = resolveFirebaseWebConfig();
export const ACTIVE_FIREBASE_PROJECT_ID = ACTIVE_FIREBASE_CONFIG.projectId;
export const ACTIVE_FIRESTORE_DATABASE_ID = ACTIVE_FIREBASE_CONFIG.firestoreDatabaseId;
