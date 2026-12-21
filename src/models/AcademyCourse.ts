import { Schema, model } from "mongoose";

export interface AcademyLesson {
  id: string;
  title: string;
  body: string;
  videoUrl: string;
}

const lessonSchema = new Schema<AcademyLesson>({
  id: { type: String, required: true },
  title: { type: String, required: true, maxlength: 120 },
  body: { type: String, default: "", maxlength: 10000 },
  videoUrl: { type: String, default: "", maxlength: 500 },
}, { _id: false });

const courseSchema = new Schema({
  title: { type: String, required: true, maxlength: 120 },
  description: { type: String, default: "", maxlength: 600 },
  category: { type: String, default: "", maxlength: 60 },
  published: { type: Boolean, default: false },
  cost: { type: Number, min: 0, max: 10000, default: 0, validate: Number.isInteger },
  lessons: { type: [lessonSchema], default: [] },
  version: { type: Number, default: 1 },
}, { timestamps: true, versionKey: false });

courseSchema.index({ published: 1, updatedAt: -1, _id: -1 });
courseSchema.index({ updatedAt: -1, _id: -1 });

export const AcademyCourse = model("AcademyCourse", courseSchema);
