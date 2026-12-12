import React, { useCallback, useEffect, useMemo, useState } from "react";
import { View, Pressable, RefreshControl } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { useTheme, FONT, solid, tint } from "@/src/theme";
import { useStore } from "@/src/store";
import { api } from "@/src/api";
import { snapshot, restore } from "@/src/undo";
import { backupStaleness, type BackupStatus } from "@/src/backup";
import { payCheckOn } from "@/src/ueParse";
import { PAY_FEATURE } from "@/src/payRules";
import { storage } from "@/src/utils/storage";
import { displayDateShort } from "@/src/date";
import { CATEGORIES, TAX_TREATMENTS } from "@/src/config";
import {
  Screen, ScreenHeader, AppText, Spinner, Select, HeroCard, StatTile, ListCard, ListRow,
  PrimaryButton, SecondaryButton, IconButton, useToast, fmtMoney,
} from "@/src/ui";

const CAT_META: Record<string, { label: string; icon: any }> = Object.fromEntries(
  CATEGORIES.map((c) => [c.key, { label: c.label, icon: c.icon }]),
);
const TREAT_LABEL: Record<string, string> = Object.fromEntries(
  TAX_TREATMENTS.map((t) => [t.key, t.label]),
);

type Period = "day" | "week" | "quarter" | "year";
const PERIODS: { key: Period; label: string }[] = [
  { key: "day", label: "Daily" },
  { key: "week", label: "Weekly" },
  { key: "quarter", label: "Quarterly" },
  { key: "year", label: "Financial Year" },
];

const SET_ASIDE_WORD: Partial<Record<Period, string>> = { day: "Today", week: "This week", quarter: "This quarter", year: "This financial year" };

interface Row { kind: "income" | "expense"; id: string; date: string; amount: number; title: string; subtitle: string; icon: any; treatment: string }

function periodRange(period: Period, country: string, weekStart = 0) {
  const now = new Date();
  const iso = (d: Date) => d.toLocaleDateString("en-CA");
  if (period === "day") { const t = iso(now); return { start: t, end: t }; }
  if (period === "week") {
    const jsStart = (weekStart + 1) % 7;                 // week_start 0=Mon → JS 1; 6=Sun → JS 0
    const diff = (now.getDay() - jsStart + 7) % 7;
    const s = new Date(now); s.setDate(now.getDate() - diff);
    const e = new Date(s); e.setDate(s.getDate() + 6);
    return { start: iso(s), end: iso(e) };
  }
  if (period === "quarter") {
    const qm = Math.floor(now.getMonth() / 3) * 3;       // calendar-aligned (AU BAS & US share these)
    const s = new Date(now.getFullYear(), qm, 1);
    const e = new Date(now.getFullYear(), qm + 3, 0);
    return { start: iso(s), end: iso(e) };
  }
  if (country === "US") return { start: `${now.getFullYear()}-01-01`, end: `${now.getFullYear()}-12-31` };
  const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return { start: `${y}-07-01`, end: `${y + 1}-06-30` };
}

export default function Money_() {
  const { colors } = useTheme();
  const { profile, version, refresh } = useStore();
  const { show } = useToast();
  const router = useRouter();

  const [data, setData] = useState<any>(null);
  const [income, setIncome] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [period, setPeriod] = useState<Period>("week");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [setAsideOpen, setSetAsideOpen] = useState(false);

  const [showGuide, setShowGuide] = useState(false);
  useEffect(() => {
    storage.getItem<string>("gigtax.guide_seen", "").then((v) => { if (!v) setShowGuide(true); });
  }, []);
  const dismissGuide = () => { setShowGuide(false); void storage.setItem("gigtax.guide_seen", "1"); };
  const openGuide = () => { dismissGuide(); router.push("/manual" as any); };

  const country = profile?.country || "AU";

  // Backup reminder (same rule as Profile): Drive connected, last backup > 3 days.
  const [backupNudge, setBackupNudge] = useState<{ stale: boolean; days: number | null }>({ stale: false, days: null });
  const ueOn = payCheckOn(profile);
  const [ueMismatch, setUeMismatch] = useState<{ date: string; platform: string; jobs_total: number; income_logged: number }[]>([]);
  useFocusEffect(useCallback(() => {
    api.backupStatus().then((st: BackupStatus) => setBackupNudge(backupStaleness(st))).catch(() => {});
    if (ueOn) api.ueMismatches().then(setUeMismatch).catch(() => {}); else setUeMismatch([]);
  }, [ueOn]));
  const load = useCallback(async (p: Period) => {
    try {
      const today = new Date().toLocaleDateString("en-CA");
      const [m, inc, ex] = await Promise.all([
        api.money(p, today), api.listIncome(), api.listExpenses(),
      ]);
      setData(m); setIncome(inc); setExpenses(ex);
    } catch {
      show("Couldn't load your money summary", "error");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [show]);

  useFocusEffect(useCallback(() => { load(period); }, [load, period, version]));

  const symbol = data?.symbol || "$";
  const unit = data?.distance_unit || (country === "US" ? "mi" : "km");
  const range = useMemo(() => periodRange(period, country, Number(profile?.week_start ?? 0)), [period, country, profile?.week_start]);

  const inRange = useCallback((dateStr: string) => {
    const d = String(dateStr).slice(0, 10);
    return d >= range.start && d <= range.end;
  }, [range]);

  const rows = useMemo<Row[]>(() => {
    const r: Row[] = [];
    for (const i of income) {
      if (!inRange(i.date)) continue;
      r.push({ kind: "income", id: i.id, date: String(i.date).slice(0, 10), amount: i.amount,
        title: i.platform || "Income", subtitle: "Income", icon: "cash-outline", treatment: i.tax_treatment });
    }
    for (const e of expenses) {
      if (!inRange(e.date)) continue;
      r.push({ kind: "expense", id: e.id, date: String(e.date).slice(0, 10), amount: -e.amount,
        title: e.merchant || CAT_META[e.category]?.label, subtitle: CAT_META[e.category]?.label,
        icon: CAT_META[e.category]?.icon, treatment: e.tax_treatment });
    }
    r.sort((a, b) => (a.date < b.date ? 1 : -1));
    return r;
  }, [income, expenses, inRange]);

  const del = async (row: Row) => {
    try {
      const snap = await snapshot(row.kind as any, [row.id]);
      if (row.kind === "income") await api.deleteIncome(row.id);
      else await api.deleteExpense(row.id);
      show("Deleted", "success", snap.length ? {
        label: "Undo",
        onPress: async () => {
          try { await restore(row.kind as any, snap); show("Restored", "success"); load(period); refresh(); }
          catch { show("Couldn't restore", "error"); }
        },
      } : undefined);
      load(period); refresh();
    } catch {
      show("Couldn't delete — try again", "error");
    }
  };

  if (loading || !data) return <Screen><Spinner /></Screen>;


  const mn = data.money_now;
  const periodLabel = PERIODS.find((p) => p.key === period)?.label || "";

  const kept = mn.keep_rate;


  return (
    <Screen
      header={<ScreenHeader title="Log" />}
      scroll headerScrolls
      refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.accent}
        onRefresh={() => { setRefreshing(true); load(period); }} />}
    >
      {/* Period */}
      <Select testID="money-period" title="Period" value={period} onChange={(k) => setPeriod(k as Period)}
        options={PERIODS} style={{ marginBottom: 16 }} />

      {/* Hero — real earnings */}
      <HeroCard testID="money-hero" label={`Your real earnings · ${periodLabel}`} value={mn.take_home} symbol={symbol}
        valueColor={mn.take_home < 0 ? colors.loss : colors.profit}
        tone={mn.take_home < 0 ? colors.loss : colors.profit}>
        <AppText variant="caption" color={colors.figure}>
          {kept != null && mn.take_home > 0 ? `Keep rate ${kept}% · ` : ""}after work expenses & estimated tax
        </AppText>
      </HeroCard>

      <View style={{ borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginBottom: 16, paddingHorizontal: 14 }}>
        {([
          ["money-gross", "Earnings", fmtMoney(mn.gross, symbol), colors.profit, "trending-up"],
          ["money-expenses", "Expenses", fmtMoney(-mn.expenses, symbol), colors.loss, "trending-down"],
          ["money-tax", mn.gst_to_remit > 0 ? "Estimated tax & GST" : "Estimated tax", fmtMoney(-mn.estimated_tax, symbol), colors.tax, "receipt-outline"],
        ] as const).map(([id, label, val, tone, icon], i) => (
          <View key={id} testID={id} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12,
            borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider }}>
            <View style={{ width: 32, height: 32, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: tint(tone, 0.18) }}>
              <Ionicons name={icon as any} size={16} color={tone} />
            </View>
            <AppText variant="bodySemi" color={colors.figure} style={{ flex: 1 }}>{label}</AppText>
            <AppText numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}
              style={{ fontFamily: FONT.dash, fontSize: 22, lineHeight: 28, color: colors.figure, fontVariant: ["tabular-nums"], letterSpacing: -0.3, maxWidth: "60%" }}>{val}</AppText>
          </View>
        ))}
      </View>

      {mn.estimated_tax > 0 ? (
        <Pressable testID="money-set-aside" onPress={() => setSetAsideOpen((o) => !o)} style={{ flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 16, padding: 14, borderRadius: 16,
          backgroundColor: solid(colors.tax, colors.mode === "dark" ? 0.14 : 0.10, colors.surface), borderWidth: 1, borderColor: tint(colors.tax, 0.45) }}>
          <View style={{ width: 36, height: 36, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: tint(colors.tax, 0.2) }}>
            <Ionicons name="wallet-outline" size={18} color={colors.tax} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText variant="bodySemi">{mn.gst_to_remit > 0 ? `Estimated to put aside: ${fmtMoney(mn.estimated_tax, symbol)} (tax & BAS)` : `Estimated to put aside: ${fmtMoney(mn.estimated_tax, symbol)} for tax`}</AppText>
            {mn.gst_to_remit > 0 ? <AppText variant="caption" color={colors.figure}>{`${fmtMoney(mn.income_tax, symbol)} income tax + ${fmtMoney(mn.gst_to_remit, symbol)} GST for your BAS`}</AppText> : null}
            <AppText variant="caption" color={colors.figure}>
              {`${SET_ASIDE_WORD[period] || "This period"}${mn.gross > 0 ? ` · ${(mn.estimated_tax / mn.gross * 100).toFixed(1)}% of earnings` : ""} · move it to a savings account`}
            </AppText>
          </View>
          <Ionicons name={setAsideOpen ? "chevron-up" : "chevron-down"} size={18} color={colors.dim} />
        </Pressable>
      ) : null}
      {mn.estimated_tax > 0 && setAsideOpen ? (
        <View testID="set-aside-explain" style={{ marginTop: -6, marginBottom: 16, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <AppText variant="caption" color={colors.dim} style={{ lineHeight: 18 }}>
            {`This is an estimate, not a bill. It's your estimated income tax${mn.gst_to_remit > 0 ? " plus the GST you'd owe on your BAS" : ""} for ${(SET_ASIDE_WORD[period] || "this period").toLowerCase()}, worked out from your profit (earnings minus expenses) at your year-to-date tax rate. The percentage shown is that amount ÷ your earnings (before expenses), rounded to one decimal, so it is lower than your tax rate. Keep it in a savings account until tax time.`}
          </AppText>
          <Pressable testID="set-aside-detail" hitSlop={8} onPress={() => router.push({ pathname: "/money-detail" as any, params: { section: "tax", period } })} style={{ marginTop: 8 }}>
            <AppText variant="bodySemi" color={colors.accent}>See your full tax position</AppText>
          </Pressable>
        </View>
      ) : null}

      <PrimaryButton testID="expense-scan" tone="soft" label="Scan receipt" icon="camera-outline" style={{ marginBottom: 12 }}
        onPress={() => router.push("/scan-receipt" as any)} />
      <View style={{ flexDirection: "row", gap: 12, marginBottom: 16 }}>
        <PrimaryButton testID="ledger-add-income" tone="income" label="Add income" icon="add" style={{ flex: 1 }}
          onPress={() => router.push({ pathname: "/entry" as any, params: { type: "income" } })} />
        <PrimaryButton testID="expense-add" tone="expense" label="Add expense" icon="remove" style={{ flex: 1 }}
          onPress={() => router.push({ pathname: "/entry" as any, params: { type: "expense" } })} />
      </View>

      {ueOn ? (
        <ListCard>
          <ListRow testID="money-ue-jobs" icon="fast-food-outline" label="Delivery jobs"
            sub={`Log each delivery job · feeds your ${PAY_FEATURE}`} onPress={() => router.push("/ue-jobs" as any)} />
        </ListCard>
      ) : null}

      {showGuide && (
        <ListCard>
          <ListRow testID="home-guide-banner" icon="book-outline" label="New here? Read the quick guide"
            sub="A 2-minute tour of logging, mileage & your tax figures" onPress={openGuide}
            right={
              <Pressable testID="home-guide-dismiss" onPress={dismissGuide} hitSlop={10}
                style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="close" size={18} color={colors.dim} />
              </Pressable>
            } />
        </ListCard>
      )}

      {ueMismatch.length > 0 && (
        <ListCard>
          <ListRow testID="home-ue-mismatch" icon="warning-outline" iconColor={colors.warm}
            label={`Food app totals don't match your jobs on ${ueMismatch.length} day${ueMismatch.length > 1 ? "s" : ""}`}
            sub={ueMismatch.slice(0, 2).map((m: any) => `${m.date.slice(8, 10)}/${m.date.slice(5, 7)} ${m.platform || ""}: logged ${fmtMoney(m.income_logged, symbol)} vs jobs ${fmtMoney(m.jobs_total, symbol)}`).join(" · ")}
            onPress={() => router.push("/guarantee" as any)} />
        </ListCard>
      )}

      {backupNudge.stale && (
        <ListCard>
          <ListRow testID="home-backup-nudge" icon="warning-outline" iconColor={colors.warm}
            label={backupNudge.days != null ? `Last backup was ${backupNudge.days} days ago` : "No Drive backup yet"}
            sub="Tap to back up your receipts & records now" onPress={() => router.push("/(tabs)/settings" as any)} />
        </ListCard>
      )}

      {!profile?.legal_name && (
        <ListCard>
          <ListRow testID="home-tax-nudge" icon="alert-circle-outline" iconColor={colors.warm} label="Finish your tax setup"
            sub="Add your registration details so your tax estimates are accurate." onPress={() => router.push("/tax-setup" as any)} />
        </ListCard>
      )}

      {/* History */}
      <ListCard label="History">
        <ExpandRow testID="ledger-history-toggle" label={`${rows.length} ${rows.length === 1 ? "entry" : "entries"} · ${periodLabel.toLowerCase()}`}
          open={historyOpen} onPress={() => setHistoryOpen((o) => !o)} />
        {historyOpen && rows.length === 0
          ? <ListRow label="Nothing here yet" sub={`No income or expenses for ${periodLabel.toLowerCase()}.`} /> : null}
        {historyOpen ? rows.map((row) => (
          <ListRow key={`${row.kind}-${row.id}`} testID={`ledger-${row.id}`} icon={row.icon}
            iconColor={row.kind === "income" ? colors.profit : colors.dim}
            label={row.title} sub={`${displayDateShort(row.date)} · ${TREAT_LABEL[row.treatment] || row.treatment}`}
            value={`${row.amount > 0 ? "+" : ""}${fmtMoney(row.amount, symbol)}`}
            valueColor={row.amount > 0 ? colors.profit : colors.text}
            onPress={() => router.push({ pathname: "/entry" as any, params: { type: row.kind, id: row.id } })}
            right={<IconButton icon="trash-outline" size={18} color={colors.dim} testID={`ledger-del-${row.id}`} onPress={() => del(row)} />} />
        )) : null}
      </ListCard>
    </Screen>
  );
}

/** List row that expands/collapses the rows beneath it. */
function ExpandRow({ label, value, valueColor, open, onPress, testID }:
  { label: string; value?: string; valueColor?: string; open: boolean; onPress: () => void; testID?: string }) {
  return <ListRow testID={testID} label={label} value={value} valueColor={valueColor} strong onPress={onPress}
    trailingIcon={open ? "chevron-up" : "chevron-down"} />;
}
