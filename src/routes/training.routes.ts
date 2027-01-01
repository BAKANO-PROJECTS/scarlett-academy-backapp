import { Router } from "express";
import { authMiddleware } from "../middlewares/auth.middleware";
import * as trainingController from "../controllers/training.controller";

const router = Router();

router.get("/plan", authMiddleware, trainingController.plan);
router.get("/video/:key", authMiddleware, trainingController.video);
router.post("/sessions", authMiddleware, trainingController.session);
router.get("/progress", authMiddleware, trainingController.progress);

export default router;
