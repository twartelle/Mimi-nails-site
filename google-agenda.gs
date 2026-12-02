// Chez Mimi nails : reçoit les rendez-vous du site et les ajoute à Google Agenda.
// À coller dans script.google.com (compte chezmiminails@gmail.com), puis Déployer > Application Web.
const SECRET = "COLLEZ_ICI_LE_SECRET_GCAL";

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out({ ok: false, error: "forbidden" });
    const cal = CalendarApp.getDefaultCalendar();
    const start = Utilities.parseDate(d.day + " " + d.hour, "Europe/Paris", "yyyy-MM-dd HH:mm");

    if (d.action === "create") {
      const end = new Date(start.getTime() + (Number(d.minutes) || 90) * 60000);
      const ev = cal.createEvent(String(d.title).slice(0, 200), start, end, {
        description: String(d.description || "").slice(0, 2000),
        location: String(d.location || ""),
      });
      ev.setTag("slot", String(d.key));
      ev.removeAllReminders();
      ev.addPopupReminder(60);
      return out({ ok: true });
    }

    if (d.action === "delete") {
      const from = new Date(start.getTime() - 60000), to = new Date(start.getTime() + 6 * 3600000);
      let n = 0;
      cal.getEvents(from, to).forEach(function (ev) {
        if (ev.getTag("slot") === String(d.key)) { ev.deleteEvent(); n++; }
      });
      return out({ ok: true, deleted: n });
    }
    return out({ ok: false, error: "action inconnue" });
  } catch (err) {
    return out({ ok: false, error: String(err) });
  }
}

// Permet de tester l'autorisation : sélectionnez « test » puis Exécuter.
function test() {
  Logger.log(CalendarApp.getDefaultCalendar().getName());
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
