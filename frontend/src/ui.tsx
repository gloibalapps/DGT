import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import { LayoutAnimation } from "react-native";
import { storage } from "@/src/utils/storage";
import { COUNTRIES, countryFlag } from "@/src/config";
import {
  Text, TextProps, View, ViewProps, Pressable, StyleSheet, ScrollView,
  ActivityIndicator, TextInput, TextInputProps, Platform, Modal, useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBannerOn } from "@/src/bannerContext";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";
import { Calendar } from "react-native-calendars";
import { useTheme, FONT, tint, solid } from "@/src/theme";
import { useStore } from "@/src/store";
import { isoToAU } from "@/src/date";

// ---------------------------------------------------------------- Text
type Variant = "title" | "display" | "displaySemi" | "h1" | "h2" | "body" | "bodyMed" | "bodySemi" | "label" | "caption" | "section";
const FAM: Record<Variant, string> = {
  title: FONT.bold, section: FONT.semibold,
  display: FONT.display, displaySemi: FONT.displaySemi,
  h1: FONT.bold, h2: FONT.semibold, body: FONT.regular, bodyMed: FONT.medium,
  bodySemi: FONT.semibold, label: FONT.medium, caption: FONT.regular,
};
// Inter loaded as static per-weight files — weight comes from the family name
// (FAM), so it renders identically on iOS, Android and web.
// Scale: title 28 · hero 40 · rows 15 · section 12 caps · helper 13.
const SIZE: Record<Variant, number> = {
  title: 28, display: 40, displaySemi: 30, h1: 22, h2: 18, body: 15, bodyMed: 15,
  bodySemi: 15, label: 13, caption: 13, section: 12,
};

export function AppText({ variant = "body", color, style, children, ...rest }:
  TextProps & { variant?: Variant; color?: string }) {
  const { colors } = useTheme();
  return (
    <Text
      {...rest}
      style={[
        {
          fontFamily: FAM[variant], fontSize: SIZE[variant], color: color || (variant === "section" ? colors.dim : colors.text),
        },
        variant === "section" ? { textTransform: "uppercase", letterSpacing: 0.5 } : null,
        style,
      ]}
    >
      {children}
    </Text>
  );
}

// ---------------------------------------------------------------- Money
export function fmtMoney(v: number, symbol = "$"): string {
  const neg = v < 0;
  const s = Math.abs(v).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${neg ? "\u2212" : ""}${symbol}${s}`; // true minus sign (aligns with tabular figures)
}

export function Money({ value, symbol = "$", size = 30, color, signed = false, style, numberOfLines, adjustsFontSizeToFit, minimumFontScale }:
  { value: number; symbol?: string; size?: number; color?: string; signed?: boolean; style?: any;
    numberOfLines?: number; adjustsFontSizeToFit?: boolean; minimumFontScale?: number }) {
  const { colors } = useTheme();
  let c = color || colors.text;
  if (signed) c = value > 0 ? colors.profit : value < 0 ? colors.loss : colors.dim;
  const txt = signed && value > 0 ? `+${fmtMoney(value, symbol)}` : fmtMoney(value, symbol);
  return (
    <Text
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit={adjustsFontSizeToFit}
      minimumFontScale={minimumFontScale}
      style={[{
        fontFamily: size >= 28 ? FONT.dash : FONT.display, fontSize: size >= 28 ? Math.round(size * 1.2) : size, color: c,
        fontVariant: ["tabular-nums"], letterSpacing: size >= 28 ? -0.5 : 0,
      }, style]}>
      {txt}
    </Text>
  );
}

// ---------------------------------------------------------------- Screen
export function Screen({ children, header, scroll = false, refreshControl, headerScrolls = false }:
  { children: React.ReactNode; header?: React.ReactNode; scroll?: boolean; refreshControl?: any; headerScrolls?: boolean }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const bannerOn = useBannerOn();
  // The trial banner already covers the status bar, so no second top inset under it.
  const topInset = bannerOn ? 0 : insets.top;
  const scrollAway = scroll && headerScrolls;
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      {scrollAway ? (
        <View style={{ height: topInset, backgroundColor: colors.bg }} />
      ) : (
        <View style={{ paddingTop: topInset, backgroundColor: colors.bg }}>
          {header}
        </View>
      )}
      {scroll ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 20, paddingTop: scrollAway ? 0 : 20, paddingBottom: 40 }}
          showsVerticalScrollIndicator={false}
          refreshControl={refreshControl}
        >
          {scrollAway ? <View style={{ marginHorizontal: -20 }}>{header}</View> : null}
          {children}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{children}</View>
      )}
    </View>
  );
}

// Title left, small country badge right. No eyebrow/subtitle line (the
// `subtitle` prop is accepted for compatibility but intentionally not shown).
export function ThemeToggleButton() {
  const { colors, mode, setMode } = useTheme();
  return (
    <Pressable testID="header-theme-toggle" accessibilityRole="button"
      accessibilityLabel={mode === "dark" ? "Switch to light mode" : "Switch to dark mode"}
      onPress={() => setMode(mode === "dark" ? "light" : "dark")} hitSlop={8}
      style={{ width: 32, height: 28, borderRadius: 8, justifyContent: "center", alignItems: "center",
        borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
      <Ionicons name={mode === "dark" ? "sunny-outline" : "moon-outline"} size={17} color={colors.text} />
    </Pressable>
  );
}

export function ScreenHeader({ title, right }:
  { title: string; right?: React.ReactNode; subtitle?: string }) {
  const { colors } = useTheme();
  const { profile } = useStore();
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 6, minHeight: 40,
      flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <View style={{ flex: 1 }}>
        {title ? <AppText testID="header-title" variant="h2" numberOfLines={1}>{title}</AppText>
          : (() => {
            const h = new Date().getHours();
            const hello = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
            const who = String((profile as any)?.driver_name || "").trim();
            return <AppText testID="header-greeting" variant="bodySemi" numberOfLines={1}>{who ? `${hello}, ${who}` : hello}</AppText>;
          })()}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {right}
        <ThemeToggleButton />
        {profile?.country ? (
          <View testID="header-country" accessible accessibilityLabel={COUNTRIES.find((c) => c.code === profile.country)?.name ?? profile.country}
            style={{ paddingHorizontal: 6, height: 28, borderRadius: 8, justifyContent: "center", alignItems: "center",
              borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
            <Text style={{ fontSize: 16, lineHeight: 20 }}>{countryFlag(profile.country)}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- Card
export function Card({ children, style, ...rest }: ViewProps) {
  const { colors } = useTheme();
  const lift = colors.mode === "light"
    ? { shadowColor: "#0F172A", shadowOpacity: 0.07, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 2 }
    : null;
  return (
    <View {...rest} style={[{
      backgroundColor: colors.surface, borderRadius: 20, padding: 16,
      borderWidth: 1, borderColor: colors.border,
    }, lift, style]}>
      {children}
    </View>
  );
}

// Gradients are retired — kept as an alias so existing screens get the one
// white card style.
export function GradientCard({ children, style }: { children: React.ReactNode; style?: any }) {
  return <Card style={[{ padding: 20 }, style]}>{children}</Card>;
}

// ---------------------------------------------------------------- Buttons
// One primary (solid primary colour) and one secondary (white + border).
// `tone="danger"` on Secondary renders plain red text with no box.
export function PrimaryButton({ label, onPress, icon, disabled, testID, style, tone }:
  { label: string; onPress: () => void; icon?: any; disabled?: boolean; testID?: string; style?: any; solid?: boolean; tone?: "income" | "expense" | "soft" }) {
  const { colors } = useTheme();
  // Tinted (pastel) variants: soft fill + coloured border and text, so they don't shout.
  const tint = tone === "income" ? colors.profit : tone === "expense" ? colors.loss : tone === "soft" ? colors.accent : null;
  const hexA = (hex: string, a: number) => {
    const h = hex.replace("#", "");
    const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
  };
  const fg = tint || colors.onAccent;
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.btn, tint
        ? { backgroundColor: hexA(tint, 0.14), borderWidth: 1, borderColor: hexA(tint, 0.45) }
        : { backgroundColor: colors.accent },
        { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }, style]}>
      {icon ? <Ionicons name={icon} size={18} color={fg} style={{ marginRight: 8 }} /> : null}
      <AppText variant="bodySemi" color={fg} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label}</AppText>
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress, icon, testID, style, tone, disabled }:
  { label: string; onPress: () => void; icon?: any; testID?: string; style?: any; tone?: "default" | "danger"; disabled?: boolean }) {
  const { colors } = useTheme();
  const danger = tone === "danger";
  const color = danger ? colors.loss : colors.text;
  return (
    <Pressable testID={testID} onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.btn, danger ? null : {
        borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
      }, { opacity: disabled ? 0.5 : pressed ? 0.7 : 1 }, style]}>
      {icon ? <Ionicons name={icon} size={18} color={danger ? colors.loss : colors.accent} style={{ marginRight: 8 }} /> : null}
      <AppText variant="bodySemi" color={color} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{label}</AppText>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, color, size = 22, testID }:
  { icon: any; onPress: () => void; color?: string; size?: number; testID?: string }) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} onPress={onPress} hitSlop={10}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" })}>
      <Ionicons name={icon} size={size} color={color || colors.text} />
    </Pressable>
  );
}

// ---------------------------------------------------------------- Section label
export function SectionLabel({ text, style }: { text: string; style?: any }) {
  return <AppText variant="section" style={[{ marginBottom: 8 }, style]}>{text}</AppText>;
}

// ---------------------------------------------------------------- Hero card
// Small muted label · one big number · one line of supporting figures.
export function HeroCard({ label, value, symbol = "$", valueColor, children, testID, unit, display, tone }:
  { label: string; value: number; symbol?: string; valueColor?: string; children?: React.ReactNode; testID?: string; unit?: string; display?: string; tone?: string }) {
  const { colors } = useTheme();
  const toneStyle = tone
    ? { backgroundColor: solid(tone, colors.mode === "dark" ? 0.14 : 0.10, colors.surface), borderColor: tint(tone, 0.45),
        shadowOpacity: 0, elevation: 0 }
    : null;
  return (
    <Card testID={testID} style={[{ padding: 20, marginBottom: 16, alignItems: "center" }, toneStyle]}>
      <AppText variant="label" color={colors.figure} style={{ textAlign: "center" }}>{label}</AppText>
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "center", marginTop: 4 }}>
        {display != null ? (
          <Text style={{ fontFamily: FONT.dash, fontSize: 48, color: colors.figure, fontVariant: ["tabular-nums"], letterSpacing: -0.5 }}
            numberOfLines={1}>{display}</Text>
        ) : (
          <Money value={value} symbol={symbol} size={40} color={colors.figure} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} />
        )}
        {unit ? <AppText variant="bodySemi" color={colors.dim} style={{ marginLeft: 6 }}>{unit}</AppText> : null}
      </View>
      {children ? <View style={{ marginTop: 6, alignItems: "center" }}>{children}</View> : null}
    </Card>
  );
}

// ---------------------------------------------------------------- Stat tile
// Small colour-coded figure tile (green income, red expense, purple tax, blue drive, orange reports).
export function StatTile({ label, value, tone, icon, testID, style, unit, size }:
  { label: string; value: string; tone: string; icon?: any; testID?: string; style?: any; unit?: string; size?: number }) {
  const { colors } = useTheme();
  return (
    <View testID={testID} style={[{
      flex: 1, minWidth: 0, borderRadius: 18, paddingVertical: 14, paddingHorizontal: 8, borderWidth: 1,
      alignItems: "center", justifyContent: "center", overflow: "hidden",
      backgroundColor: tint(tone, colors.mode === "dark" ? 0.14 : 0.10), borderColor: tint(tone, 0.35),
    }, style]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", marginBottom: 6, maxWidth: "100%" }}>
        {icon ? <Ionicons name={icon} size={14} color={tone} style={{ marginRight: 5 }} /> : null}
        <AppText variant="caption" color={colors.figure} numberOfLines={1} style={{ flexShrink: 1, textAlign: "center" }}>{label}</AppText>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}
        style={{ fontFamily: FONT.dash, fontSize: size || 28, lineHeight: (size || 28) + 6, textAlign: "center", color: colors.figure, fontVariant: ["tabular-nums"], letterSpacing: -0.3, maxWidth: "100%" }}>{value}</Text>
      {unit ? <AppText variant="caption" color={colors.figure} numberOfLines={1} style={{ marginTop: 2, textAlign: "center" }}>{unit}</AppText> : null}
    </View>
  );
}

// ---------------------------------------------------------------- List card
// White card, optional uppercase section label, 48px rows with dividers.
const ListDividerCtx = createContext(false);

let accordionSeq = 0;
const accordionListeners = new Set<(id: number) => void>();

/** Collapse every collapsible ListCard (used when a screen is left, so it reopens tidy). */
export function closeAllListCards() { accordionListeners.forEach((fn) => fn(-1)); }

export function ListCard({ label, children, style, testID, collapsible, defaultOpen = false, summary, summaryColor, hideChevron }:
  { label?: string; children: React.ReactNode; style?: any; testID?: string;
    collapsible?: boolean; defaultOpen?: boolean; summary?: string; summaryColor?: string; hideChevron?: boolean }) {
  const { colors } = useTheme();
  const items = React.Children.toArray(children).filter(Boolean);
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);
  const idRef = React.useRef(++accordionSeq);
  useEffect(() => {
    if (!collapsible) return;
    const fn = (id: number) => { if (id !== idRef.current) setOpen(false); };
    accordionListeners.add(fn);
    return () => { accordionListeners.delete(fn); };
  }, [collapsible]);
  const toggleOpen = () => {
    const next = !open;
    try { LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut); } catch { /* noop */ }
    setOpen(next);
    if (next) accordionListeners.forEach((fn) => fn(idRef.current)); // one open at a time
  };
  if (collapsible) {
    return (
      <View testID={testID} style={[{ marginBottom: 8 }, style]}>
        <Card style={{ paddingVertical: 0 }}>
          <Pressable testID={testID ? `${testID}-header` : undefined} onPress={toggleOpen}
            accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={label}
            style={({ pressed }) => ({ minHeight: 48, paddingVertical: 6, flexDirection: "row", alignItems: "center", opacity: pressed ? 0.6 : 1 })}>
            <AppText variant="bodySemi" style={{ flex: 1, flexShrink: 1, paddingRight: 8 }}>{label}</AppText>
            {!open && summary ? (
              <AppText variant="caption" color={summaryColor || colors.dim} numberOfLines={2} style={{ maxWidth: "42%", flexShrink: 0, textAlign: "right", marginRight: 8 }}>{summary}</AppText>
            ) : null}
            {hideChevron ? null : <Ionicons name={open ? "chevron-up" : "chevron-down"} size={20} color={colors.dim} />}
          </Pressable>
          {open ? <View style={{ height: 1, backgroundColor: colors.divider }} /> : null}
          {open ? items.map((c, i) => (
            <ListDividerCtx.Provider key={i} value={i > 0}>{c}</ListDividerCtx.Provider>
          )) : null}
        </Card>
      </View>
    );
  }
  return (
    <View testID={testID} style={[{ marginBottom: 16 }, style]}>
      {label ? <SectionLabel text={label} style={{ marginLeft: 4 }} /> : null}
      <Card style={{ paddingVertical: 0 }}>
        {items.map((c, i) => (
          <ListDividerCtx.Provider key={i} value={i > 0}>{c}</ListDividerCtx.Provider>
        ))}
      </Card>
    </View>
  );
}

export function ListRow({ label, value, sub, onPress, chevron, valueColor, strong, icon, iconColor, right, testID, trailingIcon }:
  { label: string; value?: string; sub?: string; onPress?: () => void; chevron?: boolean; valueColor?: string;
    strong?: boolean; icon?: any; iconColor?: string; right?: React.ReactNode; testID?: string; trailingIcon?: any }) {
  const { colors } = useTheme();
  const divider = useContext(ListDividerCtx);
  const body = (
    <View style={{ minHeight: 48, paddingVertical: sub ? 10 : 12, flexDirection: "row", alignItems: "center",
      borderTopWidth: divider ? 1 : 0, borderTopColor: colors.divider }}>
      {icon ? (
        <View style={{ width: 34, height: 34, borderRadius: 10, marginRight: 12, alignItems: "center", justifyContent: "center",
          backgroundColor: tint(iconColor || colors.accent, colors.mode === "dark" ? 0.16 : 0.12) }}>
          <Ionicons name={icon} size={19} color={iconColor || colors.accent} />
        </View>
      ) : null}
      <View style={{ flex: 1, paddingRight: 12 }}>
        <AppText variant={strong ? "bodySemi" : "body"} color={strong ? colors.text : colors.rowLabel}>{label}</AppText>
        {sub ? <AppText variant="caption" color={colors.dim} style={{ marginTop: 2 }}>{sub}</AppText> : null}
      </View>
      {right}
      {value != null ? (
        <AppText variant="bodySemi" color={valueColor || colors.text} style={{ fontVariant: ["tabular-nums"] }}>{value}</AppText>
      ) : null}
      {trailingIcon || chevron || onPress
        ? <Ionicons name={trailingIcon || "chevron-forward"} size={18} color={colors.dim} style={{ marginLeft: 6 }} /> : null}
    </View>
  );
  if (!onPress) return <View testID={testID}>{body}</View>;
  return <Pressable testID={testID} onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable>;
}

// ---------------------------------------------------------------- Toggle
export function Toggle({ value, onChange, testID, disabled }:
  { value: boolean; onChange: () => void; testID?: string; disabled?: boolean }) {
  const { colors } = useTheme();
  return (
    <Pressable testID={testID} onPress={onChange} disabled={disabled} hitSlop={8}
      accessibilityRole="switch" accessibilityState={{ checked: value }}
      style={{ minHeight: 44, justifyContent: "center", marginLeft: 8, opacity: disabled ? 0.5 : 1 }}>
      <View style={{ width: 46, height: 28, borderRadius: 14, padding: 3,
        backgroundColor: value ? colors.accent : colors.border, alignItems: value ? "flex-end" : "flex-start" }}>
        <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: "#FFFFFF" }} />
      </View>
    </Pressable>
  );
}

// ---------------------------------------------------------------- Underline tabs
// Max 4 tabs, 15px, active = primary + 2px underline. No pill backgrounds.
export function UnderlineTabs({ options, value, onChange, testIDPrefix }:
  { options: readonly { key: string; label: string }[]; value: string; onChange: (k: string) => void; testIDPrefix?: string }) {
  const { colors } = useTheme();
  const many = options.length > 4;
  const items = options.map((o) => {
    const active = o.key === value;
    return (
      <Pressable key={o.key} testID={testIDPrefix ? `${testIDPrefix}-${o.key}` : undefined}
        onPress={() => onChange(o.key)}
        style={{ flex: many ? undefined : 1, minHeight: 44, alignItems: "center", justifyContent: "center",
          paddingHorizontal: many ? 14 : 0,
          borderBottomWidth: 2, borderBottomColor: active ? colors.accent : "transparent", marginBottom: -1 }}>
        <AppText variant="body" color={active ? colors.accent : colors.dim} numberOfLines={1}
          {...(many ? {} : { adjustsFontSizeToFit: true, minimumFontScale: 0.75 })} style={{ fontFamily: FONT.semibold, fontSize: 15, lineHeight: 20, paddingHorizontal: 2 }}>{o.label}</AppText>
      </Pressable>
    );
  });
  if (many) {
    return (
      <View style={{ borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 6 }}>{items}</ScrollView>
      </View>
    );
  }
  return (
    <View style={{ flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.border, marginHorizontal: 20 }}>{items}</View>
  );
}

export function SegmentedTabs({ options, value, onChange, testIDPrefix }:
  { options: readonly { key: string; label: string }[]; value: string; onChange: (k: string) => void; testIDPrefix?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: "row", backgroundColor: colors.surfaceAlt, borderRadius: 12, padding: 3, marginHorizontal: 20 }}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable key={o.key} testID={testIDPrefix ? `${testIDPrefix}-${o.key}` : undefined}
            onPress={() => onChange(o.key)}
            style={{ flex: 1, minHeight: 40, borderRadius: 10, alignItems: "center", justifyContent: "center",
              paddingVertical: 5, paddingHorizontal: 2, backgroundColor: active ? colors.surface : "transparent",
              borderWidth: active ? 1 : 0, borderColor: colors.border }}>
            <AppText variant="caption" numberOfLines={2}
              style={{ fontFamily: FONT.semibold, textAlign: "center", fontSize: 13, lineHeight: 16 }}
              color={active ? colors.text : colors.dim}>{o.label}</AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- Chips row
export function ChipRow({ options, value, onChange, testIDPrefix }:
  { options: { key: string; label: string }[]; value: string; onChange: (k: string) => void; testIDPrefix?: string }) {
  const { colors } = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 20 }}
      style={{ maxHeight: 56 }}>
      {options.map((o) => {
        const active = o.key === value;
        return (
          <Pressable key={o.key} testID={testIDPrefix ? `${testIDPrefix}-${o.key}` : undefined}
            onPress={() => onChange(o.key)}
            style={{
              minHeight: 44, flexShrink: 0, paddingHorizontal: 14, borderRadius: 12,
              alignItems: "center", justifyContent: "center",
              backgroundColor: colors.surface,
              borderWidth: active ? 1.5 : 1, borderColor: active ? colors.accent : colors.border,
            }}>
            <AppText variant={active ? "bodySemi" : "body"} color={active ? colors.accent : colors.rowLabel}>{o.label}</AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- Badge
export function Badge({ label, color, bg }: { label: string; color?: string; bg?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{
      paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999,
      backgroundColor: bg || colors.surfaceAlt, alignSelf: "flex-start",
    }}>
      <AppText variant="caption" color={color || colors.dim}>{label}</AppText>
    </View>
  );
}

// ---------------------------------------------------------------- Input
export function Field({ label, hint, children }:
  { label?: string; hint?: string; children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View style={{ marginBottom: 16 }}>
      {label ? <AppText variant="label" color={colors.dim} style={{ marginBottom: 6 }}>{label}</AppText> : null}
      {children}
      {hint ? <AppText variant="caption" color={colors.dim} style={{ marginTop: 6 }}>{hint}</AppText> : null}
    </View>
  );
}

export function Input(props: TextInputProps) {
  const { colors } = useTheme();
  return (
    <TextInput
      placeholderTextColor={colors.dim}
      {...props}
      style={[{
        backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 14, minHeight: 44,
        paddingVertical: 12, color: colors.text, fontFamily: FONT.regular, fontSize: 15,
        borderWidth: 1, borderColor: colors.border,
      }, props.style]}
    />
  );
}

// Tappable date field that pops open a calendar — no manual typing.
const CAL_MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

export function DateField({ value, onChange, placeholder = "Select date", testID, maxToday }:
  { value: string; onChange: (iso: string) => void; placeholder?: string; testID?: string; maxToday?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [yearOpen, setYearOpen] = useState(false);
  const todayISO = new Date().toLocaleDateString("en-CA");
  const [view, setView] = useState(value || todayISO);   // YYYY-MM-DD of the displayed month
  const [calKey, setCalKey] = useState(0);                // bump to remount when jumping years
  const display = value ? isoToAU(value) : "";

  const openPicker = () => {
    setView(value || todayISO);
    setYearOpen(false);
    setCalKey((k) => k + 1);
    setOpen(true);
  };

  const nowYear = new Date().getFullYear();
  const endYear = maxToday ? nowYear : nowYear + 1;
  const years: number[] = [];
  for (let y = endYear; y >= nowYear - 60; y--) years.push(y);

  const pickYear = (y: number) => {
    const mm = view.slice(5, 7) || "01";
    setView(`${y}-${mm}-01`);
    setCalKey((k) => k + 1);   // remount so the calendar jumps to the chosen year
    setYearOpen(false);
  };

  return (
    <>
      <Pressable testID={testID} onPress={openPicker}
        style={{
          backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 14, minHeight: 44,
          paddingVertical: 11, borderWidth: 1, borderColor: colors.border,
          flexDirection: "row", alignItems: "center", justifyContent: "space-between",
        }}>
        <AppText variant="body" color={display ? colors.text : colors.dim}>
          {display || placeholder}
        </AppText>
        <Ionicons name="calendar-outline" size={18} color={colors.dim} />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable testID="date-picker-backdrop" onPress={() => setOpen(false)}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.6)", alignItems: "center", justifyContent: "center", padding: 20 }}>
          <Pressable onPress={() => {}} style={{ width: "100%", maxWidth: 380 }}>
            <View style={{ backgroundColor: colors.surface, borderRadius: 20, padding: 12, borderWidth: 1, borderColor: colors.border }}>
              {yearOpen ? (
                <View>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 6, paddingVertical: 6, marginBottom: 4 }}>
                    <AppText variant="bodySemi" style={{ fontSize: 16 }}>Select year</AppText>
                    <Pressable testID="date-picker-year-back" onPress={() => setYearOpen(false)} hitSlop={8}>
                      <Ionicons name="close" size={20} color={colors.dim} />
                    </Pressable>
                  </View>
                  <ScrollView style={{ maxHeight: 320 }} showsVerticalScrollIndicator={false}>
                    <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
                      {years.map((y) => {
                        const active = String(y) === view.slice(0, 4);
                        return (
                          <Pressable key={y} testID={`date-picker-year-${y}`} onPress={() => pickYear(y)}
                            style={{ width: "33.33%", paddingVertical: 8, alignItems: "center" }}>
                            <View style={{ paddingHorizontal: 16, paddingVertical: 8, borderRadius: 999,
                              backgroundColor: active ? colors.accent : "transparent" }}>
                              <AppText variant="bodyMed" color={active ? colors.bg : colors.text}>{y}</AppText>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  </ScrollView>
                </View>
              ) : (
                <>
                  <Calendar
                    key={calKey}
                    current={view}
                    maxDate={maxToday ? todayISO : undefined}
                    onDayPress={(d: any) => { onChange(d.dateString); setOpen(false); }}
                    onMonthChange={(m: any) => setView(m.dateString)}
                    markedDates={value ? { [value]: { selected: true, selectedColor: colors.accent } } : {}}
                    firstDay={1}
                    renderHeader={(d: any) => (
                      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 6 }}>
                        <AppText variant="bodySemi" style={{ fontSize: 16 }}>{CAL_MONTHS[d.getMonth()]}</AppText>
                        <Pressable testID="date-picker-year-open" onPress={() => setYearOpen(true)} hitSlop={8}
                          style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.surfaceAlt,
                            borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
                          <AppText variant="bodySemi" color={colors.accent} style={{ fontSize: 16 }}>{d.getFullYear()}</AppText>
                          <Ionicons name="chevron-down" size={14} color={colors.accent} style={{ marginLeft: 2 }} />
                        </Pressable>
                      </View>
                    )}
                    theme={{
                      calendarBackground: colors.surface,
                      textSectionTitleColor: colors.dim,
                      dayTextColor: colors.text,
                      todayTextColor: colors.accent,
                      monthTextColor: colors.text,
                      textMonthFontFamily: FONT.semibold,
                      textDayFontFamily: FONT.regular,
                      textDayHeaderFontFamily: FONT.medium,
                      arrowColor: colors.accent,
                      selectedDayBackgroundColor: colors.accent,
                      selectedDayTextColor: colors.bg,
                      textDisabledColor: colors.dim,
                    }}
                  />
                  <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
                    {value ? (
                      <SecondaryButton testID="date-picker-clear" label="Clear" tone="danger" style={{ flex: 1 }}
                        onPress={() => { onChange(""); setOpen(false); }} />
                    ) : null}
                    <SecondaryButton testID="date-picker-today" label="Today" style={{ flex: 1 }}
                      onPress={() => { onChange(todayISO); setOpen(false); }} />
                    <SecondaryButton testID="date-picker-close" label="Cancel" style={{ flex: 1 }} onPress={() => setOpen(false)} />
                  </View>
                </>
              )}
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

// Compact dropdown that opens a bottom-sheet list — keeps forms short vs. long
// pill rows. Used for GST treatment and expense category.
/** Lists up to this many options render as radio buttons instead of a drop-down. */
const INLINE_MAX = 5;

export function Select({ value, onChange, options, placeholder = "Select", testID, style, title, dropdown }:
  { value: string; onChange: (k: string) => void;
    options: readonly { key: string; label: string; desc?: string; icon?: any }[];
    placeholder?: string; testID?: string; style?: any; title?: string; dropdown?: boolean }) {
  const { colors } = useTheme();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const trigRef = React.useRef<View>(null);
  const win = useWindowDimensions();
  const openMenu = () => {
    const r = trigRef.current as any;
    if (r?.measureInWindow) r.measureInWindow((x: number, y: number, w: number, h: number) => { setAnchor({ x, y, w, h }); setOpen(true); });
    else { setAnchor(null); setOpen(true); }
  };
  const sel = options.find((o) => o.key === value);
  // Short lists show every option as a radio button; long lists stay a drop-down.
  if (!dropdown && options.length <= INLINE_MAX) {
    const stacked = options.some((o) => o.desc);
    return (
      <View testID={testID} accessibilityRole="radiogroup" style={[
        stacked ? null : { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", columnGap: 18 }, style]}>
        {options.map((o) => {
          const active = o.key === value;
          return (
            <Pressable key={o.key} testID={testID ? `${testID}-opt-${o.key}` : undefined}
              accessibilityRole="radio" accessibilityState={{ selected: active }}
              onPress={() => onChange(o.key)} hitSlop={4}
              style={{ flexDirection: "row", alignItems: "center", minHeight: 40, paddingVertical: 6 }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: 2, marginRight: 8,
                borderColor: active ? colors.accent : colors.dim, alignItems: "center", justifyContent: "center" }}>
                {active ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }} /> : null}
              </View>
              <View style={stacked ? { flex: 1 } : undefined}>
                <AppText variant={active ? "bodySemi" : "body"} color={active ? colors.text : colors.dim}>{o.label}</AppText>
                {stacked && o.desc ? <AppText variant="caption" color={colors.dim} style={{ marginTop: 2 }}>{o.desc}</AppText> : null}
              </View>
            </Pressable>
          );
        })}
      </View>
    );
  }
  return (
    <>
      <Pressable ref={trigRef as any} collapsable={false} testID={testID} onPress={openMenu}
        style={{
          backgroundColor: colors.surface, borderRadius: 12, paddingHorizontal: 14, height: 44,
          borderWidth: 1, borderColor: colors.border,
          flexDirection: "row", alignItems: "center", justifyContent: "space-between", ...(style || {}),
        }}>
        <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
          {sel?.icon ? <Ionicons name={sel.icon} size={18} color={colors.accent} style={{ marginRight: 8 }} /> : null}
          <AppText variant="bodyMed" color={sel ? colors.text : colors.dim} numberOfLines={1}>
            {sel?.label || placeholder}
          </AppText>
        </View>
        <Ionicons name="chevron-down" size={18} color={colors.dim} />
      </Pressable>
      <Modal visible={open} transparent statusBarTranslucent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable testID={testID ? `${testID}-backdrop` : undefined} onPress={() => setOpen(false)}
          style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.25)" }}>
          {(() => {
            const a = anchor;
            const below = a ? win.height - (a.y + a.h) - 16 : 460;
            const above = a ? a.y - 16 : 0;
            const up = !!a && below < 220 && above > below;
            const avail = Math.max(160, up ? above : below);
            const width = a ? Math.min(Math.max(a.w, 200), win.width - 24) : win.width - 24;
            const left = a ? Math.min(Math.max(12, a.x), win.width - width - 12) : 12;
            const pos = a ? (up ? { bottom: win.height - a.y + 4 } : { top: a.y + a.h + 4 }) : { top: 80 };
            return (
              <Pressable onPress={() => {}}
                style={{ position: "absolute", left, width, ...pos, backgroundColor: colors.surface, borderRadius: 14, padding: 6,
                  borderWidth: 1, borderColor: colors.border, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 12,
                  shadowOffset: { width: 0, height: 4 }, elevation: 8 }}>
                <ScrollView style={{ maxHeight: Math.min(avail, 420) }} showsVerticalScrollIndicator>
                  {options.map((o) => {
                    const active = o.key === value;
                    return (
                      <Pressable key={o.key} testID={testID ? `${testID}-opt-${o.key}` : undefined}
                        onPress={() => { onChange(o.key); setOpen(false); }}
                        style={{ flexDirection: "row", alignItems: "center", minHeight: 44, paddingVertical: 10, paddingHorizontal: 10,
                          borderRadius: 10, backgroundColor: active ? colors.surfaceAlt : "transparent" }}>
                        {o.icon ? <Ionicons name={o.icon} size={20} color={active ? colors.accent : colors.dim} style={{ marginRight: 12 }} /> : null}
                        <View style={{ flex: 1 }}>
                          <AppText variant="bodySemi" color={active ? colors.accent : colors.text}>{o.label}</AppText>
                          {o.desc ? <AppText variant="caption" color={colors.dim} style={{ marginTop: 2 }}>{o.desc}</AppText> : null}
                        </View>
                        {active ? <Ionicons name="checkmark" size={20} color={colors.accent} /> : null}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </Pressable>
            );
          })()}
        </Pressable>
      </Modal>
    </>
  );
}


// ---------------------------------------------------------------- misc
export function Spinner() {
  const { colors } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <ActivityIndicator color={colors.accent} size="large" />
    </View>
  );
}

export function EmptyState({ icon, title, subtitle }:
  { icon: any; title: string; subtitle?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ alignItems: "center", justifyContent: "center", padding: 40 }}>
      <View style={{
        width: 72, height: 72, borderRadius: 999, backgroundColor: colors.surfaceAlt,
        alignItems: "center", justifyContent: "center", marginBottom: 16,
      }}>
        <Ionicons name={icon} size={34} color={colors.accent} />
      </View>
      <AppText variant="h2" style={{ marginBottom: 4 }}>{title}</AppText>
      {subtitle ? <AppText variant="body" color={colors.dim} style={{ textAlign: "center" }}>{subtitle}</AppText> : null}
    </View>
  );
}

// ---------------------------------------------------------------- Toast
export type ToastAction = { label: string; onPress: () => void };
interface ToastCtx { show: (msg: string, tone?: "info" | "success" | "error", action?: ToastAction) => void; }
const ToastContext = createContext<ToastCtx>({ show: () => {} });
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const [toast, setToast] = useState<{ msg: string; tone: string; action?: ToastAction } | null>(null);

  const show = useCallback((msg: string, tone: "info" | "success" | "error" = "info", action?: ToastAction) => {
    setToast({ msg, tone, action });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.action ? 7000 : 2600);
    return () => clearTimeout(t);
  }, [toast]);

  const toneColor = toast?.tone === "success" ? colors.profit
    : toast?.tone === "error" ? colors.loss : colors.accent;

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      {toast ? (
        <Animated.View entering={FadeInDown} exiting={FadeOut}
          style={{
            position: "absolute", bottom: Platform.OS === "ios" ? 110 : 90, left: 16, right: 16,
            backgroundColor: colors.surface, borderRadius: 14, padding: 14,
            borderLeftWidth: 4, borderLeftColor: toneColor, borderWidth: 1, borderColor: colors.border,
            flexDirection: "row", alignItems: "center",
          }}>
          <Ionicons
            name={toast.tone === "success" ? "checkmark-circle" : toast.tone === "error" ? "alert-circle" : "information-circle"}
            size={20} color={toneColor} style={{ marginRight: 10 }} />
          <AppText variant="bodyMed" style={{ flex: 1 }}>{toast.msg}</AppText>
          {toast.action ? (
            <Pressable testID="toast-action" hitSlop={10}
              onPress={() => { const a = toast.action!; setToast(null); a.onPress(); }}
              style={{ marginLeft: 12, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.accent + "24" }}>
              <AppText variant="bodySemi" color={colors.accent}>{toast.action.label}</AppText>
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: "row", alignItems: "center", justifyContent: "center",
    minHeight: 48, borderRadius: 12, paddingHorizontal: 20,
  },
});
