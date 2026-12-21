import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import { adminMiddleware } from "../middlewares/admin.middleware";
import * as academy from "../controllers/academy.controller";

import * as billing from "../controllers/academyWallet.controller";

const router = Router();

router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

router.use("/admin", adminMiddleware, academy.authorize(true));
router.get("/admin/courses", academy.list(true));
router.get("/admin/courses/:id", academy.read(true));
router.post("/admin/courses", academy.create);
router.put("/admin/courses/:id", academy.update);

router.use("/courses", authMiddleware, academy.authorize(false));
router.get("/courses", academy.list(false));
router.get("/courses/:id", academy.read(false));
router.put("/courses/:id/lessons/:lessonId/complete", academy.complete);

router.use("/wallet", authMiddleware, billing.authorize);
router.get("/wallet", billing.read);
router.post("/wallet/apple", billing.apple);
router.post("/wallet/courses/:id", billing.buy);
router.post("/wallet/payphone", billing.create);
router.post("/wallet/payphone/:id/check", billing.check);

export default router;
