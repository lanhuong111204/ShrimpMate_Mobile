import React from 'react';
import { Tabs } from 'expo-router';
import { MaterialIcons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/use-theme';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function TabLayout() {
  const colors = useTheme();
  const insets = useSafeAreaInsets();
  const bottomInset = Math.max(insets.bottom, Platform.OS === 'ios' ? 20 : 8);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.onSurfaceVariant,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.outlineVariant + '30',
          borderTopWidth: 1,
          height: 68 + bottomInset,
          paddingBottom: bottomInset,
          paddingTop: 6,
          elevation: 8,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: 0.05,
          shadowRadius: 4,
        },
        tabBarItemStyle: {
          height: 58,
          paddingVertical: 2,
          justifyContent: 'center',
        },
        tabBarIconStyle: {
          height: 24,
          marginBottom: 2,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          lineHeight: 15,
          minHeight: 16,
          marginTop: 0,
        },
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Lịch Cữ',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons
              name="menu-book"
              size={22}
              color={focused ? '#F97316' : typeof color === 'string' ? color : '#687076'}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="may-cho-an"
        options={{
          title: 'Trạm Ăn',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons
              name="radar"
              size={22}
              color={focused ? '#F97316' : typeof color === 'string' ? color : '#687076'}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="quan-ly-ao"
        options={{
          title: 'Giám Sát Nước',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons
              name="waves"
              size={22}
              color={focused ? '#F97316' : typeof color === 'string' ? color : '#687076'}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="cai-dat"
        options={{
          title: 'Cài Đặt',
          tabBarIcon: ({ color, focused }) => (
            <MaterialIcons
              name="settings"
              size={22}
              color={focused ? '#F97316' : typeof color === 'string' ? color : '#687076'}
            />
          ),
        }}
      />
    </Tabs>
  );
}
