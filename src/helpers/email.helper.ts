import { Resend } from "resend";

let resend: Resend | null = null;

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY is not configured");
  resend ??= new Resend(apiKey);
  return resend;
}

function getSender(): string {
  const sender = process.env.RESEND_FROM_EMAIL;
  if (!sender) throw new Error("RESEND_FROM_EMAIL is not configured");
  return sender;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character] || character);
}

export async function sendEbookPurchaseConfirmationEmail(input: {
  to: string;
  name: string;
  amount: number;
  extras: Array<"recipe_book" | "whatsapp_vip">;
  clientTransactionId: string;
}): Promise<void> {
  const items = [
    "Ebook Quema Grasa, Construye Músculo",
    ...(input.extras.includes("recipe_book") ? ["Recetario Secreto de Scarlett"] : []),
    ...(input.extras.includes("whatsapp_vip") ? ["Grupo VIP de WhatsApp"] : []),
  ];
  const itemList = items.map((item) => `<li style="margin-bottom: 8px;">${item}</li>`).join("");

  await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: "Compra confirmada — Quema Grasa, Construye Músculo",
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background: #F7F1E8; color: #5E0B15;">
        <div style="padding: 28px; background: #5E0B15; color: #ffffff; text-align: center;">
          <p style="margin: 0 0 8px; color: #D9CAB3; font-size: 12px; font-weight: 700; letter-spacing: 1.5px;">SCARLETT CORDOVA</p>
          <h1 style="margin: 0; font-size: 30px; line-height: 1.05;">Quema Grasa,<br>Construye Músculo</h1>
        </div>
        <div style="padding: 28px;">
          <h2 style="margin-top: 0; color: #90323D;">¡Tu compra está confirmada, ${escapeHtml(input.name)}!</h2>
          <p>PayPhone aprobó correctamente tu pago. Estos son los productos registrados en tu compra:</p>
          <ul style="padding: 18px 18px 10px 36px; border-radius: 10px; background: #EDE3D3;">${itemList}</ul>
          <div style="margin: 22px 0; padding: 18px; border-left: 4px solid #90323D; background: #ffffff;">
            <p style="margin: 0 0 6px;"><strong>Total pagado:</strong> $${input.amount.toFixed(2)} USD</p>
            <p style="margin: 0; font-size: 12px; color: #7A6A5D; word-break: break-all;"><strong>Referencia:</strong> ${escapeHtml(input.clientTransactionId)}</p>
          </div>
          <p>Conserva este correo. Tu compra quedará vinculada al acceso que habilitaremos en el sitio de Scarlett Cordova.</p>
          <p style="margin-top: 28px;"><strong>Con amor,<br>Scarlett</strong></p>
        </div>
      </div>
    `,
  });
}

export async function sendVerificationEmail(
  to: string,
  token: string,
  frontendUrl: string,
): Promise<void> {
  const link = `${frontendUrl}/verificar-email?token=${token}`;

  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Verifica tu cuenta — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Confirma tu correo electrónico</h2>
        <p>Gracias por registrarte en <strong>Scarlett Cordova</strong>. Haz clic en el botón para verificar tu cuenta:</p>
        <a href="${link}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #111; color: #fff; text-decoration: none; border-radius: 6px;">Verificar mi cuenta</a>
        <p style="font-size: 14px; color: #666;">O copia y pega este enlace en tu navegador:</p>
        <p style="font-size: 14px; word-break: break-all;">${link}</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Este enlace expira en 24 horas.</p>
      </div>
    `,
  });
}

export async function sendLoginEmail(to: string, name: string): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Nuevo inicio de sesión — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Acabas de iniciar sesión en tu cuenta de <strong>Scarlett Cordova</strong>.</p>
        <p style="font-size: 14px; color: #666;">Si no fuiste tú, por favor cambia tu contraseña de inmediato.</p>
      </div>
    `,
  });
}

export async function sendAdminInviteEmail(
  to: string,
  name: string,
  password: string,
  verificationLink: string,
): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Tu invitación a Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Bienvenido, ${name}</h2>
        <p>Has sido invitado a unirte a <strong>Scarlett Cordova</strong>.</p>
        <p>Tus credenciales de acceso son:</p>
        <ul style="font-size: 14px; color: #666;">
          <li><strong>Correo:</strong> ${to}</li>
          <li><strong>Contraseña:</strong> ${password}</li>
        </ul>
        <p>Para activar tu cuenta, verifica tu correo haciendo clic en el siguiente botón:</p>
        <a href="${verificationLink}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #111; color: #fff; text-decoration: none; border-radius: 6px;">Verificar mi cuenta</a>
        <p style="font-size: 14px; color: #666;">O copia y pega este enlace:</p>
        <p style="font-size: 14px; word-break: break-all;">${verificationLink}</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Este enlace expira en 24 horas. Te recomendamos cambiar tu contraseña después de iniciar sesión.</p>
      </div>
    `,
  });
}

export async function sendAccessExtendedEmail(
  to: string,
  name: string,
  accessUntil: Date,
): Promise<void> {
  const dateLabel = accessUntil.toLocaleDateString("es-EC", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Tu acceso fue extendido — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Tu acceso a <strong>Scarlett Cordova</strong> ha sido extendido exitosamente.</p>
        <p style="font-size: 16px; margin: 16px 0;">Ahora tienes acceso activo hasta el <strong>${dateLabel}</strong>.</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Si tienes preguntas, escríbenos por WhatsApp.</p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(
  to: string,
  name: string,
  resetUrl: string,
): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Restablece tu contraseña — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Recibimos una solicitud para restablecer la contraseña de tu cuenta en <strong>Scarlett Cordova</strong>.</p>
        <p>Haz clic en el siguiente botón para crear una nueva contraseña:</p>
        <a href="${resetUrl}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #111; color: #fff; text-decoration: none; border-radius: 6px;">Restablecer contraseña</a>
        <p style="font-size: 14px; color: #666;">O copia y pega este enlace:</p>
        <p style="font-size: 14px; word-break: break-all;">${resetUrl}</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Este enlace expira en 1 hora. Si no solicitaste este cambio, ignora este mensaje.</p>
      </div>
    `,
  });
}

export async function sendPasswordResetConfirmationEmail(
  to: string,
  name: string,
): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Contraseña actualizada — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Tu contraseña de <strong>Scarlett Cordova</strong> fue actualizada correctamente.</p>
        <p style="font-size: 14px; color: #666;">Si no fuiste tú quien realizó este cambio, por favor contacta a soporte de inmediato.</p>
      </div>
    `,
  });
}

export async function sendPaymentWelcomeEmail(
  to: string,
  name: string,
  password: string,
  loginUrl: string,
): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Bienvenida a Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Bienvenida, ${name}</h2>
        <p>Tu pago fue procesado correctamente y ya tienes acceso a <strong>Scarlett Cordova</strong>.</p>
        <p>Tus credenciales de acceso son:</p>
        <ul style="font-size: 14px; color: #666;">
          <li><strong>Correo:</strong> ${to}</li>
          <li><strong>Contraseña:</strong> ${password}</li>
        </ul>
        <p>Para ingresar, haz clic en el siguiente botón:</p>
        <a href="${loginUrl}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #111; color: #fff; text-decoration: none; border-radius: 6px;">Iniciar sesión</a>
        <p style="font-size: 14px; color: #666;">O copia y pega este enlace:</p>
        <p style="font-size: 14px; word-break: break-all;">${loginUrl}</p>
        <p style="font-size: 14px; color: #666;">En breve podrás encontrar tus clases grabadas dentro de la comunidad.</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Te recomendamos cambiar tu contraseña después de iniciar sesión.</p>
      </div>
    `,
  });
}

export async function sendPaymentAccessEmail(
  to: string,
  name: string,
  loginUrl: string,
): Promise<void> {
  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Tu acceso a Scarlett Cordova está activo",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Tu pago fue aprobado y tu acceso a <strong>Scarlett Cordova</strong> está activo.</p>
        <p>Tu cuenta de ingreso es:</p>
        <div style="margin: 16px 0; padding: 16px; background: #f0fff8; border: 1px solid #16c784; border-radius: 8px;">
          <strong>Correo:</strong> ${to}
        </div>
        <p>Ingresa con tu contraseña habitual. Si no la recuerdas, utiliza la opción de recuperar contraseña en la pantalla de acceso.</p>
        <a href="${loginUrl}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #0d1117; color: #fff; text-decoration: none; border-radius: 6px;">Entrar a la comunidad</a>
        <p style="font-size: 14px; color: #666;">En breve podrás encontrar tus clases grabadas dentro de la comunidad.</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Si no reconoces este pago, contacta a soporte.</p>
      </div>
    `,
  });
}

export async function sendManualPaymentReceiptEmail(
  to: string,
  name: string,
  plan: "reto" | "monthly" | "annual",
  amount: number,
  accessUntil: Date,
  receiptUrl: string,
): Promise<void> {
  const planLabel =
    plan === "annual" ? "anualidad" : plan === "monthly" ? "mensualidad" : "reto de 3 meses";
  const dateLabel = accessUntil.toLocaleDateString("es-EC", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  await getResend().emails.send({
    from: getSender(),
    to,
    subject: "Comprobante de pago registrado — Scarlett Cordova",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; color: #333;">
        <h2 style="color: #111;">Hola, ${name}</h2>
        <p>Hemos registrado tu pago por <strong>USD ${amount}</strong> correspondiente a la ${planLabel}.</p>
        <p style="font-size: 16px; margin: 16px 0;">Tu acceso está activo hasta el <strong>${dateLabel}</strong>.</p>
        <p>Puedes ver el comprobante aquí:</p>
        <a href="${receiptUrl}" style="display: inline-block; margin: 16px 0; padding: 14px 24px; background: #111; color: #fff; text-decoration: none; border-radius: 6px;">Ver comprobante</a>
        <p style="font-size: 14px; word-break: break-all;">${receiptUrl}</p>
        <p style="font-size: 12px; color: #999; margin-top: 24px;">Gracias por ser parte de Scarlett Cordova.</p>
      </div>
    `,
  });
}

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
  password: string | null;
  loginUrl: string;
}): Promise<void> {
  const firstName = escapeHtml(input.name.trim().split(/\s+/)[0] || "");
  const until = input.accessUntil.toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guayaquil" });
  const hero = `${CLD}/w_1200,h_760,c_fill,g_face,q_auto,f_jpg/metodosk/sk-13`;
  const portrait = `${CLD}/w_240,h_240,c_fill,g_face,q_auto,f_jpg/metodosk/sk-14`;
  const credentials = input.password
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
  const step = (n: string, title: string, text: string) => `
    <tr><td style="padding:0 32px 16px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td valign="top" style="width:36px;"><div style="width:28px;height:28px;border-radius:50%;background:#5E0B15;color:#F7F1E8;font:700 13px/28px Arial,sans-serif;text-align:center;">${n}</div></td>
        <td style="font:14px/1.55 Arial,sans-serif;color:#4D3B33;"><strong style="color:#5E0B15;">${title}</strong><br>${text}</td>
      </tr></table>
    </td></tr>`;

  await getResend().emails.send({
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
        <p style="margin:14px 0 0;font:15px/1.6 Arial,sans-serif;color:#4D3B33;">Tu pago está confirmado y tu asesoría está activa hasta el <strong style="color:#5E0B15;">${until}</strong>.</p>
      </td></tr>
      <tr><td style="padding:24px 32px 8px;font:700 11px Arial,sans-serif;letter-spacing:1.5px;text-transform:uppercase;color:#7A6A5D;">Lo que sigue</td></tr>
      ${step("1", "Scarlett revisa tu formulario", "Lee tus respuestas antes de armar tu plan.")}
      ${step("2", "Tu Fase 1 aparece en tu cuenta", "Cuatro semanas pensadas para ti, en casa o en el gimnasio, en «Mi asesoría».")}
      ${step("3", "Te avisamos cuando esté lista", "Por WhatsApp y por correo, solo para avisarte.")}
      ${credentials}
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
}

/** Correo diario de seguimiento a quien llenó el formulario y no pagó. */
export async function sendCoachingFollowUpEmail(input: {
  to: string;
  copy: { subject: string; title: string; paragraphs: string[]; cta: string };
  ctaUrl: string;
  unsubscribeUrl: string;
  day: number;
}): Promise<void> {
  // Rota la foto para que cada día se vea distinto.
  const photos = ["sk-13", "sk-15", "sk-16", "sk-14"];
  const hero = `${CLD}/w_1200,h_640,c_fill,g_face,q_auto,f_jpg/metodosk/${photos[input.day % photos.length]}`;
  const portrait = `${CLD}/w_240,h_240,c_fill,g_face,q_auto,f_jpg/metodosk/sk-14`;
  // Los párrafos traen <strong> propios (cupón); el resto del texto viene de plantillas fijas.
  const body = input.copy.paragraphs.filter(Boolean)
    .map((p) => `<p style="margin:0 0 14px;font:15px/1.6 Arial,sans-serif;color:#4D3B33;">${p}</p>`).join("");

  const { error } = await getResend().emails.send({
    from: getSender(),
    to: input.to,
    subject: input.copy.subject,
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
    <p style="margin:16px 0 0;font:12px/1.6 Arial,sans-serif;color:#7A6A5D;">Recibes este correo porque llenaste el formulario de asesorías en scarlettcordova.com.<br><a href="${escapeHtml(input.unsubscribeUrl)}" style="color:#7A6A5D;">No quiero recibir más correos</a></p>
  </td></tr></table>
</body></html>`,
  });
  if (error) throw new Error(error.message);
}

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
