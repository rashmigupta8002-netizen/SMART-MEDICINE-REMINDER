// MediMate frontend: data is saved in MongoDB through the server
const $ = (id) => document.getElementById(id);

let medicines = [];
let history = [];
let profile = {};
const settings = { lang: "en", repeat: "10", consent: false, careName: "", carePhone: "" };
let currentUser = null;
let saving = Promise.resolve();
const notified = new Set();
let worker = null;

const SLOTS = [
  { key: "morning", time: "08:00", from: "00:00" },
  { key: "afternoon", time: "13:00", from: "12:00" },
  { key: "evening", time: "18:00", from: "17:00" },
  { key: "night", time: "21:00", from: "20:00" },
];
const MISSED_AFTER = 60; // minutes after which an untaken dose counts as missed

async function request(url, method = "GET", body) {
  const response = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

// Saves are sent one after another so an older one never overwrites a newer one
function save() {
  const data = JSON.parse(JSON.stringify({ medicines, history, profile, settings }));
  saving = saving.then(() => request("/api/data", "PUT", data)).catch(() => showToast(t("notSaved")));
}

/* ---------- Helpers ---------- */
const t = (key) => TEXT[key][LANGS[settings.lang]];
const locale = () => `${settings.lang}-IN`;
const dateKey = (date = new Date()) => date.toLocaleDateString("en-CA");
const nowTime = () => new Date().toTimeString().slice(0, 5);
const minutesSince = (date, time) => (Date.now() - new Date(`${date}T${time}`)) / 60000;
const formatTime = (time) => new Date(`2000-01-01T${time}`).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const slotOf = (time) => SLOTS.filter((s) => time >= s.from).pop().key;
const findDose = (id, time, date = dateKey()) => history.find((d) => d.medicineId === id && d.time === time && d.date === date);
const allDoses = () => medicines
  .flatMap((m) => m.times.map((time) => ({ medicine: m, time })))
  .sort((a, b) => a.time.localeCompare(b.time));
const daysToExpiry = (m) => (m.expiry ? Math.round((new Date(m.expiry) - new Date(dateKey())) / 86400000) : null);
const isExpired = (m) => m.expiry && daysToExpiry(m) < 0;
const activeDoses = () => allDoses().filter((d) => !isExpired(d.medicine)); // expired ones are not counted
const isPending = (d) => !findDose(d.medicine.id, d.time);

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function button(text, style, onClick) {
  const btn = element("button", text, `btn ${style}`);
  btn.type = "button";
  btn.addEventListener("click", onClick);
  return btn;
}

function link(text, href, style) {
  const a = element("a", text, `btn ${style}`);
  a.href = href;
  a.target = href.startsWith("http") ? "_blank" : "";
  return a;
}

function showToast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => $("toast").classList.remove("show"), 2500);
}

function update() { save(); render(); }

/* ---------- Medicines ---------- */
function addMedicine(event) {
  event.preventDefault();
  const ticked = [...document.querySelectorAll("#slotInputs input[type=checkbox]:checked")];
  const times = [...new Set(ticked.map((box) => $(`time-${box.value}`).value).filter(Boolean))];
  const name = $("name").value.trim();
  const dose = $("dose").value.trim();
  if (!name || !dose) return;
  if (!times.length) return showToast(t("pickSlot"));
  medicines.push({
    id: Date.now(), name, dose, times, food: $("food").value,
    perDose: Number($("perDose").value) || 1,
    stock: $("stock").value === "" ? null : Number($("stock").value),
  });
  $("form").reset();
  update();
  showToast(t("added"));
}

function takeDose(m, time) {
  const used = m.stock === null ? 0 : Math.min(m.stock, m.perDose || 1);
  if (used) m.stock -= used;
  history.push({ medicineId: m.id, name: m.name, dose: m.dose, time, date: dateKey(), takenAt: nowTime(), used });
  update();
  showToast(`${m.name} ✅`);
}

function undoDose(m, time) {
  const record = findDose(m.id, time);
  if (record.used) m.stock += record.used;
  history = history.filter((d) => d !== record);
  update();
}

function deleteMedicine(m) {
  if (!confirm(t("confirm"))) return;
  medicines = medicines.filter((x) => x.id !== m.id);
  update();
}

// Smart refill prediction: days left = tablets / tablets used per day
const daysLeft = (m) => Math.floor(m.stock / ((m.perDose || 1) * m.times.length));

function renderDose({ medicine: m, time }) {
  const record = findDose(m.id, time);
  const due = !record && time <= nowTime() && !isExpired(m);
  const item = element("div", "", `item ${record ? "taken" : due ? "due" : ""}`);
  const info = element("div");
  info.append(
    element("strong", `${m.name} (${m.dose})`),
    element("small", `⏰ ${formatTime(time)} · ${TEXT[m.food] ? t(m.food) : m.food}`),
    element("small", record ? `${t("takenAt")} ${formatTime(record.takenAt)}` : isExpired(m) ? "" : t(due ? "due" : "upcoming"))
  );
  const actions = element("div", "", "actions");
  actions.append(
    record ? button(t("undo"), "light undo", () => undoDose(m, time)) : button(t("take"), "success", () => takeDose(m, time)),
    button("🗑", "light", () => deleteMedicine(m))
  );
  item.append(info);
  if (m.stock !== null) {
    const days = daysLeft(m);
    info.append(element("small", `📦 ${m.stock} ${t("left")}, ${t("lasts").replace("{n}", days)}`));
    if (days <= 5) {
      info.append(element("small", `🛒 ${t("refill")}`, "low"));
      actions.append(button(t("addStock"), "light", () => { m.stock += 10; update(); }));
    }
  }
  if (m.mfg) info.append(element("small", `${t("mfg")}: ${m.mfg}`));
  if (m.expiry) {
    info.append(element("small", `${t("expiry")}: ${m.expiry}`));
    if (isExpired(m)) {
      info.append(element("small", t("expired"), "low"));
      if (!record) actions.querySelector(".success").remove();
    } else if (daysToExpiry(m) <= 30) {
      info.append(element("small", t("expiresIn").replace("{n}", daysToExpiry(m)), "low"));
    }
  }
  item.append(actions);
  return item;
}

function renderExpiry() {
  const list = medicines.filter((m) => m.expiry && daysToExpiry(m) <= 30);
  $("expiryAlert").hidden = !list.length;
  $("expiryAlert").replaceChildren(...list.map((m) =>
    element("p", `${m.name}: ${isExpired(m) ? t("expired") : t("expiresIn").replace("{n}", daysToExpiry(m))}`)));
}

function saveExpiry(event) {
  event.preventDefault();
  const medicine = medicines.find((m) => String(m.id) === $("expiryMed").value);
  const mfg = $("mfg").value;
  const expiry = $("expiry").value;
  if (!medicine) return showToast(t("addFirst"));
  if (mfg > dateKey() || (mfg && expiry <= mfg)) return showToast(t("badDates"));
  Object.assign(medicine, { mfg, expiry });
  $("expiryForm").reset();
  update();
  showToast(t("saved"));
}

function renderExpiryTracker() {
  const select = $("expiryMed");
  const names = medicines.map((m) => `${m.id}:${m.name}`).join();
  // rebuild the dropdown only when the medicines change, so the selection is kept
  if (select.dataset.names !== names) {
    const chosen = select.value;
    select.replaceChildren(...medicines.map((m) => new Option(m.name, m.id)));
    if (medicines.some((m) => String(m.id) === chosen)) select.value = chosen;
    select.dataset.names = names;
  }
  $("expiryList").replaceChildren(...medicines.map((m) => {
    const status = !m.expiry ? t("noDate")
      : isExpired(m) ? t("expired")
      : daysToExpiry(m) <= 30 ? t("expiresIn").replace("{n}", daysToExpiry(m))
      : t("valid");
    const dates = m.expiry ? ` · ${t("mfg")}: ${m.mfg || "-"} · ${t("expiry")}: ${m.expiry}` : "";
    return element("li", `💊 ${m.name}${dates} · ${status}`, isExpired(m) ? "low" : "");
  }));
  if (!medicines.length) $("expiryList").append(element("li", t("addFirst"), "empty"));
}

function renderHome() {
  renderExpiryTracker();
  renderExpiry();
  const doses = allDoses();
  const active = activeDoses();
  const pending = active.filter(isPending);
  const taken = active.length - pending.length;
  const percent = active.length ? Math.round((taken / active.length) * 100) : 0;
  $("percent").textContent = `${percent}%`;
  $("ring").style.setProperty("--value", `${percent}%`);
  $("total").textContent = active.length;
  $("taken").textContent = taken;
  $("pending").textContent = pending.length;

  const next = pending.find((d) => d.time > nowTime());
  $("next").textContent = next ? `${t("next")}: ${next.medicine.name}, ${formatTime(next.time)}` : t("noNext");

  $("board").replaceChildren(...SLOTS.map((slot) => {
    const column = element("div", "", `slot ${slot.key}`);
    const list = doses.filter((d) => slotOf(d.time) === slot.key);
    column.append(element("h3", `${t(slot.key)} (${list.length})`), ...list.map(renderDose));
    if (!list.length) {
      const box = element("div", "", "empty-box");
      const tip = `tip${slot.key[0].toUpperCase()}${slot.key.slice(1)}`;
      box.append(element("p", t(tip)), button(t("addHere"), "light", () => {
        document.querySelector(`#slotInputs input[value=${slot.key}]`).checked = true;
        $("name").focus();
      }));
      column.append(box);
    }
    return column;
  }));
}

/* ---------- Adherence report ---------- */
function dayStats(date) {
  let taken = 0;
  let missed = 0;
  allDoses().forEach(({ medicine: m, time }) => {
    if (findDose(m.id, time, date)) taken++;
    // count as missed only if the medicine already existed at that time
    else if (!(m.expiry && date > m.expiry) && m.id <= new Date(`${date}T${time}`).getTime() && minutesSince(date, time) > MISSED_AFTER) missed++;
  });
  return { taken, missed };
}

const percentOf = ({ taken, missed }) => (taken + missed ? Math.round((taken / (taken + missed)) * 100) : null);

function renderReport() {
  const week = [...Array(7)].map((_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (6 - i));
    return { date, ...dayStats(dateKey(date)) };
  });
  const total = week.reduce((s, d) => ({ taken: s.taken + d.taken, missed: s.missed + d.missed }), { taken: 0, missed: 0 });
  const score = percentOf(total);
  $("score").textContent = score === null ? "--" : `${score}%`;
  $("counts").textContent = `✅ ${t("taken")}: ${total.taken}   ❌ ${t("missed")}: ${total.missed}`;
  $("sampleNote").hidden = !medicines.some((m) => m.sample);

  $("chart").replaceChildren(...week.map((day) => {
    const value = percentOf(day);
    const column = element("div", "", "bar");
    const bar = element("div");
    bar.style.height = `${(value || 0) * 0.7}%`;
    column.append(element("span", value === null ? "--" : `${value}%`), bar,
      element("span", day.date.toLocaleDateString(locale(), { weekday: "short" })));
    return column;
  }));

  const recent = [...history].sort((a, b) => (b.date + b.takenAt).localeCompare(a.date + a.takenAt)).slice(0, 10);
  $("history").replaceChildren(...recent.map((d) =>
    element("li", `✅ ${d.name} (${d.dose}) - ${d.date}, ${formatTime(d.takenAt)}`)));
  if (!recent.length) $("history").append(element("li", t("empty"), "empty"));
}

// Sample week so that the report can be demonstrated. Clearly labelled and removable.
function toggleSample() {
  const sample = medicines.find((m) => m.sample);
  if (sample) {
    medicines = medicines.filter((m) => m !== sample);
    history = history.filter((d) => d.medicineId !== sample.id);
    return update();
  }
  const id = Date.now() - 7 * 86400000;
  medicines.push({ id, name: "Sample medicine", dose: "1 tablet", times: ["08:00", "21:00"], food: "after", perDose: 1, stock: 10, sample: true });
  for (let ago = 6; ago >= 1; ago--) {
    const date = new Date();
    date.setDate(date.getDate() - ago);
    ["08:00", "21:00"].forEach((time, i) => {
      if ((ago === 5 && i === 1) || (ago === 2 && i === 0)) return; // two missed doses
      history.push({ medicineId: id, name: "Sample medicine", dose: "1 tablet", time, date: dateKey(date), takenAt: time, used: 0 });
    });
  }
  update();
}

/* ---------- Caregiver mode ---------- */
const overdue = () => activeDoses().filter((d) => isPending(d) && minutesSince(dateKey(), d.time) >= Number(settings.repeat));

function whatsappLink(missed) {
  let phone = settings.carePhone.replace(/\D/g, "");
  if (phone.length === 10) phone = `91${phone}`;
  const list = missed.map((d) => `${d.medicine.name} (${formatTime(d.time)})`).join(", ");
  const message = `MediMate alert: ${profile.patient || "The patient"} has not marked these medicines as taken today: ${list}`;
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

function renderCare() {
  const view = $("careView");
  if (!settings.consent) return view.replaceChildren(element("p", `🔒 ${t("noConsent")}`, "empty"));
  const doses = activeDoses();
  const missed = overdue();
  view.replaceChildren(
    element("h2", `${t("taken")}: ${doses.length - doses.filter(isPending).length} / ${doses.length}`),
    ...missed.map((d) => element("p", `❌ ${d.medicine.name}, ${formatTime(d.time)}`, "low"))
  );
  if (!missed.length) view.append(element("p", t("allGood")));
  else view.append(link(t("share"), whatsappLink(missed), "success"));
}

/* ---------- Emergency profile ---------- */
function renderProfile() {
  const card = $("profileCard");
  const row = (label, value) => element("p", `${t(label)}: ${value || "-"}`);
  card.replaceChildren(
    element("h2", `🚑 ${profile.patient || t("profile")}`),
    row("allergies", profile.allergies),
    row("contact", `${profile.contact || "-"} ${profile.contactPhone || ""}`),
    row("doctor", `${profile.doctor || "-"} ${profile.doctorPhone || ""}`),
    element("h3", t("meds")),
    ...medicines.filter((m) => !m.sample).map((m) => element("p", `💊 ${m.name} (${m.dose}): ${m.times.map(formatTime).join(", ")}`))
  );
  if (profile.contactPhone) card.append(link(`${t("call")} ${profile.contact || ""}`, `tel:${profile.contactPhone}`, "success"));
  if (profile.doctorPhone) card.append(link(`${t("call")} ${profile.doctor || ""}`, `tel:${profile.doctorPhone}`, "light"));
  card.append(button(t("print"), "light", () => window.print()));
}

/* ---------- Notifications ---------- */
function notify(title, body, tag) {
  if (!("Notification" in window) || Notification.permission !== "granted") return false;
  const options = { body, tag, requireInteraction: true };
  if (worker) worker.showNotification(title, options);
  else try { new Notification(title, options); } catch { return false; }
  return true;
}

function checkReminders() {
  const due = allDoses().filter((d) => isPending(d) && d.time <= nowTime() && !isExpired(d.medicine));
  $("alert").hidden = !due.length;
  $("alert").textContent = `🔔 ${t("timeFor")}: ${due.map((d) => d.medicine.name).join(", ")}`;

  due.forEach(({ medicine: m, time }) => {
    const late = minutesSince(dateKey(), time) >= Number(settings.repeat);
    const tag = `${m.id}-${time}-${dateKey()}-${late ? "again" : "first"}`;
    if (!notified.has(tag) && notify(t(late ? "again" : "timeFor"), `${m.name} (${m.dose}), ${formatTime(time)}`, tag)) {
      notified.add(tag);
    }
  });
}

// Calendar file: the phone's own calendar then reminds even when the website is closed
function downloadCalendar() {
  if (!medicines.length) return showToast(t("empty"));
  const clean = (text) => text.replace(/[\\;,]/g, "\\$&");
  const day = dateKey().replaceAll("-", "");
  const events = allDoses().filter((d) => !d.medicine.sample && !isExpired(d.medicine)).flatMap(({ medicine: m, time }) => [
    "BEGIN:VEVENT", `UID:${m.id}-${time.replace(":", "")}@medimate`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, "")}`,
    `DTSTART:${day}T${time.replace(":", "")}00`, "DURATION:PT10M", "RRULE:FREQ=DAILY",
    `SUMMARY:${clean(`Take ${m.name} (${m.dose})`)}`,
    "BEGIN:VALARM", "TRIGGER:PT0M", "ACTION:DISPLAY", "DESCRIPTION:Medicine reminder", "END:VALARM", "END:VEVENT",
  ]);
  const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MediMate//EN", ...events, "END:VCALENDAR"].join("\r\n");
  const a = element("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/calendar" }));
  a.download = "medimate-reminders.ics";
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------- Screen and setup ---------- */
function translate() {
  document.documentElement.lang = settings.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => (el.textContent = t(el.dataset.i18n)));
  SLOTS.forEach((s) => ($(`label-${s.key}`).textContent = t(s.key)));
  if ("Notification" in window && Notification.permission === "granted") $("notifyBtn").textContent = t("notifyOn");
}

function render() {
  if (!currentUser) return;
  translate();
  $("today").textContent = new Date().toLocaleDateString(locale(), { weekday: "long", day: "numeric", month: "long" });
  renderHome();
  renderReport();
  renderCare();
  renderProfile();
  checkReminders();
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach((tab) => (tab.hidden = tab.id !== name));
  document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
}

SLOTS.forEach((slot) => {
  const row = element("label", "", "slot-row");
  const box = element("input");
  box.type = "checkbox";
  box.value = slot.key;
  const label = element("span");
  label.id = `label-${slot.key}`;
  const time = element("input");
  time.type = "time";
  time.id = `time-${slot.key}`;
  time.defaultValue = slot.time; // stays after the form is reset
  row.append(box, label, time);
  $("slotInputs").append(row);
});

$("form").addEventListener("submit", addMedicine);
$("expiryForm").addEventListener("submit", saveExpiry);
$("calendarBtn").addEventListener("click", downloadCalendar);
$("sampleBtn").addEventListener("click", toggleSample);
document.querySelectorAll("nav button").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.tab)));

const SETTINGS = ["lang", "repeat", "consent", "careName", "carePhone"];
const prop = (input) => (input.type === "checkbox" ? "checked" : "value");
SETTINGS.forEach((id) => {
  const input = $(id);
  input.addEventListener("change", () => { settings[id] = input[prop(input)]; update(); });
});

const profileInputs = [...$("profileForm").querySelectorAll("input")];
$("profileForm").addEventListener("submit", (event) => {
  event.preventDefault();
  profileInputs.forEach((input) => (profile[input.name] = input.value.trim()));
  update();
  showToast(t("saved"));
});

$("notifyBtn").addEventListener("click", async () => {
  const result = "Notification" in window ? await Notification.requestPermission() : "denied";
  if (result !== "granted") return showToast(t("notifyOff"));
  update();
});

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready).then((r) => (worker = r)).catch(() => {});
}

/* ---------- Login and registration ---------- */
let registering = false;

function showAuth() {
  $("loginForm").hidden = registering;
  $("registerForm").hidden = !registering;
  translate();
  $("switchAuth").textContent = t(registering ? "toLogin" : "toRegister");
}

async function openApp() {
  const { user, data } = await request("/api/data");
  currentUser = user;
  medicines = data?.medicines || [];
  history = data?.history || [];
  profile = data?.profile || { patient: user.name };
  Object.assign(settings, data?.settings);
  SETTINGS.forEach((id) => ($(id)[prop($(id))] = settings[id]));
  profileInputs.forEach((input) => (input.value = profile[input.name] || ""));
  $("userName").textContent = `👤 ${user.name}, ${user.age}`;
  $("auth").hidden = true;
  $("app").hidden = false;
  showTab("home");
  render();
}

async function submitAuth(event) {
  event.preventDefault();
  $("authError").textContent = "";
  try {
    const url = registering ? "/api/register" : "/api/login";
    await request(url, "POST", Object.fromEntries(new FormData(event.target)));
    event.target.reset();
    await openApp();
  } catch (error) {
    $("authError").textContent = error.message;
  }
}

$("loginForm").addEventListener("submit", submitAuth);
$("registerForm").addEventListener("submit", submitAuth);
$("switchAuth").addEventListener("click", () => {
  registering = !registering;
  $("authError").textContent = "";
  showAuth();
});
$("logoutBtn").addEventListener("click", async () => {
  await saving;
  await request("/api/logout", "POST", {});
  location.reload();
});

showAuth();
openApp().catch(() => {}); // stays on the login page if not logged in
setInterval(render, 15000); // refresh every 15 seconds
