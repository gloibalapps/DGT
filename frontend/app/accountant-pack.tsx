import React, { useMemo, useState } from "react";
import { View, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";

import { useTheme } from "@/src/theme";
import { useStore } from "@/src/store";
import { api } from "@/src/api";
import { AppText, Card, IconButton, PrimaryButton, Select, Field, useToast } from "@/src/ui";

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function options(us: boolean) {
  const t = new Date();
  const lastYear = new Date(t.getFullYear() - 1, t.getMonth(), t.getDate());
  const qStart = new Date(t.getFullYear(), Math.floor(t.getMonth() / 3) * 3, 1);
  const lastQ = new Date(qStart.getTime() - 864e5);
  const yearWord = us ? "tax year" : "financial year";
  const qWord = us ? "quarter" : "BAS quarter";
  return [
    { key: "fy_this", label: `This ${yearWord}`, period: "fy", ref: iso(t) },
    { key: "fy_last", label: `Last ${yearWord}`, period: "fy", ref: iso(lastYear) },
    { key: "q_this", label: `This ${qWord}`, period: "quarter", ref: iso(t) },
    { key: "q_last", label: `Last ${qWord}`, period: "quarter", ref: iso(lastQ) },
  ];
}

export default function AccountantPack() {
  const { colors } = useTheme();
  const { profile } = useStore();
  const { show } = useToast();
  const router = useRouter();
  const us = profile?.country === "US";
  const opts = useMemo(() => options(us), [us]);
  const [key, setKey] = useState(opts[0].key);
  const [busy, setBusy] = useState(false);

  const make = async () => {
    const o = opts.find((x) => x.key === key)!;
    setBusy(true);
    try {
      const url = await api.exportPackUrl(o.period, o.ref);
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      const { uri } = await Print.printToFileAsync({ html, base64: false });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf", dialogTitle: "Send accountant pack" });
      } else {
        await Print.printAsync({ uri });
      }
    } catch (e: any) {
      show(`Couldn't make the PDF${e?.message ? ` (${e.message})` : ""}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaView edges={["top"]} style={{ backgroundColor: colors.bg }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 16 }}>
          <IconButton icon="close" testID="pack-close" onPress={() => router.back()} />
          <AppText variant="h2">Accountant pack</AppText>
          <View style={{ width: 34 }} />
        </View>
      </SafeAreaView>
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 32 }}>
        <Card style={{ marginBottom: 16 }}>
          <Field label="Period">
            <Select testID="pack-period" title="Period" value={key} onChange={setKey} options={opts.map((o) => ({ key: o.key, label: o.label }))} />
          </Field>
          <AppText variant="body" color={colors.dim} style={{ lineHeight: 21 }}>
            One PDF with your summary, income by platform, expenses by category{us ? "" : ", BAS/GST"}, estimated tax, vehicle logbook and every entry and trip for the period.
            Send it by email, WhatsApp or save it to Drive.
          </AppText>
        </Card>
        <PrimaryButton testID="pack-make" icon="document-attach-outline" label={busy ? "Making PDF…" : "Create & send PDF"} onPress={make} disabled={busy} />
      </ScrollView>
    </View>
  );
}
