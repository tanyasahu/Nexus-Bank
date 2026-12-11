import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { Icon, IconName } from '../components/Icon';
import { HistoryScreen } from '../screens/HistoryScreen';
import { HomeScreen } from '../screens/HomeScreen';
import { LoginScreen } from '../screens/LoginScreen';
import { MyQrScreen } from '../screens/MyQrScreen';
import { NotActivatedScreen } from '../screens/NotActivatedScreen';
import { PayScreen } from '../screens/PayScreen';
import { PinScreen } from '../screens/PinScreen';
import { RequestMoneyScreen } from '../screens/RequestMoneyScreen';
import { RequestsScreen } from '../screens/RequestsScreen';
import { ResultScreen } from '../screens/ResultScreen';
import { ScanScreen } from '../screens/ScanScreen';
import { SetPinScreen } from '../screens/SetPinScreen';
import { useSession } from '../session';
import { colors } from '../theme/tokens';
import type { RootStackParamList, TabParamList } from './types';

const Stack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const tabIcon = (name: IconName) =>
  function TabIcon({ color, focused }: { color: string; focused: boolean }) {
    return <Icon name={name} color={color} strokeWidth={focused ? 2 : 1.8} />;
  };

/** The Pay tab opens the full-screen Pay form (the Pay artboard has no tab bar). */
function PayTabPlaceholder() {
  return null;
}

function Tabs() {
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primaryDark,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarStyle: { height: 76, paddingBottom: 8, backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: 1 },
        tabBarLabelStyle: { fontSize: 13, fontWeight: '500' },
      }}
    >
      <Tab.Screen name="Home" component={HomeScreen} options={{ tabBarIcon: tabIcon('homeGrid') }} />
      <Tab.Screen
        name="PayTab"
        component={PayTabPlaceholder}
        options={{ title: 'Pay', tabBarIcon: tabIcon('payArrows') }}
        listeners={({ navigation }) => ({
          tabPress: (e) => {
            e.preventDefault();
            navigation.getParent()?.navigate('Pay');
          },
        })}
      />
      <Tab.Screen name="Requests" component={RequestsScreen} options={{ tabBarIcon: tabIcon('chat') }} />
      <Tab.Screen name="History" component={HistoryScreen} options={{ tabBarIcon: tabIcon('history') }} />
    </Tab.Navigator>
  );
}

/** Screens available depend on the session state, which only the backend's answers change. */
export function RootNavigator() {
  const { state } = useSession();
  return (
    <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      {state === 'signedOut' ? (
        <Stack.Screen name="Login" component={LoginScreen} />
      ) : state === 'notActivated' ? (
        <Stack.Screen name="NotActivated" component={NotActivatedScreen} />
      ) : (
        <>
          <Stack.Screen name="Tabs" component={Tabs} />
          <Stack.Screen name="Pay" component={PayScreen} />
          <Stack.Screen name="Pin" component={PinScreen} options={{ gestureEnabled: false }} />
          <Stack.Screen name="Result" component={ResultScreen} options={{ gestureEnabled: false }} />
          <Stack.Screen name="Scan" component={ScanScreen} />
          <Stack.Screen name="MyQr" component={MyQrScreen} />
          <Stack.Screen name="RequestMoney" component={RequestMoneyScreen} />
          <Stack.Screen name="SetPin" component={SetPinScreen} />
        </>
      )}
    </Stack.Navigator>
  );
}
