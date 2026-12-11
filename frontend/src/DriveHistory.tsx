import React, { useCallback, useState } from "react";
import { Linking } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api, TripT, todayISO } from "@/src/api";
import { snapshot, restore } from "@/src/undo";
import { displayDateShort } from "@/src/date";
import { IconButton, ListCard, ListRow, useToast } from "@/src/ui";

const hmISO = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;

export function DriveHistory() {
  const { colors } = useTheme();
  const router = useRouter();
  const { show } = useToast();
  const { profile, refresh } = useStore();
  const unit = profile?.country === "US" || profile?.country === "UK" ? "mi" : "km";
  const [trips, setTrips] = useState<TripT[]>([]);
  const load = useCallback(() => { api.listTrips().then(setTrips).catch(() => {}); }, []);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const del = async (id: string) => {
    try {
      const snap = await snapshot("trip", [id]);
      await api.deleteTrip(id);
      show("Trip deleted", "success", snap.length ? {
        label: "Undo",
        onPress: async () => {
          try { await restore("trip", snap); show("Trip restored", "success"); load(); refresh(); }
          catch { show("Couldn't restore", "error"); }
        },
      } : undefined);
      load(); refresh();
    } catch { show("Couldn't delete — try again", "error"); }
  };
  const exportReport = async () => Linking.openURL(await api.exportMileageUrl(todayISO()));
  const typeColor = (t: string) => t === "personal" ? colors.dim : t === "mixed" ? colors.warm : colors.profit;
  const typeLabel = (t: string, pct?: number | null) => t === "personal" ? "Private" : t === "mixed" ? `Mixed ${pct ?? 50}%` : "Business";

  return (
    <>
      <ListCard>
        <ListRow testID="money-insights" icon="analytics-outline" label="Driving insights"
          sub="Best & worst days, platforms, times & trend" onPress={() => router.push("/insights" as any)} />
      </ListCard>
      <ListCard label="Vehicle report">
        <ListRow testID="mileage-export" icon="download-outline" label="Motor vehicle report"
          sub={trips.length ? undefined : "Add a trip or start a GPS drive first"} onPress={trips.length ? exportReport : undefined} />
        <ListRow testID="logbook-open" icon="book-outline" label={profile?.country === "US" ? "IRS mileage log" : "ATO logbook"}
          sub={profile?.country === "US" ? "Business vs personal miles for the tax year" : "12-week logbook and business-use %"} onPress={() => router.push("/logbook" as any)} />
      </ListCard>
      <ListCard collapsible defaultOpen={false} label="Driving history"
        summary={`${trips.length} trip${trips.length === 1 ? "" : "s"}`}>
        {trips.length === 0 ? <ListRow label="No trips recorded" sub="Add a trip or start a GPS drive to build your logbook." /> : null}
        {trips.map((t) => (
          <ListRow key={t.id} testID={`trip-${t.id}`}
            label={`${t.distance_km} ${unit}`}
            sub={`${displayDateShort(t.date)}${t.start_time && t.end_time ? ` · Start ${hmISO(t.start_time)} · Finish ${hmISO(t.end_time)}` : ""}${t.source === "gps" ? " · GPS" : ""}${t.note ? ` · ${t.note}` : ""}`}
            value={typeLabel(t.type, t.business_pct)} valueColor={typeColor(t.type)}
            onPress={() => router.push({ pathname: "/entry" as any, params: { type: "trip", id: t.id } })}
            right={<IconButton icon="trash-outline" size={18} color={colors.dim} testID={`trip-del-${t.id}`} onPress={() => del(t.id)} />} />
        ))}
      </ListCard>
    </>
  );
}
