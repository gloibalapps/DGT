import React, { useMemo, useState } from "react";
import { View, ScrollView, Pressable, ActivityIndicator, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Linking from "expo-linking";

import { useTheme, FONT } from "@/src/theme";
import { useAuth } from "@/src/auth";
import { AppText, PrimaryButton, useToast, ThemeToggleButton } from "@/src/ui";
import { useSubscription, Plan } from "@/src/subscription";

const FEATURES = [
  { icon: "car-sport", text: "Unlimited vehicles & logbooks" },
  { icon: "document-text", text: "BAS, Schedule C & CSV tax reports" },
  { icon: "scan", text: "AI receipt scanning" },
  { icon: "cash", text: "Live tax-savings estimates" },
  { icon: "cloud-done", text: "Secure cloud sync across your phones" },
];

// Shown only when RevenueCat isn't running (web preview / Expo Go / keys not set).
const FALLBACK_PLANS: Plan[] = [
  { id: "yearly", title: "Yearly", price: "A$199.99", period: "year", trial: false, pkg: null },
  { id: "monthly", title: "Monthly", price: "A$19.99", period: "month", trial: false, pkg: null },
];

function parsePrice(s: string): number | null {
  const m = (s || "").replace(/,/g, "").match(/([\d.]+)/);
  return m ? parseFloat(m[1]) : null;
}

export default function PaywallScreen({ gate = false, expired = false, onContinueReadOnly }:
  { gate?: boolean; expired?: boolean; onContinueReadOnly?: () => void }) {
  const { colors } = useTheme();
  const { signOut } = useAuth();
  const toast = useToast();
  const { plans, isActive, managed, restore, presentPaywall, server, refreshServer } = useSubscription();

  const list = useMemo<Plan[]>(() => {
    const src = plans.length ? [...plans] : FALLBACK_PLANS;
    // Yearly first (recommended).
    return src.sort((a, b) => (a.period === "year" ? -1 : 1));
  }, [plans]);

  const [selectedId, setSelectedId] = useState<string>(
    () => (list.find((p) => p.period === "year") || list[0])?.id
  );
  const [busy, setBusy] = useState(false);

  const selected = list.find((p) => p.id === selectedId) || list[0];

  const savings = useMemo(() => {
    const y = list.find((p) => p.period === "year");
    const m = list.find((p) => p.period === "month");
    const yv = y && parsePrice(y.price);
    const mv = m && parsePrice(m.price);
    if (!yv || !mv) return null;
    const pct = Math.round((1 - yv / (mv * 12)) * 100);
    return pct > 0 ? pct : null;
  }, [list]);

  async function onSubscribe() {
    // In a real native build, show RevenueCat's remote-configured paywall so
    // pricing, trials and layout are managed from the dashboard.
    if (managed) {
      setBusy(true);
      const ok = await presentPaywall();
      if (ok) await refreshServer(true);
      setBusy(false);
      if (!ok) toast.show("Purchase didn't complete. Please try again.");
      return;
    }
    toast.show("Purchases aren't available in this build.");
  }

  async function onRestore() {
    if (!managed) { toast.show("Purchases aren't available in this build."); return; }
    setBusy(true);
    const ok = await restore();
    await refreshServer(true);
    setBusy(false);
    toast.show(ok ? "Subscription restored." : "No active subscription found.");
  }

  // The 14-day free trial is granted by the server from sign-up, so the store
  // products carry no intro offer (no second trial). `selected.trial` stays
  // supported in case the owner turns an aligned store offer back on.
  const inTrial = server?.state === "trial";
  const cta = selected?.trial && !inTrial ? "Start 14-day free trial" : "Subscribe";
  const priceLine = selected
    ? (selected.trial
        ? `14-day free trial. You won't be charged until it ends — then ${selected.price}/${selected.period}. Cancel anytime.`
        : `${selected.price}/${selected.period}. Cancel anytime.`)
    : "";

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView style={{ flex: 1 }} edges={["top", "bottom"]}>
        <ScrollView contentContainerStyle={{ padding: 24, paddingBottom: 32 }} showsVerticalScrollIndicator={false}>
          <View style={{ alignItems: "flex-end" }}><ThemeToggleButton /></View>
          {/* Header */}
          <View style={{ alignItems: "center", marginTop: gate ? 8 : 0 }}>
            <View style={{ width: 72, height: 72, borderRadius: 20, backgroundColor: colors.accent,
              alignItems: "center", justifyContent: "center", marginBottom: 16 }}>
              <Ionicons name="rocket" size={38} color={colors.onAccent} />
            </View>
            <AppText style={{ fontFamily: FONT.display, fontSize: 38, color: colors.text }}>
              GigTax
            </AppText>
            <AppText variant="body" color={colors.dim} style={{ textAlign: "center", marginTop: 6, maxWidth: 300, lineHeight: 21 }}>
              Everything you need to track income, mileage and tax — in one place.
            </AppText>
          </View>

          {!isActive && server?.state === "trial" && server.days_left != null ? (
            <View testID="paywall-trial-left" style={{ marginTop: 24, padding: 14, borderRadius: 16, backgroundColor: colors.surface,
              borderWidth: 1, borderColor: colors.accent }}>
              <AppText variant="bodySemi" color={colors.text}>
                {server.days_left} day{server.days_left === 1 ? "" : "s"} left in your 14-day free trial
              </AppText>
              <AppText variant="caption" color={colors.dim} style={{ marginTop: 4 }}>
                Subscribe any time — your plan starts when you pay. No charge during the trial.
              </AppText>
            </View>
          ) : null}
          {expired && !isActive ? (
            <View testID="paywall-expired" style={{ marginTop: 24, padding: 14, borderRadius: 16, backgroundColor: colors.surface,
              borderWidth: 1, borderColor: colors.border }}>
              <AppText variant="bodySemi" color={colors.text}>Your 14-day free trial has ended</AppText>
              <AppText variant="caption" color={colors.dim} style={{ marginTop: 4, lineHeight: 16 }}>
                Subscribe to keep adding trips, income and expenses. Your data is safe: you can still view it,
                export CSV/XLSX, back it up to Google Drive, or delete your account.
              </AppText>
            </View>
          ) : null}

          {isActive ? (
            <View style={{ marginTop: 24, padding: 16, borderRadius: 16, backgroundColor: colors.surface,
              borderWidth: 1, borderColor: colors.profit, flexDirection: "row", alignItems: "center" }}>
              <Ionicons name="checkmark-circle" size={22} color={colors.profit} style={{ marginRight: 10 }} />
              <AppText variant="bodySemi" color={colors.text}>You’re subscribed to GigTax.</AppText>
            </View>
          ) : null}

          {/* Features */}
          <View style={{ marginTop: 24, gap: 12 }}>
            {FEATURES.map((f) => (
              <View key={f.text} style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: colors.surfaceAlt,
                  alignItems: "center", justifyContent: "center", marginRight: 12 }}>
                  <Ionicons name={f.icon as any} size={18} color={colors.accent} />
                </View>
                <AppText variant="bodyMed" color={colors.text} style={{ flex: 1 }}>{f.text}</AppText>
              </View>
            ))}
          </View>

          {/* Plans */}
          <View style={{ marginTop: 24, gap: 12 }}>
            {list.map((p) => {
              const active = p.id === selectedId;
              const isYear = p.period === "year";
              return (
                <Pressable key={p.id} testID={`plan-${p.period}`} onPress={() => setSelectedId(p.id)}
                  style={{ borderRadius: 16, borderWidth: 2, padding: 16,
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.surfaceAlt : colors.surface }}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, marginRight: 12,
                      borderColor: active ? colors.accent : colors.dim, alignItems: "center", justifyContent: "center" }}>
                      {active ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center" }}>
                        <AppText variant="bodySemi" color={colors.text}>{p.title}</AppText>
                        {isYear && savings ? (
                          <View style={{ marginLeft: 8, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: colors.profit }}>
                            <AppText variant="caption" color={colors.onAccent} style={{ fontFamily: FONT.bold }}>SAVE {savings}%</AppText>
                          </View>
                        ) : null}
                      </View>
                      {p.trial ? (
                        <AppText variant="caption" color={colors.dim} style={{ marginTop: 2 }}>14-day free trial · cancel anytime</AppText>
                      ) : null}
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <AppText variant="bodySemi" color={colors.text}>{p.price}</AppText>
                      <AppText variant="caption" color={colors.dim}>per {p.period}</AppText>
                    </View>
                  </View>
                </Pressable>
              );
            })}
          </View>

          {/* CTA */}
          <View style={{ marginTop: 20 }}>
            {busy ? (
              <View style={{ height: 52, alignItems: "center", justifyContent: "center" }}>
                <ActivityIndicator color={colors.accent} />
              </View>
            ) : (
              <PrimaryButton testID="paywall-subscribe" label={cta} icon="sparkles" onPress={onSubscribe} />
            )}
            <AppText variant="caption" color={colors.dim} style={{ textAlign: "center", marginTop: 10, lineHeight: 16 }}>
              {priceLine}
            </AppText>
          </View>

          {/* Secondary actions */}
          <View style={{ marginTop: 18, alignItems: "center", gap: 14 }}>
            <Pressable testID="paywall-restore" onPress={onRestore} hitSlop={8}>
              <AppText variant="bodyMed" color={colors.accent}>Restore purchases</AppText>
            </Pressable>

            <View style={{ flexDirection: "row", gap: 18 }}>
              <Pressable onPress={() => Linking.openURL("https://driversgigtax.app/terms")} hitSlop={6}>
                <AppText variant="caption" color={colors.dim}>Terms</AppText>
              </Pressable>
              <Pressable onPress={() => Linking.openURL("https://driversgigtax.app/privacy")} hitSlop={6}>
                <AppText variant="caption" color={colors.dim}>Privacy</AppText>
              </Pressable>
            </View>

            <AppText variant="caption" color={colors.dim} style={{ textAlign: "center", marginTop: 4, lineHeight: 15, maxWidth: 320 }}>
              Payment is charged to your {Platform.OS === "ios" ? "Apple ID" : "Google Play account"} at confirmation.
              Auto-renews unless cancelled at least 24 hours before the period ends. Manage in your store account settings.
            </AppText>

            {onContinueReadOnly ? (
              <Pressable testID="paywall-readonly" onPress={onContinueReadOnly} hitSlop={8}>
                <AppText variant="bodyMed" color={colors.text}>Continue read-only (view, export, back up)</AppText>
              </Pressable>
            ) : null}

            {gate ? (
              <Pressable testID="paywall-signout" onPress={signOut} hitSlop={8} style={{ marginTop: 6 }}>
                <AppText variant="caption" color={colors.dim}>Sign out</AppText>
              </Pressable>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}
