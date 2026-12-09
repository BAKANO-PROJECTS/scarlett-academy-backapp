import { Resend } from "resend";

let resend: Resend | null = null;

export function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  resend ??= new Resend(apiKey);
  return resend;
}

export function getSender(): string {
  const sender = process.env.RESEND_FROM_EMAIL;
  if (!sender) throw new Error("RESEND_FROM_EMAIL is not configured");
  return sender;
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] || character);
}
