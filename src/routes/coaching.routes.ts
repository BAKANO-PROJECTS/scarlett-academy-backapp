import * as reminders from "../controllers/presaleReminders.controller";
import * as routine from "../controllers/routine.controller";
import * as conversionController from "../controllers/conversion.controller";
import { Router } from "express";
import * as coachingController from "../controllers/coaching.controller";
import { authMiddleware } from "../middlewares/auth.middleware";

const router = Router();

router.post("/reminders", reminders.request);
router.post("/routine", routine.create);
router.post("/routine/resume", routine.resume);
router.post("/routine/mail", routine.mail);
router.post("/routine/video", routine.video);
router.post("/routine/progress", routine.progress);
router.get("/reminders/confirm", reminders.confirm);
router.post("/reminders/confirm", reminders.confirm);
router.post("/reminders/reply", reminders.reply);
router.get("/reminders/baja", reminders.unsubscribe);
router.post("/reminders/baja", reminders.unsubscribe);
router.get("/reminders/dispatch", reminders.dispatch);
router.post("/conversion", conversionController.record);

router.get("/plans", coachingController.plans);
router.get("/mine", authMiddleware, coachingController.mine);
router.post("/checkout", coachingController.checkoutDirect);
router.post("/mine/intake", authMiddleware, coachingController.completePaidIntake);
router.post("/intakes", coachingController.submit);
router.post("/intakes/:id/checkout", coachingController.checkout);
router.get("/intakes/:id/retomar", coachingController.resume);
router.get("/intakes/:id/baja", coachingController.unsubscribe);
router.post("/intakes/:id/baja", coachingController.unsubscribe);

export default router;
