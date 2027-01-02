import type { Response, NextFunction } from "express";
import type { AuthRequest } from "../types/AuthRequest";
import { User } from "../models/User";
import { CustomError } from "../errors/customError.error";
import { creditsEnabled, objectId } from "../services/academyValidation";
import { wallet, unlock } from "../services/academyWallet";
import * as provider from "../services/academyProviders";

export async function authorize(req: AuthRequest, res: Response, next: NextFunction) {
  if (!creditsEnabled()) {
    if (req.method !== "GET" || req.path !== "/") throw new CustomError("Recargas inactivas.", 404);
    res.json({ enabled: false, balance: 0, applePacks: [], packs: [], pending: [],
      accountToken: provider.accountToken(req.user!.userId) });
    return;
  }
  const user = await User.findById(objectId(req.user!.userId)).select("isVerified name lastName").lean();
  if (!user?.isVerified) throw new CustomError("Verifica tu cuenta.", 403);
  res.locals.payerName = [user.name, user.lastName].filter(Boolean).join(" ");
  next();
}

export async function read(req: AuthRequest, res: Response) {
  const id = req.user!.userId;
  const packs = provider.packConfig();
  res.json({
    enabled: true, balance: (await wallet(id)).balance, accountToken: provider.accountToken(id),
    applePacks: provider.appleAvailable() ? packs.map(({ id, credits }) => ({ id, credits })) : [],
    packs: provider.payphoneAvailable() ? packs : [],
    pending: await provider.pending(id),
  });
}

export async function apple(req: AuthRequest, res: Response) {
  await provider.redeemApple(req.user!.userId, req.body?.jws);
  await read(req, res);
}

export async function buy(req: AuthRequest, res: Response) {
  await unlock(req.user!.userId, String(req.params.id), req.body?.cost);
  await read(req, res);
}

export async function create(req: AuthRequest, res: Response) {
  res.status(201).json(await provider.createLink(req.user!.userId, req.body?.packId, res.locals.payerName));
}

export async function check(req: AuthRequest, res: Response) {
  const id = req.user!.userId;
  const approved = await provider.checkLink(id, String(req.params.id));
  res.json({ approved, balance: (await wallet(id)).balance });
}
