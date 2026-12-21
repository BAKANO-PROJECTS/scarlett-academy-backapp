import mongoose from "mongoose";
import express, { Application } from "express";
import authRouter from "./auth.routes";
import paymentRouter from "./payment.routes";
import presaleRouter from "./presale.routes";
import adminRouter from "./admin.routes";
import launchReminderRouter from "./launchReminder.routes";
import pixelRouter from "./pixel.routes";
import coachingRouter from "./coaching.routes";
import trainingRouter from "./training.routes";
import academyRouter from "./academy.routes";
import mediaKitRouter from "./mediaKit.routes";
import * as coachingController from "../controllers/coaching.controller";
import * as paymentController from "../controllers/payment.controller";

function routerApi(app: Application) {
  const router = express.Router();
  app.use("/api", router);

  router.get("/health", (_req, res) => {
    const connected = mongoose.connection.readyState === 1;
    res.set("Cache-Control", "no-store").status(connected ? 200 : 503).json(
      connected ? { status: "ok", db: "connected" } : { status: "unavailable", db: "disconnected" },
    );
  });

  router.use("/auth", authRouter);
  router.use("/payments", paymentRouter);
  router.use("/presale", presaleRouter);
  router.use("/admin", adminRouter);
  router.use("/launch-reminders", launchReminderRouter);
  router.use("/pixel", pixelRouter);
  router.use("/coaching", coachingRouter);
  router.use("/training", trainingRouter);
  router.use("/academy", academyRouter);
  router.use("/media-kit", mediaKitRouter);
  router.get("/cron/coaching-follow-up", coachingController.followUpCron);
  router.get("/cron/subscriptions", paymentController.renewalsCron);
}

export default routerApi;
