import { addCalendarDays } from './calendar';
import { dayNames, shortDays, type Settings } from './types';

const weekdayNames = [...dayNames, 'Суббота', 'Воскресенье'];
const weekdayAbbreviations = [...shortDays, 'Сб', 'Вс'];

export function rationWeekdays({ shortOrder }: Pick<Settings, 'shortOrder'>) {
  if (!shortOrder) return dayNames.map((_, index) => index);
  const day = new Date(shortOrder.startDate + 'T12:00:00Z').getUTCDay();
  return Array.from({ length: shortOrder.days }, (_, index) => (day + index + 6) % 7);
}

export function rationDayNames(settings: Pick<Settings, 'shortOrder'>, abbreviated = false) {
  const names = abbreviated ? weekdayAbbreviations : weekdayNames;
  return rationWeekdays(settings).map(index => names[index]);
}

export function rationDateLabel(start: string, days = 5) {
  const end = addCalendarDays(start, days - 1);
  const format = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });
  const first = start.slice(0, 7) === end.slice(0, 7) ? Number(start.slice(8)) : format.format(new Date(start));
  return first + '–' + format.format(new Date(end));
}
