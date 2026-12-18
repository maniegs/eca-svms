import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  createHash,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";
import bcrypt from "bcryptjs";
import type { CookieOptions, Request } from "express";
import { config } from "./config.js";

export const SESSION_COOKIE =
  config.secureCookies ? "__Host-eca_session" : "eca_session";
export const SESSION_MAX_AGE = config.sessionHours * 60 * 60 * 1000;

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

const registrationKeyAlphabet = "ABCDEFGHJKMNOPQRSTUVWXYZ123456789";

export function newRegistrationKey(): string {
  const key = Array.from({ length: 8 }, () =>
    registrationKeyAlphabet.charAt(randomInt(registrationKeyAlphabet.length)),
  ).join("");
  return `${key.slice(0, 4)}-${key.slice(4)}`;
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const registrationKeyEncryptionKey = createHmac("sha256", config.authSecret)
  .update("eca-svms:registration-key-encryption:v1")
  .digest();

export function encryptRegistrationKey(key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", registrationKeyEncryptionKey, iv);
  const ciphertext = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return [
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    ciphertext.toString("base64url"),
  ].join(".");
}

export function decryptRegistrationKey(encryptedKey: string): string {
  const [encodedIv, encodedTag, encodedCiphertext, ...extra] = encryptedKey.split(".");
  if (!encodedIv || !encodedTag || !encodedCiphertext || extra.length > 0) {
    throw new Error("Stored registration key is invalid");
  }
  const iv = Buffer.from(encodedIv, "base64url");
  const authTag = Buffer.from(encodedTag, "base64url");
  if (iv.length !== 12 || authTag.length !== 16) {
    throw new Error("Stored registration key is invalid");
  }
  const decipher = createDecipheriv("aes-256-gcm", registrationKeyEncryptionKey, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(Buffer.from(encodedCiphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function csrfTokenFor(sessionToken: string): string {
  return createHmac("sha256", config.authSecret)
    .update(`csrf:${sessionToken}`)
    .digest("base64url");
}

export function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function sessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}

export function clearSessionCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: "lax",
    path: "/",
  };
}

export function requestOriginIsAllowed(req: Request): boolean {
  const origin = req.get("origin");
  if (!origin) {
    return config.nodeEnv !== "production";
  }
  return origin === config.webOrigin;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function auditEmailReference(email: string): string {
  return createHmac("sha256", config.authSecret)
    .update(normalizeEmail(email))
    .digest("hex");
}

export function safeErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Unexpected server error";
}
