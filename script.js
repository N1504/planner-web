"use strict";

const dayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "long" });
const shortDayFormat = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short" });
const numericDayFormat = new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit" });
const monthFormat = new Intl.DateTimeFormat("ru-RU", { month: "long", year: "numeric" });
const weekdayFormat = new Intl.DateTimeFormat("ru-RU", { weekday: "long" });
const fullDateFormat = new Intl.DateTimeFormat("ru-RU", { dateStyle: "full" });
const moneyFormat = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB" });
const amountFormat = new Intl.NumberFormat("ru-RU", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const backupFormat = "planner-backup";
const backupVersion = 3;
const driveClientId = "78089335740-prkju5b5ltcelm5rgegr2260thhclek2.apps.googleusercontent.com";
const driveScope = "https://www.googleapis.com/auth/drive.appdata";
const driveApi = "https://www.googleapis.com";
const cloudPreferenceKey = `planner:${location.pathname}:cloud-backup`;
const cloudBackup = { settings: readCloudSettings(), busy: false, access: null, library: null, status: "" };
const maxAmountCents = 99999999999999;
const weekdayLabels = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const entryTypes = {
  task: { add: "Добавить дело", edit: "Изменить дело", label: "Дело" },
  appointment: { add: "Добавить запись", edit: "Изменить запись", label: "Запись" },
  payment: { add: "Добавить платёж", edit: "Изменить платёж", label: "Платёж" },
};

let entries = [];
let paymentSeries = [];
let revision = 0;
let databasePromise;
let storageReady = false;
let dialogState;
let dataState;
let displayedToday;
let draggedEntry;
let dropTarget;
let touchDrag;
const dragEntries = new WeakMap();
let statusSaving = false;
let selectedDate = localDate(new Date());
let view = "month";
let section = "all";

const content = document.querySelector("#calendar-content");
const monthGridResize = new ResizeObserver(([{ target }]) => fitMonthPreviews(target));
const planner = document.querySelector(".planner");
const period = document.querySelector("#period");
const previousButton = document.querySelector("#previous");
const nextButton = document.querySelector("#next");
const viewButtons = document.querySelectorAll("[data-view]");
const sectionButtons = document.querySelectorAll("[data-section]");
const addButton = document.querySelector("#add-entry");
const storageProblem = document.querySelector("#storage-problem");
const retryStorage = document.querySelector("#retry-storage");
const actionStatus = document.querySelector("#action-status");
const dialog = document.querySelector("#entry-dialog");
const dialogTitle = document.querySelector("#dialog-title");
const dialogNotice = document.querySelector("#dialog-notice");
const reloadButton = document.querySelector("#reload-data");
const form = document.querySelector("#entry-form");
const formFields = form.elements;
const noteInput = formFields.namedItem("note");
const entryType = document.querySelector("#entry-type");
const saveButton = document.querySelector("#save-entry");
const detailPanel = document.querySelector("#entry-details");
const deletePanel = document.querySelector("#delete-confirmation");
const confirmDelete = document.querySelector("#delete-entry");
const cancelDelete = document.querySelector("#cancel-delete");
const moveButton = document.querySelector("#move-task");
const moveForm = document.querySelector("#move-form");
const moveOptions = document.querySelector("#move-options");
const moveDate = document.querySelector("#move-date");
const submitMove = document.querySelector("#submit-move");
const cancelMove = document.querySelector("#cancel-move");
const repeatFields = document.querySelector("#repeat-fields");
const repeatCheckbox = document.querySelector("#payment-repeat");
const stopRepeat = document.querySelector("#stop-repeat");
const stopPanel = document.querySelector("#stop-confirmation");
const confirmStop = document.querySelector("#confirm-stop");
const cancelStop = document.querySelector("#cancel-stop");
const deleteButton = document.querySelector("#ask-delete");
const editButton = document.querySelector("#edit-entry");
const dataButton = document.querySelector("#open-data");
const dataDialog = document.querySelector("#data-dialog");
const dataNotice = document.querySelector("#data-notice");
const backupOptions = document.querySelector("#backup-options");
const downloadBackupButton = document.querySelector("#download-backup");
const chooseBackupButton = document.querySelector("#choose-backup");
const backupFile = document.querySelector("#backup-file");
const restorePanel = document.querySelector("#restore-confirmation");
const restoreButton = document.querySelector("#confirm-restore");
const cancelRestore = document.querySelector("#cancel-restore");
const reloadBeforeRestore = document.querySelector("#reload-before-restore");
const saveCloudButton = document.querySelector("#save-cloud-backup");
const restoreCloudButton = document.querySelector("#restore-cloud-backup");
const cloudAutoCheck = document.querySelector("#cloud-auto-backup");
const cloudBackupStatus = document.querySelector("#cloud-backup-status");
const cloudVersionChoice = document.querySelector("#cloud-version-choice");
const cloudVersionSelect = document.querySelector("#cloud-backup-version");

function calendarDate(year, month, day) {
  const date = new Date(2000, 0, 1);
  date.setFullYear(year, month, day);
  return date;
}

function localDate(date) {
  return calendarDate(date.getFullYear(), date.getMonth(), date.getDate());
}

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${String(date.getFullYear()).padStart(4, "0")}-${month}-${day}`;
}

function addDays(date, days) {
  return calendarDate(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function startOfWeek(date) {
  return addDays(date, -((date.getDay() + 6) % 7));
}

function capitalize(text) {
  return text[0].toUpperCase() + text.slice(1);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(`planner:${location.pathname}`, 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore("planner");
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error("База данных занята другой вкладкой"));
      };
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) {
          database.close();
          return;
        }
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        resolve(database);
      };
    }).catch(error => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

async function readOrWriteSnapshot(write, expectedRevision) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("planner", write ? "readwrite" : "readonly");
    const store = transaction.objectStore("planner");
    const request = store.get("current");
    let result;
    let writeError;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(writeError ?? transaction.error ?? new Error("Запись прервана"));
    request.onsuccess = () => {
      const snapshot = request.result ?? { revision: 0, entries: [], paymentSeries: [] };
      if (!write) {
        result = snapshot;
        return;
      }
      if (snapshot.revision !== expectedRevision) {
        result = null;
        return;
      }
      try {
        result = { ...write(snapshot), revision: snapshot.revision + 1 };
        store.put(result, "current");
      } catch (error) {
        writeError = error;
        transaction.abort();
      }
    };
  });
}

function useSnapshot(snapshot) {
  entries = snapshot.entries;
  paymentSeries = snapshot.paymentSeries ?? [];
  revision = snapshot.revision;
}

async function loadCalendar() {
  retryStorage.disabled = true;
  try {
    useSnapshot(await readOrWriteSnapshot());
    storageReady = true;
    storageProblem.hidden = true;
    addButton.disabled = false;
    dataButton.disabled = false;
    renderCalendar();
  } catch {
    storageProblem.querySelector("p").textContent = "Не удалось загрузить данные планировщика.";
    retryStorage.hidden = false;
    storageProblem.hidden = false;
  } finally {
    retryStorage.disabled = false;
  }
}

function calendarMonth(date) {
  return date.getFullYear() * 12 + date.getMonth();
}

function monthIndex(dateKeyValue) {
  return Number(dateKeyValue.slice(0, 4)) * 12 + Number(dateKeyValue.slice(5, 7)) - 1;
}

function dateInMonth(month, day) {
  const year = Math.floor(month / 12);
  const monthOfYear = month % 12;
  const lastDay = calendarDate(year, monthOfYear + 1, 0).getDate();
  return calendarDate(year, monthOfYear, Math.min(day ?? lastDay, lastDay));
}

function seriesPayment(series, month) {
  if (!series || month < monthIndex(series.startDate) || month >= (series.stopMonth ?? Infinity)) return null;
  const terms = series.changes?.findLast(change => change.fromMonth <= month) ?? series;
  const scheduled = dateKey(dateInMonth(month, terms.day));
  if (terms === series && scheduled < series.startDate) return null;
  const moved = series.moves?.find(move => move.month === month);
  if (moved?.date === null) return null;
  const date = moved?.date ?? scheduled;
  return {
    id: `${series.id}:${month}`,
    section: "payment",
    seriesId: series.id,
    month,
    date,
    title: terms.title,
    time: terms.time,
    note: terms.note,
    amountCents: terms.amountCents,
    day: terms.day,
    paid: Boolean(series.paidMonths?.includes(month)),
  };
}

function repeatPayments(firstDate, lastDate) {
  const payments = [];
  const firstMonth = monthIndex(firstDate);
  const lastMonth = monthIndex(lastDate);
  for (const series of paymentSeries) {
    const start = Math.max(firstMonth, monthIndex(series.startDate));
    const end = Math.min(lastMonth, (series.stopMonth ?? Infinity) - 1);
    for (let month = start; month <= end; month++) {
      const payment = seriesPayment(series, month);
      if (payment && payment.date >= firstDate && payment.date <= lastDate) payments.push(payment);
    }
    for (const move of series.moves ?? []) {
      if ((move.month < start || move.month > end) && move.date >= firstDate && move.date <= lastDate) {
        const payment = seriesPayment(series, move.month);
        if (payment) payments.push(payment);
      }
    }
  }
  return payments;
}

function visibleEntries(first, last) {
  const byDate = new Map();
  const repeating = section === "all" || section === "payment" ? repeatPayments(dateKey(first), dateKey(last)) : [];
  for (const entry of [...entries, ...repeating]) {
    if (section !== "all" && entry.section !== section) continue;
    if (!byDate.has(entry.date)) byDate.set(entry.date, []);
    byDate.get(entry.date).push(entry);
  }
  return byDate;
}

function entriesByTime(entries) {
  return [...entries].sort((first, second) => (first.time || "").localeCompare(second.time || ""));
}

function isEntryClosed(entry) {
  return Boolean(entry.section === "task" ? entry.completed : entry.section === "payment" && entry.paid);
}

function enableEntryDrag(node, entry) {
  if (!entry.id) return;
  dragEntries.set(node, entry);
  node.draggable = !matchMedia("(hover: none) and (pointer: coarse)").matches;
  node.addEventListener("dragstart", event => {
    if (dialogState?.busy || touchDrag) {
      event.preventDefault();
      return;
    }
    draggedEntry = entry;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", entry.id);
  });
  node.addEventListener("dragend", clearEntryDrag);
}

function entryList(dayEntries) {
  const list = element("ul", "entries");
  for (const entry of entriesByTime(dayEntries)) {
    const row = element("li", "entry-row");
    row.dataset.kind = entry.section;
    const button = element("button", "entry-button");
    button.type = "button";
    button.dataset.entryId = entry.id;
    enableEntryDrag(row, entry);
    button.append(element("span", "entry-name", entry.title));
    const meta = [];
    if (entry.time) meta.push(entry.time);
    if (entry.place) meta.push(entry.place);
    if (meta.length) button.append(" ", element("span", "entry-meta", meta.join(" · ")));
    if (entry.note) button.append(" ", element("span", "entry-meta", `(${entry.note})`));
    button.addEventListener("click", () => openDetails(entry, button));
    row.append(button);
    if (entry.id && entry.section !== "appointment") {
      const task = entry.section === "task";
      const checked = isEntryClosed(entry);
      const label = element("label", "entry-status");
      const checkbox = element("input", "entry-status-input");
      checkbox.type = "checkbox";
      checkbox.checked = checked;
      const status = task ? "Сделано" : "Оплачено";
      checkbox.setAttribute("aria-label", `${status} — ${entry.title}`);
      label.append(checkbox, element("span", "", status));
      row.classList.add("entry-row-status");
      row.classList.toggle("entry-closed", checked);
      row.append(label);
      checkbox.addEventListener("change", () => changeEntryStatus(entry, checkbox, checked));
    }
    list.append(row);
  }
  return list;
}

function addDayButton(date) {
  const button = element("button", "day-add", "+");
  button.type = "button";
  button.disabled = !storageReady;
  button.setAttribute("aria-label", `Добавить на ${dayFormat.format(date)}`);
  button.addEventListener("click", () => openNewEntry(date, button));
  return button;
}

function dateButton(date, today, className) {
  const button = element("button", className);
  button.type = "button";
  button.dataset.date = dateKey(date);
  button.setAttribute("aria-label", fullDateFormat.format(date));
  button.setAttribute("aria-pressed", String(button.dataset.date === dateKey(selectedDate)));
  if (button.dataset.date === today) button.setAttribute("aria-current", "date");
  button.addEventListener("click", () => {
    selectedDate = date;
    renderCalendar();
    content.querySelector(`[data-date="${dateKey(date)}"]`).focus();
  });
  return button;
}

function weekCard(date, today, dayEntries) {
  const isToday = dateKey(date) === today;
  const card = element("div", isToday ? "day day-today" : "day");
  card.dataset.dropDate = dateKey(date);
  const button = dateButton(date, today, "day-button");
  const weekday = capitalize(weekdayFormat.format(date));
  const name = element("span", "day-name");
  if (isToday) {
    const short = weekdayLabels[(date.getDay() + 6) % 7];
    name.append(
      element("span", "today-full", `Сегодня · ${weekday}`),
      element("span", "today-compact", `Сегодня · ${short}`),
    );
  } else name.textContent = weekday;
  button.append(
    name,
    element("time", "day-date", dayFormat.format(date))
  );
  button.querySelector("time").dateTime = dateKey(date);
  const header = element("div", "day-header");
  header.append(button, addDayButton(date));
  card.append(header);
  if (dayEntries.length) card.append(entryList(dayEntries));
  else if (isToday) card.append(element("p", "empty", "На сегодня ничего не запланировано"));
  return card;
}

function showPeriodLabel(full, compact = full) {
  period.setAttribute("aria-label", full);
  period.replaceChildren(element("span", "period-full", full), element("span", "period-compact", compact));
}

function renderWeek(today, first, last, byDate) {
  const sameMonth = first.getMonth() === last.getMonth();
  const startLabel = sameMonth ? first.getDate() : dayFormat.format(first);
  const startYear = first.getFullYear() === last.getFullYear() ? "" : ` ${first.getFullYear()}`;
  const compact = sameMonth
    ? `${first.getDate()}–${shortDayFormat.format(last)}`
    : `${numericDayFormat.format(first)}–${numericDayFormat.format(last)}`;
  showPeriodLabel(
    `${startLabel}${startYear} – ${dayFormat.format(last)} ${last.getFullYear()}`,
    compact
  );

  const week = element("div", "week");
  const otherDays = element("div", "week-days");
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const key = dateKey(date);
    const card = weekCard(date, today, byDate.get(key) ?? []);
    if (key === today) {
      week.classList.add("week-with-today");
      week.append(card);
    } else {
      otherDays.append(card);
    }
  }
  week.append(otherDays);
  content.replaceChildren(week);
}

function fitMonthPreviews(grid) {
  const cells = [...grid.querySelectorAll(".month-day.has-entries")];
  const layouts = cells.map(cell => {
    const previews = cell.querySelector(".month-previews");
    const style = getComputedStyle(cell);
    const gap = parseFloat(getComputedStyle(previews).rowGap);
    const line = parseFloat(getComputedStyle(previews.firstElementChild).lineHeight);
    const dateHeight = cell.querySelector(".month-number").getBoundingClientRect().height;
    const available = cell.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      - dateHeight - parseFloat(style.rowGap);
    const visible = Math.max(0, Math.min(previews.children.length, Math.floor((available + gap + 1) / (line + gap))));
    return { previews, visible, more: cell.querySelector(".month-more") };
  });
  for (const { previews, visible, more } of layouts) {
    for (const [index, preview] of [...previews.children].entries()) preview.hidden = index >= visible;
    const remaining = Number(more.dataset.total) - visible;
    more.hidden = remaining === 0;
    more.textContent = remaining ? `+${remaining}` : "";
  }
}

function renderMonth(today, first, last, byDate) {
  const monthLabel = capitalize(monthFormat.format(first));
  showPeriodLabel(monthLabel, monthLabel.replace(/\sг\.$/, ""));

  const grid = element("div", "month-grid");
  for (const label of weekdayLabels) grid.append(element("span", "weekday", label));
  for (let date = startOfWeek(first); date < first; date = addDays(date, 1)) {
    grid.append(element("span", "outside-month"));
  }
  for (let date = first; date <= last; date = addDays(date, 1)) {
    const button = dateButton(date, today, "month-day");
    button.dataset.dropDate = dateKey(date);
    button.append(element("span", "month-number", date.getDate()));
    const dayEntries = byDate.get(dateKey(date));
    if (dayEntries) {
      button.classList.add("has-entries");
      button.setAttribute("aria-description", `Пунктов в этот день — ${dayEntries.length}`);
      const previews = element("span", "month-previews");
      for (const entry of entriesByTime(dayEntries).slice(0, 4)) {
        const preview = element("span", "month-preview", entry.title);
        preview.dataset.kind = entry.section;
        preview.classList.toggle("entry-closed", isEntryClosed(entry));
        enableEntryDrag(preview, entry);
        previews.append(preview);
      }
      const remaining = dayEntries.length - previews.children.length;
      const more = element("span", "month-more", remaining ? `+${remaining}` : "");
      more.dataset.total = dayEntries.length;
      more.hidden = remaining === 0;
      button.append(previews, more);
    }
    grid.append(button);
  }

  const details = element("section", "day-details");
  const heading = element("h3", "", capitalize(fullDateFormat.format(selectedDate)));
  heading.id = "selected-day";
  details.setAttribute("aria-labelledby", heading.id);
  details.setAttribute("aria-live", "polite");
  const dayEntries = byDate.get(dateKey(selectedDate));
  const header = element("div", "day-header");
  header.append(heading, addDayButton(selectedDate));
  details.append(header);
  if (dayEntries) details.append(entryList(dayEntries));
  else details.append(element("p", "empty", "Ничего не запланировано"));
  content.replaceChildren(grid, details);
  monthGridResize.observe(grid);
}

function periodBounds(date) {
  if (view === "week") {
    const first = startOfWeek(date);
    return { first, last: addDays(first, 6) };
  }
  const month = calendarMonth(date);
  return { first: dateInMonth(month, 1), last: dateInMonth(month) };
}

function renderCalendar() {
  monthGridResize.disconnect();
  const today = dateKey(new Date());
  displayedToday = today;
  planner.dataset.calendarView = view;
  const { first, last } = periodBounds(selectedDate);
  const byDate = visibleEntries(first, last);
  viewButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
  sectionButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.section === section)));
  previousButton.setAttribute("aria-label", view === "week" ? "Предыдущая неделя" : "Предыдущий месяц");
  nextButton.setAttribute("aria-label", view === "week" ? "Следующая неделя" : "Следующий месяц");
  if (view === "week") renderWeek(today, first, last, byDate);
  else renderMonth(today, first, last, byDate);
}

function movePeriod(direction) {
  const adjacent = view === "week"
    ? addDays(selectedDate, direction * 7)
    : dateInMonth(calendarMonth(selectedDate) + direction, 1);
  const { first, last } = periodBounds(adjacent);
  const today = localDate(new Date());
  selectedDate = today >= first && today <= last ? today : first;
  renderCalendar();
}

function showDialogPanel(mode, title, open = true) {
  dialogState.mode = mode;
  dialogTitle.textContent = title;
  form.hidden = mode !== "edit";
  detailPanel.hidden = mode !== "details";
  deletePanel.hidden = mode !== "delete";
  moveForm.hidden = mode !== "move";
  stopPanel.hidden = mode !== "stop";
  setDialogNotice("");
  updateDialogControls();
  if (open && !dialog.open) dialog.showModal();
}

function updateDialogControls() {
  const { busy, stale, missing } = dialogState;
  saveButton.disabled = confirmDelete.disabled = moveButton.disabled = submitMove.disabled = busy || stale || missing;
  stopRepeat.disabled = confirmStop.disabled = busy || stale || missing;
  repeatCheckbox.disabled = busy;
  entryType.disabled = busy;
  moveOptions.disabled = busy;
  moveDate.disabled = busy || moveForm.elements.destination.value !== "custom";
  reloadButton.disabled = busy;
  for (const input of form.querySelectorAll("input, textarea")) {
    input.readOnly = busy || (Boolean(dialogState.seriesId) && dialogState.type === "payment" && input.name === "date");
  }
  for (const button of dialog.querySelectorAll("[data-cancel], #cancel-delete, #cancel-move, #cancel-stop")) button.disabled = busy;
  editButton.disabled = deleteButton.disabled = busy || missing;
}

function setDialogNotice(message, canReload = false) {
  dialogNotice.querySelector("p").textContent = message;
  dialogNotice.hidden = !message;
  reloadButton.hidden = !canReload;
}

function closeEntryDialog(focus = dialogState.opener) {
  dialog.close();
  dialogState = undefined;
  (focus?.isConnected ? focus : addButton).focus();
}

function getSeries(id) {
  return paymentSeries.find(series => series.id === id);
}

function showDetails(entry) {
  const fields = document.querySelector("#entry-fields");
  fields.replaceChildren();
  const series = getSeries(entry.seriesId);
  const values = [
    ["Раздел", entryTypes[entry.section].label],
    ["Дата", capitalize(fullDateFormat.format(new Date(`${entry.date}T00:00:00`)))],
    ["Время", entry.time],
    ["Место", entry.place],
    ["Заметка", entry.note],
    ["Сумма", entry.section !== "payment" || entry.amountCents == null ? "" : moneyFormat.format(entry.amountCents / 100)],
  ];
  if (series) {
    values.push(["Повтор", entry.day == null ? "В последний день месяца" : `Каждый месяц, ${entry.day}-го числа`]);
    if (series.stopMonth != null) values.push(["Остановлен с", monthFormat.format(dateInMonth(series.stopMonth, 1))]);
  }
  for (const [label, value] of values) {
    if (value) fields.append(element("dt", "", label), element("dd", "", value));
  }
  moveButton.hidden = false;
  stopRepeat.hidden = !series || series.stopMonth != null;
  showDialogPanel("details", entry.title);
  dialogTitle.focus();
}

function openDetails(entry, opener) {
  if (dialogState?.busy) return;
  dialogState = { id: entry.id, type: entry.section, seriesId: entry.seriesId, month: entry.month, opener };
  showDetails(entry);
}

function formValues(entry) {
  return {
    title: entry?.title ?? "",
    date: entry?.date ?? dateKey(selectedDate),
    time: entry?.time ?? "",
    note: [entry?.note, entry?.place].filter(Boolean).join("\n"),
    amount: entry?.amountCents == null ? "" : amountFormat.format(entry.amountCents / 100),
  };
}

function setFieldError(name, message) {
  const input = formFields.namedItem(name);
  const feedback = document.querySelector(`#${name}-error`);
  feedback.textContent = message;
  feedback.hidden = !message;
  if (message) input.setAttribute("aria-invalid", "true");
  else input.removeAttribute("aria-invalid");
}

function resizeNote() {
  noteInput.style.height = "auto";
  const border = noteInput.offsetHeight - noteInput.clientHeight;
  noteInput.style.height = `${noteInput.scrollHeight + border}px`;
}

function renderEditorType() {
  const isPayment = dialogState.type === "payment";
  document.querySelector("#amount-field").hidden = !isPayment;
  repeatFields.hidden = !isPayment || Boolean(dialogState.seriesId);
  const scope = document.querySelector("#series-edit-scope");
  scope.hidden = !dialogState.seriesId;
  if (dialogState.seriesId) {
    const month = monthFormat.format(dateInMonth(dialogState.month, 1));
    scope.textContent = isPayment ? `Изменения действуют с месяца «${month}» и дальше.`
      : "Категория изменится только у этого платежа. Остальные платежи продолжат повторяться.";
  }
  const type = entryTypes[dialogState.type];
  dialogTitle.textContent = dialogState.id ? type.edit : type.add;
}

function showEditor(values) {
  dialogState.originalValues = values;
  dialogState.originalType = dialogState.type;
  entryType.hidden = false;
  formFields.entryType.value = dialogState.type;
  for (const [name, value] of Object.entries(values)) formFields.namedItem(name).value = value;
  repeatCheckbox.checked = false;
  renderEditorType();
  for (const name of ["title", "date", "time", "amount"]) setFieldError(name, "");
  showDialogPanel("edit", dialogTitle.textContent);
  resizeNote();
  formFields.namedItem("title").focus();
}

function openNewEntry(date, opener) {
  if (dialogState?.busy) return;
  dialogState = { type: section === "all" ? "task" : section, opener };
  showEditor({ ...formValues(), date: dateKey(date) });
}

function currentEntry() {
  if (dialogState.seriesId) return seriesPayment(getSeries(dialogState.seriesId), dialogState.month);
  return entries.find(entry => entry.id === dialogState.id);
}

function parseAmount(text) {
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]+\d{3})+)(?:[.,]\d{1,2})?$/.test(text)) return null;
  const cents = Number(text.replace(/[ \u00a0\u202f]/g, "").replace(",", ".")) * 100;
  if (cents > maxAmountCents) return null;
  return Math.round(cents);
}

function readEntryForm() {
  const data = Object.fromEntries(new FormData(form));
  const title = data.title.trim();
  const isPayment = dialogState.type === "payment";
  const amount = data.amount.trim();
  const amountCents = isPayment && amount ? parseAmount(amount) : null;
  const startValid = formFields.namedItem("date").validity.valid;
  const monthly = !repeatFields.hidden && repeatCheckbox.checked;
  const day = dialogState.seriesId ? currentEntry().day : Number(data.date.slice(-2));
  const errors = {
    title: title ? "" : "Введите название.",
    date: startValid ? "" : "Укажите дату с четырёхзначным годом.",
    time: formFields.namedItem("time").validity.valid ? "" : "Укажите время в часах и минутах.",
    amount: isPayment && amount && amountCents === null ? "Введите сумму от 0 до 999 999 999 999,99 ₽ с точностью до копеек." : "",
  };
  for (const [name, message] of Object.entries(errors)) setFieldError(name, message);
  const firstError = Object.keys(errors).find(name => errors[name]);
  if (firstError) {
    formFields.namedItem(firstError).focus();
    return null;
  }
  const entry = {
    ...currentEntry(),
    id: dialogState.id ?? crypto.randomUUID(),
    section: dialogState.type,
    title,
    date: data.date,
    time: data.time,
    note: data.note.trim(),
    ...(isPayment ? { amountCents } : {}),
  };
  delete entry.place;
  return { entry, monthly, day };
}

async function persistSnapshot(write, onSuccess) {
  dialogState.busy = true;
  updateDialogControls();
  setDialogNotice("");
  try {
    const snapshot = await readOrWriteSnapshot(write, revision);
    if (!snapshot) {
      dialogState.stale = true;
      setDialogNotice("Данные изменились в другой вкладке. Загрузите актуальные данные и повторите действие.", true);
      return;
    }
    useSnapshot(snapshot);
  } catch {
    setDialogNotice("Не удалось сохранить изменения. Попробуйте ещё раз.");
    return;
  } finally {
    dialogState.busy = false;
    updateDialogControls();
    if (dialogState.stale) reloadButton.focus();
  }
  onSuccess();
}

function persistChange(write, onSuccess) {
  return persistSnapshot(snapshot => ({ ...snapshot, entries: write(snapshot.entries) }), onSuccess);
}

function persistSeries(write, onSuccess) {
  return persistSnapshot(snapshot => ({ ...snapshot, paymentSeries: write(snapshot.paymentSeries ?? []) }), onSuccess);
}

async function saveEntry(event) {
  event.preventDefault();
  if (saveButton.disabled) return;
  const values = readEntryForm();
  if (!values) return;
  const { entry, monthly, day } = values;
  if (dialogState.seriesId) {
    const { seriesId, month } = dialogState;
    if (entry.section !== "payment") {
      const { section, title, date, time, note } = entry;
      const detached = { id: crypto.randomUUID(), section, title, date, time, note };
      await persistSnapshot(saved => ({
        ...saved,
        entries: [...saved.entries, detached],
        paymentSeries: saved.paymentSeries.map(series => series.id === seriesId
          ? withOccurrenceMove(series, month, null) : series),
      }), () => showSavedEntry(detached));
      return;
    }
    const { title, amountCents, time, note } = entry;
    const change = { fromMonth: month, title, amountCents, time, note, day };
    await persistSeries(
      saved => saved.map(series => series.id !== seriesId ? series : {
        ...series,
        changes: [...(series.changes ?? []).filter(item => item.fromMonth < month), change],
      }),
      () => showSavedEntry(seriesPayment(getSeries(seriesId), month))
    );
    return;
  }
  if (monthly) {
    const series = {
      id: entry.id, title: entry.title, amountCents: entry.amountCents, time: entry.time, note: entry.note,
      startDate: entry.date, day,
    };
    const month = monthIndex(series.startDate);
    if (entry.paid) series.paidMonths = [month];
    await persistSnapshot(
      saved => ({
        ...saved,
        entries: saved.entries.filter(item => item.id !== entry.id),
        paymentSeries: [...(saved.paymentSeries ?? []), series],
      }),
      () => showSavedEntry(seriesPayment(series, month))
    );
    return;
  }
  const editing = Boolean(dialogState.id);
  await persistChange(
    saved => editing ? saved.map(item => item.id === entry.id ? entry : item) : [...saved, entry],
    () => showSavedEntry(entry)
  );
}

function showSavedEntry(entry) {
  selectedDate = new Date(`${entry.date}T00:00:00`);
  if (section !== "all") section = entry.section;
  renderCalendar();
  closeEntryDialog(calendarEntryFocus(entry));
  actionStatus.textContent = "Сохранено.";
}

function calendarEntryFocus(entry) {
  return content.querySelector(`[data-entry-id="${entry.id}"]`);
}

async function changeEntryStatus(entry, checkbox, previous) {
  if (statusSaving) {
    checkbox.checked = previous;
    return;
  }
  statusSaving = true;
  checkbox.disabled = true;
  const checked = checkbox.checked;
  function change(saved) {
    if (entry.seriesId) {
      const series = saved.paymentSeries.map(item => {
        if (item.id !== entry.seriesId) return item;
        const months = (item.paidMonths ?? []).filter(month => month !== entry.month);
        return { ...item, paidMonths: checked ? [...months, entry.month] : months };
      });
      return { ...saved, paymentSeries: series };
    }
    const name = entry.section === "task" ? "completed" : "paid";
    return { ...saved, entries: saved.entries.map(item => item.id === entry.id ? { ...item, [name]: checked } : item) };
  }
  let message;
  let conflict = false;
  try {
    const snapshot = await readOrWriteSnapshot(change, revision);
    if (!snapshot) {
      conflict = true;
      message = "Данные изменились в другой вкладке. Загрузите актуальные данные и повторите отметку.";
    } else {
      useSnapshot(snapshot);
      const restoreFocus = document.activeElement === checkbox || document.activeElement === document.body;
      renderCalendar();
      if (restoreFocus) {
        calendarEntryFocus(entry)?.closest(".entry-row").querySelector(".entry-status-input")?.focus({ preventScroll: true });
      }
      storageProblem.hidden = true;
      return;
    }
  } catch {
    message = "Не удалось сохранить отметку. Попробуйте ещё раз.";
  } finally {
    statusSaving = false;
    checkbox.disabled = false;
  }
  checkbox.checked = previous;
  storageProblem.querySelector("p").textContent = message;
  retryStorage.hidden = !conflict;
  storageProblem.hidden = false;
}

function showStopRepeat(entry) {
  const month = calendarMonth(new Date()) + 1;
  dialogState.stopMonth = month;
  const first = dateInMonth(month, 1);
  document.querySelector("#stop-prompt").textContent =
    `С ${dayFormat.format(first)} ${first.getFullYear()} года платёж «${entry.title}» перестанет повторяться. Текущий и прошлые платежи сохранятся.`;
  showDialogPanel("stop", "Остановить ежемесячный повтор");
  cancelStop.focus();
}

async function stopSeries() {
  const entry = currentEntry();
  if (confirmStop.disabled || !entry?.seriesId) return;
  if (dialogState.stopMonth !== calendarMonth(new Date()) + 1) {
    showStopRepeat(entry);
    return;
  }
  const stopMonth = dialogState.stopMonth;
  await persistSeries(
    saved => saved.map(series => series.id === entry.seriesId ? { ...series, stopMonth } : series),
    () => {
      renderCalendar();
      closeEntryDialog(calendarEntryFocus(entry));
      actionStatus.textContent = "Ежемесячный повтор остановлен.";
    }
  );
}

function highlightDropTarget(target) {
  if (dropTarget === target) return;
  dropTarget?.classList.remove("drop-target");
  dropTarget = target;
  dropTarget?.classList.add("drop-target");
}

function clearEntryDrag() {
  draggedEntry = undefined;
  highlightDropTarget(null);
}

function entryDropDestination(element) {
  if (!draggedEntry || dialogState?.busy) return null;
  const target = element?.closest("[data-drop-date]");
  return target && draggedEntry.date !== target.dataset.dropDate ? target : null;
}

function dragEntryOver(event) {
  const target = entryDropDestination(event.target);
  highlightDropTarget(target);
  if (!target) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "move";
}

function dropEntry(event) {
  const target = entryDropDestination(event.target);
  const entry = draggedEntry;
  clearEntryDrag();
  if (!target) return;
  event.preventDefault();
  moveDroppedEntry(entry, target.dataset.dropDate);
}

async function moveDroppedEntry(entry, date) {
  const { id, section: type, seriesId, month } = entry;
  dialogState = { id, type, seriesId, month, opener: calendarEntryFocus(entry) };
  showMove(entry, date);
  await transferEntry(entry, date);
  if (dialogState && !dialog.open) {
    dialog.showModal();
    (dialogState.stale ? reloadButton : submitMove).focus();
  }
}

function clearTouchDrag() {
  if (!touchDrag) return;
  clearTimeout(touchDrag.timer);
  touchDrag.source.classList.remove("drag-source");
  touchDrag = undefined;
  clearEntryDrag();
}

function startTouchDrag(event) {
  clearTouchDrag();
  if (event.touches.length !== 1 || dialogState?.busy || event.target.closest(".entry-status")) return;
  const source = event.target.closest(".entry-row[draggable], .month-preview[draggable]");
  const entry = dragEntries.get(source);
  if (!entry) return;
  const { identifier, clientX, clientY } = event.touches[0];
  const drag = { source, identifier, clientX, clientY, active: false };
  drag.timer = setTimeout(() => {
    if (touchDrag !== drag || !source.isConnected) return;
    drag.active = true;
    draggedEntry = entry;
    source.classList.add("drag-source");
  }, 350);
  touchDrag = drag;
}

function updateTouchDrag(event) {
  if (!touchDrag) return;
  const point = [...event.touches].find(touch => touch.identifier === touchDrag.identifier);
  if (!point || event.touches.length !== 1) {
    clearTouchDrag();
    return;
  }
  if (!touchDrag.active) {
    if (Math.hypot(point.clientX - touchDrag.clientX, point.clientY - touchDrag.clientY) > 8) clearTouchDrag();
    return;
  }
  event.preventDefault();
  highlightDropTarget(entryDropDestination(document.elementFromPoint(point.clientX, point.clientY)));
}

function finishTouchDrag(event) {
  if (!touchDrag) return;
  const point = [...event.changedTouches].find(touch => touch.identifier === touchDrag.identifier);
  const entry = draggedEntry;
  const target = touchDrag.active && point
    ? entryDropDestination(document.elementFromPoint(point.clientX, point.clientY))
    : null;
  if (touchDrag.active) event.preventDefault();
  clearTouchDrag();
  if (target) moveDroppedEntry(entry, target.dataset.dropDate);
}

function showMoveSource(entry) {
  const source = document.querySelector("#move-source-date");
  source.dateTime = entry.date;
  source.textContent = fullDateFormat.format(new Date(`${entry.date}T00:00:00`));
}

function showMove(entry, droppedDate) {
  dialogState.moveFromDetails = !droppedDate;
  moveForm.reset();
  if (droppedDate) moveForm.elements.destination.value = "custom";
  moveDate.value = droppedDate ?? entry.date;
  document.querySelector("#move-custom").hidden = !droppedDate;
  showMoveSource(entry);
  showDialogPanel("move", `Перенести «${entry.title}»`, !droppedDate);
  if (!droppedDate) moveOptions.querySelector(":checked").focus();
}

async function moveEntry(event) {
  event.preventDefault();
  const entry = currentEntry();
  if (submitMove.disabled || !entry) return;
  const destination = moveForm.elements.destination.value;
  const date = destination === "custom" ? moveDate.value : dateKey(addDays(new Date(), destination === "tomorrow" ? 1 : 0));
  if (date === entry.date) {
    setDialogNotice("Выберите другую дату переноса.");
    return;
  }
  await transferEntry(entry, date);
}

function withOccurrenceMove(series, month, date) {
  const moves = (series.moves ?? []).filter(move => move.month !== month);
  return { ...series, moves: [...moves, { month, date }] };
}

async function transferEntry(entry, date) {
  const onSuccess = () => {
    selectedDate = new Date(`${date}T00:00:00`);
    renderCalendar();
    closeEntryDialog(calendarEntryFocus(entry));
    actionStatus.textContent = "Пункт перенесён.";
  };
  if (entry.seriesId) {
    await persistSeries(saved => saved.map(series => series.id === entry.seriesId
      ? withOccurrenceMove(series, entry.month, date) : series), onSuccess);
  } else {
    await persistChange(saved => saved.map(item => item.id === entry.id ? { ...item, date } : item), onSuccess);
  }
}

function cancelTaskMove() {
  const entry = currentEntry();
  if (entry && dialogState.moveFromDetails) {
    dialogState.stale = false;
    showDetails(entry);
  } else {
    closeEntryDialog();
  }
}

function showDeleteConfirmation(entry) {
  document.querySelector("#delete-prompt").textContent = entry.seriesId
    ? `Удалить весь повтор «${entry.title}» за все месяцы?`
    : `Удалить «${entry.title}»?`;
  showDialogPanel("delete", "Подтверждение удаления");
  cancelDelete.focus();
}

async function deleteEntry() {
  if (confirmDelete.disabled) return;
  const { id, seriesId } = dialogState;
  const onSuccess = () => {
    renderCalendar();
    closeEntryDialog(addButton);
    actionStatus.textContent = "Удалено.";
  };
  if (seriesId) {
    await persistSeries(saved => saved.filter(item => item.id !== seriesId), onSuccess);
    return;
  }
  await persistChange(
    saved => saved.filter(item => item.id !== id),
    onSuccess
  );
}

async function reloadData() {
  dialogState.busy = true;
  updateDialogControls();
  try {
    useSnapshot(await readOrWriteSnapshot());
    renderCalendar();
    dialogState.stale = false;
    const entry = currentEntry();
    if (dialogState.id && !entry) {
      dialogState.missing = true;
      setDialogNotice(!dialogState.seriesId && getSeries(dialogState.id)
        ? "В другой вкладке для этого платежа уже включили ежемесячный повтор."
        : "Этот пункт больше недоступен. Его могли удалить или остановить повтор в другой вкладке.");
    } else if (dialogState.mode === "delete") {
      showDeleteConfirmation(entry);
      setDialogNotice("Данные обновлены. Проверьте название перед удалением.");
    } else if (dialogState.mode === "move") {
      showMoveSource(entry);
      dialogTitle.textContent = `Перенести «${entry.title}»`;
      setDialogNotice("Данные обновлены. Проверьте дату и повторите перенос.");
    } else if (dialogState.mode === "stop" && getSeries(entry.seriesId)?.stopMonth == null) {
      showStopRepeat(entry);
      setDialogNotice("Данные обновлены. Проверьте месяц остановки повтора.");
    } else if (dialogState.mode === "stop") {
      showDetails(entry);
      setDialogNotice("В другой вкладке повтор уже остановили.");
    } else {
      if (entry) {
        const actual = formValues(entry);
        for (const [name, value] of Object.entries(actual)) {
          const input = formFields.namedItem(name);
          if (input.value === dialogState.originalValues[name]) input.value = value;
        }
        dialogState.originalValues = actual;
        if (dialogState.type === dialogState.originalType) dialogState.type = entry.section;
        dialogState.originalType = entry.section;
        formFields.entryType.value = dialogState.type;
        renderEditorType();
      }
      resizeNote();
      setDialogNotice("Данные обновлены. Проверьте форму и сохраните её снова.");
    }
  } catch {
    setDialogNotice("Не удалось загрузить актуальные данные. Попробуйте ещё раз.", true);
  } finally {
    dialogState.busy = false;
    updateDialogControls();
    if (!dialogState.stale && !dialogState.missing) {
      if (dialogState.mode === "edit") formFields.namedItem("title").focus();
      if (dialogState.mode === "move") moveOptions.querySelector(":checked").focus();
    }
  }
}

function refreshLocalDay() {
  if (dateKey(new Date()) !== displayedToday) renderCalendar();
}

function scheduleDayRefresh() {
  const now = new Date();
  setTimeout(() => {
    refreshLocalDay();
    scheduleDayRefresh();
  }, addDays(now, 1) - now + 50);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBackupDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function hasValidBackupFields(item) {
  return isRecord(item)
    && typeof item.id === "string" && /^[A-Za-z0-9_-]+$/.test(item.id)
    && typeof item.title === "string" && item.title.trim() !== ""
    && (item.time === undefined || (typeof item.time === "string" && /^(?:|(?:[01]\d|2[0-3]):[0-5]\d)$/.test(item.time)))
    && (item.note === undefined || typeof item.note === "string")
    && (item.amountCents == null || (
      Number.isSafeInteger(item.amountCents) && item.amountCents >= 0 && item.amountCents <= maxAmountCents
    ));
}

function isBackupEntry(entry) {
  return hasValidBackupFields(entry)
    && typeof entry.section === "string" && Object.hasOwn(entryTypes, entry.section)
    && isBackupDate(entry.date)
    && (entry.place === undefined || typeof entry.place === "string")
    && (entry.completed === undefined || typeof entry.completed === "boolean")
    && (entry.paid === undefined || typeof entry.paid === "boolean");
}

function isBackupMonth(month) {
  return Number.isInteger(month) && month >= 12 && month <= 120000;
}

function isRepeatDay(day) {
  return day === null || (Number.isInteger(day) && day >= 1 && day <= 31);
}

function isBackupSeries(series) {
  return hasValidBackupFields(series)
    && isBackupDate(series.startDate)
    && isRepeatDay(series.day)
    && (series.stopMonth == null || isBackupMonth(series.stopMonth))
    && (series.paidMonths === undefined || (Array.isArray(series.paidMonths) && series.paidMonths.every(isBackupMonth)))
    && (series.moves === undefined || (Array.isArray(series.moves) && series.moves.every(move =>
      isRecord(move) && isBackupMonth(move.month) && move.month < 120000
      && move.month >= monthIndex(series.startDate) && (move.date === null || isBackupDate(move.date))
    ) && new Set(series.moves.map(move => move.month)).size === series.moves.length))
    && (series.changes === undefined || (Array.isArray(series.changes) && series.changes.every((change, index, changes) =>
      isRecord(change) && hasValidBackupFields({ ...change, id: series.id }) && isRepeatDay(change.day)
      && isBackupMonth(change.fromMonth) && change.fromMonth < 120000
      && change.fromMonth >= monthIndex(series.startDate)
      && (index === 0 || changes[index - 1].fromMonth < change.fromMonth)
    )));
}

function backupFields(item) {
  const { id, title, time, note, amountCents } = item;
  return { id, title, time, note, amountCents };
}

function parseBackup(text) {
  let backup;
  try {
    backup = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("Файл не удалось прочитать как JSON. Выберите копию планировщика.");
  }
  if (!isRecord(backup) || backup.format !== backupFormat) {
    throw new Error("Этот файл не является резервной копией планировщика.");
  }
  if (![1, 2, backupVersion].includes(backup.version)) {
    throw new Error("Эта версия формата резервной копии не поддерживается.");
  }
  if (!Array.isArray(backup.entries) || !backup.entries.every(isBackupEntry)
    || !Array.isArray(backup.paymentSeries) || !backup.paymentSeries.every(isBackupSeries)) {
    throw new Error("В резервной копии есть неверные данные. Выберите другую копию.");
  }
  const ids = [...backup.entries, ...backup.paymentSeries].map(item => item.id);
  if (new Set(ids).size !== ids.length) {
    throw new Error("В резервной копии есть повторяющиеся записи. Выберите другую копию.");
  }
  return {
    entries: backup.entries.map(entry => {
      const { section, date, place, completed, paid } = entry;
      return { ...backupFields(entry), section, date, place, completed, paid };
    }),
    paymentSeries: backup.paymentSeries.map(series => {
      const { startDate, day, stopMonth, paidMonths, moves } = series;
      const changes = series.changes?.map(({ fromMonth, title, time, note, amountCents, day }) =>
        ({ fromMonth, title, time, note, amountCents, day }));
      return { ...backupFields(series), startDate, day, stopMonth, paidMonths, changes, moves };
    }),
  };
}

function setDataNotice(message, reload = false) {
  dataNotice.querySelector("p").textContent = message;
  dataNotice.hidden = !message;
  reloadBeforeRestore.hidden = !reload;
}

function serializeBackup(saved) {
  return JSON.stringify({
    format: backupFormat,
    version: backupVersion,
    entries: saved.entries,
    paymentSeries: saved.paymentSeries ?? [],
  }, null, 2);
}

function readCloudSettings() {
  try {
    return JSON.parse(localStorage.getItem(cloudPreferenceKey)) ?? {};
  } catch {
    return {};
  }
}

function rememberCloudSettings(changes) {
  Object.assign(cloudBackup.settings, changes);
  try {
    localStorage.setItem(cloudPreferenceKey, JSON.stringify(cloudBackup.settings));
  } catch {
    // The current tab can still use the selected settings.
  }
}

function showCloudStatus() {
  const lastSaved = cloudBackup.settings.savedAt;
  const stamp = lastSaved ? `Последняя отправка из этого браузера: ${new Date(lastSaved).toLocaleString("ru-RU")}.` : "";
  cloudBackupStatus.textContent = cloudBackup.status || stamp;
  cloudBackupStatus.hidden = !cloudBackupStatus.textContent;
}

function loadDriveIdentity() {
  if (!cloudBackup.library) {
    cloudBackup.library = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      const failed = () => {
        script.remove();
        reject(new Error("Не удалось загрузить вход в Google. Проверьте интернет."));
      };
      script.addEventListener("load", () => {
        if (globalThis.google?.accounts?.oauth2) resolve();
        else failed();
      }, { once: true });
      script.addEventListener("error", failed, { once: true });
      document.head.append(script);
    }).catch(error => {
      cloudBackup.library = null;
      throw error;
    });
  }
  return cloudBackup.library;
}

function activeDriveAccess() {
  return cloudBackup.access?.expiresAt > Date.now() + 10000 ? cloudBackup.access.token : null;
}

async function driveAccessFromClick() {
  const existing = activeDriveAccess();
  if (existing) return existing;
  if (!globalThis.google?.accounts?.oauth2) {
    if (location.protocol === "file:") {
      throw new Error("Для доступа к Google Диску откройте планировщик на GitHub Pages.");
    }
    await loadDriveIdentity();
    if (navigator.userActivation?.isActive === false) {
      throw new Error("Вход в Google готов. Нажмите ту же кнопку ещё раз.");
    }
  }
  const oauth = globalThis.google.accounts.oauth2;
  return new Promise((resolve, reject) => {
    const requestFailed = () => reject(new Error("Вход в Google не завершён. Повторите действие и проверьте, что окно Google открылось."));
    const client = oauth.initTokenClient({
      client_id: driveClientId,
      scope: driveScope,
      include_granted_scopes: false,
      callback(response) {
        if (response.error || !response.access_token) {
          requestFailed();
          return;
        }
        if (!oauth.hasGrantedAllScopes(response, driveScope)) {
          reject(new Error("Google не предоставил доступ к папке копий."));
          return;
        }
        cloudBackup.access = {
          token: response.access_token,
          expiresAt: Date.now() + Number(response.expires_in) * 1000,
        };
        resolve(cloudBackup.access.token);
      },
      error_callback: requestFailed,
    });
    client.requestAccessToken();
  });
}

async function driveRequest(path, token, options = {}) {
  const response = await fetch(driveApi + path, {
    ...options,
    cache: "no-store",
    headers: { ...options.headers, Authorization: `Bearer ${token}` },
  });
  if (response.status === 401) {
    cloudBackup.access = null;
    throw new Error("Вход в Google истёк. Нажмите кнопку ещё раз, чтобы войти.");
  }
  if (!response.ok) {
    if (response.status === 403) throw new Error("Google Диск не дал доступ к папке копий. Проверьте разрешение в настройках Google.");
    throw new Error("Google Диск не выполнил запрос. Попробуйте ещё раз.");
  }
  return response;
}

async function uploadDriveBackup(saved, token) {
  const now = new Date().toISOString();
  const metadata = {
    name: `planner-backup-${now.replaceAll(":", "-")}.json`,
    parents: ["appDataFolder"],
    appProperties: { plannerBackup: "1" },
  };
  const boundary = `planner-${crypto.randomUUID()}`;
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${serializeBackup(saved)}\r\n--${boundary}--\r\n`,
  ]);
  if (body.size > 5 * 1024 * 1024) throw new Error("Эта копия слишком велика для отправки на Диск. Её можно скачать файлом.");
  await driveRequest("/upload/drive/v3/files?uploadType=multipart&fields=id", token, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  rememberCloudSettings({ savedAt: now, revision: saved.revision, day: dateKey(new Date()) });
  cloudBackup.status = "";
  showCloudStatus();
}

async function listDriveBackups(token) {
  const query = new URLSearchParams({
    spaces: "appDataFolder",
    q: "appProperties has { key='plannerBackup' and value='1' }",
    orderBy: "createdTime desc",
    pageSize: "20",
    fields: "nextPageToken,files(id,createdTime)",
  });
  let page;
  do {
    const response = await driveRequest(`/drive/v3/files?${query}`, token);
    page = await response.json();
    if (page.files?.length) return page.files;
    if (page.nextPageToken) query.set("pageToken", page.nextPageToken);
  } while (page.nextPageToken);
  return [];
}

function prepareBackupConfirmation(text, label) {
  dataState.backup = parseBackup(text);
  dataState.stale = false;
  document.querySelector("#restore-file-name").textContent = label;
  document.querySelector("#restore-summary").textContent =
    `Разовые пункты — ${dataState.backup.entries.length}. Серии платежей — ${dataState.backup.paymentSeries.length}.`;
}

async function prepareCloudVersion(file, token) {
  const response = await driveRequest(`/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, token);
  prepareBackupConfirmation(await response.text(), `Копия с Google Диска от ${new Date(file.createdTime).toLocaleString("ru-RU")}`);
}

async function runCloudMenu(operation, trigger) {
  if (!dataDialog.open || dataState.busy || cloudBackup.busy) return;
  dataState.busy = cloudBackup.busy = true;
  dataState.expectedRevision = revision;
  updateDataMenu();
  setDataNotice("");
  try {
    const token = await driveAccessFromClick();
    await operation(token);
  } catch (error) {
    if (dataState.cloudVersions) dataState.backup = null;
    setDataNotice(error instanceof TypeError ? "Не удалось связаться с Google Диском. Проверьте интернет." : error.message);
  } finally {
    dataState.busy = cloudBackup.busy = false;
    updateDataMenu();
    (dataState.backup ? cancelRestore : trigger).focus();
  }
}

function saveCloudBackup() {
  return runCloudMenu(async token => {
    await uploadDriveBackup(await readOrWriteSnapshot(), token);
    setDataNotice("Резервная копия сохранена на Google Диске.");
  }, saveCloudButton);
}

function restoreCloudBackup() {
  return runCloudMenu(async token => {
    const versions = await listDriveBackups(token);
    if (!versions.length) {
      setDataNotice("На Google Диске пока нет копий для этого планировщика.");
      return;
    }
    dataState.cloudVersions = versions;
    cloudVersionSelect.replaceChildren(...versions.map((file, index) =>
      new Option(new Date(file.createdTime).toLocaleString("ru-RU"), String(index))
    ));
    await prepareCloudVersion(versions[0], token);
  }, restoreCloudButton);
}

function chooseCloudVersion() {
  const file = dataState.cloudVersions?.[Number(cloudVersionSelect.value)];
  if (file) return runCloudMenu(token => prepareCloudVersion(file, token), restoreCloudButton);
}

async function maybeSaveCloudBackup() {
  const day = dateKey(new Date());
  const token = activeDriveAccess();
  if (!token || !storageReady || !navigator.onLine || document.hidden || cloudBackup.busy
    || (dataDialog.open && (dataState.busy || dataState.backup))
    || !cloudBackup.settings.enabled || cloudBackup.settings.day === day) return;
  cloudBackup.busy = true;
  if (dataDialog.open) updateDataMenu();
  try {
    const saved = await readOrWriteSnapshot();
    if (saved.revision && saved.revision !== cloudBackup.settings.revision) {
      await uploadDriveBackup(saved, token);
    }
  } catch {
    cloudBackup.status = "Автокопия не сохранена. Проверьте вход в Google и попробуйте сохранить вручную.";
    showCloudStatus();
  } finally {
    cloudBackup.busy = false;
    if (dataDialog.open) updateDataMenu();
  }
}

function updateDataMenu() {
  const { busy, backup, stale } = dataState;
  backupOptions.hidden = Boolean(backup);
  restorePanel.hidden = restoreButton.hidden = !backup;
  restoreButton.disabled = busy || stale || !backup;
  downloadBackupButton.disabled = chooseBackupButton.disabled = cancelRestore.disabled = reloadBeforeRestore.disabled = busy;
  saveCloudButton.disabled = restoreCloudButton.disabled = cloudVersionSelect.disabled = busy || cloudBackup.busy;
  cloudAutoCheck.checked = Boolean(cloudBackup.settings.enabled);
  cloudAutoCheck.disabled = busy;
  cloudVersionChoice.hidden = !backup || !(dataState.cloudVersions?.length > 1);
  showCloudStatus();
  cancelRestore.textContent = backup ? "Отмена" : "Закрыть";
}

function openDataMenu() {
  if (dialogState?.busy || dataDialog.open) return;
  dataState = { busy: false, backup: null, stale: false, expectedRevision: revision };
  backupFile.value = "";
  setDataNotice("");
  updateDataMenu();
  dataDialog.showModal();
  downloadBackupButton.focus();
}

async function downloadBackup() {
  dataState.busy = true;
  updateDataMenu();
  setDataNotice("");
  try {
    const saved = await readOrWriteSnapshot();
    const file = new Blob([serializeBackup(saved)], { type: "application/json" });
    const url = URL.createObjectURL(file);
    const link = document.createElement("a");
    link.href = url;
    link.download = `планировщик-${dateKey(new Date())}.json`;
    document.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    setDataNotice("Копия подготовлена. Проверьте загрузки браузера.");
  } catch {
    setDataNotice("Не удалось скачать резервную копию. Попробуйте ещё раз.");
  } finally {
    dataState.busy = false;
    updateDataMenu();
    downloadBackupButton.focus();
  }
}

async function prepareRestore() {
  const file = backupFile.files[0];
  if (!file || dataState.busy) return;
  backupFile.value = "";
  dataState.cloudVersions = null;
  dataState.busy = true;
  dataState.expectedRevision = revision;
  updateDataMenu();
  setDataNotice("");
  try {
    const text = await file.text().catch(() => { throw new Error("Не удалось открыть выбранный файл."); });
    prepareBackupConfirmation(text, file.name);
  } catch (error) {
    setDataNotice(error.message);
  } finally {
    dataState.busy = false;
    updateDataMenu();
    (dataState.backup ? cancelRestore : chooseBackupButton).focus();
  }
}

async function restoreBackup() {
  if (restoreButton.disabled) return;
  dataState.busy = true;
  updateDataMenu();
  setDataNotice("");
  let restored;
  try {
    restored = await readOrWriteSnapshot(
      saved => ({ ...saved, ...dataState.backup }),
      dataState.expectedRevision
    );
    if (!restored) {
      dataState.stale = true;
      setDataNotice("В другой вкладке появились изменения. Загрузите актуальные данные и снова подтвердите замену.", true);
    }
  } catch {
    setDataNotice("Не удалось восстановить данные. Попробуйте ещё раз.");
  } finally {
    dataState.busy = false;
    updateDataMenu();
  }
  if (restored) {
    useSnapshot(restored);
    if (dataState.cloudVersions) rememberCloudSettings({ revision: restored.revision });
    renderCalendar();
    actionStatus.textContent = "Данные восстановлены.";
    dataDialog.close();
    dataButton.focus();
  } else {
    (dataState.stale ? reloadBeforeRestore : restoreButton).focus();
  }
}

async function refreshBeforeRestore() {
  dataState.busy = true;
  updateDataMenu();
  try {
    useSnapshot(await readOrWriteSnapshot());
    renderCalendar();
    dataState.expectedRevision = revision;
    dataState.stale = false;
    setDataNotice("Текущие данные обновлены. Подтвердите замену, если хотите восстановить выбранную копию.");
  } catch {
    setDataNotice("Не удалось загрузить актуальные данные. Попробуйте ещё раз.", true);
  } finally {
    dataState.busy = false;
    updateDataMenu();
    (dataState.stale ? reloadBeforeRestore : cancelRestore).focus();
  }
}

for (const button of viewButtons) {
  button.addEventListener("click", () => {
    view = button.dataset.view;
    renderCalendar();
  });
}
for (const button of sectionButtons) {
  button.addEventListener("click", () => {
    section = button.dataset.section;
    renderCalendar();
  });
}
previousButton.addEventListener("click", () => movePeriod(-1));
nextButton.addEventListener("click", () => movePeriod(1));

addButton.addEventListener("click", () => openNewEntry(selectedDate, addButton));
dataButton.addEventListener("click", openDataMenu);
downloadBackupButton.addEventListener("click", downloadBackup);
chooseBackupButton.addEventListener("click", () => backupFile.click());
saveCloudButton.addEventListener("click", saveCloudBackup);
restoreCloudButton.addEventListener("click", restoreCloudBackup);
cloudVersionSelect.addEventListener("change", chooseCloudVersion);
cloudAutoCheck.addEventListener("change", () => {
  rememberCloudSettings({ enabled: cloudAutoCheck.checked });
  maybeSaveCloudBackup();
});
setInterval(maybeSaveCloudBackup, 60000);
backupFile.addEventListener("change", prepareRestore);
restoreButton.addEventListener("click", restoreBackup);
reloadBeforeRestore.addEventListener("click", refreshBeforeRestore);
cancelRestore.addEventListener("click", () => dataDialog.close());
dataDialog.addEventListener("cancel", event => {
  if (dataState.busy) event.preventDefault();
});
retryStorage.addEventListener("click", loadCalendar);
form.addEventListener("submit", saveEntry);
formFields.namedItem("amount").addEventListener("change", ({ target }) => {
  const cents = parseAmount(target.value.trim());
  if (cents !== null) target.value = amountFormat.format(cents / 100);
});
entryType.addEventListener("change", () => {
  dialogState.type = formFields.entryType.value;
  renderEditorType();
  updateDialogControls();
  setFieldError("amount", "");
});
form.addEventListener("input", ({ target }) => {
  if (target.hasAttribute("aria-invalid")) setFieldError(target.name, "");
  if (target === noteInput) resizeNote();
});
reloadButton.addEventListener("click", reloadData);
stopRepeat.addEventListener("click", () => showStopRepeat(currentEntry()));
confirmStop.addEventListener("click", stopSeries);
cancelStop.addEventListener("click", () => {
  const entry = currentEntry();
  dialogState.stale = false;
  if (entry) showDetails(entry);
  else closeEntryDialog();
});
content.addEventListener("dragover", dragEntryOver);
content.addEventListener("dragleave", ({ relatedTarget }) => {
  if (!dropTarget?.contains(relatedTarget)) highlightDropTarget(null);
});
content.addEventListener("drop", dropEntry);
content.addEventListener("touchstart", startTouchDrag, { passive: true });
content.addEventListener("touchmove", updateTouchDrag, { passive: false });
content.addEventListener("touchend", finishTouchDrag, { passive: false });
content.addEventListener("touchcancel", clearTouchDrag);
content.addEventListener("contextmenu", event => {
  if (touchDrag?.source.contains(event.target)) event.preventDefault();
});
moveButton.addEventListener("click", () => showMove(currentEntry()));
moveForm.addEventListener("submit", moveEntry);
moveOptions.addEventListener("change", () => {
  const custom = moveForm.elements.destination.value === "custom";
  document.querySelector("#move-custom").hidden = !custom;
  updateDialogControls();
  if (custom) moveDate.focus();
});
cancelMove.addEventListener("click", cancelTaskMove);
editButton.addEventListener("click", () => showEditor(formValues(currentEntry())));
deleteButton.addEventListener("click", () => showDeleteConfirmation(currentEntry()));
confirmDelete.addEventListener("click", deleteEntry);
cancelDelete.addEventListener("click", () => {
  const entry = currentEntry();
  dialogState.stale = false;
  if (entry) showDetails(entry);
  else closeEntryDialog();
});
for (const button of dialog.querySelectorAll("[data-cancel]")) button.addEventListener("click", () => closeEntryDialog());
dialog.addEventListener("cancel", event => {
  event.preventDefault();
  if (dialogState.busy) return;
  if (dialogState.mode === "delete") cancelDelete.click();
  else if (dialogState.mode === "move") cancelTaskMove();
  else if (dialogState.mode === "stop") cancelStop.click();
  else closeEntryDialog();
});

window.addEventListener("focus", refreshLocalDay);
document.addEventListener("visibilitychange", refreshLocalDay);
renderCalendar();
scheduleDayRefresh();
loadCalendar();
