import * as conversionController from "../controllers/conversion.controller";
import { Router } from "express";
import { adminMiddleware } from "../middlewares/admin.middleware";
import { upload } from "../middlewares/upload.middleware";
import * as adminController from "../controllers/admin.controller";
import * as manualPaymentController from "../controllers/manualPayment.controller";
import * as coachingController from "../controllers/coaching.controller";
import * as trainingController from "../controllers/training.controller";

const router = Router();

router.get("/conversion", adminMiddleware, conversionController.adminSummary);

router.get("/users", adminMiddleware, adminController.listUsers);
router.post("/users", adminMiddleware, adminController.createUser);
router.delete("/users/:id", adminMiddleware, adminController.deleteUser);
router.put("/users/:id/access", adminMiddleware, adminController.updateAccess);
router.put("/users/:id/founding-member", adminMiddleware, adminController.setFoundingMember);

router.get("/vips", adminMiddleware, adminController.listVips);
router.post("/vips", adminMiddleware, adminController.grantVip);
router.delete("/vips/:id", adminMiddleware, adminController.revokeVip);

router.get("/payments", adminMiddleware, manualPaymentController.list);
router.post(
  "/payments",
  adminMiddleware,
  upload.single("receipt"),
  manualPaymentController.create,
);
router.delete(
  "/payments/:id",
  adminMiddleware,
  manualPaymentController.remove,
);

router.get("/coaching/intakes", adminMiddleware, coachingController.adminList);
router.put("/coaching/intakes/:id/review", adminMiddleware, coachingController.adminReview);
router.put("/coaching/prices", adminMiddleware, coachingController.adminUpdatePrices);
router.put("/coaching/intakes/:id/approve-plan", adminMiddleware, trainingController.approve);
router.get("/coaching/intakes/:id/plan", adminMiddleware, trainingController.adminGetPlan);
router.put("/coaching/intakes/:id/plan", adminMiddleware, trainingController.adminUpdatePlan);

export default router;
