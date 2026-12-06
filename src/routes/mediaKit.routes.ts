import { Router } from "express";
import * as mediaKitController from "../controllers/mediaKit.controller";

const router = Router();

router.get("/", mediaKitController.getMediaKit);

export default router;
