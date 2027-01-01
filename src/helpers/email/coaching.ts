import { escapeHtml, getResend, getSender } from "./client";

const COACHING_ALERT_LABELS: Record<string, string> = {
  medical_authorization: "Embarazo o postparto: pedir autorización médica",
  hormonal: "Condición hormonal o perimenopausia",
  injury: "Lesión: revisar la descripción",
  food_relationship: "Relación con la comida: revisión personal",
};

const COACHING_ARCHETYPE_LABELS: Record<string, string> = {
  mama_sin_tiempo: "Mamá sin tiempo",
  flaca_pierna: "Flaca que quiere pierna",
  estancada: "Se estancó",
  mas_40_salud: "+40 por salud",
};

/** Aviso interno a Scarlett: nueva clienta de asesoría con pago aprobado. */
export async function sendCoachingIntakePaidEmail(input: {
  to: string;
  name: string;
  plan: string;
  alerts: string[];
  archetype: string | null;
  whatsapp: string;
  adminUrl: string;
}): Promise<void> {
  const alerts = input.alerts.length
    ? `<p><strong>Revisar antes de enviar el plan:</strong></p><ul>${input.alerts
        .map((a) => `<li>${escapeHtml(COACHING_ALERT_LABELS[a] || a)}</li>`)
        .join("")}</ul>`
    : "<p>Sin alertas.</p>";
  await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: `${input.alerts.length ? "⚠️ " : ""}Nueva asesoría ${input.plan}: ${input.name}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #5E0B15;">
        <h2 style="margin-top: 0;">${escapeHtml(input.name)} pagó la asesoría ${escapeHtml(input.plan)}</h2>
        <p><strong>WhatsApp:</strong> ${escapeHtml(input.whatsapp)}</p>
        <p><strong>Arquetipo:</strong> ${escapeHtml(input.archetype ? COACHING_ARCHETYPE_LABELS[input.archetype] || input.archetype : "Sin arquetipo claro")}</p>
        ${alerts}
        <p><a href="${escapeHtml(input.adminUrl)}">Ver el formulario completo</a></p>
      </div>
    `,
  });
}

const CLD = "https://res.cloudinary.com/kyt3rjjz/image/upload";

/**
 * Bienvenida de la asesoría online. Tablas e estilos en línea para que se vea
 * igual en Gmail, Outlook y el correo del celular.
 */
export async function sendCoachingWelcomeEmail(input: {
  to: string;
  name: string;
  plan: string;
  accessUntil: Date;
  bonusDays?: number;
  password: string | null;
  loginUrl: string;
  direct?: {
    needsIntake: boolean; trialReversed: boolean; renewalActive: boolean;
    setupUrl?: string; recoveryUrl: string;
  };
  /** Prueba gratis: cuándo y cuánto se cobra, y dónde cancelar. */
  trial?: { chargeAt: Date; amountCents: number; manageUrl: string };
}): Promise<void> {
  const firstName = escapeHtml(input.name.trim().split(/\s+/)[0] || "");
  const until = input.accessUntil.toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guayaquil" });
  const hero = `${CLD}/w_1200,h_760,c_fill,g_face,q_auto,f_jpg/metodosk/sk-13`;
  const portrait = `${CLD}/w_240,h_240,c_fill,g_face,q_auto,f_jpg/metodosk/sk-14`;
  const credentials = input.direct
    ? `<tr><td style="padding:0 32px 8px;font:14px/1.6 Arial,sans-serif;color:#4D3B33;">
        Usa el correo de tu compra, <strong>${escapeHtml(input.to)}</strong>.
        ${input.direct.setupUrl
          ? `<a href="${escapeHtml(input.direct.setupUrl)}">Crea tu contraseña</a> con este enlace válido durante una hora. Si venció, `
          : "Si aún no tienes contraseña o la olvidaste, "}
        <a href="${escapeHtml(input.direct.recoveryUrl)}">solicita un enlace de acceso</a>.
      </td></tr>`
    : input.password
    ? `<tr><td style="padding:0 32px 8px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDE3D3;border-radius:12px;">
          <tr><td style="padding:20px 24px;font:14px/1.6 Arial,sans-serif;color:#5E0B15;">
            <div style="font:700 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#7A6A5D;margin-bottom:8px;">Tu acceso</div>
            <div><strong>Correo:</strong> ${escapeHtml(input.to)}</div>
            <div><strong>Contraseña:</strong> <span style="font-family:Menlo,Consolas,monospace;">${escapeHtml(input.password)}</span></div>
            <div style="color:#7A6A5D;font-size:12px;margin-top:6px;">Cámbiala cuando entres por primera vez.</div>
          </td></tr>
        </table>
      </td></tr>`
    : `<tr><td style="padding:0 32px 8px;font:14px/1.6 Arial,sans-serif;color:#4D3B33;">Entras con tu correo <strong>${escapeHtml(input.to)}</strong> y tu contraseña de siempre.</td></tr>`;
  const trialBlock = input.trial
    ? `<tr><td style="padding:0 32px 16px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF;border:1px solid #EDE3D3;border-radius:12px;">
          <tr><td style="padding:18px 22px;font:14px/1.6 Arial,sans-serif;color:#4D3B33;">
            <div style="font:700 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#7A6A5D;margin-bottom:8px;">Tu prueba gratis</div>
            Tienes acceso de prueba hasta el <strong>${until}</strong>.
            ${!input.direct ? "La tarjeta se verificó con $1." : input.direct.trialReversed
              ? "Payphone confirmó la anulación del $1 de verificación."
              : "La anulación del $1 de verificación está pendiente de confirmación. Escríbenos si aparece el cargo."}
            ${input.direct && !input.direct.renewalActive
              ? "La renovación automática no quedó activa. Escríbenos para continuar después de la prueba."
              : `Al terminar la prueba se cobrarán <strong>$${(input.trial.amountCents / 100).toFixed(2)}</strong> por tu plan ${escapeHtml(input.plan)}.
                Puedes cancelar antes desde <a href="${input.trial.manageUrl}" style="color:#5E0B15;">Mis pagos</a>.`}
          </td></tr>
        </table>
      </td></tr>`
    : "";
  const step = (n: string, title: string, text: string) => `
    <tr><td style="padding:0 32px 16px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td valign="top" style="width:36px;"><div style="width:28px;height:28px;border-radius:50%;background:#5E0B15;color:#F7F1E8;font:700 13px/28px Arial,sans-serif;text-align:center;">${n}</div></td>
        <td style="font:14px/1.55 Arial,sans-serif;color:#4D3B33;"><strong style="color:#5E0B15;">${title}</strong><br>${text}</td>
      </tr></table>
    </td></tr>`;

  const { error } = await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: `${firstName ? `${firstName}, ` : ""}tu asesoría con Scarlett está activa`,
    html: `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#EDE3D3;">
  <div style="display:none;max-height:0;overflow:hidden;">Tu asesoría ${escapeHtml(input.plan)} está activa. Esto es lo que sigue.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDE3D3;"><tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#F7F1E8;border-radius:16px;overflow:hidden;">
      <tr><td><img src="${hero}" width="600" alt="Scarlett Córdova" style="display:block;width:100%;height:auto;border:0;"></td></tr>
      <tr><td style="padding:32px 32px 8px;">
        <div style="font:700 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#90323D;">Asesoría ${escapeHtml(input.plan)}</div>
        <h1 style="margin:10px 0 0;font:400 34px/1.1 Georgia,'Times New Roman',serif;color:#5E0B15;">¡Bienvenida${firstName ? `, ${firstName}` : ""}!</h1>
        <p style="margin:14px 0 0;font:15px/1.6 Arial,sans-serif;color:#4D3B33;">Tu pago está confirmado. ${input.bonusDays
          ? "Tu primer mes cuenta desde el 11 de enero de 2027 e incluye una semana extra de regalo. "
          : ""}Tu acceso llega hasta el <strong style="color:#5E0B15;">${until}</strong>.${input.bonusDays && input.direct?.renewalActive
          ? " Ese día se renueva tu plan mensual, salvo que lo canceles antes." : ""}</p>
      </td></tr>
      <tr><td style="padding:24px 32px 8px;font:700 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#7A6A5D;">Lo que sigue</td></tr>
      ${input.direct
        ? step("1", "Inicia sesión", "Entra con el correo que usaste al pagar.")
          + step("2", "Abre «Mi asesoría»", input.direct.needsIntake
            ? "Completa tu cuestionario para que Scarlett pueda preparar tu plan."
            : "Ya recibimos tu cuestionario.")
          + step("3", "Revisa tu panel", "Allí verás las novedades sobre la apertura.")
        : step("1", "Scarlett revisa tu formulario", "Lee tus respuestas antes de armar tu plan.")
          + step("2", "Tu Fase 1 aparece en tu cuenta", "Cuatro semanas pensadas para ti, en casa o en el gimnasio, en «Mi asesoría».")
          + step("3", "Te avisamos cuando esté lista", "Por WhatsApp y por correo, solo para avisarte.")}
      ${input.direct && !input.trial && !input.direct.renewalActive
        ? '<tr><td style="padding:0 32px 16px;">Tu compra está confirmada. La renovación automática no quedó activa.</td></tr>' : ""}
      ${credentials}
      ${trialBlock}
      <tr><td style="padding:16px 32px 32px;">
        <a href="${escapeHtml(input.loginUrl)}" style="display:inline-block;background:#5E0B15;color:#F7F1E8;font:700 15px Arial,sans-serif;text-decoration:none;padding:16px 28px;border-radius:999px;">Entrar a mi cuenta</a>
      </td></tr>
      <tr><td style="padding:0 32px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#5E0B15;border-radius:12px;"><tr>
          <td style="padding:20px;width:72px;" valign="middle"><img src="${portrait}" width="64" height="64" alt="" style="display:block;border-radius:50%;border:0;"></td>
          <td style="padding:20px 20px 20px 0;font:14px/1.5 Arial,sans-serif;color:#F7F1E8;" valign="middle"><strong>Con amor, Scarlett</strong><br><span style="color:#D9CAB3;">@scarlettcordova9</span></td>
        </tr></table>
      </td></tr>
    </table>
    <p style="margin:16px 0 0;font:12px/1.5 Arial,sans-serif;color:#7A6A5D;">¿Dudas? Responde a este correo o escríbenos a team@scarlettcordova.com</p>
  </td></tr></table>
</body></html>`,
  });
  if (error) throw new Error("No se pudo enviar el correo de bienvenida");
}

/** Correo diario de seguimiento a quien llenó el formulario y no pagó. */
export async function sendCoachingFollowUpEmail(input: {
  to: string;
  copy: { subject: string; title: string; paragraphs: string[]; cta: string };
  ctaUrl: string;
  unsubscribeUrl: string;
  day: number;
  idempotencyKey?: string;
  replyTo?: string;
}): Promise<string | undefined> {
  // Rota la foto para que cada día se vea distinto.
  const photos = ["sk-13", "sk-15", "sk-09", "sk-14"];
  const hero = `${CLD}/w_1200,h_640,c_fill,g_face,q_auto,f_jpg/metodosk/${photos[input.day % photos.length]}`;
  const portrait = `${CLD}/w_240,h_240,c_fill,g_face,q_auto,f_jpg/metodosk/sk-14`;
  // Los párrafos traen <strong> propios (cupón); el resto del texto viene de plantillas fijas.
  const body = input.copy.paragraphs.filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;font:15px/1.6 Arial,sans-serif;color:#4D3B33;">${p}</p>`).join("");

  const { error, data } = await getResend().emails.send({
    from: input.replyTo ? "Scarlett Córdova <" + input.replyTo + ">" : getSender(),
    to: input.to,
    subject: input.copy.subject,
    replyTo: input.replyTo,
    headers: {
      "List-Unsubscribe": `<${input.unsubscribeUrl}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
    html: `<!doctype html><html lang="es"><body style="margin:0;padding:0;background:#EDE3D3;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#EDE3D3;"><tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#F7F1E8;border-radius:16px;overflow:hidden;">
      <tr><td><img src="${hero}" width="600" alt="Scarlett Córdova" style="display:block;width:100%;height:auto;border:0;"></td></tr>
      <tr><td style="padding:32px 32px 8px;">
        <h1 style="margin:0 0 16px;font:900 30px/1.1 Arial,sans-serif;text-transform:uppercase;letter-spacing:-0.5px;color:#5E0B15;">${escapeHtml(input.copy.title)}</h1>
        ${body}
      </td></tr>
      <tr><td style="padding:8px 32px 32px;">
        <a href="${escapeHtml(input.ctaUrl)}" style="display:inline-block;background:#90323D;color:#ffffff;font:800 15px Arial,sans-serif;text-transform:uppercase;letter-spacing:0.5px;text-decoration:none;padding:16px 28px;border-radius:999px;">${escapeHtml(input.copy.cta)}</a>
      </td></tr>
      <tr><td style="padding:0 32px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#5E0B15;border-radius:12px;"><tr>
          <td style="padding:16px;width:64px;" valign="middle"><img src="${portrait}" width="56" height="56" alt="" style="display:block;border-radius:50%;border:0;"></td>
          <td style="padding:16px 16px 16px 0;font:14px/1.5 Arial,sans-serif;color:#F7F1E8;" valign="middle"><strong>Scarlett Córdova</strong><br><span style="color:#D9CAB3;">@scarlettcordova9</span></td>
        </tr></table>
      </td></tr>
    </table>
    <p style="margin:16px 0 12px;font:14px/1.6 Arial,sans-serif;color:#4D3B33;">${input.replyTo ? "Pediste información de Scarlett Academy en scarlettcordova.com. Si respondes a este mensaje, pausamos los avisos automáticos." : "Recibes este correo porque llenaste el formulario de asesorías en scarlettcordova.com."}</p>
    <table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr><td align="center" bgcolor="#FFFFFF" style="border:1px solid #5E0B15;border-radius:24px;">
        <a href="${escapeHtml(input.unsubscribeUrl)}" style="display:block;padding:14px 22px;font:700 15px/20px Arial,sans-serif;color:#5E0B15;text-decoration:none;">Desactivar correos de seguimiento</a>
      </td></tr>
    </table>
  </td></tr></table>
</body></html>`,
  }, input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : undefined);
  if (error) throw new Error(error.message);
  return data?.id;
}
