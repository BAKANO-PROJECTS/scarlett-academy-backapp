import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import { adminMiddleware } from "../middlewares/admin.middleware";
import * as academy from "../controllers/academy.controller";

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

export default router;
