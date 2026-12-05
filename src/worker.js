// Worker за barokamera-varna.com
// Статичните страници се сервират от public/ (assets). Тук минават само заявките към /api/*.
//
// Настройки (Cloudflare → Workers → barokamera → Settings → Variables and Secrets).
// Формата се показва на сайта само ако е настроен поне един канал:
//   Имейл (Resend):  RESEND_API_KEY   (Secret)
//                    MAIL_TO          (по подразбиране o-terapi@mail.bg)
//                    MAIL_FROM        (по подразбиране „Барокамера Варна <zapis@barokamera-varna.com>“)
//   Telegram:        TELEGRAM_BOT_TOKEN (Secret), TELEGRAM_CHAT_ID
//   Защита от спам:  TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY (Secret) — по желание

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };

const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

const hasEmail = (env) => Boolean(env.RESEND_API_KEY);
const hasTelegram = (env) => Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/config" && request.method === "GET") {
      return json({
        form: hasEmail(env) || hasTelegram(env),
        turnstileSiteKey: env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET_KEY ? env.TURNSTILE_SITE_KEY : null,
      });
    }

    if (url.pathname === "/api/zapis") {
      if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
      return handleBooking(request, env);
    }

    if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "not_found" }, 404);

    return env.ASSETS.fetch(request);
  },
};

const clean = (v, max) => String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, max);

async function handleBooking(request, env) {
  if (!hasEmail(env) && !hasTelegram(env)) return json({ ok: false, error: "not_configured" }, 503);

  const origin = request.headers.get("origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ ok: false, error: "origin" }, 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }

  // Капан за ботове: скрито поле и твърде бързо попълване → „успех“ без изпращане.
  if (clean(body.website, 100) || Number(body.elapsed) < 2500) return json({ ok: true });

  const data = {
    name: clean(body.name, 80),
    phone: clean(body.phone, 20),
    date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : "",
    time: ["Сутрин", "Обед", "Следобед"].includes(body.time) ? body.time : "Без значение",
    who: ["Възрастен", "Дете", "Курс от 10 процедури"].includes(body.who) ? body.who : "—",
    note: clean(body.note, 500),
  };
  if (data.name.length < 2 || !/^[+0-9][0-9 ()\-]{6,19}$/.test(data.phone)) {
    return json({ ok: false, error: "invalid" }, 400);
  }

  if (env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY) {
    const form = new FormData();
    form.append("secret", env.TURNSTILE_SECRET_KEY);
    form.append("response", clean(body.token, 2048));
    const ip = request.headers.get("cf-connecting-ip");
    if (ip) form.append("remoteip", ip);
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    const v = await r.json().catch(() => ({}));
    if (!v.success) return json({ ok: false, error: "captcha" }, 400);
  }

  const dateBg = data.date ? data.date.split("-").reverse().join(".") : "без значение";
  const lines = [
    "Нова заявка за час — barokamera-varna.com",
    "",
    `Име: ${data.name}`,
    `Телефон: ${data.phone}`,
    `Предпочитан ден: ${dateBg}`,
    `Част от деня: ${data.time}`,
    `Процедура за: ${data.who}`,
    data.note ? `Бележка: ${data.note}` : null,
    "",
    `Изпратена: ${new Date().toLocaleString("bg-BG", { timeZone: "Europe/Sofia" })}`,
  ].filter((l) => l !== null);
  const text = lines.join("\n");

  const jobs = [];
  if (hasEmail(env)) jobs.push(sendEmail(env, data, text));
  if (hasTelegram(env)) jobs.push(sendTelegram(env, text));
  const results = await Promise.allSettled(jobs);
  const sent = results.some((r) => r.status === "fulfilled");
  results.filter((r) => r.status === "rejected").forEach((r) => console.error("send failed:", r.reason?.message || r.reason));

  return sent ? json({ ok: true }) : json({ ok: false, error: "send_failed" }, 502);
}

async function sendEmail(env, data, text) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: env.MAIL_FROM || "Барокамера Варна <zapis@barokamera-varna.com>",
      to: (env.MAIL_TO || "o-terapi@mail.bg").split(",").map((s) => s.trim()).filter(Boolean),
      subject: `Заявка за час: ${data.name}, ${data.phone}`,
      text,
    }),
  });
  if (!r.ok) throw new Error(`resend ${r.status}: ${await r.text()}`);
}

async function sendTelegram(env, text) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
  });
  if (!r.ok) throw new Error(`telegram ${r.status}: ${await r.text()}`);
}
