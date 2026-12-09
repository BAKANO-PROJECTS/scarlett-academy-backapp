import { escapeHtml, getResend, getSender } from "./client";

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
