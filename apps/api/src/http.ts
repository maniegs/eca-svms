import type { NextFunction, Request, Response } from "express";
import { User, UserSession } from "./models.js";
import {
  clearSessionCookieOptions,
  csrfTokenFor,
  hashSessionToken,
  safeEqual,
  SESSION_COOKIE,
} from "./security.js";

declare module "express-serve-static-core" {
  interface Request {
    auth?: {
      userId: string;
      role: "host_admin" | "beneficiary_school";
      schoolId?: string;
      sessionId: string;
      sessionToken: string;
      mustChangePassword: boolean;
    }
  }
}

export async function loadSession(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) {
    next();
    return;
  }

  const session = await UserSession.findOne({
    tokenHash: hashSessionToken(token),
    expiresAt: { $gt: new Date() },
  });
  if (!session) {
    res.clearCookie(SESSION_COOKIE, clearSessionCookieOptions());
    next();
    return;
  }

  const user = await User.findById(session.userId);
  if (!user || user.status !== "active") {
    await UserSession.deleteOne({ _id: session._id });
    res.clearCookie(SESSION_COOKIE, clearSessionCookieOptions());
    next();
    return;
  }

  req.auth = {
    userId: user.id,
    role: user.role,
    schoolId: user.schoolId?.toString(),
    sessionId: session.id,
    sessionToken: token,
    mustChangePassword: user.mustChangePassword,
  };
  if (Date.now() - session.lastSeenAt.getTime() >= 5 * 60 * 1000) {
    await UserSession.updateOne({ _id: session._id }, { $set: { lastSeenAt: new Date() } });
  }
  next();
}

export function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (!req.auth) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  next();
}

export function requireRole(role: "host_admin" | "beneficiary_school") {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (req.auth.role !== role) {
      res.status(403).json({ error: "You do not have permission to access this resource" });
      return;
    }
    if (req.auth.mustChangePassword) {
      res.status(403).json({
        error: "Change your temporary password before continuing",
        code: "PASSWORD_CHANGE_REQUIRED",
      });
      return;
    }
    next();
  };
}

export function requireCsrf(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const token = req.get("x-csrf-token");
  if (!req.auth || !token || !safeEqual(token, csrfTokenFor(req.auth.sessionToken))) {
    res.status(403).json({ error: "CSRF token is missing or invalid" });
    return;
  }
  next();
}
