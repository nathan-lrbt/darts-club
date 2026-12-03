import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { colors } from '@dartclub/shared/theme';
import { languageScreenLayout } from '@/components/LanguageSwitch';
import { t } from '@/lib/i18n';
import { useLanguage } from '@/lib/language';

type IconName = ComponentProps<typeof FontAwesome>['name'];

const TABS: { name: string; titleKey: string; icon: IconName }[] = [
  { name: 'index', titleKey: 'tabs.home', icon: 'home' },
  { name: 'book', titleKey: 'tabs.book', icon: 'calendar' },
  { name: 'loyalty', titleKey: 'tabs.loyalty', icon: 'trophy' },
  { name: 'training', titleKey: 'tabs.training', icon: 'bullseye' },
  { name: 'account', titleKey: 'tabs.account', icon: 'user' },
];

export default function TabLayout() {
  useLanguage(); // tab titles
  return (
    <Tabs
      screenLayout={languageScreenLayout}
      screenOptions={{
        tabBarActiveTintColor: colors.gold,
        tabBarInactiveTintColor: colors.cream,
        tabBarStyle: { backgroundColor: colors.black },
        headerStyle: { backgroundColor: colors.bottleGreen },
        headerTintColor: colors.cream,
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: t(tab.titleKey),
            tabBarIcon: ({ color }) => (
              <FontAwesome size={24} name={tab.icon} color={String(color)} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
