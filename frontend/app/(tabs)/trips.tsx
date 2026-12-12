import React, { useCallback, useEffect, useRef, useState } from "react";
import { View, Pressable, Linking, RefreshControl, Animated, Easing, Alert, Platform } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import * as IntentLauncher from "expo-intent-launcher";
import * as Location from "expo-location";

import { useTheme, FONT, solid } from "@/src/theme";
import { useStore } from "@/src/store";
import { api, TripT, todayISO } from "@/src/api";
import { snapshot, restore } from "@/src/undo";
import { displayDateShort } from "@/src/date";
import { storage } from "@/src/utils/storage";
import { OdometerCheck } from "@/src/OdometerCheck";
import { useLocationDisclosure } from "@/src/LocationDisclosure";
import { startManualDrive, getManualLive, stopManualDrive, ingestManualPoint, isManualRunning, ensureManualUpdates, manualUsesBackgroundTask, type GpsPhase } from "@/src/autotrack";
import { shouldRestartLocationUpdates } from "@/src/gpsTrack";
import {
  Screen, ScreenHeader, Card, AppText, IconButton, Spinner, Field, Select, HeroCard, StatTile, ListCard, ListRow, SectionLabel,
  EmptyState, PrimaryButton, SecondaryButton, useToast, fmtMoney, Input,
} from "@/src/ui";

const BATTERY_PROMPT_KEY = "gigtax.battery_prompt_seen";

export default function Mileage() {
  const { colors } = useTheme();
  const { profile, version, refresh, vehicles, activeVehicleId, setActiveVehicle, reloadVehicles } = useStore();
  const { show } = useToast();
  const router = useRouter();
  const [trips, setTrips] = useState<TripT[]>([]);
  const [tm, setTm] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [statPeriod, setStatPeriod] = useState<"today" | "week" | "month">("today");

  // GPS shift state. Distance is auto-saved to storage by a background
  // foreground-service task, so it survives screen-off and even app kills.
  const [tracking, setTracking] = useState(false);
  const [gpsPhase, setGpsPhase] = useState<GpsPhase>("waiting");
  const [gpsAcc, setGpsAcc] = useState<number | null>(null);
  const [lastFixAt, setLastFixAt] = useState<number | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [dist, setDist] = useState(0);
  const [pendingTag, setPendingTag] = useState<number | null>(null);
  const [pendingRawKm, setPendingRawKm] = useState<number | null>(null);
  const [odoInput, setOdoInput] = useState("");
  const [pendingDuration, setPendingDuration] = useState(0);
  const [pendingStartTs, setPendingStartTs] = useState(0);
  const [pendingEndTs, setPendingEndTs] = useState(0);
  const startTimeRef = useRef<number>(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [savingTrip, setSavingTrip] = useState(false);
  const subRef = useRef<Location.LocationSubscription | null>(null);
  const watchAtRef = useRef(0);

  // Disposed vehicles keep their history but are never offered for a new drive.
  const activeVehicles = vehicles.filter((v) => !!v.id && !v.disposal_date);
  const activeVehicle = activeVehicles.find((v) => v.id === activeVehicleId);
  useEffect(() => {
    if (activeVehicles.length && !activeVehicles.some((v) => v.id === activeVehicleId)) setActiveVehicle(activeVehicles[0].id as string);
  }, [vehicles, activeVehicleId]);
  // Per-vehicle GPS calibration (scales tracked distance to match the odometer).
  const cal = ((activeVehicle?.gps_calibration_pct ?? 100) || 100) / 100;

  // While a drive is tracked, poll the auto-saved distance from storage (the
  // background task keeps writing it even when the screen is off) + tick the timer.
  useEffect(() => {
    if (!tracking) { setElapsedSec(0); return; }
    const id = setInterval(async () => {
      const status = await ensureManualUpdates();
      setGpsPhase(status.phase);
      setGpsAcc(status.accuracy);
      const live = await getManualLive();
      setLastFixAt(live?.lastFixAt ?? null);
      if (live) {
        setDist(live.distanceKm);
        if (live.startTs) startTimeRef.current = live.startTs;
      }
      const backgroundOwns = manualUsesBackgroundTask() || await isManualRunning();
      if (backgroundOwns) {
        if (subRef.current) stopForegroundWatch();
      } else if (shouldRestartLocationUpdates({
        started: subRef.current != null,
        now: Date.now(),
        lastFixAt: live?.lastFixAt ?? null,
        updatesStartedAt: watchAtRef.current || startTimeRef.current || Date.now(),
        restartedAt: watchAtRef.current || null,
      })) {
        stopForegroundWatch();
        watchAtRef.current = Date.now();
        await startForegroundWatch();
      }
      setElapsedSec(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1500);
    return () => clearInterval(id);
  }, [tracking]);

  // Recover an in-progress drive if the app was killed & reopened mid-drive.
  // The running distance was persisted to storage, so it comes back intact; we
  // also restart the foreground watcher so continued driving keeps counting.
  useEffect(() => {
    (async () => {
      const live = await getManualLive();
      if (live && live.active) {
        startTimeRef.current = live.startTs || Date.now();
        setDist(live.distanceKm);
        setTracking(true);
        await ensureManualUpdates();
        await startForegroundWatch();
      }
    })();
    return () => stopForegroundWatch();
  }, []);

  // Foreground GPS watcher — persists every fix straight to storage (via the
  // shared ingest) so distance is NEVER only in memory. Belt-and-suspenders
  // alongside the background foreground-service task for aggressive OEMs.
  // Fallback only: if the background drive service is running it is the SINGLE
  // source of GPS points. Feeding a second stream of slightly different fixes
  // made the distance zig-zag and inflate several times over.
  const startForegroundWatch = async () => {
    if (subRef.current || manualUsesBackgroundTask()) return;
    if (await isManualRunning()) return;
    try {
      subRef.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 0, timeInterval: 2000 },
        (loc) => { ingestManualPoint(loc.coords.latitude, loc.coords.longitude, loc.timestamp, loc.coords.accuracy, loc.coords.speed); },
      );
    } catch { /* web / no perm — the background task still covers it */ }
  };
  const stopForegroundWatch = () => {
    try { subRef.current?.remove(); } catch { /* noop */ }
    subRef.current = null;
  };

  const startedAtStr = () => new Date(startTimeRef.current).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hm = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const hmISO = (iso?: string | null) => iso ? new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  const fmtElapsed = (s: number) => {
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    return h > 0 ? `${h}h ${m % 60}m` : `${m} min`;
  };

  const load = useCallback(async () => {
    try {
      const [t, m] = await Promise.all([
        api.listTrips(), api.taxMileage(todayISO()),
      ]);
      setTrips(t); setTm(m);
    } catch {
      show("Couldn't load mileage", "error");
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [show]);

  useFocusEffect(useCallback(() => { load(); }, [load, version]));

  const disclosure = useLocationDisclosure();

  const startShift = async () => {
    let res = await startManualDrive();
    if (res.reason === "disclosure") {
      // Prominent disclosure BEFORE any location system prompt. Declining
      // still tracks the drive, but only while the app is open.
      await disclosure.ask();
      res = await startManualDrive();
    }
    if (!res.ok) {
      if (res.reason === "unsupported") { show("GPS tracking needs a device build", "info"); return; }
      show("Location needed to track your drive", "error");
      if (res.canAskAgain === false) Linking.openSettings();
      return;
    }
    setDist(0); startTimeRef.current = Date.now(); setGpsPhase("waiting"); setGpsAcc(null); setTracking(true);
    watchAtRef.current = Date.now();
    await startForegroundWatch();
    if (res.backgroundOff) { show("Tracking while the app is open — keep Drivers Gig Tax on screen during the drive", "info"); return; }
    maybePromptBattery();
  };

  // One-time nudge for aggressive Android battery managers (Blackview, Xiaomi,
  // Oppo, Samsung…) that kill background apps and can interrupt drive tracking.
  const maybePromptBattery = async () => {
    if (Platform.OS !== "android") return;
    if (await storage.getItem<boolean>(BATTERY_PROMPT_KEY, false)) return;
    await storage.setItem(BATTERY_PROMPT_KEY, true);
    Alert.alert(
      "Keep drive tracking reliable",
      "Some phones (Blackview, Xiaomi, Oppo, Samsung…) aggressively close apps in the background, which can stop your drive from being tracked. Allow Drivers Gig Tax to run without battery limits so your mileage keeps recording with the screen off.",
      [
        { text: "Not now", style: "cancel" },
        { text: "Open settings", onPress: openBatterySettings },
      ],
    );
  };

  const openBatterySettings = async () => {
    try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS); }
    catch {
      try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.BATTERY_SAVER_SETTINGS); }
      catch { Linking.openSettings(); }
    }
  };

  const stopShift = async () => {
    setTracking(false);
    stopForegroundWatch();
    const res = await stopManualDrive();
    const raw = res.distanceKm;
    const km = Math.round(raw * cal * 10) / 10;
    if (km <= 0) { show("No distance recorded", "info"); return; }
    setPendingRawKm(Math.round(raw * 10) / 10);   // raw GPS (uncalibrated) for auto-calibration
    setOdoInput("");
    const sTs = res.startTs || startTimeRef.current;
    const eTs = res.endTs || Date.now();
    setPendingStartTs(sTs); setPendingEndTs(eTs);
    setPendingDuration(Math.max(0, Math.round((eTs - sTs) / 60000)));
    setPendingTag(km);
  };

  const saveGpsTrip = async (type: "business" | "personal") => {
    if (pendingTag == null || savingTrip) return;
    setSavingTrip(true);
    const odo = parseFloat(odoInput);
    const useOdo = !isNaN(odo) && odo > 0;
    const km = useOdo ? Math.round(odo * 10) / 10 : pendingTag;
    try {
      await api.addTrip({ date: todayISO(), distance_km: km, duration_min: pendingDuration, type, source: "gps", vehicle_id: activeVehicleId,
        start_time: pendingStartTs ? new Date(pendingStartTs).toISOString() : null,
        end_time: pendingEndTs ? new Date(pendingEndTs).toISOString() : null });
      // Auto-calibrate this vehicle from the odometer vs the raw GPS distance.
      if (useOdo && activeVehicle?.id && pendingRawKm && pendingRawKm > 0) {
        const pct = Math.min(150, Math.max(50, Math.round((odo / pendingRawKm) * 1000) / 10));
        await api.updateVehicle(activeVehicle.id, { gps_calibration_pct: pct });
        await reloadVehicles();
        show(`${km} ${unit} logged · ${activeVehicle.make_model || "car"} GPS calibrated to ${pct}%`, "success");
      } else {
        show(`${km} ${unit} logged as ${type === "business" ? "business" : "private"}`, "success");
      }
      setPendingTag(null); setPendingRawKm(null); setOdoInput(""); setHistoryOpen(true); refresh(); load();
    } catch (e: any) {
      if (/^409/.test(e?.message || "")) {
        show("This drive overlaps a trip already logged — not saved twice", "info");
        setPendingTag(null); setPendingRawKm(null); setOdoInput(""); setHistoryOpen(true); load();
      } else show("Couldn't save trip — try again", "error");
    } finally { setSavingTrip(false); }
  };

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
    }
    catch { show("Couldn't delete — try again", "error"); }
  };

  const exportReport = async () => {
    const url = await api.exportMileageUrl(todayISO());
    Linking.openURL(url);
  };

  const typeColor = (t: string) => t === "personal" ? colors.dim : t === "mixed" ? colors.warm : colors.profit;
  const typeLabel = (t: string, pct?: number | null) =>
    t === "personal" ? "Private" : t === "mixed" ? `Mixed ${pct ?? 50}%` : "Business";

  if (loading) return <Screen><Spinner /></Screen>;

  // Load failed (e.g. transient network/auth) — show a retry instead of crashing.
  if (!tm || !tm.today) {
    return (
      <Screen header={<ScreenHeader title="Drive" />}>
        <EmptyState icon="cloud-offline-outline" title="Couldn't load mileage"
          subtitle="Check your connection and try again." />
        <PrimaryButton testID="mileage-retry" label="Retry" icon="refresh"
          onPress={() => { setLoading(true); load(); }} style={{ marginTop: 12 }} />
      </Screen>
    );
  }

  const today = tm.today;
  const unit = tm.distance_unit || "km";
  const odo = tm.odometer;
  const lostSec = gpsPhase === "fix" && lastFixAt ? Math.floor((Date.now() - lastFixAt) / 1000) : 0;
  const incomplete = tracking && (gpsPhase !== "fix" || lostSec >= 90);

  return (
    <Screen
      header={<ScreenHeader title="Drive" />}
      scroll headerScrolls
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent}
        onRefresh={() => { setRefreshing(true); load(); }} />}
    >
      {/* ---- Vehicle ---- */}
      {activeVehicles.length > 1 ? (
        <View style={{ marginBottom: 16 }}>
          <AppText variant="caption" color={colors.dim} style={{ marginBottom: 4 }}>Current vehicle</AppText>
          <Select testID="vehicle-select" title="Change vehicle" value={activeVehicleId || ""}
            onChange={(id) => setActiveVehicle(id)}
            options={activeVehicles.map((v) => ({ key: v.id as string, label: v.registration || v.make_model || "Vehicle" }))} />
        </View>
      ) : activeVehicles.length === 1 ? (
        <View testID="vehicle-single" style={{ flexDirection: "row", alignItems: "center", marginBottom: 16, padding: 12, borderRadius: 14,
          borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 10 }}>
          <Ionicons name="car-outline" size={20} color={colors.accent} />
          <View style={{ flex: 1 }}>
            <AppText variant="caption" color={colors.dim}>Current vehicle</AppText>
            <AppText variant="bodySemi" numberOfLines={1}>{activeVehicles[0].registration || activeVehicles[0].make_model || "Vehicle"}</AppText>
          </View>
          <Pressable testID="vehicle-change" hitSlop={10} onPress={() => router.push("/(tabs)/settings" as any)}>
            <AppText variant="bodySemi" color={colors.accent}>Change</AppText>
          </Pressable>
        </View>
      ) : null}

      {/* ---- Logging controls ---- */}
      {pendingTag != null ? (
        <Card style={{ marginBottom: 16, padding: 20 }}>
          <AppText variant="label" color={colors.dim}>Drive finished</AppText>
          <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "center", marginTop: 4 }}>
            <AppText style={{ fontFamily: FONT.dash, fontSize: 64, lineHeight: 68, color: colors.text, fontVariant: ["tabular-nums"] }}>{pendingTag}</AppText>
            <AppText variant="bodySemi" color={colors.dim} style={{ marginLeft: 6 }}>{unit}</AppText>
          </View>
          <AppText testID="gps-drive-times" variant="caption" color={colors.dim} style={{ fontVariant: ["tabular-nums"], marginBottom: 12 }}>
            Start {hm(pendingStartTs)} · Finish {hm(pendingEndTs)} · {fmtElapsed(pendingDuration * 60)}
          </AppText>
          <Field label="Odometer distance (optional)"
            hint={`Logs the exact distance and auto-calibrates ${activeVehicle?.make_model || "this car"} for next time.`}>
            <Input testID="gps-odo" value={odoInput} onChangeText={setOdoInput} keyboardType="decimal-pad"
              placeholder={`${pendingTag} ${unit}`} />
          </Field>
          <AppText variant="caption" color={colors.dim} style={{ marginBottom: 12 }}>Was this drive business or private?</AppText>
          <View style={{ flexDirection: "row", gap: 12 }}>
            <PrimaryButton testID="gps-tag-business" label="Business" disabled={savingTrip} onPress={() => saveGpsTrip("business")} style={{ flex: 1 }} />
            <SecondaryButton testID="gps-tag-personal" label="Private" disabled={savingTrip} onPress={() => saveGpsTrip("personal")} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : tracking ? (
        <Card testID="gps-live-card" style={{ marginBottom: 16, padding: 20, paddingBottom: 8, alignItems: "center", backgroundColor: solid(colors.profit, colors.mode === "dark" ? 0.14 : 0.10, colors.surface), borderWidth: 1, borderColor: colors.profit + "73", overflow: "hidden", shadowOpacity: 0, elevation: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center" }}>
            <PulsingDot color={colors.profit} />
            <AppText testID="gps-status-title" variant="label" color={colors.figure}>{gpsPhase === "denied" ? "Location permission needed" : gpsPhase === "fix" ? "GPS tracking active" : "Waiting for GPS signal"}</AppText>
          </View>
          <View style={{ alignItems: "center", justifyContent: "center", alignSelf: "stretch", height: 104 }}>
            <BreathingRings color={colors.profit} />
          <AppText variant="caption" color={colors.figure} style={{ marginBottom: 2 }}>This drive</AppText>
          <View style={{ flexDirection: "row", alignItems: "baseline" }}>
            <AppText style={{ fontFamily: FONT.dash, fontSize: 56, lineHeight: 60, color: colors.figure, fontVariant: ["tabular-nums"] }}>
              {dist > 0 ? (dist * cal).toFixed(1) : gpsPhase === "fix" ? "0.0" : "–"}
            </AppText>
            <AppText variant="bodySemi" color={colors.figure} style={{ marginLeft: 6 }}>{unit}</AppText>
          </View>
          </View>
          {incomplete ? (
            <AppText testID="gps-incomplete" variant="caption" color={colors.warm} style={{ textAlign: "center", marginTop: 2 }}>
              {dist > 0 ? "Distance may be incomplete — GPS signal was lost." : "Distance isn't being counted until GPS finds a signal."}
            </AppText>
          ) : null}
          <AppText variant="caption" color={colors.figure} style={{ fontVariant: ["tabular-nums"], textAlign: "center", marginTop: 4 }}>
            {gpsPhase === "denied" ? "Location permission denied" : gpsPhase === "fix" ? `GPS ± ${Math.round(gpsAcc ?? 0)} m` : "No signal yet"}
          </AppText>
          <AppText variant="caption" color={colors.dim} style={{ fontVariant: ["tabular-nums"], textAlign: "center", fontSize: 12 }}>
            Started {startedAtStr()} · {fmtElapsed(elapsedSec)} elapsed
          </AppText>
          {(incomplete && elapsedSec >= 20) || gpsPhase === "denied" ? (
            <Pressable testID="gps-help-link" hitSlop={8} onPress={() => setHelpOpen((o) => !o)} style={{ marginTop: 8 }}>
              <AppText variant="bodySemi" color={colors.warm}>Having trouble getting a signal?</AppText>
            </Pressable>
          ) : null}
          {(helpOpen || (incomplete && elapsedSec >= 90) || gpsPhase === "denied") && (incomplete || gpsPhase === "denied") ? (
            <View testID="gps-trouble" style={{ alignSelf: "stretch", marginTop: 8, padding: 12, borderRadius: 12, backgroundColor: colors.warm + "26", borderWidth: 1, borderColor: colors.warm + "66" }}>
              <AppText variant="caption" color={colors.figure} style={{ lineHeight: 17 }}>
                {gpsPhase === "denied"
                  ? "Location is blocked for Drivers Gig Tax. Open settings and allow Location (Precise, Allow all the time)."
                  : `Check Location is on and set to Precise, and that you're not indoors or in a garage.${elapsedSec >= 180 ? " If it stays stuck, End drive and start again." : ""}`}
              </AppText>
              <Pressable testID="gps-open-settings" hitSlop={8} onPress={() => void Linking.openSettings()} style={{ marginTop: 6 }}>
                <AppText variant="bodySemi" color={colors.warm}>Open location settings</AppText>
              </Pressable>
            </View>
          ) : null}
          <SecondaryButton testID="gps-stop" label="End drive" tone="danger" onPress={stopShift} style={{ marginTop: 8, alignSelf: "stretch" }} />
        </Card>
      ) : (
        <View style={{ flexDirection: "row", gap: 12, marginBottom: 16 }}>
          <PrimaryButton testID="gps-start" label="Start live GPS drive" icon="navigate-outline" style={{ flex: 1 }}
            onPress={startShift} />
          <SecondaryButton testID="trips-add" label="Add trip" icon="add" style={{ flex: 1 }}
            onPress={() => router.push({ pathname: "/entry" as any, params: { type: "trip" } })} />
        </View>
      )}

      {/* ---- Distance stats ---- */}
      {(() => {
        let biz = today.business_km + (tracking ? dist * cal : 0);
        let priv = Number(today.private_km);
        let pct = today.business_pct;
        if (statPeriod !== "today") {
          const now = new Date();
          const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          let from: string;
          if (statPeriod === "month") from = iso(new Date(now.getFullYear(), now.getMonth(), 1));
          else {
            const ws = Number(profile?.week_start ?? 0); // 0 = Monday
            const back = (now.getDay() + 6 - ws + 7) % 7;
            from = iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
          }
          biz = 0; priv = 0;
          for (const t of trips) {
            if (t.date < from) continue;
            const f = t.type === "business" ? 1 : t.type === "personal" ? 0 : (t.business_pct ?? 50) / 100;
            biz += t.distance_km * f; priv += t.distance_km * (1 - f);
          }
          biz += tracking ? dist * cal : 0;
          pct = biz + priv > 0 ? Math.round((biz / (biz + priv)) * 100) : 0;
        }
        return (
          <>
            <View style={{ flexDirection: "row", justifyContent: "center", gap: 18, marginBottom: 12, paddingHorizontal: 4 }}>
              {([["today", "Today"], ["week", "Week"], ["month", "Month"]] as const).map(([k, l]) => {
                const on = statPeriod === k;
                return (
                  <Pressable key={k} testID={`mileage-period-${k}`} hitSlop={8} onPress={() => setStatPeriod(k)}
                    accessibilityRole="radio" accessibilityState={{ selected: on }}
                    style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: on ? colors.accent : colors.dim,
                      alignItems: "center", justifyContent: "center" }}>
                      {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent }} /> : null}
                    </View>
                    <AppText variant="caption" color={on ? colors.text : colors.dim}>{l}</AppText>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: "row", gap: 10, marginBottom: 16 }}>
              <StatTile label="Business" value={biz.toFixed(1)} unit={unit} size={26} tone={colors.accent} icon="briefcase-outline" />
              <StatTile label="Private" value={priv.toFixed(1)} unit={unit} size={26} tone={colors.dim} icon="person-outline" />
              <StatTile label="Business use" value={`${pct}%`} unit="of driving" size={26} tone={colors.accent} icon="pie-chart-outline" />
            </View>
            {tracking ? (
              <AppText variant="caption" color={colors.dim} style={{ textAlign: "center", marginBottom: 16, marginTop: -6 }}>
                {`${statPeriod === "today" ? "Today" : statPeriod === "week" ? "This week" : "This month"} · includes your current drive as Business until you tag it`}
              </AppText>
            ) : null}
            {!tracking && profile?.country === "AU" && unit === "km" ? (
              <View testID="deduction-pill" style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 16,
                paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, backgroundColor: colors.profit + "1F", borderWidth: 1, borderColor: colors.profit + "59" }}>
                <Ionicons name="leaf-outline" size={14} color={colors.profit} />
                <AppText variant="caption" color={colors.figure}>
                  Tax deduction earned · A${(biz * 0.91).toFixed(2)}
                </AppText>
              </View>
            ) : null}
          </>
        );
      })()}

      {/* ---- Day odometer check (compare + auto-correct this car) ---- */}
      {activeVehicle?.id && !tracking && pendingTag == null ? (
        <OdometerCheck vehicle={activeVehicle} trips={trips} unit={unit} onCalibrated={reloadVehicles} />
      ) : null}

      {/* ---- Odometer reconciliation (read-only; manage the car in Profile) ---- */}
      {odo?.has_odometer ? (
        <ListCard label="Odometer check">
          <ListRow icon="speedometer-outline" label="Odometer vs GPS" value={`${odo.odometer_km} / ${odo.gps_km} ${unit}`} />
          {odo?.warning ? <ListRow icon="warning-outline" iconColor={colors.warm} label={odo.warning} /> : null}
        </ListCard>
      ) : null}

      {disclosure.element}
    </Screen>
  );
}

function BreathingRings({ color }: { color: string }) {
  const t = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(t, { toValue: 1, duration: 2600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(t, { toValue: 0, duration: 2600, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [t]);
  return (
    <View pointerEvents="none" style={{ position: "absolute", alignItems: "center", justifyContent: "center" }}>
      {[84, 130, 176].map((size, i) => (
        <Animated.View key={size} style={{
          position: "absolute", width: size, height: size, borderRadius: size / 2,
          borderWidth: 1, borderColor: color,
          opacity: t.interpolate({ inputRange: [0, 1], outputRange: [0.12 + i * 0.0, 0.4 - i * 0.1] }),
          transform: [{ scale: t.interpolate({ inputRange: [0, 1], outputRange: [0.92 - i * 0.02, 1.06 + i * 0.03] }) }],
        }} />
      ))}
    </View>
  );
}

function PulsingDot({ color }: { color: string }) {
  const a = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(a, { toValue: 0.25, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(a, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [a]);
  return <Animated.View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: color, marginRight: 8, opacity: a }} />;
}
