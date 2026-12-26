export default {
  async email(message, env) {
    const address = message.headers.get("From") || message.from;
    const email = (address.match(/<([^<>]+)>/)?.[1] || address).trim().toLowerCase();
    if (message.to.toLowerCase() !== 'scarlett@scarlettcordova.com') return;
    if ((message.headers.get("Auto-Submitted") || "no").toLowerCase() !== "no") return;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 150) {
      const status = await fetch("https://scarlett-academy-backapp.vercel.app/api/coaching/reminders/reply", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GUIDANCE_REPLY_SECRET },
        body: JSON.stringify({ email }),
      });
      if (!status.ok) throw new Error("No se pudo registrar la respuesta");
    }
    await message.forward(env.INBOX);
  }
};
