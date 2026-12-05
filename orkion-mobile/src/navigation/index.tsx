import React, { useEffect, useState } from "react";
import { NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, View } from "react-native";
import { getOwnerToken, getStaffToken } from "@/api/client";
import { colors } from "@/theme";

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
  Chat: { active: "chatbubble-ellipses", inactive: "chatbubble-ellipses-outline" },
  Loyalty: { active: "gift", inactive: "gift-outline" },
  Preferences: { active: "settings", inactive: "settings-outline" },
};

function OwnerTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.navBg, borderTopColor: "rgba(255,255,255,0.05)" },
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 10 },
        tabBarIcon: ({ focused, color, size }) => {
          const icons = TAB_ICONS[route.name];
          const name = focused ? icons?.active : icons?.inactive;
          return <Ionicons name={(name ?? "ellipse-outline") as any} size={size} color={color} />;
        },
      })}
    >
      <Tab.Screen name="Home" component={DashboardScreen} />
      <Tab.Screen name="Service" component={ServiceScreen} />
      <Tab.Screen name="Chat" component={ChatScreen} />
      <Tab.Screen name="Loyalty" component={LoyaltyScreen} />
      <Tab.Screen name="Preferences" component={PreferencesScreen} />
    </Tab.Navigator>
  );
}

function StaffTabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarStyle: { backgroundColor: colors.navBg, borderTopColor: "rgba(255,255,255,0.05)" },
        tabBarActiveTintColor: colors.teal,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarLabelStyle: { fontSize: 10 },
      }}
    >
      <Tab.Screen
        name="StaffDashboard"
        component={StaffDashboardScreen}
        options={{
          title: "Owners",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons name={focused ? "people" : "people-outline"} size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="StaffCases"
        component={StaffCasesScreen}
        options={{
          title: "Cases",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons name={focused ? "alert-circle" : "alert-circle-outline"} size={size} color={color} />
          ),
        }}
      />
      <Tab.Screen
        name="StaffInsights"
        component={StaffInsightsScreen}
        options={{
          title: "Numbers",
          tabBarIcon: ({ focused, color, size }) => (
            <Ionicons name={focused ? "stats-chart" : "stats-chart-outline"} size={size} color={color} />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

export default function AppNavigator() {
  const [initialRoute, setInitialRoute] = useState<string | null>(null);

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
    <NavigationContainer>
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

        {/* Staff */}
        <Stack.Screen name="StaffTabs" component={StaffTabs} />
        <Stack.Screen name="Owner360" component={Owner360Screen} />
        <Stack.Screen name="Conversations" component={StaffConversationsScreen} />
        <Stack.Screen name="Tasks" component={StaffTasksScreen} />
        <Stack.Screen name="TradeInLeads" component={TradeInLeadsScreen} />
        <Stack.Screen name="DemoPanel" component={DemoPanelScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
