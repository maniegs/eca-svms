import { connectDatabase, disconnectDatabase } from "../db.js";
import { User } from "../models.js";
import { config } from "../config.js";
import { hashPassword } from "../security.js";

async function bootstrapAdmin(): Promise<void> {
  if (!config.bootstrapAdminEmail || !config.bootstrapAdminPassword) {
    throw new Error(
      "Set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD in the local environment before bootstrapping.",
    );
  }
  if (Buffer.byteLength(config.bootstrapAdminPassword, "utf8") > 72) {
    throw new Error("Bootstrap password must not exceed 72 UTF-8 bytes.");
  }

  await connectDatabase();
  try {
    const existing = await User.exists({ role: "host_admin" });
    if (existing) {
      throw new Error("A Host Admin account already exists; bootstrap will not replace it.");
    }

    await User.create({
      role: "host_admin",
      email: config.bootstrapAdminEmail,
      passwordHash: await hashPassword(config.bootstrapAdminPassword),
      status: "active",
      mustChangePassword: false,
      passwordChangedAt: new Date(),
    });
    console.log(`Created the Host Admin account for ${config.bootstrapAdminEmail}.`);
    console.log("Remove the bootstrap password from the environment after this command.");
  } finally {
    await disconnectDatabase();
  }
}

bootstrapAdmin().catch((error: unknown) => {
  console.error("Host Admin bootstrap failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
