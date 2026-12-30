import jwt from 'jsonwebtoken';

export const cookieBaseOptions = {
  httpOnly: true,
  path: '/',
  sameSite: process.env.NODE_ENV === 'production' ? 'none' as const : 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
};

// Only for tokens just signed by this server. Authorization verifies the JWT separately.
export function sessionCookie(token: string) {
  const exp = jwt.decode(token, { json: true })?.exp;
  if (!exp) throw new Error('Session token has no expiry');
  return { ...cookieBaseOptions, expires: new Date(exp * 1000) };
}
