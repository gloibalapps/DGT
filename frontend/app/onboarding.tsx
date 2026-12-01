import React, { useState } from "react";
import { View, ScrollView, Pressable, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api } from "@/src/api";
import { PlatformDetailsEditor, type PlatformDetails } from "@/src/PlatformDetails";
import { AppText, Card, PrimaryButton, SecondaryButton, Input, Field, ChipRow, useToast, DateField, ThemeToggleButton } from "@/src/ui";
import { COUNTRIES, US_STATES, WORK_TYPES, PLATFORMS, platformsForWorkType, OWNERSHIP, FREQUENCIES, WEEK_DAYS, flagUrl } from "@/src/config";

export default function Onboarding() {
  const { colors } = useTheme();
  const { updateProfile, activeVehicleId, reloadVehicles } = useStore();
  const { show } = useToast();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);

  const [country, setCountry] = useState("AU");
  const [region, setRegion] = useState("NSW");
  const [workType, setWorkType] = useState<string>("");
  const [platforms, setPlatforms] = useState<string[]>([]);
  const [platformDetails, setPlatformDetails] = useState<PlatformDetails>({});
  const [customCompany, setCustomCompany] = useState("");
  const [ownership, setOwnership] = useState<string>("");
  const [acqDate, setAcqDate] = useState("");
  const [recEnabled, setRecEnabled] = useState(false);
  const [recAmount, setRecAmount] = useState("");
  const [recFreq, setRecFreq] = useState("weekly");
  const [recAnchorType, setRecAnchorType] = useState<"acquisition" | "gigstart">("gigstart");
  const [recAnchorDate, setRecAnchorDate] = useState("");
  const [weekStart, setWeekStart] = useState(0);

  const total = 6;

  const canNext = () => {
    if (step === 0) return !!country && !!region;
    if (step === 1) return !!workType;
    if (step === 2) return platforms.length >= 1;
    if (step === 4) return !!ownership;
    return true;
  };

  const togglePlatform = (p: string) =>
    setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  const finish = async () => {
    setSaving(true);
    const acqISO = acqDate || null;
    let rec: any = null;
    if (recEnabled) {
      const amt = parseFloat(recAmount);
      if (!amt) { show("Enter the payment amount", "error"); setSaving(false); return; }
      const chosen = recAnchorType === "acquisition" ? (acqDate || recAnchorDate) : recAnchorDate;
      if (!chosen) { show("Pick when the payment started", "error"); setSaving(false); return; }
      rec = { amount: amt, frequency: recFreq as any, anchor_type: recAnchorType, anchor_date: chosen };
    }
    const p = await updateProfile({
      country, region, work_type: workType as any, platforms, platform_details: platformDetails,
      vehicle_ownership: ownership as any,
      acquisition_date: acqISO,
      recurring_payment: rec,
      week_start: weekStart,
      onboarded: true,
    });
    if (!p) {
      show("Couldn't save your setup — check your connection and try again", "error");
      setSaving(false);
      return;
    }
    // Sync the driver's first vehicle with what they picked here.
    if (activeVehicleId) {
      try {
        await api.updateVehicle(activeVehicleId, {
          ownership: ownership as any,
          recurring_payment: rec,
          business_use_start: acqISO,
        });
        await reloadVehicles();
      } catch { /* non-blocking */ }
    }
    router.replace("/(tabs)/home" as any);
  };

  const next = () => {
    if (step < total - 1) setStep(step + 1);
    else finish();
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.bg }}>
        {/* route-line progress signature */}
        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <View style={{ height: 4, backgroundColor: colors.surfaceAlt, borderRadius: 999, overflow: "hidden" }}>
            <View style={{ height: 4, width: `${((step + 1) / total) * 100}%`, backgroundColor: colors.accent }} />
          </View>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 10 }}>
            <AppText variant="label" color={colors.dim}>Step {step + 1} of {total}</AppText>
            <ThemeToggleButton />
            {step > 0 ? (
              <Pressable testID="onboarding-back" onPress={() => setStep(step - 1)}>
                <AppText variant="label" color={colors.accent}>Back</AppText>
              </Pressable>
            ) : (
              <AppText variant="label" color={colors.accent}>Drive. Track. Done.</AppText>
            )}
          </View>
        </View>
      </SafeAreaView>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 20 }} showsVerticalScrollIndicator={false}>
          {step === 0 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>Where do you drive?</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 20 }}>
                Tax rules differ by country. Australia is fully supported today.
              </AppText>
              {COUNTRIES.map((c) => {
                const active = c.code === country;
                return (
                  <Pressable key={c.code} testID={`country-${c.code}`}
                    disabled={!c.active}
                    onPress={() => { setCountry(c.code); if (c.code === "US") setRegion("CA"); else if (c.code === "AU") setRegion("NSW"); }}
                    style={{ marginBottom: 10, opacity: c.active ? 1 : 0.4 }}>
                    <Card style={{ borderColor: active ? colors.accent : colors.border, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                      <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
                        <Image source={{ uri: flagUrl(c.code, 160) }}
                          style={{ width: 46, height: 31, borderRadius: 5, marginRight: 14, borderWidth: 1, borderColor: colors.border }}
                          contentFit="cover" />
                        <View style={{ flex: 1 }}>
                          <AppText variant="bodySemi">{c.name}</AppText>
                          <AppText variant="caption" color={colors.dim}>{c.currency} · {c.distanceUnit}{c.active ? "" : " · coming soon"}</AppText>
                        </View>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={22} color={colors.accent} /> : null}
                    </Card>
                  </Pressable>
                );
              })}
              {country === "US" && (
                <View style={{ marginTop: 14 }}>
                  <AppText variant="label" color={colors.dim} style={{ marginBottom: 8 }}>State</AppText>
                  <ChipRow options={US_STATES.map((s) => ({ key: s, label: s }))} value={region || "CA"}
                    onChange={setRegion} testIDPrefix="usstate" />
                </View>
              )}
            </View>
          )}

          {step === 1 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>What kind of driving?</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 20 }}>
                This is the single most important answer — it decides your GST obligations.
              </AppText>
              {WORK_TYPES.map((w) => {
                const active = w.key === workType;
                return (
                  <Pressable key={w.key} testID={`worktype-${w.key}`} onPress={() => {
                      setWorkType(w.key);
                      const allowed = platformsForWorkType(w.key).map((p) => p.name);
                      setPlatforms((cur) => cur.filter((p) => allowed.includes(p)));
                    }} style={{ marginBottom: 10 }}>
                    <Card style={{ borderColor: active ? colors.accent : colors.border, flexDirection: "row", alignItems: "flex-start" }}>
                      <Ionicons name={w.icon as any} size={24} color={active ? colors.accent : colors.dim} style={{ marginRight: 12, marginTop: 2 }} />
                      <View style={{ flex: 1 }}>
                        <AppText variant="bodySemi">{w.label}</AppText>
                        <AppText variant="caption" color={colors.dim} style={{ marginTop: 3 }}>{w.hint}</AppText>
                      </View>
                      {active ? <Ionicons name="checkmark-circle" size={20} color={colors.accent} /> : null}
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          )}

          {step === 2 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>Which platforms?</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 20 }}>
                Pick all you drive for. Speeds up logging income later.
              </AppText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                {platformsForWorkType(workType).map((p) => {
                  const active = platforms.includes(p.name);
                  return (
                    <Pressable key={p.name} testID={`platform-${p.name}`} onPress={() => togglePlatform(p.name)}
                      style={{
                        paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12,
                        backgroundColor: active ? colors.accent : colors.surface,
                        borderWidth: 1, borderColor: active ? colors.accent : colors.border,
                      }}>
                      <AppText variant="bodyMed" color={active ? colors.bg : colors.text}>{p.name}</AppText>
                    </Pressable>
                  );
                })}
                {platforms.filter((n) => !PLATFORMS.some((x) => x.name === n)).map((n) => (
                  <Pressable key={n} onPress={() => togglePlatform(n)}
                    style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, backgroundColor: colors.accent,
                      borderWidth: 1, borderColor: colors.accent }}>
                    <AppText variant="bodyMed" color={colors.bg}>{n}</AppText>
                  </Pressable>
                ))}
              </View>
              <View style={{ marginTop: 20 }}>
                <Field label="Other company" hint="Taxi or courier company not listed? Add its name. You can add more later in Profile.">
                  <Input testID="onboarding-custom-company" value={customCompany} onChangeText={setCustomCompany}
                    placeholder="e.g. 13cabs, Toll Couriers" autoCapitalize="words" />
                </Field>
                <SecondaryButton testID="onboarding-custom-company-add" label="Add company" icon="add" disabled={!customCompany.trim()}
                  onPress={() => {
                    const n = customCompany.trim().slice(0, 40);
                    if (n && !platforms.some((x) => x.toLowerCase() === n.toLowerCase())) setPlatforms((c) => [...c, n]);
                    setCustomCompany("");
                  }} />
              </View>
            </View>
          )}

          {step === 3 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>How do you work with them?</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 12 }}>
                Through the app, or subcontracted to a company. Optional — you can skip this.
              </AppText>
              <PlatformDetailsEditor platforms={platforms} details={platformDetails} onChange={setPlatformDetails} />
            </View>
          )}

          {step === 4 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>Your vehicle</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 20 }}>
                Ownership changes what you can claim.
              </AppText>
              {OWNERSHIP.map((o) => {
                const active = o.key === ownership;
                return (
                  <Pressable key={o.key} testID={`ownership-${o.key}`} onPress={() => setOwnership(o.key)} style={{ marginBottom: 10 }}>
                    <Card style={{ borderColor: active ? colors.accent : colors.border }}>
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                        <AppText variant="bodySemi">{o.label}</AppText>
                        {active ? <Ionicons name="checkmark-circle" size={20} color={colors.accent} /> : null}
                      </View>
                      {active ? (
                        <AppText variant="caption" color={o.key === "rental" ? colors.warm : colors.dim} style={{ marginTop: 6 }}>{o.note}</AppText>
                      ) : null}
                    </Card>
                  </Pressable>
                );
              })}
              <Field label="Vehicle acquisition date (optional)">
                <DateField testID="acq-date" value={acqDate} onChange={setAcqDate} maxToday />
              </Field>
            </View>
          )}

          {step === 5 && (
            <View>
              <AppText variant="displaySemi" style={{ fontSize: 28, marginBottom: 4 }}>Your week & payment</AppText>
              <AppText variant="body" color={colors.dim} style={{ marginBottom: 20 }}>
                Set which day your driving week starts so weekly totals match your platforms. Add a recurring vehicle payment if you have one — optional.
              </AppText>
              <Field label="Week starts on" hint="Used for your Weekly total, weekly goal and insights">
                <ChipRow options={WEEK_DAYS.map((d) => ({ key: String(d.key), label: d.label }))}
                  value={String(weekStart)} onChange={(k) => setWeekStart(Number(k))} testIDPrefix="weekstart" />
              </Field>
              <Pressable testID="recurring-toggle" onPress={() => setRecEnabled(!recEnabled)}>
                <Card style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 14 }}>
                  <AppText variant="bodySemi">I have a recurring vehicle payment</AppText>
                  <View style={{
                    width: 48, height: 28, borderRadius: 999, padding: 3,
                    backgroundColor: recEnabled ? colors.accent : colors.surfaceAlt,
                    alignItems: recEnabled ? "flex-end" : "flex-start",
                  }}>
                    <View style={{ width: 22, height: 22, borderRadius: 999, backgroundColor: "#fff" }} />
                  </View>
                </Card>
              </Pressable>
              {recEnabled && (
                <View>
                  <Field label="Amount per cycle">
                    <Input testID="rec-amount" value={recAmount} onChangeText={setRecAmount}
                      placeholder="250" keyboardType="decimal-pad" />
                  </Field>
                  <Field label="Frequency">
                    <ChipRow options={FREQUENCIES.map((f) => ({ key: f.key, label: f.label }))}
                      value={recFreq} onChange={setRecFreq} testIDPrefix="freq" />
                  </Field>
                  <Field label="Count from">
                    <ChipRow
                      options={[{ key: "gigstart", label: "Gig-work start" }, { key: "acquisition", label: "Vehicle acquisition" }]}
                      value={recAnchorType}
                      onChange={(k) => { setRecAnchorType(k as any); if (k === "acquisition" && acqDate) setRecAnchorDate(acqDate); }}
                      testIDPrefix="anchor" />
                  </Field>
                  <Field label="Payment start date" hint="When your first rental/lease/loan payment was — this is what makes the total accurate">
                    <DateField testID="rec-anchor-date" value={recAnchorDate} onChange={setRecAnchorDate} maxToday />
                  </Field>
                </View>
              )}
            </View>
          )}
        </ScrollView>

        <SafeAreaView edges={["bottom"]} style={{ paddingHorizontal: 16, paddingTop: 8 }}>
          <PrimaryButton testID="onboarding-next" label={step === total - 1 ? (saving ? "Setting up…" : "Start driving") : "Continue"}
            onPress={next} disabled={!canNext() || saving} />
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}
