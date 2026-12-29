import { Schema, model } from "mongoose";
import type { Decision, Variant } from "../services/conversionDecision";
import { COACHING_PLANS, type CoachingPlanId } from "../config/coaching";

export type Offer = "presale" | "regular";
export type Layout = "sample" | "offer";
const variants = ["control", "clarity", "action"];

interface Visit {
  _id: string;
  offer: Offer;
  day: string;
  since: string;
  variant: Variant;
  layout?: Layout;
  selectedPlan?: CoachingPlanId;
  attempts?: string[];
  purchased?: boolean;
  channel?: string;
  focus?: string;
  creative?: string;
  guideOpened?: boolean;
  guideStarted?: boolean;
  guideSubmitted?: boolean;
}

// Una visita por ventana. Solo se guardan hashes y atributos del experimento.
const visit = new Schema<Visit>({
  _id: { type: String, required: true },
  offer: { type: String, required: true, enum: ["presale", "regular"] },
  day: { type: String, required: true },
  since: { type: String, required: true },
  variant: { type: String, required: true, enum: variants },
  layout: { type: String, enum: ["sample", "offer"] },
  selectedPlan: { type: String, enum: Object.keys(COACHING_PLANS) },
  attempts: { type: [String], default: undefined },
  purchased: Boolean,
  channel: String,
  focus: String,
  creative: String,
  guideOpened: Boolean,
  guideStarted: Boolean,
  guideSubmitted: Boolean,
}, { versionKey: false });
visit.index({ offer: 1, since: 1, day: 1 });
visit.index({ attempts: 1 }, { sparse: true });
export const ConversionVisit = model("ConversionVisit", visit);

// Un registro inmutable por oferta y día. El _id único resuelve arranques simultáneos.
const decision = new Schema<Decision>({
  stage: { type: String, required: true, enum: ["baseline", "testing", "winner", "hold"] },
  active: { type: String, required: true, enum: variants },
  challenger: { type: String, enum: variants, default: null },
  since: { type: String, required: true },
  reason: { type: String, required: true },
  round: Number,
}, { _id: false });
const review = new Schema<{ _id: string; decision: Decision }>({
  _id: { type: String, required: true },
  decision: { type: decision, required: true },
}, { versionKey: false });
export const ConversionReview = model("ConversionReview", review);
