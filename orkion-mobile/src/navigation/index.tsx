import React, { useEffect, useState } from "react";
import { NavigationContainer, useNavigationContainerRef } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, Alert, StyleSheet, View } from "react-native";
import { staff } from "@/api";
import { getOwnerToken, getStaffToken, onAuthLost } from "@/api/client";
import { useI18n } from "@/i18n";
import { colors, radius } from "@/theme";

// Auth
import LoginScreen from "@/screens/auth/LoginScreen";
import RegisterScreen from "@/screens/auth/RegisterScreen";

// Owner
import DashboardScreen from "@/screens/owner/DashboardScreen";
import MyCarScreen from "@/screens/owner/MyCarScreen";
import ServiceScreen from "@/screens/owner/ServiceScreen";
import DocumentsScreen from "@/screens/owner/DocumentsScreen";
import LoyaltyScreen from "@/screens/owner/LoyaltyScreen";
import ChatScreen from "@/screens/owner/ChatScreen";
import CasesScreen from "@/screens/owner/CasesScreen";
import InsightsScreen from "@/screens/owner/InsightsScreen";
import PreferencesScreen from "@/screens/owner/PreferencesScreen";
import OffersScreen from "@/screens/owner/OffersScreen";
import WarrantyScreen from "@/screens/owner/WarrantyScreen";
import TradeInScreen from "@/screens/owner/TradeInScreen";
import TimelineScreen from "@/screens/owner/TimelineScreen";
import VehicleProfileScreen from "@/screens/owner/VehicleProfileScreen";
import MenuScreen from "@/screens/owner/MenuScreen";
import AppointmentScreen from "@/screens/owner/AppointmentScreen";
import CaseDetailScreen from "@/screens/owner/CaseDetailScreen";
import RewardsScreen from "@/screens/owner/RewardsScreen";
import PrivacyScreen from "@/screens/owner/PrivacyScreen";
import TripsScreen from "@/screens/owner/TripsScreen";

// Staff
import StaffDashboardScreen from "@/screens/staff/StaffDashboardScreen";
import Owner360Screen from "@/screens/staff/Owner360Screen";
import StaffCasesScreen from "@/screens/staff/StaffCasesScreen";
import StaffInsightsScreen from "@/screens/staff/StaffInsightsScreen";
import StaffConversationsScreen from "@/screens/staff/StaffConversationsScreen";
import StaffTasksScreen from "@/screens/staff/StaffTasksScreen";
import DemoPanelScreen from "@/screens/staff/DemoPanelScreen";
import TradeInLeadsScreen from "@/screens/staff/TradeInLeadsScreen";

const Stack = createNativeStackNavigator();
const Tab = createBottomTabNavigator();

const TAB_ICONS: Record<string, { active: string; inactive: string }> = {
  Home: { active: "home", inactive: "home-outline" },
  Service: { active: "construct", inactive: "construct-outline" },
  CarTab: { active: "cube", inactive: "cube-outline" },
  Chat: { active: "chatbubble-ellipses", inactive: "chatbubble-ellipses-outline" },
  More: { active: "menu", inactive: "menu-outline" },
};

/**
 * The car button in the middle of the bar.
 *
 * It is the one thing an owner opens most, and a raised dark button says that
 * without a label competing with the four around it. It is still a real tab,
 * so the back behaviour and the focus state are the navigator's, not ours.
 */
function CarTabButton({ focused }: { focused: boolean }) {
  return (
    <View style={tabStyles.carButtonWrap}>
      <View style={[tabStyles.carButton, focused && { backgroundColor: colors.teal }]}>
        <Ionicons name={focused ? "cube" : "cube-outline"} size={23} color="#fff" />
      </View>
    </View>
  );
}

function OwnerTabs() {
  const { t } = useI18n();
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: tabStyles.bar,
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 10, fontWeight: "600", marginBottom: 4 },
        tabBarIcon: ({ focused, color, size }) => {
          if (route.name === "CarTab") return <CarTabButton focused={focused} />;
          const icons = TAB_ICONS[route.name];
          const name = focused ? icons?.active : icons?.inactive;
          return <Ionicons name={(name ?? "ellipse-outline") as any} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Home" component={DashboardScreen} options={{ title: t("tab.home") }} />
      <Tab.Screen name="Service" component={ServiceScreen} options={{ title: t("tab.service") }} />
      <Tab.Screen
        name="CarTab"
        component={VehicleProfileScreen}
        options={{ title: t("tab.car") }}
      />
      <Tab.Screen name="Chat" component={ChatScreen} options={{ title: t("tab.ask") }} />
      <Tab.Screen name="More" component={MenuScreen} options={{ title: t("tab.more") }} />
    </Tab.Navigator>
  );
}

const tabStyles = StyleSheet.create({
  bar: {
    backgroundColor: colors.navBg,
    borderTopColor: colors.divider,
    height: 64,
    paddingTop: 6,
    paddingBottom: 8,
  },
  carButtonWrap: { width: 54, alignItems: "center" },
  carButton: {
    position: "absolute",
    top: -16,
    width: 50,
    height: 50,
    borderRadius: radius.lg,
    backgroundColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#0f1b33",
    shadowOpacity: 0.26,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 9,
  },
});

/** Every tab the API can name, and the screen behind it.
 *
 * The console used to show the same three tabs to everyone, so a salesperson
 * landed on a cases board they may not touch and nobody ever saw a call queue.
 * `GET /api/v1/staff/me` returns this role's `tabs` and where it `landing`s,
 * and this map turns those names into screens. A role that gains a tab on the
 * server gains it here with no app change.
 */
const STAFF_TABS: Record<
  string,
  { title: string; component: React.ComponentType<any>; icon: string; iconOff: string }
> = {
  advisor_queue: {
    title: "My queue",
    component: StaffTasksScreen,
    icon: "list",
    iconOff: "list-outline",
  },
  call_queue: {
    title: "Calls",
    component: StaffTasksScreen,
    icon: "call",
    iconOff: "call-outline",
  },
  cases_board: {
    title: "Cases",
    component: StaffCasesScreen,
    icon: "alert-circle",
    iconOff: "alert-circle-outline",
  },
  trade_in_leads: {
    title: "Leads",
    component: TradeInLeadsScreen,
    icon: "car-sport",
    iconOff: "car-sport-outline",
  },
  customers: {
    title: "Owners",
    component: StaffDashboardScreen,
    icon: "people",
    iconOff: "people-outline",
  },
  store_dashboard: {
    title: "Store",
    component: StaffInsightsScreen,
    icon: "stats-chart",
    iconOff: "stats-chart-outline",
  },
  group_dashboard: {
    title: "Group",
    component: StaffInsightsScreen,
    icon: "stats-chart",
    iconOff: "stats-chart-outline",
  },
  settings: {
    title: "Demo",
    component: DemoPanelScreen,
    icon: "flask",
    iconOff: "flask-outline",
  },
};

// Owner 360 is a page you open from a row, not a tab of its own.
const NOT_A_TAB = new Set(["owner360"]);

// What a role sees if the profile call fails — the advisor's own set, which is
// the narrowest one that still shows something useful.
const FALLBACK_TABS = ["customers", "advisor_queue", "cases_board"];

function StaffTabs() {
  const [tabs, setTabs] = useState<string[] | null>(null);
  const [landing, setLanding] = useState<string | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    staff
      .me()
      .then((me) => {
        if (!alive) return;
        const names = (me.tabs ?? FALLBACK_TABS).filter(
          (name) => !NOT_A_TAB.has(name) && STAFF_TABS[name]
        );
        setTabs(names.length ? names : FALLBACK_TABS);
        setLanding(me.landing);
      })
      .catch(() => {
        if (alive) setTabs(FALLBACK_TABS);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (!tabs) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.midnight,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <ActivityIndicator color={colors.teal} size="large" />
      </View>
    );
  }

  // Two roles can map different tab names onto one screen, so the landing tab
  // has to be one this role actually has.
  const initial = landing && tabs.includes(landing) ? landing : tabs[0];

  return (
    <Tab.Navigator
      initialRouteName={initial}
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.navBg, borderTopColor: "rgba(255,255,255,0.05)" },
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 10 },
      }}
    >
      {tabs.map((name) => {
        const tab = STAFF_TABS[name];
        return (
          <Tab.Screen
            key={name}
            name={name}
            component={tab.component}
            options={{
              title: tab.title,
              tabBarIcon: ({ focused, color, size }) => (
                <Ionicons
                  name={(focused ? tab.icon : tab.iconOff) as any}
                  size={size}
                  color={color}
                />
              ),
            }}
          />
        );
      })}
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const [initialRoute, setInitialRoute] = useState<string | null>(null);
  const navRef = useNavigationContainerRef();

  // A session that has run out and cannot be renewed: say so once and go back
  // to sign-in, rather than leaving the person on a screen where nothing will
  // ever load again.
  useEffect(
    () =>
      onAuthLost(() => {
        Alert.alert("Signed out", "Your session has ended. Please sign in again.");
        if (navRef.isReady()) {
          navRef.reset({ index: 0, routes: [{ name: "Login" as never }] });
        }
      }),
    [navRef]
  );

  useEffect(() => {
    (async () => {
      const ownerToken = await getOwnerToken();
      if (ownerToken) { setInitialRoute("OwnerTabs"); return; }
      const staffToken = await getStaffToken();
      if (staffToken) { setInitialRoute("StaffTabs"); return; }
      setInitialRoute("Login");
    })();
  }, []);

  if (!initialRoute) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.midnight, justifyContent: "center", alignItems: "center" }}>
        <ActivityIndicator color={colors.teal} size="large" />
      </View>
    );
  }

  return (
    <NavigationContainer ref={navRef}>
      <Stack.Navigator
        initialRouteName={initialRoute}
        screenOptions={{ headerShown: false, animation: "slide_from_right" }}
      >
        {/* Auth */}
        <Stack.Screen name="Login" component={LoginScreen} />
        <Stack.Screen name="Register" component={RegisterScreen} />

        {/* Owner */}
        <Stack.Screen name="OwnerTabs" component={OwnerTabs} />
        <Stack.Screen name="MyCarDetail" component={MyCarScreen} />
        <Stack.Screen name="MyCar" component={MyCarScreen} options={{ presentation: "modal" }} />
        <Stack.Screen name="Documents" component={DocumentsScreen} />
        <Stack.Screen name="Cases" component={CasesScreen} />
        <Stack.Screen name="Insights" component={InsightsScreen} />
        <Stack.Screen name="VehicleProfile" component={VehicleProfileScreen} />
        <Stack.Screen name="Timeline" component={TimelineScreen} />
        <Stack.Screen name="Offers" component={OffersScreen} />
        <Stack.Screen name="Warranty" component={WarrantyScreen} />
        <Stack.Screen name="TradeIn" component={TradeInScreen} />
        <Stack.Screen name="Appointment" component={AppointmentScreen} />
        <Stack.Screen name="CaseDetail" component={CaseDetailScreen} />
        <Stack.Screen name="Rewards" component={RewardsScreen} />
        <Stack.Screen name="Privacy" component={PrivacyScreen} />
        <Stack.Screen name="Trips" component={TripsScreen} />
        <Stack.Screen name="Loyalty" component={LoyaltyScreen} />
        <Stack.Screen name="Preferences" component={PreferencesScreen} />

        {/* Staff */}
        <Stack.Screen name="StaffTabs" component={StaffTabs} />
        <Stack.Screen name="Owner360" component={Owner360Screen} />
        <Stack.Screen name="Conversations" component={StaffConversationsScreen} />
        <Stack.Screen name="Tasks" component={StaffTasksScreen} />
        <Stack.Screen name="TradeInLeads" component={TradeInLeadsScreen} />
        <Stack.Screen name="DemoPanel" component={DemoPanelScreen} />
        <Stack.Screen name="StaffCases" component={StaffCasesScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
