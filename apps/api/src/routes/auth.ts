import { Router } from "express";
import mongoose from "mongoose";
import { RateLimiterMongo, RateLimiterRes } from "rate-limiter-flexible";
import { z } from "zod";
import { config } from "../config.js";
import { recordAudit } from "../audit.js";
import { User, UserSession } from "../models.js";
import {
  auditEmailReference,
  clearSessionCookieOptions,
  csrfTokenFor,
  hashPassword,
  hashSessionToken,
  newSessionToken,
  normalizeEmail,
  sessionCookieOptions,
  SESSION_COOKIE,
  SESSION_MAX_AGE,
  verifyPassword,
} from "../security.js";
import { requireAuth, requireCsrf } from "../http.js";

const router = Router();

let emailAttemptLimiter: RateLimiterMongo | undefined;
let ipAttemptLimiter: RateLimiterMongo | undefined;

function loginLimiters(): { byEmail: RateLimiterMongo; byIp: RateLimiterMongo } {
  const storeClient = mongoose.connection.db;
  if (!storeClient) {
    throw new Error("MongoDB must be connected before login rate limiting is used");
  }
  emailAttemptLimiter ??= new RateLimiterMongo({
    storeClient,
    keyPrefix: "login_email",
    points: config.loginAttempts,
    duration: config.loginWindowSeconds,
    blockDuration: config.loginBlockSeconds,
  });
  ipAttemptLimiter ??= new RateLimiterMongo({
    storeClient,
    keyPrefix: "login_ip",
    points: config.loginAttempts * 5,
    duration: config.loginWindowSeconds,
    blockDuration: config.loginBlockSeconds,
  });
  return { byEmail: emailAttemptLimiter, byIp: ipAttemptLimiter };
}

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(72),
});

const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1).max(72),
    newPassword: z.string().min(12).max(72),
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: "Choose a password different from your current password",
    path: ["newPassword"],
  });

router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email address and password" });
    return;
  }

  const email = normalizeEmail(parsed.data.email);
  const ipKey = req.ip ?? "unknown";
  const limiters = loginLimiters();
  try {
    await Promise.all([limiters.byEmail.consume(email), limiters.byIp.consume(ipKey)]);
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      res.status(429).json({ error: "Too many sign-in attempts. Try again later." });
      return;
    }
    throw error;
  }

  const user = await User.findOne({ email }).select("+passwordHash");
  const passwordMatches =
    user !== null && (await verifyPassword(parsed.data.password, user.passwordHash));

  if (!user || !passwordMatches || user.status !== "active") {
    await recordAudit({
      action: "auth.login_failed",
      resourceType: "user",
      resourceId: auditEmailReference(email),
    });
    res.status(401).json({ error: "Email or password is incorrect" });
    return;
  }

  await limiters.byEmail.delete(email);
  const sessionToken = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE);
  await UserSession.create({
    userId: user._id,
    tokenHash: hashSessionToken(sessionToken),
    expiresAt,
    lastSeenAt: new Date(),
  });
  await recordAudit({
    actorId: user._id,
    action: "auth.login",
    resourceType: "user",
    resourceId: user.id,
  });
  res.cookie(SESSION_COOKIE, sessionToken, sessionCookieOptions());
  res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId?.toString(),
      mustChangePassword: user.mustChangePassword,
    },
    csrfToken: csrfTokenFor(sessionToken),
  });
});

router.get("/me", requireAuth, async (req, res) => {
  const auth = req.auth!;
  const user = await User.findById(auth.userId);
  if (!user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId?.toString(),
      mustChangePassword: user.mustChangePassword,
    },
    csrfToken: csrfTokenFor(auth.sessionToken),
  });
});

router.get("/csrf", requireAuth, (req, res) => {
  res.json({ csrfToken: csrfTokenFor(req.auth!.sessionToken) });
});

router.post("/logout", requireAuth, requireCsrf, async (req, res) => {
  const auth = req.auth!;
  await UserSession.deleteOne({ _id: auth.sessionId });
  await recordAudit({
    actorId: auth.userId,
    action: "auth.logout",
    resourceType: "user",
    resourceId: auth.userId,
  });
  res.clearCookie(SESSION_COOKIE, clearSessionCookieOptions());
  res.status(204).end();
});

router.post("/password/change", requireAuth, requireCsrf, async (req, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "New password must be at least 12 characters" });
    return;
  }

  const auth = req.auth!;
  const user = await User.findById(auth.userId).select("+passwordHash");
  if (!user || !(await verifyPassword(parsed.data.currentPassword, user.passwordHash))) {
    res.status(400).json({ error: "Current password is incorrect" });
    return;
  }

  const passwordHash = await hashPassword(parsed.data.newPassword);
  const sessionToken = newSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      user.passwordHash = passwordHash;
      user.mustChangePassword = false;
      user.passwordChangedAt = new Date();
      await user.save({ session });
      await UserSession.deleteMany({ userId: user._id }, { session });
      await UserSession.create(
        [
          {
            userId: user._id,
            tokenHash: hashSessionToken(sessionToken),
            expiresAt,
            lastSeenAt: new Date(),
          },
        ],
        { session },
      );
      await recordAudit({
        actorId: user._id,
        action: "auth.password_changed",
        resourceType: "user",
        resourceId: user.id,
        session,
      });
    });
  } finally {
    await session.endSession();
  }

  res.cookie(SESSION_COOKIE, sessionToken, sessionCookieOptions());
  res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      schoolId: user.schoolId?.toString(),
      mustChangePassword: false,
    },
    csrfToken: csrfTokenFor(sessionToken),
  });
});

export default router;
