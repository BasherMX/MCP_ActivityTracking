import { getISOWeek, getISOWeekYear } from 'date-fns';

/**
 * Retorna el año ISO y semana ISO (1-53) actuales reales en America/Mexico_City.
 */
export function getCurrentMexicoIsoWeek(): { year: number; week: number } {
  const today = getCurrentMexicoDate();
  const [y, m, d] = today.split('-').map(Number);
  const localDate = new Date(y, m - 1, d);
  return {
    year: getISOWeekYear(localDate),
    week: getISOWeek(localDate),
  };
}
/**
 * Utilidades de fecha y hora en tiempo real para la zona horaria America/Mexico_City.
 * Todas las funciones calculan la fecha/hora al momento de ser invocadas (nunca cacheadas al arranque).
 */

export const MEXICO_TIME_ZONE = 'America/Mexico_City';

function getMexicoParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  offset: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'shortOffset',
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = p.value;
    }
  }

  // timeZoneName ejemplo: "GMT-6" o "GMT-06:00"
  let offset = '-06:00';
  const tzName = map.timeZoneName || '';
  const match = tzName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/i);
  if (match) {
    const sign = match[1];
    const hh = match[2].padStart(2, '0');
    const mm = (match[3] || '00').padStart(2, '0');
    offset = `${sign}${hh}:${mm}`;
  }

  const hourNum = Number(map.hour === '24' ? '0' : map.hour);

  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: hourNum,
    minute: Number(map.minute),
    second: Number(map.second),
    offset,
  };
}

/**
 * Retorna la fecha actual real en formato YYYY-MM-DD (America/Mexico_City).
 */
export function getCurrentMexicoDate(): string {
  const p = getMexicoParts(new Date());
  return `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

/**
 * Retorna la fecha y hora actual real en formato ISO 8601 con offset explícito de America/Mexico_City (ej. 2026-12-04T10:30:00-06:00).
 */
export function getCurrentMexicoDateTimeIso(): string {
  const p = getMexicoParts(new Date());
  const datePart = `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  const timePart = `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}:${String(p.second).padStart(2, '0')}`;
  return `${datePart}T${timePart}${p.offset}`;
}

/**
 * Retorna el año y mes actual real en America/Mexico_City.
 */
export function getCurrentMexicoYearMonth(): { year: number; month: number } {
  const p = getMexicoParts(new Date());
  return { year: p.year, month: p.month };
}

/**
 * Normaliza una fecha proporcionada (YYYY-MM-DD o ISO 8601) o usa la fecha actual de México si se omite.
 * Calcula los días retroactivos respecto a hoy en America/Mexico_City y genera advertencia si aplica.
 */
export function resolveEffectiveWorkDate(input?: string): {
  workDate: string;
  dateOnly: string;
  retroactiveDays: number;
  retroactiveWarning?: string;
} {
  const todayStr = getCurrentMexicoDate();
  const offset = getMexicoParts(new Date()).offset;

  if (!input || !input.trim()) {
    return {
      workDate: getCurrentMexicoDateTimeIso(),
      dateOnly: todayStr,
      retroactiveDays: 0,
    };
  }

  const trimmed = input.trim();
  let dateOnly: string;
  let workDate: string;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    dateOnly = trimmed;
    workDate = `${trimmed}T12:00:00${offset}`;
  } else {
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error(
        `Fecha inválida '${input}'. Use formato YYYY-MM-DD (ej. '${todayStr}') o ISO 8601 (ej. '${todayStr}T10:00:00${offset}').`,
      );
    }
    const p = getMexicoParts(parsed);
    dateOnly = `${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    // Si ya trae zona horaria explícita, preservar el string; si no, agregar el offset de México
    workDate = /(?:Z|[+-]\d{2}:\d{2})$/i.test(trimmed) ? trimmed : `${trimmed}${offset}`;
  }

  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [wy, wm, wd] = dateOnly.split('-').map(Number);
  const todayUtcMs = Date.UTC(ty, tm - 1, td);
  const workUtcMs = Date.UTC(wy, wm - 1, wd);
  const diffDays = Math.round((todayUtcMs - workUtcMs) / (1000 * 60 * 60 * 24));
  const retroactiveDays = Math.max(0, diffDays);

  let retroactiveWarning: string | undefined;
  if (retroactiveDays > 0) {
    retroactiveWarning = `Registro retroactivo: la fecha '${dateOnly}' es ${retroactiveDays} día(s) anterior a hoy (${todayStr}, America/Mexico_City).`;
  }

  return {
    workDate,
    dateOnly,
    retroactiveDays,
    retroactiveWarning,
  };
}
