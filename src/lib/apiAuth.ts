import { auth } from './firebase';

/**
 * Performs a fetch with the signed-in user's Firebase ID token attached as a
 * Bearer header. Always refreshes when forced so backend role/email_verified
 * checks receive an up-to-date token.
 */
export async function authedFetch(
  input: string,
  init: RequestInit = {},
  forceRefresh = false,
): Promise<Response> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to complete this request.');
  }
  const token = await user.getIdToken(forceRefresh);
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
