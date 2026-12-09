import { getResend, getSender } from "./client";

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
