import React, { useState } from "react";
import { View, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api, PaywallError } from "@/src/api";
import { isoToAU } from "@/src/date";
import { parseImport, rowKey, type ImportKind, type ParsedImport } from "@/src/importCsv";
import {
  AppText, Card, IconButton, PrimaryButton, SecondaryButton, Select, Field, useToast,
} from "@/src/ui";

const KINDS = [
  { key: "income", label: "Income" },
  { key: "expense", label: "Expenses" },
  { key: "trips", label: "Trips" },
];

const HELP: Record<ImportKind, string> = {
  income: "Needs a Date and an Amount column. Platform and Note are optional.",
  expense: "Needs a Date and an Amount column. Merchant, Category and Note are optional.",
  trips: "Needs a Date and a Distance (km or miles) column. Type, Purpose, From, To and Note are optional.",
};

export default function ImportFile() {
  const { colors } = useTheme();
  const { profile, refresh, activeVehicleId } = useStore();
  const { show } = useToast();
  const router = useRouter();
  const us = profile?.country === "US";

  const [kind, setKind] = useState<ImportKind>("income");
  const [fileName, setFileName] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dupes, setDupes] = useState<Set<number>>(new Set());

  const parsed: ParsedImport | null = text ? parseImport(text, kind, { us }) : null;
  const fresh = parsed ? parsed.rows.filter((_, i) => !dupes.has(i)) : [];

  const findDupes = async (p: ParsedImport) => {
    try {
      const existing = new Set<string>();
      if (p.kind === "income") (await api.listIncome()).forEach((x) => existing.add(rowKey("income", x)));
      else if (p.kind === "expense") (await api.listExpenses()).forEach((x) => existing.add(rowKey("expense", x)));
      else (await api.listTrips()).forEach((x) => existing.add(rowKey("trips", x)));
      const d = new Set<number>();
      p.rows.forEach((r, i) => { if (existing.has(rowKey(p.kind, r))) d.add(i); });
      setDupes(d);
    } catch { setDupes(new Set()); }
  };

  const pick = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true, multiple: false });
      if (res.canceled || !res.assets?.[0]) return;
      const a = res.assets[0];
      if (/\.(xlsx?|numbers|pdf)$/i.test(a.name || "")) { show("Save it as a CSV file first, then pick it again", "error"); return; }
      const body = await (await fetch(a.uri)).text();
      if (!body.trim()) { show("That file is empty", "error"); return; }
      setFileName(a.name || "file");
      setText(body);
      setDupes(new Set());
      await findDupes(parseImport(body, kind, { us }));
    } catch {
      show("Couldn't read that file", "error");
    }
  };

  const changeKind = async (k: string) => {
    setKind(k as ImportKind);
    setDupes(new Set());
    if (text) await findDupes(parseImport(text, k as ImportKind, { us }));
  };

  const run = async () => {
    if (!parsed || !fresh.length) return;
    setBusy(true); setProgress(0);
    let ok = 0, failed = 0, next = 0;
    const work = async () => {
      while (next < fresh.length) {
        const r = fresh[next++];
        try {
          if (kind === "income") await api.addIncome({ date: r.date, amount: r.amount, platform: r.platform || "Other", tax_treatment: "inclusive", note: r.note || "" });
          else if (kind === "expense") await api.addExpense({ date: r.date, amount: r.amount, category: (r.category as any) || "other", merchant: r.merchant || "", tax_treatment: "inclusive", note: r.note || "", ...(((r.category === "fuel" || r.category === "vehicle") && activeVehicleId) ? { vehicle_id: activeVehicleId } : {}) });
          else await api.addTrip({
            date: r.date, distance_km: r.distance_km, type: r.trip_type || "business", purpose: r.trip_type === "personal" ? "personal_other" : "other_business",
            from_label: r.from_label, to_label: r.to_label, odo_start: r.odo_start, odo_end: r.odo_end, note: r.note, source: "import",
            ...(activeVehicleId ? { vehicle_id: activeVehicleId } : {}),
          } as any);
          ok++;
        } catch (e) {
          if (e instanceof PaywallError) { next = fresh.length; failed += 1; break; }
          failed++;
        }
        setProgress(ok + failed);
      }
    };
    await Promise.all([work(), work(), work(), work()]);
    setBusy(false);
    refresh();
    if (ok) {
      show(failed ? `Imported ${ok}, ${failed} failed` : `Imported ${ok} ${ok === 1 ? "entry" : "entries"}`, failed ? "info" : "success");
      router.back();
    } else show("Nothing was imported — try again", "error");
  };

  const label = kind === "income" ? "income entries" : kind === "expense" ? "expenses" : "trips";
  const preview = fresh.slice(0, 5);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
          <IconButton icon="close" testID="import-close" onPress={() => router.back()} />
          <AppText variant="h2">Import from file</AppText>
          <View style={{ width: 34 }} />
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <Card style={{ marginBottom: 16 }}>
          <Field label="What's in the file?" hint={HELP[kind]}>
            <Select testID="import-kind" title="What's in the file?" value={kind} onChange={changeKind} options={KINDS} />
          </Field>
          <SecondaryButton testID="import-pick" icon="document-outline" label={fileName ? "Choose a different file" : "Choose CSV file"} onPress={pick} disabled={busy} />
          <AppText variant="caption" color={colors.dim} style={{ marginTop: 8 }}>
            Works with CSV files from other apps, a spreadsheet saved as CSV, or your own Drivers Gig Tax export. Dates can be {us ? "MM/DD/YYYY" : "DD/MM/YYYY"} or YYYY-MM-DD. Rows already in Drivers Gig Tax are skipped.
          </AppText>
        </Card>

        {parsed ? (
          <Card style={{ marginBottom: 16 }}>
            <AppText variant="bodySemi" style={{ marginBottom: 4 }}>{fileName}</AppText>
            {parsed.missing.length ? (
              <AppText testID="import-missing" variant="body" color={colors.loss}>
                Couldn't find a {parsed.missing.join(" and ")} column. Found: {parsed.columns.join(", ") || "none"}. Rename the column headers in your file and try again.
              </AppText>
            ) : (
              <>
                <AppText testID="import-summary" variant="body">
                  {fresh.length} {label} ready to import
                  {dupes.size ? ` · ${dupes.size} already in Drivers Gig Tax` : ""}
                  {parsed.skipped.length ? ` · ${parsed.skipped.length} skipped` : ""}
                </AppText>
                {preview.map((r, i) => (
                  <View key={i} style={{ flexDirection: "row", justifyContent: "space-between", paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderTopColor: colors.divider, marginTop: i ? 0 : 8 }}>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                      <AppText variant="body" numberOfLines={1}>{r.platform || r.merchant || (r.from_label ? `${r.from_label}${r.to_label ? ` → ${r.to_label}` : ""}` : (r.trip_type === "personal" ? "Private trip" : kind === "trips" ? "Business trip" : "Other"))}</AppText>
                      <AppText variant="caption" color={colors.dim}>{isoToAU(r.date)}{r.category ? ` · ${r.category}` : ""}</AppText>
                    </View>
                    <AppText variant="body">{kind === "trips" ? `${r.distance_km} km` : `$${(r.amount ?? 0).toFixed(2)}`}</AppText>
                  </View>
                ))}
                {fresh.length > preview.length ? <AppText variant="caption" color={colors.dim} style={{ marginTop: 4 }}>…and {fresh.length - preview.length} more</AppText> : null}
                {parsed.skipped.length ? (
                  <AppText variant="caption" color={colors.warm} style={{ marginTop: 8 }}>
                    Skipped: {parsed.skipped.slice(0, 3).map((s) => `line ${s.line} (${s.reason.toLowerCase()})`).join(", ")}{parsed.skipped.length > 3 ? ` and ${parsed.skipped.length - 3} more` : ""}
                  </AppText>
                ) : null}
              </>
            )}
          </Card>
        ) : null}

        {parsed && !parsed.missing.length && fresh.length ? (
          <PrimaryButton testID="import-go" disabled={busy}
            label={busy ? `Importing ${progress} of ${fresh.length}…` : `Import ${fresh.length} ${label}`} onPress={run} />
        ) : null}
        {busy ? <ActivityIndicator style={{ marginTop: 12 }} color={colors.accent as any} /> : null}
      </ScrollView>
    </View>
  );
}
