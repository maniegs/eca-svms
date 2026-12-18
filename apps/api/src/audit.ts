import type { ClientSession, Types } from "mongoose";
import { AuditLog } from "./models.js";

interface AuditEntry {
  actorId?: string | Types.ObjectId;
  action: string;
  resourceType: string;
  resourceId?: string;
  details?: Record<string, unknown>;
  session?: ClientSession;
}

export async function recordAudit(entry: AuditEntry): Promise<void> {
  const record = new AuditLog({
    actorId: entry.actorId,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    details: entry.details,
    occurredAt: new Date(),
  });
  await record.save(entry.session ? { session: entry.session } : undefined);
}
