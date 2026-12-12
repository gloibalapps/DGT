import React, { useCallback, useState, useEffect } from "react";
import { View, Pressable, Linking, Platform, Alert } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { useAuth } from "@/src/auth";
import { FALLBACK_PLANS } from "@/src/PaywallScreen";
import { useSubscription } from "@/src/subscription";
import { api, resetLocalProfileId } from "@/src/api";
import { useLocationDisclosure } from "@/src/LocationDisclosure";
import * as IntentLauncher from "expo-intent-launcher";
import {
  WORK_TYPES, PLATFORMS, platformsForWorkType, US_STATES, US_NO_INCOME_TAX_STATES, COUNTRIES, WEEK_DAYS, countryFlag,
} from "@/src/config";
import {
  Screen, ScreenHeader, Card, AppText, Spinner, Input, Field, Select, SegmentedTabs, ListCard, ListRow, Toggle, closeAllListCards,
  PrimaryButton, SecondaryButton, useToast,
} from "@/src/ui";
import { getAutoBackupSchedule, setAutoBackupSchedule, DEFAULT_SCHEDULE, type AutoBackupSchedule } from "@/src/backup";
import { connectDrive, runBackupAndWait, backupErrorText, backupStaleness, type BackupStatus } from "@/src/backup";
import { CompanyPicker } from "@/src/CompanyPicker";
import { ueEnabled } from "@/src/ueParse";
import { payCheckSupported, PAY_FEATURE } from "@/src/payRules";
import { isoToAU } from "@/src/date";
import RemindersCard from "@/src/RemindersCard";

export default function Settings() {
  const { colors, mode, toggle, preference, setPreference } = useTheme();
  const { profile, updateProfile, version, vehicles, activeVehicleId, setActiveVehicle, reloadProfile, reloadVehicles, refresh } = useStore();
  const { user, signIn, signingIn, signOut } = useAuth();
  const { isActive: subActive, managed: subManaged, presentCustomerCenter, server: subServer, expired: subExpired, plans: subPlans } = useSubscription();
  const priceLine = [...(subPlans.length ? subPlans : FALLBACK_PLANS)].sort((a, b) => (a.period === "year" ? -1 : 1))
    .map((p) => `${p.title} ${p.price}`).join(" · ");
  const ySub = (subPlans.length ? subPlans : FALLBACK_PLANS);
  const yv = parseFloat((ySub.find((p) => p.period === "year")?.price || "").replace(/[^\d.]/g, ""));
  const mv = parseFloat((ySub.find((p) => p.period === "month")?.price || "").replace(/[^\d.]/g, ""));
  const saving = yv && mv && yv < mv * 12 ? Math.round((1 - yv / (mv * 12)) * 100) : 0;
  const subSub = subActive || subServer?.state === "active" ? "Your subscription is active"
    : subExpired ? "Free trial ended · read-only until you subscribe"
    : subServer?.state === "trial" && subServer.days_left != null
      ? `14-day free trial · ${subServer.days_left} day${subServer.days_left === 1 ? "" : "s"} left`
      : "14-day free trial · cancel anytime";
  const subDetail = subActive || subServer?.state === "active" ? subSub : `${subSub}\n${priceLine}${saving ? ` · Save ${saving}% yearly` : ""}`;
  const { show } = useToast();
  const router = useRouter();

  const [bizPct, setBizPct] = useState<number | null>(null);
  const [customPlatform, setCustomPlatform] = useState("");
  const [name, setName] = useState("");

  const [backup, setBackup] = useState<BackupStatus | null>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [howOpen, setHowOpen] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletePhrase, setDeletePhrase] = useState("");
  const [sched, setSched] = useState<AutoBackupSchedule>(DEFAULT_SCHEDULE);
  useEffect(() => { getAutoBackupSchedule().then(setSched); }, []);
  const updateSched = (patch: Partial<AutoBackupSchedule>) => {
    const next = { ...sched, ...patch }; setSched(next); setAutoBackupSchedule(next);
  };
  const [delStep, setDelStep] = useState<"phrase" | "backup">("phrase");
  const [delBackedUp, setDelBackedUp] = useState(false);
  const [delBusy, setDelBusy] = useState(false);
  const phraseOk = deletePhrase.trim().toUpperCase() === "DELETE MY ACCOUNT";

  const doDeleteAccount = async () => {
    if (!phraseOk) return;
    setDeleting(true);
    try {
      await api.deleteAccount();
      try { await signOut(); } catch { /* auth may be disabled */ }
      await resetLocalProfileId();
      await reloadProfile();
      await reloadVehicles();
      show("Your account and data have been deleted", "success");
      setConfirmDelete(false);
      setDeletePhrase(""); setDelStep("phrase"); setDelBackedUp(false);
      router.replace("/" as any);
    } catch {
      show("Couldn't delete account — please try again", "error");
    } finally {
      setDeleting(false);
    }
  };

  const backupBeforeDelete = async () => {
    setDelBusy(true);
    try {
      let st = backup;
      if (!st?.connected) st = await connectDrive();
      if (!st?.connected) { show("Connect Google Drive to make a backup", "info"); return; }
      const r = await runBackupAndWait();
      setBackup(r);
      setDelBackedUp(true);
      show("Backup saved to your Google Drive", "success");
    } catch (e) {
      show(backupErrorText(e), "error");
    } finally { setDelBusy(false); }
  };

  const loadBackup = useCallback(async () => {
    try { setBackup(await api.backupStatus()); } catch { /* ignore */ }
  }, []);

  const onConnectDrive = async () => {
    setBackupBusy(true);
    try {
      const st = await connectDrive();
      setBackup(st);
      show(st.connected ? "Google Drive connected" : "Drive not connected", st.connected ? "success" : "info");
    } catch { show("Couldn't connect Google Drive", "error"); }
    finally { setBackupBusy(false); }
  };

  const onBackupNow = async () => {
    setBackupBusy(true);
    try {
      const r = await runBackupAndWait();
      const n = r.last_backup_count ?? 0;
      show(`Backed up ${n} receipt${n === 1 ? "" : "s"} + all data to Drive`, "success");
      setBackup(r);
    } catch (e) {
      show(backupErrorText(e), "error");
      await loadBackup();
    }
    finally { setBackupBusy(false); }
  };

  const onDisconnectDrive = async () => {
    setBackupBusy(true);
    try { await api.disconnectBackup(); setBackup({ connected: false }); show("Drive disconnected", "info"); }
    catch { /* ignore */ }
    finally { setBackupBusy(false); }
  };

  const doRestore = async (version = 0) => {
    setBackupBusy(true);
    try {
      const r = await api.restoreBackup(version);
      const t = r?.total ?? 0;
      show(t ? `Restored ${t} record${t === 1 ? "" : "s"} from Drive` : "Nothing to restore yet", "success");
      await reloadVehicles?.();
      refresh?.();
      await loadBackup();
    } catch {
      show("Restore failed — reconnect Drive and try again", "error");
    } finally { setBackupBusy(false); }
  };

  const onRestore = () => {
    const hist = backup?.backup_history ?? [];
    const when = (i: number) => hist[i]?.at ? new Date(hist[i].at).toLocaleString() : (i === 0 ? "latest" : "older");
    // Android shows at most 3 buttons: offer the saved copies; tap outside to cancel.
    const choices = [0, 1, 2].filter((i) => i === 0 || hist[i]);
    Alert.alert(
      "Restore from Drive",
      "Drivers Gig Tax keeps your 3 most recent backups. Choose one to restore. Matching records are updated — nothing is duplicated.",
      choices.map((i) => ({ text: i === 0 ? `Latest (${when(0)})` : `${i === 1 ? "Previous" : "Two back"} (${when(i)})`, onPress: () => doRestore(i) })),
      { cancelable: true },
    );
  };

  useEffect(() => {
    if (!profile) return;
    setName(profile.driver_name || "");
  }, [profile]);

  const loadPct = useCallback(async () => {
    try {
      const today = new Date().toLocaleDateString("en-CA");
      const rep = await api.report("year", today);
      setBizPct(rep.business_use_pct);
    } catch { /* ignore */ }
  }, []);
  useFocusEffect(useCallback(() => () => closeAllListCards(), []));
  useFocusEffect(useCallback(() => { loadPct(); loadBackup(); }, [loadPct, version, loadBackup]));

  const disclosure = useLocationDisclosure();

  const openBatterySettings = async () => {
    try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS); }
    catch {
      try { await IntentLauncher.startActivityAsync(IntentLauncher.ActivityAction.BATTERY_SAVER_SETTINGS); }
      catch { Linking.openSettings(); }
    }
  };

  if (!profile) return <Screen><Spinner /></Screen>;

  const taxComplete = !!profile.legal_name && (profile.registration_status === "registered" || profile.registration_status === "not_registered");

  const workOptions = WORK_TYPES.map((w) => ({ key: w.key, label: ({ passengers: "Taxi / rideshare", delivery: "Delivery / courier", both: "Both" } as Record<string, string>)[w.key] ?? w.label }));
  const setWorkType = (k: string) => {
    if (k === profile.work_type) return;
    const allowed = platformsForWorkType(k as any).map((p) => p.name);
    const isKnown = (p: string) => PLATFORMS.some((x) => x.name === p);
    const dropped = profile.platforms.filter((p) => isKnown(p) && !allowed.includes(p));
    const apply = () => updateProfile({ work_type: k as any, platforms: profile.platforms.filter((p) => !isKnown(p) || allowed.includes(p)) });
    if (dropped.length === 0) return apply();
    if (Platform.OS === "web") { apply(); return; }
    Alert.alert("Change work type?", `${dropped.join(", ")} will be turned off because it doesn't fit this work type.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Change", onPress: apply },
    ]);
  };
  const lastBackup = backup?.last_backup_at
    ? new Date(backup.last_backup_at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : null;
  // Warn when the last Drive backup is over 3 days old (or never ran).
  const { stale: staleRaw, days: backupAgeDays } = backupStaleness(backup);
  const backupStale = staleRaw && !backupBusy;

  return (
    <Screen header={<ScreenHeader title="Profile" />} scroll headerScrolls>
      <AppText testID="group-account" variant="h2" style={{ marginTop: 0, marginBottom: 10 }}>Account</AppText>

      {/* Account */}
      {user ? (
        <ListCard label="Account" collapsible summary={user.email}>
          <View style={{ flexDirection: "row", alignItems: "center", minHeight: 64, paddingVertical: 12 }}>
            {user.picture ? (
              <Image source={{ uri: user.picture }} style={{ width: 40, height: 40, borderRadius: 20, marginRight: 12 }} contentFit="cover" />
            ) : (
              <View style={{ width: 40, height: 40, borderRadius: 20, marginRight: 12, backgroundColor: colors.surfaceAlt, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="person-outline" size={20} color={colors.dim} />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <AppText variant="bodySemi">{user.name || "Signed in"}</AppText>
              <AppText variant="caption" color={colors.dim}>{user.email}</AppText>
            </View>
          </View>
          {user.is_demo ? (
            <ListRow testID="set-demo-banner" icon="flask-outline" iconColor={colors.warm} label="Demo account"
              sub="Sample data only — it's removed after 24 hours. Sign out and sign in to keep your own records." />
          ) : (
            <ListRow icon="cloud-done-outline" iconColor={colors.profit} label="Your data syncs securely across your phones" />
          )}
          <ListRow testID="set-signout" icon="log-out-outline" iconColor={colors.dim} label="Sign out" onPress={signOut} />
        </ListCard>
      ) : (
        <ListCard label="Account" collapsible summary="Not signed in">
          <ListRow testID="set-signin" icon="logo-google" label={signingIn ? "Signing in…" : "Sign in with Google"}
            sub="Keep your data safe and synced across your phones" onPress={signIn} />
        </ListCard>
      )}

      {/* Subscription */}
      <ListCard label="Subscription" collapsible summary={subActive ? "Active" : "Not subscribed"} summaryColor={subActive ? colors.profit : undefined}>
        <ListRow testID="set-subscription" icon="star-outline" label={subActive ? "Drivers Gig Tax" : "Subscribe to Drivers Gig Tax"}
          sub={subDetail}
          value={subActive ? "Active" : undefined} valueColor={colors.profit}
          onPress={() => router.push("/paywall" as any)} />
        {subActive && subManaged ? (
          <ListRow testID="set-manage-subscription" icon="settings-outline" label="Manage subscription"
            sub="Change plan, restore or cancel" onPress={() => void presentCustomerCenter()} />
        ) : null}
      </ListCard>

      {/* Backups — Google Drive */}
      {backup?.connected ? (
        <ListCard label="Backups" collapsible summary={backupStale ? "Backup overdue" : lastBackup ? `Last ${lastBackup}` : "Connected"} summaryColor={backupStale ? colors.warm : colors.profit}>
          <ListRow testID="import-file-row" icon="download-outline" label="Import from file" sub="Bring in income, expenses or trips from a CSV" onPress={() => router.push("/import-file" as any)} />
          <ListRow testID="export-csv-row" icon="share-outline" label="Export CSV" sub="Send your income, expenses and trips as a spreadsheet" onPress={() => router.push("/export-csv" as any)} />
          <ListRow icon="cloud-done-outline" iconColor={colors.profit} label="Google Drive connected"
            sub={`${backup.email || "Your Drive"} · ${lastBackup ? `last backup ${lastBackup}` : "not backed up yet"}`} />
          {backupStale ? (
            <ListRow testID="backup-stale-warning" icon="warning-outline" iconColor={colors.warm}
              label={backup.last_backup_at ? `Last backup was ${backupAgeDays} days ago` : "No backup yet"}
              sub="Tap Back up now to keep your receipts & records safe." />
          ) : null}
          {backup.backup_state === "error" && backup.last_error ? (
            <ListRow testID="backup-error" icon="alert-circle-outline" iconColor={colors.loss} label={`Last backup failed: ${backup.last_error}`} />
          ) : null}
          <View style={{ flexDirection: "row", gap: 12, paddingVertical: 12 }}>
            <PrimaryButton testID="backup-now" label={backupBusy || backup.backup_state === "running" ? "Backing up…" : "Back up now"}
              onPress={onBackupNow} disabled={backupBusy} style={{ flex: 1 }} />
            <SecondaryButton testID="backup-restore" label="Restore" onPress={onRestore} disabled={backupBusy} style={{ flex: 1 }} />
          </View>
          <View style={{ paddingBottom: 8 }}>
            <AppText variant="label" color={colors.dim} style={{ marginBottom: 6 }}>Automatic backup</AppText>
            <View style={{ flexDirection: "row", gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Select testID="backup-freq" title="How often" value={sched.freq} onChange={(k) => updateSched({ freq: k as any })}
                  options={[{ key: "daily", label: "Daily" }, { key: "weekly", label: "Weekly" }, { key: "off", label: "Off" }]} />
              </View>
              {sched.freq !== "off" ? (
                <View style={{ flex: 1 }}>
                  <Select testID="backup-hour" title="Time" value={String(sched.hour)} onChange={(k) => updateSched({ hour: Number(k) })}
                    options={Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? "am" : "pm"}` }))} />
                </View>
              ) : null}
            </View>
            <AppText variant="caption" color={colors.dim} style={{ marginTop: 6 }}>
              {sched.freq === "off" ? "Automatic backups are off. Use Back up now." : "Runs the first time you open the app at or after this time."}
            </AppText>
          </View>
          <ListRow testID="backup-how" label="How backups work" trailingIcon={howOpen ? "chevron-up" : "chevron-down"}
            onPress={() => setHowOpen((o) => !o)}
            sub={howOpen ? "Receipts, a CSV and a full backup of your income, expenses & trips go to a “GigTax Backups” folder in your Drive — automatically once a day. The last 3 backups are kept, so an accidental backup never overwrites your only copy. On a new phone, connect the same Google account and tap Restore." : undefined} />
          <Pressable testID="backup-disconnect" onPress={onDisconnectDrive} disabled={backupBusy}
            style={{ minHeight: 48, justifyContent: "center", borderTopWidth: 1, borderTopColor: colors.divider }}>
            <AppText variant="body" color={colors.loss}>Disconnect Google Drive</AppText>
          </Pressable>
        </ListCard>
      ) : (
        <ListCard label="Backups" collapsible summary="Not connected">
          <ListRow testID="import-file-row" icon="download-outline" label="Import from file" sub="Bring in income, expenses or trips from a CSV" onPress={() => router.push("/import-file" as any)} />
          <ListRow testID="export-csv-row" icon="share-outline" label="Export CSV" sub="Send your income, expenses and trips as a spreadsheet" onPress={() => router.push("/export-csv" as any)} />
          <ListRow icon="cloud-outline" label="Back up to Google Drive"
            sub={backup?.needs_reauth ? "Reconnect needed — please connect again" : "Keep your receipts & records safe in your own Drive"} />
          <View style={{ paddingVertical: 12 }}>
            <PrimaryButton testID="backup-connect" label={backupBusy ? "Connecting…" : "Connect Google Drive"}
              onPress={onConnectDrive} disabled={backupBusy} />
          </View>
        </ListCard>
      )}

      <AppText testID="group-driving" variant="h2" style={{ marginTop: 12, marginBottom: 10 }}>Driving</AppText>

      {/* Driver */}
      <ListCard label="Driver" collapsible summary={name.trim() || "Add your name"}>
        <View style={{ paddingTop: 12 }}>
          <Field label="Your name" hint="Shown on your dashboard">
            <Input testID="set-driver-name" value={name} onChangeText={setName}
              placeholder="e.g. Alex" returnKeyType="done"
              onBlur={() => updateProfile({ driver_name: name.trim() || null })}
              onSubmitEditing={() => updateProfile({ driver_name: name.trim() || null })} />
          </Field>
        </View>
      </ListCard>

      {/* Work type */}
      <ListCard label="Service type" collapsible hideChevron summary={workOptions.find((o) => o.key === profile.work_type)?.label ?? ""}>
        {WORK_TYPES.map((w, i) => (
          <ListRow key={w.key} testID={`set-worktype-${w.key}`} icon={w.icon as any} label={workOptions[i].label}
            right={profile.work_type === w.key ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : undefined}
            onPress={() => setWorkType(w.key)} />
        ))}
      </ListCard>

      {/* Companies you drive for */}
      <ListCard label="Work platforms" collapsible summary={profile.platforms.length ? `${profile.platforms.length} added` : "None yet"}>
        <View style={{ paddingVertical: 12 }}>
          <CompanyPicker selected={profile.platforms} workType={profile.work_type}
            onChange={(next) => {
              const before = profile.platforms;
              const removed = before.filter((p) => !next.includes(p));
              updateProfile({ platforms: next });
              if (removed.length) show(`${removed.join(", ")} removed — your records are kept`, "info", {
                label: "Undo", onPress: () => { updateProfile({ platforms: before }); },
              });
            }} />
        </View>
      </ListCard>

      {/* Minimum guarantee */}
      <ListCard label={PAY_FEATURE} collapsible summary={payCheckSupported(profile) ? (ueEnabled(profile) ? "On" : "Off") : "Info"}>
        {payCheckSupported(profile) ? (
          <>
            <ListRow label="Log delivery jobs" sub="Enter each job (Uber Eats, DoorDash, Menulog…) to check your engaged-time earnings against the legal minimum."
              right={<Toggle testID="ue-toggle" value={ueEnabled(profile)}
                onChange={() => updateProfile({ ue_guarantee_enabled: !ueEnabled(profile) } as any)} />} />
            {ueEnabled(profile) ? (
              <View style={{ paddingVertical: 12 }}>
                <Field label="Vehicle" hint="Until 31 Dec 2026: car A$32.00, motorbike A$31.50, bicycle or e-bike A$31.30 per engaged hour. Reported 2027 rates are A$0.50 higher and still to be confirmed.">
                  <Select testID="ue-vehicle" title="Vehicle" value={(profile as any).ue_vehicle_type || "car"}
                    options={[{ key: "car", label: "Car" }, { key: "motorbike", label: "Motorbike" }, { key: "bicycle", label: "Bicycle" }]}
                    onChange={(k) => updateProfile({ ue_vehicle_type: k } as any)} />
                </Field>
              </View>
            ) : null}
          </>
        ) : (
          <ListRow label="No automatic check for your area" sub="See the rules that apply where you drive." onPress={() => router.push("/guarantee" as any)} />
        )}
      </ListCard>

      {/* GPS and battery (Android only — nothing else to show elsewhere) */}
      {Platform.OS === "android" ? (
        <ListCard label="GPS and battery" collapsible summary="Background tracking">
          <ListRow testID="battery-optimization" label="Battery & background tracking"
            sub="Allow Drivers Gig Tax to run without battery limits so tracking isn't stopped." onPress={openBatterySettings} />
        </ListCard>
      ) : null}

      {/* Vehicles */}
      <ListCard label="Vehicles" collapsible summary={`${vehicles.length} vehicle${vehicles.length === 1 ? "" : "s"}`}>
        {vehicles.map((v) => {
          const active = v.id === activeVehicleId;
          const disposed = !!v.disposal_date;
          return (
            <ListRow key={v.id} testID={`set-vehicle-${v.id}`} icon="car-outline" iconColor={disposed ? colors.dim : colors.accent}
              label={v.registration || v.make_model || "Vehicle"}
              sub={disposed ? `Disposed ${isoToAU(v.disposal_date!)} · history kept`
                : (v.registration && v.make_model ? v.make_model : "Tap to add rego, model & odometer")}
              value={disposed ? "Disposed" : active ? "Active" : undefined}
              valueColor={disposed ? colors.dim : colors.profit}
              right={!disposed && !active ? (
                <Pressable testID={`set-vehicle-activate-${v.id}`} onPress={() => v.id && setActiveVehicle(v.id)}
                  style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 4 }}>
                  <AppText variant="bodySemi" color={colors.accent}>Set active</AppText>
                </Pressable>
              ) : undefined}
              onPress={() => router.push(`/vehicle?id=${v.id}` as any)} />
          );
        })}
        <ListRow testID="set-add-vehicle" icon="add" label="Add vehicle" onPress={() => router.push("/vehicle" as any)} />
      </ListCard>

      <AppText testID="group-tax" variant="h2" style={{ marginTop: 12, marginBottom: 10 }}>Tax</AppText>

      {/* Tax */}
      <ListCard label="Tax settings" collapsible summary={taxComplete ? "Complete" : "Needs setup"} summaryColor={taxComplete ? colors.profit : colors.warm}>
        <ListRow label="Business use (this FY)" sub="From your tagged trips — read-only" value={bizPct == null ? "—" : `${bizPct}%`} />
        <ListRow testID="set-tax-setup" icon={taxComplete ? "checkmark-circle" : "alert-circle-outline"}
          iconColor={taxComplete ? colors.profit : colors.warm} label="Tax setup"
          sub={taxComplete ? "Complete — registration, method & details on file" : "Add legal name, registration status and more"}
          onPress={() => router.push("/tax-setup" as any)} />
        <ListRow icon={profile.country === "US" ? "git-compare-outline" : "lock-closed-outline"} iconColor={colors.dim}
          label={profile.country === "US" ? "Standard mileage vs actual" : "Logbook method"}
          sub={profile.country === "US"
            ? "Compares the IRS standard mileage rate (72.5¢/mi Jan–Jun 2026, 76¢ from 1 Jul) against actual expenses and uses the larger deduction."
            : "Cents-per-km is capped at 5,000 business km/year (88c/km FY25-26, 91c from 1 Jul 2026) — full-time drivers exceed it in weeks."} />
      </ListCard>

      <RemindersCard country={profile.country} gstRegistered={profile.registration_status === "registered"} />

      <AppText testID="group-general" variant="h2" style={{ marginTop: 12, marginBottom: 10 }}>General</AppText>

      {/* Region & preferences */}
      <ListCard label="Country" collapsible summary={`${countryFlag(profile.country)} ${COUNTRIES.find((c) => c.code === profile.country)?.name ?? profile.country}`}>
        <View style={{ paddingVertical: 12 }}>
          <View style={{ flexDirection: "row", gap: 18, marginBottom: 12 }}>
            {COUNTRIES.filter((c) => c.active).map((c) => {
              const on = c.code === profile.country;
              return (
                <Pressable key={c.code} testID={`set-country-${c.code}`} accessibilityRole="radio" accessibilityLabel={c.name}
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    if (c.code === profile.country) return;
                    updateProfile({ country: c.code as any, region: c.code === "AU" ? (profile.region || "NSW") : (c.code === "US" ? (profile.region || "CA") : null) } as any);
                    show(`Switched to ${c.name}`, "success");
                  }}
                  style={{ alignItems: "center", gap: 6, paddingHorizontal: 6 }}>
                  <AppText style={{ fontSize: 28, lineHeight: 34 }}>{countryFlag(c.code)}</AppText>
                  <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: on ? colors.accent : colors.dim,
                    alignItems: "center", justifyContent: "center" }}>
                    {on ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {profile.country === "US" ? (
            <Field label="State" hint={US_NO_INCOME_TAX_STATES.includes(profile.region || "")
              ? `${profile.region} has no state income tax. Reports estimate federal tax only.`
              : "Reports currently estimate federal tax only."}>
              <Select testID="set-usstate" title="State" value={profile.region || "CA"}
                options={US_STATES.map((s) => ({ key: s, label: s }))} onChange={(r) => updateProfile({ region: r })} />
            </Field>
          ) : null}
          <Field label="Week starts on" hint="Used for your weekly total, goal and insights.">
            <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 12 }}>
              {WEEK_DAYS.map((d) => {
                const on = (profile.week_start ?? 0) === d.key;
                return (
                  <Pressable key={d.key} testID={`set-weekstart-${d.key}`} accessibilityRole="radio" accessibilityState={{ selected: on }}
                    hitSlop={6} onPress={() => updateProfile({ week_start: d.key } as any)}
                    style={{ width: "50%", flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: on ? colors.accent : colors.dim,
                      alignItems: "center", justifyContent: "center" }}>
                      {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
                    </View>
                    <AppText variant="body" color={on ? colors.text : colors.dim}>{d.label}</AppText>
                  </Pressable>
                );
              })}
            </View>
          </Field>
        </View>
      </ListCard>

      {/* Help */}
      <ListCard label="Help" collapsible>
        <ListRow testID="set-manual" icon="book-outline" label="User guide" onPress={() => router.push("/manual" as any)} />
        <ListRow testID="set-privacy" icon="shield-checkmark-outline" label="Privacy Policy" onPress={() => router.push("/privacy" as any)} />
        <ListRow testID="set-terms" icon="document-text-outline" label="Terms of Service" onPress={() => router.push("/terms" as any)} />
      </ListCard>

      <AppText testID="group-management" variant="h2" style={{ marginTop: 12, marginBottom: 10 }}>Account management</AppText>

      {/* Delete account — App Store / Play requirement */}
      <View style={{ marginBottom: 40 }}>
        {!confirmDelete ? (
          <Pressable testID="set-delete-account" onPress={() => setConfirmDelete(true)}
            style={{ minHeight: 48, alignItems: "center", justifyContent: "center" }}>
            <AppText variant="bodySemi" color={colors.loss}>Delete account</AppText>
          </Pressable>
        ) : (
          <Card>
            <AppText variant="bodySemi">Delete your account?</AppText>
            <AppText variant="caption" color={colors.dim} style={{ marginTop: 6, lineHeight: 18 }}>
              This permanently erases your profile, trips, income, expenses, vehicles and logged hours, and disconnects any backup. This can&apos;t be undone.
            </AppText>
            {delStep === "phrase" ? (
              <>
                <AppText variant="caption" color={colors.dim} style={{ marginTop: 12, marginBottom: 6 }}>
                  To confirm, type DELETE MY ACCOUNT below.
                </AppText>
                <Input testID="set-delete-phrase" value={deletePhrase} onChangeText={setDeletePhrase}
                  placeholder="DELETE MY ACCOUNT" autoCapitalize="characters" autoCorrect={false} />
                <Pressable testID="set-delete-continue" onPress={() => setDelStep("backup")} disabled={!phraseOk}
                  style={{ minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 8, opacity: phraseOk ? 1 : 0.4 }}>
                  <AppText variant="bodySemi" color={colors.loss}>Continue</AppText>
                </Pressable>
              </>
            ) : delBackedUp ? (
              <>
                <AppText variant="bodySemi" color={colors.profit} style={{ marginTop: 12 }}>Backup saved to your Google Drive.</AppText>
                <AppText variant="caption" color={colors.dim} style={{ marginTop: 4 }}>The backup file stays in your Drive after the account is deleted.</AppText>
                <Pressable testID="set-delete-confirm" onPress={doDeleteAccount} disabled={deleting}
                  style={{ minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 8, opacity: deleting ? 0.4 : 1 }}>
                  <AppText variant="bodySemi" color={colors.loss}>{deleting ? "Deleting…" : "Delete permanently"}</AppText>
                </Pressable>
              </>
            ) : (
              <>
                <AppText variant="bodySemi" style={{ marginTop: 12 }}>Do you want a complete backup first?</AppText>
                <AppText variant="caption" color={colors.dim} style={{ marginTop: 4, marginBottom: 10 }}>
                  We'll save all your records and receipts to your Google Drive.
                </AppText>
                <View style={{ flexDirection: "row", gap: 12 }}>
                  <PrimaryButton testID="set-delete-backup-yes" tone="soft" label={delBusy ? "Backing up…" : "Yes, back up"} style={{ flex: 1 }}
                    onPress={backupBeforeDelete} disabled={delBusy} />
                  <SecondaryButton testID="set-delete-backup-no" label="No, delete now" style={{ flex: 1 }}
                    onPress={doDeleteAccount} disabled={delBusy || deleting} tone="danger" />
                </View>
              </>
            )}
            <SecondaryButton testID="set-delete-cancel" label="Cancel" onPress={() => { setConfirmDelete(false); setDeletePhrase(""); setDelStep("phrase"); setDelBackedUp(false); }} disabled={deleting || delBusy} />
          </Card>
        )}
      </View>
      {disclosure.element}
    </Screen>
  );
}
