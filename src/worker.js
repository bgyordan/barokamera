// Worker за barokamera-varna.com
// Статичните страници се сервират от public/ (assets). Тук минават само заявките към /api/*.
//
// Формата „Запишете час“ праща имейл през Cloudflare Email Routing (binding MAIL в wrangler.jsonc)
// до CONTACT_TO (o-terapi@mail.bg — трябва да е потвърден в Email Routing → Destination addresses).
// Формата се показва на сайта едва когато в таблото на Worker-а има променлива FORM_ENABLED = 1.
//
// Защита от спам (както при assyst.bg): скрито поле-капан, проверка за твърде бързо изпращане,
// филтър за линкове и Cloudflare Turnstile (TURNSTILE_SITE_KEY + Secret TURNSTILE_SECRET).

import { EmailMessage } from "cloudflare:email";

const SITE = "barokamera-varna.com";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: JSON_HEADERS });

const formReady = (env) => Boolean(env.MAIL && env.CONTACT_TO && env.CONTACT_FROM && String(env.FORM_ENABLED) === "1");
const turnstileOn = (env) => Boolean(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // Един адрес за всичко: www → без www.
    if (url.hostname === `www.${SITE}`) {
      url.hostname = SITE;
      return Response.redirect(url.toString(), 301);
    }

    if (url.pathname === "/api/config" && request.method === "GET") {
      return json({ form: formReady(env), turnstileSiteKey: turnstileOn(env) ? env.TURNSTILE_SITE_KEY : null });
    }

    if (url.pathname === "/api/zapis") {
      if (request.method !== "POST") return json({ ok: false, error: "method" }, 405);
      return handleBooking(request, env);
    }

    if (url.pathname.startsWith("/api/")) return json({ ok: false, error: "not_found" }, 404);

    return env.ASSETS.fetch(request);
  },
};

const clean = (v, max) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, max);

function looksLikeSpam(text) {
  const links = (text.match(/https?:\/\/|www\./gi) || []).length;
  if (links > 1) return true;
  if (/\[url[=\]]|<a\s+href/i.test(text)) return true;
  // Линк в съобщение без нито една кирилска буква почти винаги е спам на български сайт.
  if (links > 0 && !/[Ѐ-ӿ]/.test(text)) return true;
  return false;
}

async function turnstileOk(secret, token, request) {
  if (typeof token !== "string" || !token) return false;
  const body = new FormData();
  body.append("secret", secret);
  body.append("response", token);
  const ip = request.headers.get("CF-Connecting-IP");
  if (ip) body.append("remoteip", ip);
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    const j = await r.json();
    return j.success === true;
  } catch {
    return true; // Turnstile не отговаря: не спираме истинските хора, другите проверки остават.
  }
}

async function handleBooking(request, env) {
  if (!formReady(env)) return json({ ok: false, error: "not_configured" }, 503);

  const origin = request.headers.get("Origin");
  if (origin && new URL(origin).host !== new URL(request.url).host) return json({ ok: false, error: "origin" }, 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "bad_json" }, 400);
  }

  // Ботовете получават фалшиво „ок“, за да не разберат какво ги е спряло.
  if (clean(body.website, 100)) return json({ ok: true }); // капан
  if (!(Number(body.elapsed) >= 3000)) return json({ ok: true }); // по-бързо от човек или без скрипта на страницата

  const data = {
    name: clean(body.name, 80).replace(/\n/g, " "),
    phone: clean(body.phone, 20),
    date: /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : "",
    time: ["Сутрин", "Обед", "Следобед"].includes(body.time) ? body.time : "Без значение",
    who: ["Възрастен", "Дете", "Курс от 10 процедури"].includes(body.who) ? body.who : "—",
    note: clean(body.note, 500),
    english: body.lang === "en", // заявка от английската версия (/en/contact)
  };
  if (data.name.length < 2 || !/^[+0-9][0-9 ()\-]{6,19}$/.test(data.phone)) {
    return json({ ok: false, error: "invalid" }, 400);
  }
  if (looksLikeSpam(`${data.name} ${data.note}`)) return json({ ok: true });

  if (turnstileOn(env) && !(await turnstileOk(env.TURNSTILE_SECRET, body.token, request))) {
    return json({ ok: false, error: "captcha" }, 403);
  }

  const dateBg = data.date ? data.date.split("-").reverse().join(".") : "без значение";
  const text = [
    "Нова заявка за час от сайта barokamera-varna.com",
    "",
    `Име: ${data.name}`,
    `Телефон: ${data.phone}`,
    `Предпочитан ден: ${dateBg}`,
    `Част от деня: ${data.time}`,
    `Процедура за: ${data.who}`,
    data.english ? "Език: английски (заявката е от английската версия на сайта)" : null,
    data.note ? `Бележка: ${data.note}` : null,
    "",
    `Изпратена: ${new Date().toLocaleString("bg-BG", { timeZone: "Europe/Sofia" })}`,
  ]
    .filter((l) => l !== null)
    .join("\r\n");

  try {
    const raw = buildMime({
      from: env.CONTACT_FROM,
      fromName: "Сайт barokamera-varna.com",
      to: env.CONTACT_TO,
      subject: `Заявка за час${data.english ? " (EN)" : ""}: ${data.name}, ${data.phone}`,
      text,
    });
    await env.MAIL.send(new EmailMessage(env.CONTACT_FROM, env.CONTACT_TO, raw));
  } catch (e) {
    console.error("send failed:", e && e.message ? e.message : e);
    return json({ ok: false, error: "send_failed" }, 502);
  }
  return json({ ok: true });
}

// Просто текстово писмо в UTF-8 (без външни библиотеки).
function b64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
const encWord = (s) => `=?UTF-8?B?${b64(s)}?=`;

function buildMime({ from, fromName, to, subject, text }) {
  const body = b64(text).replace(/.{1,76}/g, "$&\r\n");
  const host = from.split("@")[1] || SITE;
  return [
    `From: ${encWord(fromName)} <${from}>`,
    `To: <${to}>`,
    `Subject: ${encWord(subject)}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${host}>`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}
