import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { storage } from "@/src/utils/storage";

export interface Deadline { date: string; kind: "bas" | "return" | "estimated"; title: string; body: string }
export interface ReminderPrefs { bas: boolean; ret: boolean }

const KEY = "gigtax.reminders";
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Lodgement / payment deadlines in the next ~13 months. */
export function upcomingDeadlines(country: string, gstRegistered: boolean, from = new Date()): Deadline[] {
  const today = iso(from.getFullYear(), from.getMonth() + 1, from.getDate());
  const out: Deadline[] = [];
  for (let y = from.getFullYear() - 1; y <= from.getFullYear() + 1; y++) {
    if (country === "US") {
      out.push({ date: iso(y, 4, 15), kind: "return", title: "Tax return due", body: `Your ${y - 1} federal return (Form 1040 with Schedule C) is due today. Your accountant pack is in Reports.` });
      out.push({ date: iso(y, 4, 15), kind: "estimated", title: "Estimated tax due", body: `Q1 ${y} estimated tax (Form 1040-ES) is due.` });
      out.push({ date: iso(y, 6, 15), kind: "estimated", title: "Estimated tax due", body: `Q2 ${y} estimated tax (Form 1040-ES) is due.` });
      out.push({ date: iso(y, 9, 15), kind: "estimated", title: "Estimated tax due", body: `Q3 ${y} estimated tax (Form 1040-ES) is due.` });
      out.push({ date: iso(y + 1, 1, 15), kind: "estimated", title: "Estimated tax due", body: `Q4 ${y} estimated tax (Form 1040-ES) is due.` });
    } else {
      out.push({ date: iso(y, 10, 31), kind: "return", title: "Tax return due", body: `Your ${y - 1}–${String(y).slice(2)} tax return is due 31 October if you lodge it yourself (later through a registered tax agent). Your accountant pack is in Reports.` });
      if (gstRegistered) {
        out.push({ date: iso(y, 10, 28), kind: "bas", title: "BAS due", body: "July–September BAS is due. Your G1, 1A and 1B figures are in Reports." });
        out.push({ date: iso(y, 2, 28), kind: "bas", title: "BAS due", body: "October–December BAS is due. Your G1, 1A and 1B figures are in Reports." });
        out.push({ date: iso(y, 4, 28), kind: "bas", title: "BAS due", body: "January–March BAS is due. Your G1, 1A and 1B figures are in Reports." });
        out.push({ date: iso(y, 7, 28), kind: "bas", title: "BAS due", body: "April–June BAS is due. Your G1, 1A and 1B figures are in Reports." });
      }
    }
  }
  const limit = new Date(from.getTime() + 400 * 864e5);
  const lim = iso(limit.getFullYear(), limit.getMonth() + 1, limit.getDate());
  return out.filter((d) => d.date >= today && d.date <= lim).sort((a, b) => a.date.localeCompare(b.date));
}

export async function getReminderPrefs(): Promise<ReminderPrefs> {
  const p = await storage.getItem<any>(KEY, null);
  return { bas: p?.bas ?? true, ret: p?.ret ?? true };
}
export async function setReminderPrefs(p: ReminderPrefs) { await storage.setItem(KEY, p as any); }

export async function ensureNotificationPermission(ask: boolean): Promise<boolean> {
  if (Platform.OS === "web") return false;
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted) return true;
  if (!ask || !cur.canAskAgain) return false;
  const r = await Notifications.requestPermissionsAsync();
  return r.granted;
}

let handlerSet = false;
/** Re-plan all deadline notifications (7 days before and on the day, 9 am). Safe to call often. */
export async function syncReminders(country: string, gstRegistered: boolean, askPermission = false): Promise<void> {
  if (Platform.OS === "web") return;
  try {
    if (!handlerSet) {
      Notifications.setNotificationHandler({
        handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
      });
      handlerSet = true;
    }
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("deadlines", { name: "Tax deadlines", importance: Notifications.AndroidImportance.DEFAULT });
    }
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(scheduled.filter((n) => (n.content.data as any)?.gigtax === "deadline").map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));

    const prefs = await getReminderPrefs();
    const wanted = upcomingDeadlines(country, gstRegistered).filter((d) => (d.kind === "return" ? prefs.ret : prefs.bas));
    if (!wanted.length) return;
    if (!(await ensureNotificationPermission(askPermission))) return;

    const now = Date.now();
    for (const d of wanted.slice(0, 12)) {
      const [y, m, day] = d.date.split("-").map(Number);
      for (const before of [7, 0]) {
        const when = new Date(y, m - 1, day - before, 9, 0, 0);
        if (when.getTime() <= now) continue;
        await Notifications.scheduleNotificationAsync({
          content: {
            title: before ? `${d.title} in 7 days` : `${d.title} today`,
            body: d.body,
            data: { gigtax: "deadline", url: "/reports" },
          },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when, channelId: "deadlines" },
        });
      }
    }
  } catch {
    // Reminders are best-effort; never block the app.
  }
}
