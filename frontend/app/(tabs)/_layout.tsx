import React, { useEffect } from "react";
import { Tabs, useRouter } from "expo-router";
import * as Notifications from "expo-notifications";
import { useStore } from "@/src/store";
import { syncReminders } from "@/src/reminders";
import { Text, View, Platform } from "react-native";
import TrialBanner, { useTrialBannerText } from "@/src/TrialBanner";
import { BannerOnContext } from "@/src/bannerContext";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme, FONT } from "@/src/theme";

// Line icons only; the active tab is shown by colour + weight.
const ICONS: Record<string, any> = {
  home: "wallet",
  trips: "car",
  reports: "bar-chart",
  ask: "chatbubble-ellipses",
  settings: "person-circle",
};

// Each tab gets its own colour: money green, drive amber, reports coral-orange, ask purple, profile blue.
const TAB_COLOR = (c: any): Record<string, string> => {
  const dark = c.mode === "dark";
  return {
    home: c.profit,
    trips: dark ? "#FBBF24" : "#D97706",
    reports: dark ? "#FB7C5C" : "#C2410C",
    ask: c.tax,
    settings: c.accent,
  };
};

export default function TabsLayout() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { profile } = useStore();
  const router = useRouter();
  const country = profile?.country;
  const gst = profile?.registration_status === "registered";
  // Keep tax-deadline reminders planned a year ahead (rolls forward each app open).
  useEffect(() => { if (country) syncReminders(country, gst, false); }, [country, gst]);
  // Tapping a reminder opens Reports.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const sub = Notifications.addNotificationResponseReceivedListener((r) => {
      const url = (r.notification.request.content.data as any)?.url;
      if (url) router.push(url as any);
    });
    return () => sub.remove();
  }, [router]);
  // 72px bar plus the device's bottom inset (Android nav bar / iOS home indicator).
  const bottomInset = insets.bottom;
  const bannerOn = !!useTrialBannerText();
  return (
    <BannerOnContext.Provider value={bannerOn}>
    <View style={{ flex: 1 }}>
    <TrialBanner />
    <Tabs
      backBehavior="history"
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: TAB_COLOR(colors)[route.name] || colors.accent,
        tabBarInactiveTintColor: colors.dim,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: 1,
          height: 72 + bottomInset,
          paddingTop: 10,
          paddingBottom: Math.max(bottomInset, 12),
          elevation: 0,
          shadowOpacity: 0,
        },
        tabBarLabel: ({ focused, color, children }) => (
          <Text style={{ fontFamily: focused ? FONT.semibold : FONT.regular, fontSize: 12, color, marginTop: 2 }}>{children}</Text>
        ),
        tabBarIcon: ({ color, focused }) => {
          const base = ICONS[route.name] || ICONS.home;
          return <Ionicons name={focused ? base : `${base}-outline`} size={24} color={color} />;
        },
      })}
    >
      <Tabs.Screen name="trips" options={{ title: "Drive", tabBarButtonTestID: "tab-trips" }} />
      <Tabs.Screen name="home" options={{ title: "Log", tabBarButtonTestID: "tab-home" }} />
      <Tabs.Screen name="reports" options={{ title: "Reports", tabBarButtonTestID: "tab-reports" }} />
      <Tabs.Screen name="ask" options={{ title: "Ask", href: null }} />
      <Tabs.Screen name="settings" options={{ title: "Profile", tabBarButtonTestID: "tab-settings" }} />
    </Tabs>
    </View>
    </BannerOnContext.Provider>
  );
}
