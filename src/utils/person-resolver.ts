import { catalogService } from '../services/catalog-service.js';
import { authManager } from '../services/auth-manager.js';
import { ResponsibleDto } from '../types/openapi.js';

const SELF_REFERENCE_PATTERNS = new Set([
  'yo',
  'mi',
  'a mi',
  'conmigo',
  'me',
  'yo mismo',
  'yo misma',
  'mi persona',
  'usuario actual',
  'actual',
]);

/**
 * Normaliza un texto eliminando acentos/diacríticos, colapsando espacios y pasando a minúsculas.
 */
export function normalizeName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Detecta si la referencia de persona apunta al usuario autenticado en sesión ("yo", "mi", "conmigo", etc.).
 */
export function isSelfReference(text?: string | null): boolean {
  if (!text) return false;
  const norm = normalizeName(text);
  return SELF_REFERENCE_PATTERNS.has(norm);
}

/**
 * Busca un responsable por nombre/username contra el catálogo en vivo.
 * Si hay 0 o >1 coincidencias ambiguas (sin match exacto), lanza un error descriptivo con candidatos.
 */
function findResponsibleByName(
  queryName: string,
  responsibles: ResponsibleDto[],
): { id: number; fullName: string } {
  const normQuery = normalizeName(queryName);
  if (!normQuery) {
    throw new Error('El nombre del responsable no puede estar vacío.');
  }

  // 1. Coincidencia exacta por nombre completo o username
  const exactMatch = responsibles.find((r) => {
    const fn = r.fullName ? normalizeName(r.fullName) : '';
    const un = r.username ? normalizeName(r.username) : '';
    const unDots = un.replace(/\./g, ' ');
    return fn === normQuery || un === normQuery || unDots === normQuery;
  });

  if (exactMatch) {
    return {
      id: exactMatch.id,
      fullName: exactMatch.fullName || exactMatch.username || `ID ${exactMatch.id}`,
    };
  }

  // 2. Coincidencia por tokens: todos los tokens del query contenidos en fullName o username
  const queryTokens = normQuery.split(' ').filter((t) => t.length > 0);
  const tokenMatches = responsibles.filter((r) => {
    const combined = normalizeName(`${r.fullName || ''} ${r.username || ''} ${(r.username || '').replace(/\./g, ' ')}`);
    return queryTokens.every((token) => combined.includes(token));
  });

  if (tokenMatches.length === 1) {
    const match = tokenMatches[0];
    return {
      id: match.id,
      fullName: match.fullName || match.username || `ID ${match.id}`,
    };
  }

  if (tokenMatches.length > 1) {
    const candidates = tokenMatches
      .slice(0, 5)
      .map((r) => `${r.fullName || r.username} (ID ${r.id})`)
      .join(', ');
    throw new Error(
      `El nombre '${queryName}' coincide con múltiples responsables: ${candidates}. Especifica el nombre completo o ID.`,
    );
  }

  // 3. Coincidencia parcial (al menos 1 token significativo >= 3 chars) solo para sugerir candidatos
  const significantTokens = queryTokens.filter((t) => t.length >= 3);
  const partialMatches = responsibles.filter((r) => {
    const combined = normalizeName(`${r.fullName || ''} ${r.username || ''}`);
    return significantTokens.some((token) => combined.includes(token));
  });

  if (partialMatches.length === 1 && significantTokens.length > 0) {
    const match = partialMatches[0];
    return {
      id: match.id,
      fullName: match.fullName || match.username || `ID ${match.id}`,
    };
  }

  const candidateList = partialMatches
    .slice(0, 5)
    .map((r) => `${r.fullName || r.username} (ID ${r.id})`)
    .join(', ');

  throw new Error(
    candidateList
      ? `No se encontró una coincidencia exacta para '${queryName}'. Posibles candidatos: ${candidateList}.`
      : `No se encontró ningún responsable que coincida con '${queryName}'.`,
  );
}

/**
 * Resuelve dinámicamente el ID del responsable a partir de id numérico, nombre o referencia a sí mismo ("yo").
 * Nunca usa un nombre o persona fija como fallback; siempre toma al usuario autenticado en la sesión activa.
 */
export async function resolveResponsibleId(options: {
  id?: number;
  name?: string;
  allowDefaultToSession?: boolean;
}): Promise<{ id: number; name: string; resolvedFrom: 'id' | 'session' | 'name' }> {
  const { id, name, allowDefaultToSession = true } = options;

  if (typeof id === 'number' && id > 0) {
    return { id, name: name || `ID ${id}`, resolvedFrom: 'id' };
  }

  if (isSelfReference(name)) {
    await authManager.getValidToken();
    const sessionId = authManager.getResponsibleId();
    const sessionName = authManager.getResponsibleName();
    if (!sessionId) {
      throw new Error('No se pudo determinar el ID del usuario autenticado en la sesión actual.');
    }
    return { id: sessionId, name: sessionName, resolvedFrom: 'session' };
  }

  if (name && name.trim()) {
    const responsibles = await catalogService.getResponsibles();
    const found = findResponsibleByName(name, responsibles);
    return { id: found.id, name: found.fullName, resolvedFrom: 'name' };
  }

  if (allowDefaultToSession) {
    await authManager.getValidToken();
    const sessionId = authManager.getResponsibleId();
    const sessionName = authManager.getResponsibleName();
    if (!sessionId) {
      throw new Error('No se pudo determinar el ID del usuario autenticado en la sesión actual.');
    }
    return { id: sessionId, name: sessionName, resolvedFrom: 'session' };
  }

  throw new Error('Debe especificar un ID o nombre de responsable válido.');
}

/**
 * Resuelve y combina IDs y nombres de asistentes (soportando "yo" y nombres completos o parciales).
 * Si no se especifica ninguno e includeCurrentUserIfEmpty es true, incluye automáticamente al usuario logueado.
 */
export async function resolveAttendeeIds(options: {
  ids?: number[];
  names?: string[];
  includeCurrentUserIfEmpty?: boolean;
}): Promise<{ attendeeIds: number[]; resolvedAttendees: Array<{ id: number; name: string }> }> {
  const { ids = [], names = [], includeCurrentUserIfEmpty = true } = options;

  const uniqueMap = new Map<number, string>();
  const needsCatalog = names.some((n) => n && n.trim() && !isSelfReference(n));
  const responsibles = needsCatalog ? await catalogService.getResponsibles() : [];

  for (const id of ids) {
    if (typeof id === 'number' && id > 0) {
      uniqueMap.set(id, `ID ${id}`);
    }
  }

  for (const rawName of names) {
    if (!rawName || !rawName.trim()) continue;
    if (isSelfReference(rawName)) {
      await authManager.getValidToken();
      const sessionId = authManager.getResponsibleId();
      const sessionName = authManager.getResponsibleName();
      if (sessionId > 0) {
        uniqueMap.set(sessionId, sessionName);
      }
      continue;
    }

    const found = findResponsibleByName(rawName, responsibles);
    uniqueMap.set(found.id, found.fullName);
  }

  if (uniqueMap.size === 0 && includeCurrentUserIfEmpty) {
    await authManager.getValidToken();
    const sessionId = authManager.getResponsibleId();
    const sessionName = authManager.getResponsibleName();
    if (sessionId > 0) {
      uniqueMap.set(sessionId, sessionName);
    }
  }

  const attendeeIds = Array.from(uniqueMap.keys());
  const resolvedAttendees = Array.from(uniqueMap.entries()).map(([id, name]) => ({ id, name }));

  return { attendeeIds, resolvedAttendees };
}
