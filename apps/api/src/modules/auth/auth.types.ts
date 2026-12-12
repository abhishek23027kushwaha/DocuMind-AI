export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string | null;
  createdAt: Date;
}

export interface JwtPayload {
  sub: string;
  email: string;
}

export const ACCESS_TOKEN_COOKIE = 'access_token';

export const SAFE_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  createdAt: true,
} as const;
