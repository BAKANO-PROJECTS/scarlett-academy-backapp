import { escapeHtml, getResend, getSender } from "./client";

/** Tarjeta de los correos de renovación: mismo estilo que el resto de correos de Scarlett. */
function renewalEmailHtml(input: { title: string; paragraphs: string[]; cta: { label: string; url: string } }): string {
  const body = input.paragraphs.map((p) => `<p style="margin:0 0 14px;font:15px/1.6 Arial,sans-serif;color:#4D3B33;">${p}</p>`).join("");
  return `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#EDE3D3;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDE3D3;"><tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#F7F1E8;border-radius:16px;"><tr><td style="padding:32px;">
      <h1 style="margin:0 0 18px;font:400 28px/1.15 Georgia,'Times New Roman',serif;color:#5E0B15;">${input.title}</h1>
      ${body}
      <a href="${escapeHtml(input.cta.url)}" style="display:inline-block;margin-top:6px;background:#5E0B15;color:#F7F1E8;font:700 15px Arial,sans-serif;text-decoration:none;padding:14px 26px;border-radius:999px;">${input.cta.label}</a>
    </td></tr></table>
    <p style="margin:16px 0 0;font:12px/1.5 Arial,sans-serif;color:#7A6A5D;">¿Dudas o quieres cancelar? Responde a este correo o escríbenos a team@scarlettcordova.com</p>
  </td></tr></table>
</body></html>`;
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)} USD`;
const longDate = (d: Date) => d.toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guayaquil" });

/** Aviso antes de renovar: monto, fecha, tarjeta y cómo cancelar. */
export async function sendRenewalReminderEmail(input: {
  to: string; name: string; plan: string; amountCents: number; chargeAt: Date; card: string; manageUrl: string;
}): Promise<void> {
  const firstName = escapeHtml(input.name.trim().split(/\s+/)[0] || "");
  await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: `Tu asesoría ${input.plan} se renueva el ${longDate(input.chargeAt)}`,
    html: renewalEmailHtml({
      title: `${firstName ? `${firstName}, t` : "T"}u asesoría se renueva pronto`,
      paragraphs: [
        `El <strong>${longDate(input.chargeAt)}</strong> cobraremos <strong>${usd(input.amountCents)}</strong> a tu tarjeta ${escapeHtml(input.card)} para renovar tu asesoría <strong>${escapeHtml(input.plan)}</strong>, como aceptaste al pagar.`,
        "Si quieres seguir, no tienes que hacer nada. Si no quieres renovar, cancela antes de esa fecha desde tu cuenta (Pagos) o respondiendo a este correo: no se te cobrará y mantienes el acceso hasta el final de lo que ya pagaste.",
      ],
      cta: { label: "Ver o cancelar mi suscripción", url: input.manageUrl },
    }),
  });
}

/** Confirmación después de cada renovación cobrada. */
export async function sendRenewalReceiptEmail(input: {
  to: string; name: string; plan: string; amountCents: number; accessUntil: Date; nextChargeAt: Date; card: string; authorizationCode: string | null; manageUrl: string;
}): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: `Renovamos tu asesoría ${input.plan}: ${usd(input.amountCents)}`,
    html: renewalEmailHtml({
      title: "Tu asesoría sigue activa",
      paragraphs: [
        `Cobramos <strong>${usd(input.amountCents)}</strong> a tu tarjeta ${escapeHtml(input.card)} por la renovación de tu asesoría <strong>${escapeHtml(input.plan)}</strong>${input.authorizationCode ? ` (autorización ${escapeHtml(input.authorizationCode)})` : ""}.`,
        `Tu acceso queda activo hasta el <strong>${longDate(input.accessUntil)}</strong>. La próxima renovación será el ${longDate(input.nextChargeAt)}; te avisaremos unos días antes.`,
        "Puedes cancelar cuando quieras desde tu cuenta (Pagos) o respondiendo a este correo.",
      ],
      cta: { label: "Ir a mi cuenta", url: input.manageUrl },
    }),
  });
}

/** El cobro de renovación no pasó: no reintentamos, ella decide si vuelve a pagar. */
export async function sendRenewalFailedEmail(input: {
  to: string; name: string; plan: string; amountCents: number; accessUntil: Date | null; payUrl: string;
}): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: `No pudimos renovar tu asesoría ${input.plan}`,
    html: renewalEmailHtml({
      title: "No pudimos cobrar tu renovación",
      paragraphs: [
        `Tu banco no aprobó el cobro de <strong>${usd(input.amountCents)}</strong> para renovar tu asesoría <strong>${escapeHtml(input.plan)}</strong>. No volveremos a intentarlo y no se te cobró nada.`,
        input.accessUntil ? `Tu acceso sigue hasta el ${longDate(input.accessUntil)}. Si quieres continuar, vuelve a pagar con la tarjeta que prefieras.` : "Si quieres continuar, vuelve a pagar con la tarjeta que prefieras.",
      ],
      cta: { label: "Renovar mi asesoría", url: input.payUrl },
    }),
  });
}
