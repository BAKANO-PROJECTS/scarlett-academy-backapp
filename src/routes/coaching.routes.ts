import { Router } from "express";
import * as coachingController from "../controllers/coaching.controller";

const router = Router();

router.get("/plans", coachingController.plans);
router.post("/intakes", coachingController.submit);
router.post("/intakes/:id/checkout", coachingController.checkout);

export default router;
