import { getResend, getSender } from "./client";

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
