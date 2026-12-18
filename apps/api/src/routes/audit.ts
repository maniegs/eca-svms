import { Router } from "express";
import { z } from "zod";
import { AuditLog } from "../models.js";
import { requireRole } from "../http.js";

const router = Router();
router.use(requireRole("host_admin"));

router.get("/", async (req, res) => {
  const page = z.coerce.number().int().min(1).safeParse(req.query.page ?? "1");
  const limit = z.coerce.number().int().min(1).max(100).safeParse(req.query.limit ?? "25");
  const action = z.string().trim().max(100).safeParse(req.query.action ?? "");
  if (!page.success || !limit.success || !action.success) {
    res.status(400).json({ error: "Invalid audit-log filters" });
    return;
  }

  const filter = action.data ? { action: action.data } : {};
  const [events, total] = await Promise.all([
    AuditLog.find(filter)
      .sort({ occurredAt: -1, _id: -1 })
      .skip((page.data - 1) * limit.data)
      .limit(limit.data)
      .select({ actorId: 1, action: 1, resourceType: 1, resourceId: 1, details: 1, occurredAt: 1 }),
    AuditLog.countDocuments(filter),
  ]);
  res.json({
    events: events.map((event) => ({
      id: event.id,
      actorId: event.actorId?.toString(),
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      details: event.details,
      occurredAt: event.occurredAt,
    })),
    pagination: { page: page.data, limit: limit.data, total },
  });
});

export default router;
