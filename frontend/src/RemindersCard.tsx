import React, { useEffect, useState } from "react";
import { Switch, Platform } from "react-native";
import { useTheme } from "@/src/theme";
import { ListCard, ListRow, useToast } from "@/src/ui";
import { isoToAU } from "@/src/date";
import { upcomingDeadlines, getReminderPrefs, setReminderPrefs, syncReminders, ensureNotificationPermission, type ReminderPrefs } from "@/src/reminders";

export default function RemindersCard({ country, gstRegistered }: { country: string; gstRegistered: boolean }) {
  const { colors } = useTheme();
  const { show } = useToast();
  const us = country === "US";
  const [prefs, setPrefs] = useState<ReminderPrefs>({ bas: true, ret: true });
  useEffect(() => { getReminderPrefs().then(setPrefs); }, []);

  const showBas = us || gstRegistered;
  const next = upcomingDeadlines(country, gstRegistered).filter((d) => (d.kind === "return" ? prefs.ret : prefs.bas)).slice(0, 3);
  const fmt = (iso: string) => (us ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}` : isoToAU(iso));

  const toggle = async (k: keyof ReminderPrefs, v: boolean) => {
    const p = { ...prefs, [k]: v };
    setPrefs(p);
    await setReminderPrefs(p);
    if (v && Platform.OS !== "web" && !(await ensureNotificationPermission(true))) {
      show("Turn on notifications for Drivers Gig Tax in your phone settings to get reminders", "info");
    }
    await syncReminders(country, gstRegistered, false);
  };

  const anyOn = (showBas && prefs.bas) || prefs.ret;
  return (
    <ListCard label={!us && gstRegistered ? "BAS reminders" : "Tax reminders"} collapsible summary={anyOn ? (next[0] ? `Next ${fmt(next[0].date)}` : "On") : "Off"} summaryColor={anyOn ? colors.profit : undefined}>
      {showBas ? (
        <ListRow testID="rem-bas" icon="notifications-outline" label={us ? "Estimated tax reminders" : "BAS reminders"}
          sub={us ? "Form 1040-ES: 15 Apr, 15 Jun, 15 Sep, 15 Jan" : "Quarterly BAS: 28 Oct, 28 Feb, 28 Apr, 28 Jul"}
          right={<Switch value={prefs.bas} onValueChange={(v) => toggle("bas", v)} trackColor={{ true: colors.profit }} />} />
      ) : null}
      <ListRow testID="rem-return" icon="calendar-outline" label="Tax return reminder"
        sub={us ? "Federal return due 15 April" : "Due 31 October if you lodge yourself"}
        right={<Switch value={prefs.ret} onValueChange={(v) => toggle("ret", v)} trackColor={{ true: colors.profit }} />} />
      {next.map((d) => (
        <ListRow key={d.date + d.kind} label={d.title} value={fmt(d.date)} />
      ))}
      <ListRow label="When you'll be reminded" sub="7 days before and on the day, at 9 am. Weekend or public-holiday due dates can move to the next business day." />
    </ListCard>
  );
}
