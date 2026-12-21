import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../types/AuthRequest";
import * as academy from "../services/academy.service";

export const authorize = (admin: boolean) =>
  async (req: AuthRequest, _res: Response, next: NextFunction) => {
    await academy.authorize(req.user!.userId, admin);
    next();
  };

export const list = (admin: boolean) => async (req: AuthRequest, res: Response) => {
  const { page, q } = req.query;
  res.json(await academy.listCourses(req.user!.userId, admin, page, q));
};

export const read = (admin: boolean) => async (req: AuthRequest, res: Response) => {
  res.json(await academy.readCourse(req.user!.userId, admin, String(req.params.id)));
};

export async function create(req: AuthRequest, res: Response) {
  res.status(201).json(await academy.createCourse(req.body));
}

export async function update(req: AuthRequest, res: Response) {
  res.json(await academy.updateCourse(String(req.params.id), req.body));
}

export async function complete(req: AuthRequest, res: Response) {
  res.json(await academy.completeLesson(req.user!.userId, String(req.params.id), String(req.params.lessonId)));
}
