import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { useState } from 'react';
import { BirthdateField } from '@/components/BirthdateField';
import { formatBirthdateInput, formatDate, pickerStartDate } from '@/lib/validation';

describe('birthdate helpers', () => {
  it.each([
    ['', ''],
    ['3', '3'],
    ['31', '31'],
    ['311', '31.1'],
    ['3112', '31.12'],
    ['31122', '31.12.2'],
    ['31122000', '31.12.2000'],
    ['31.12.20001', '31.12.2000'],
    ['31/12/2000', '31.12.2000'],
    ['31.', '31'], // backspace over a separator
  ])('formats %j as %j', (input, output) => expect(formatBirthdateInput(input)).toBe(output));

  it('formats a picked date', () => expect(formatDate(new Date(2000, 11, 31))).toBe('31.12.2000'));

  it('opens the calendar on the typed date, or 25 years ago', () => {
    const today = new Date(2026, 11, 5);
    expect(pickerStartDate('31.12.2000', today)).toEqual(new Date(2000, 11, 31));
    expect(pickerStartDate('31.12', today)).toEqual(new Date(2001, 0, 1));
    expect(pickerStartDate('31.12.2000').getFullYear()).toBe(2000);
  });
});

function Harness({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <BirthdateField value={value} onChange={setValue} />;
}

const field = () => screen.getByLabelText('Date de naissance (JJ.MM.AAAA)');

describe('BirthdateField', () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
    jest.clearAllMocks();
  });

  it('formats digits as they are typed', async () => {
    await render(<Harness />);
    await fireEvent.changeText(field(), '31122000');
    expect(field().props.value).toBe('31.12.2000');
  });

  it('shows a field error', async () => {
    await render(
      <BirthdateField value="" onChange={jest.fn()} error="auth.errors.invalidBirthdate" />,
    );
    expect(screen.getByText('Date invalide (JJ.MM.AAAA).')).toBeTruthy();
  });

  it('opens the Android calendar dialog and keeps a picked date', async () => {
    Platform.OS = 'android';
    await render(<Harness initial="15.06.1995" />);
    await fireEvent.press(screen.getByText('Choisir dans le calendrier'));
    const options = (DateTimePickerAndroid.open as jest.Mock).mock.calls[0][0];
    expect(options.value).toEqual(new Date(1995, 5, 15));
    expect(options.mode).toBe('date');
    await act(async () => options.onChange({ type: 'dismissed' }, undefined));
    expect(field().props.value).toBe('15.06.1995');
    await act(async () => options.onChange({ type: 'set' }, new Date(1990, 0, 2)));
    expect(field().props.value).toBe('02.01.1990');
  });

  it('shows an inline calendar on iOS until Done', async () => {
    Platform.OS = 'ios';
    await render(<Harness />);
    await fireEvent.press(screen.getByText('Choisir dans le calendrier'));
    const picker = screen.getByTestId('birthdate-picker');
    expect(picker.props.maximumDate).toBeInstanceOf(Date);
    await act(async () => picker.props.onChange({ type: 'set' }, new Date(1988, 2, 4)));
    expect(field().props.value).toBe('04.03.1988');
    await fireEvent.press(screen.getByText('Valider'));
    expect(screen.queryByTestId('birthdate-picker')).toBeNull();
    expect(DateTimePickerAndroid.open).not.toHaveBeenCalled();
  });
});
