// Форма „Запишете час“ — показва се само когато е включена в Cloudflare (FORM_ENABLED = 1).
(function () {
  var form = document.getElementById("bookingForm");
  var fallback = document.getElementById("bookingFallback");
  if (!form) return;
  var statusEl = document.getElementById("formStatus");
  var submitBtn = form.querySelector(".booking-submit");
  var turnstileOn = false;
  var startedAt = Date.now();

  // минимална дата = днес
  var d = document.getElementById("f-date");
  if (d) {
    var t = new Date();
    d.min = t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
  }

  fetch("/api/config", { headers: { accept: "application/json" } })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (cfg) {
      if (!cfg || !cfg.form) return;
      fallback.hidden = true;
      fallback.style.display = "none";
      form.hidden = false;
      startedAt = Date.now();
      if (cfg.turnstileSiteKey) {
        turnstileOn = true;
        window.onTurnstileLoad = function () {
          window.turnstile.render("#turnstileBox", { sitekey: cfg.turnstileSiteKey, language: "bg", appearance: "interaction-only", size: "flexible" });
        };
        var s = document.createElement("script");
        s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit";
        s.async = true;
        document.head.appendChild(s);
      }
    })
    .catch(function () { /* остава резервният вариант с телефоните */ });

  function setStatus(msg, cls) {
    statusEl.textContent = msg;
    statusEl.className = "form-status" + (cls ? " " + cls : "");
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var name = form.name.value.trim();
    var phone = form.phone.value.trim();
    form.name.classList.toggle("invalid", name.length < 2);
    var phoneOk = /^[+0-9][0-9 ()\-]{6,19}$/.test(phone);
    form.phone.classList.toggle("invalid", !phoneOk);
    if (name.length < 2 || !phoneOk) { setStatus("Моля, попълнете име и валиден телефон.", "err"); return; }
    if (!form.consent.checked) { setStatus("Моля, потвърдете съгласието за обработка на данните.", "err"); return; }

    var data = {
      name: name,
      phone: phone,
      date: form.date.value,
      time: form.time.value,
      who: (form.querySelector("input[name=who]:checked") || {}).value || "",
      note: form.note.value.trim(),
      website: form.website.value,
      elapsed: Date.now() - startedAt,
      token: turnstileOn ? (form.querySelector("[name='cf-turnstile-response']") || {}).value || "" : ""
    };
    if (turnstileOn && !data.token) { setStatus("Моля, изчакайте проверката срещу спам.", "err"); return; }

    submitBtn.disabled = true;
    setStatus("Изпращане…");
    fetch("/api/zapis", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data)
    })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (res.ok && res.j.ok) {
          form.outerHTML =
            '<div class="booking-done"><h3>Благодарим!</h3><p>Заявката е изпратена. Ще ви се обадим, за да потвърдим часа.</p>' +
            '<p>При спешност: <a href="tel:0887826832">0887 826 832</a></p></div>';
        } else {
          throw new Error(res.j.error || "fail");
        }
      })
      .catch(function () {
        submitBtn.disabled = false;
        if (turnstileOn && window.turnstile) window.turnstile.reset();
        setStatus("Заявката не можа да бъде изпратена. Моля, обадете се на 0887 826 832.", "err");
      });
  });
})();
