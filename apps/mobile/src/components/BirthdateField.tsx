import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker, {
  DateTimePickerAndroid,
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { colors, radii, spacing, typography } from '@dartclub/shared/theme';
import { t } from '@/lib/i18n';
import { formatBirthdateInput, formatDate, pickerStartDate } from '@/lib/validation';
import { TextField } from './form';

/** Date of birth: typed digits are formatted as DD.MM.YYYY, or picked from a calendar. */
export function BirthdateField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const [iosPickerOpen, setIosPickerOpen] = useState(false);
  const today = new Date();
  const start = pickerStartDate(value, today);

  const picked = (event: DateTimePickerEvent, date?: Date) => {
    if (event.type === 'set' && date) onChange(formatDate(date));
  };

  const openCalendar = () => {
    if (Platform.OS === 'android') {
      DateTimePickerAndroid.open({
        value: start,
        mode: 'date',
        maximumDate: today,
        onChange: picked,
      });
    } else {
      setIosPickerOpen((open) => !open);
    }
  };

  return (
    <View style={styles.container}>
      <TextField
        label={t('auth.fields.birthdate')}
        value={value}
        onChangeText={(text) => onChange(formatBirthdateInput(text))}
        error={error}
        keyboardType="number-pad"
        placeholder="31.12.2000"
        maxLength={10}
        autoComplete="birthdate-full"
      />
      <Pressable accessibilityRole="button" onPress={openCalendar} style={styles.calendarButton}>
        <Text style={styles.calendarText}>{t('auth.actions.pickDate')}</Text>
      </Pressable>
      {iosPickerOpen && (
        <View style={styles.iosPicker}>
          <DateTimePicker
            testID="birthdate-picker"
            value={start}
            mode="date"
            display="spinner"
            maximumDate={today}
            onChange={picked}
            themeVariant="dark"
          />
          <Pressable
            accessibilityRole="button"
            onPress={() => setIosPickerOpen(false)}
            style={styles.calendarButton}
          >
            <Text style={styles.calendarText}>{t('auth.actions.done')}</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: spacing.xs },
  calendarButton: { alignSelf: 'flex-start', paddingVertical: spacing.xs },
  calendarText: {
    color: colors.goldLight,
    fontSize: typography.size.sm,
    textDecorationLine: 'underline',
  },
  iosPicker: { backgroundColor: colors.black, borderRadius: radii.md, padding: spacing.sm },
});
