import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { catalogService } from './catalog-service.js';
import { logger } from '../utils/logger.js';
import { getCurrentMexicoYearMonth, MEXICO_TIME_ZONE } from '../utils/date-utils.js';
import { ActivityListDto, ResponsibleDto } from '../types/openapi.js';
import { ALLOWED_INFINITIVE_VERBS } from '../utils/nlp-resolver.js';

export const DEFAULT_AUDIT_RESPONSIBLE_IDS = [1, 2, 3, 4, 5, 6, 7, 8, 31] as const;

export type AuditClassification = '✅ Cumple' | '🟡 Parcial' | '🔴 No cumple';
export type AuditMeetsFormat = 'Sí' | 'No / Parcial' | 'No';

export interface AuditActivityDescriptionsParams {
  responsibleIds?: number[];
  year?: number;
  month?: number;
}

export interface AuditedActivityItem {
  id: number;
  activityId: string;
  currentDescription: string;
  classification: AuditClassification;
  meetsFormat: AuditMeetsFormat;
  observations: string;
  proposedDescription: string;
  referenceDate: string | null;
}

export interface AuditedUserReport {
  responsibleId: number;
  responsibleName: string;
  total: number;
  cumplen: number;
  parciales: number;
  noCumplen: number;
  activities: AuditedActivityItem[];
}

export interface AuditTotals {
  totalEvaluadas: number;
  cumplen: number;
  parciales: number;
  noCumplen: number;
}

export interface AuditActivityDescriptionsResult {
  year: number;
  month: number;
  responsibleIds: number[];
  apiCalls: number;
  totals: AuditTotals;
  byUser: AuditedUserReport[];
  markdown: string;
}

const TECHNICAL_INFINITIVE_VERBS = [
  'crear',
  'configurar',
  'corregir',
  'actualizar',
  'analizar',
  'atender',
  'capacitar',
  'construir',
  'consultar',
  'depurar',
  'desarrollar',
  'diseñar',
  'documentar',
  'elaborar',
  'eliminar',
  'estructurar',
  'evaluar',
  'exportar',
  'generar',
  'gestionar',
  'habilitar',
  'implementar',
  'importar',
  'integrar',
  'investigar',
  'levantar',
  'limpiar',
  'mantener',
  'migrar',
  'modelar',
  'modificar',
  'monitorear',
  'optimizar',
  'organizar',
  'parametrizar',
  'planear',
  'preparar',
  'probar',
  'programar',
  'proponer',
  'publicar',
  'rediseñar',
  'refactorizar',
  'registrar',
  'reparar',
  'reportar',
  'resolver',
  'respaldar',
  'restaurar',
  'revisar',
  'sincronizar',
  'solicitar',
  'subir',
  'validar',
  'verificar',
  'vincular',
  'administrar',
  'apoyar',
  'asistir',
  'automatizar',
  'cargar',
  'clasificar',
  'codificar',
  'compilar',
  'completar',
  'comprobar',
  'conectar',
  'consolidar',
  'coordinar',
  'definir',
  'desplegar',
  'detectar',
  'diagnosticar',
  'ejecutar',
  'emitir',
  'enviar',
  'establecer',
  'estandarizar',
  'extraer',
  'filtrar',
  'formatear',
  'homologar',
  'identificar',
  'indexar',
  'instalar',
  'mapear',
  'medir',
  'mejorar',
  'normalizar',
  'notificar',
  'obtener',
  'operar',
  'ordenar',
  'procesar',
  'proteger',
  'recopilar',
  'recuperar',
  'reducir',
  'reemplazar',
  'reestructurar',
  'replicar',
  'restablecer',
  'resumir',
  'retomar',
  'reutilizar',
  'seleccionar',
  'solucionar',
  'supervisar',
  'sustituir',
  'transformar',
  'unificar',
  'utilizar',
  'visualizar',
] as const;

const EXCLUDED_NOUNS = new Set<string>([
  'error',
  'solicitud',
  'incidencia',
  'apoyo',
  'reporte',
  'taller',
  'curso',
  'reunion',
  'reunión',
  'actualizacion',
  'actualización',
  'revision',
  'revisión',
  'correccion',
  'corrección',
  'mantenimiento',
  'configuracion',
  'configuración',
  'desarrollo',
  'analisis',
  'análisis',
  'diseno',
  'diseño',
  'documentacion',
  'documentación',
  'implementacion',
  'implementación',
  'migracion',
  'migración',
  'validacion',
  'validación',
  'verificacion',
  'verificación',
  'prueba',
  'pruebas',
  'ajuste',
  'ajustes',
  'cambio',
  'cambios',
  'tarea',
  'actividad',
  'ticket',
  'bug',
  'fix',
  'hotfix',
  'junta',
  'sesion',
  'sesión',
  'capacitacion',
  'capacitación',
  'seguimiento',
  'monitoreo',
  'respaldo',
  'despliegue',
  'instalacion',
  'instalación',
  'servidor',
  'sistema',
  'modulo',
  'módulo',
  'catalogo',
  'catálogo',
  'base',
  'datos',
  'usuario',
  'usuarios',
  'acceso',
  'permiso',
  'permisos',
  'estatus',
  'estado',
  'problema',
  'falla',
  'incidente',
  'requerimiento',
  'proyecto',
  'servicio',
  'producto',
  'entrega',
  'entregable',
  'avance',
  'informe',
  'oficio',
  'correo',
  'valor',
  'factor',
  'motor',
  'gestor',
  'indicador',
  'contenedor',
  'estandar',
  'estándar',
  'lugar',
  'sector',
  'primer',
  'tercer',
  'soporte',
]);

const STOPWORDS = new Set<string>([
  'el',
  'la',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'de',
  'del',
  'al',
  'a',
  'en',
  'con',
  'por',
  'para',
  'y',
  'o',
  'u',
  'e',
  'que',
  'su',
  'sus',
  'se',
  'le',
  'les',
  'lo',
  'mas',
  'más',
  'muy',
  'ya',
  'sin',
  'sobre',
  'entre',
  'hacia',
  'desde',
  'hasta',
  'como',
  'este',
  'esta',
  'estos',
  'estas',
  'esto',
  'ese',
  'esa',
  'esos',
  'esas',
  'eso',
  'aquel',
  'aquella',
  'aquello',
  'todo',
  'toda',
  'todos',
  'todas',
  'mismo',
  'misma',
  'etc',
]);

const WEAK_SINGLE_PURPOSE_WORDS = new Set<string>([
  'sistema',
  'modulo',
  'módulo',
  'aplicacion',
  'aplicación',
  'app',
  'portal',
  'plataforma',
  'sitio',
  'pagina',
  'página',
  'proyecto',
  'servicio',
  'equipo',
  'usuario',
  'usuarios',
  'area',
  'área',
  'funcionamiento',
  'uso',
  'funcione',
  'funcionar',
]);

const LEADING_FILLER_REGEX =
  /^(?:favor\s+de|por\s+favor|se\s+solicita|por\s+medio\s+de(?:\s+la\s+presente)?|me\s+permito|se\s+requiere|solicito(?:\s+su\s+apoyo\s+para)?|requiero|apoyo\s+(?:para|con|en)|buen\s+d[ií]a|saludos)\b[\s,:-]*/i;

const ANYWHERE_FILLER_REGEX =
  /\b(?:favor\s+de|se\s+solicita|por\s+medio\s+de|etc\.?)\b/i;

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeName(value: string): string {
  return stripAccents(value).toLowerCase().replace(/\s+/g, ' ').trim();
}

function normalizeDescriptionText(raw: string | null | undefined): string {
  if (!raw) return '';
  let text = raw
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Retirar comillas envolventes si cubren toda la cadena
  while (
    (text.startsWith('"') && text.endsWith('"') && text.length >= 2) ||
    (text.startsWith("'") && text.endsWith("'") && text.length >= 2)
  ) {
    text = text.slice(1, -1).trim();
  }

  return text.replace(/\s+/g, ' ').trim();
}

function buildInfinitiveWhitelist(): Map<string, string> {
  const map = new Map<string, string>();
  for (const verb of ALLOWED_INFINITIVE_VERBS) {
    const clean = verb.trim();
    if (!clean) continue;
    map.set(stripAccents(clean.toLowerCase()), clean);
  }
  for (const verb of TECHNICAL_INFINITIVE_VERBS) {
    const key = stripAccents(verb.toLowerCase());
    if (!map.has(key)) {
      map.set(key, verb.charAt(0).toUpperCase() + verb.slice(1));
    }
  }
  return map;
}

const INFINITIVE_VERB_MAP = buildInfinitiveWhitelist();

function extractLeadingInfinitiveVerb(normalizedText: string): {
  matchedVerb: string | null;
  remainder: string;
} {
  if (!normalizedText) {
    return { matchedVerb: null, remainder: '' };
  }

  const lower = stripAccents(normalizedText.toLowerCase());

  // Primero verificar frases verbales de dos palabras permitidas (ej. "Dar seguimiento")
  if (lower.startsWith('dar seguimiento')) {
    const nextChar = normalizedText.charAt('dar seguimiento'.length);
    if (!nextChar || /[\s,.:;-]/.test(nextChar)) {
      return {
        matchedVerb: 'Dar seguimiento',
        remainder: normalizedText.slice('dar seguimiento'.length).replace(/^[\s,.:;-]+/, '').trim(),
      };
    }
  }

  const firstSpaceIdx = normalizedText.search(/\s/);
  const rawFirstToken = firstSpaceIdx === -1 ? normalizedText : normalizedText.slice(0, firstSpaceIdx);
  const cleanFirstToken = rawFirstToken.replace(/^[^a-záéíóúüñA-ZÁÉÍÓÚÜÑ]+|[^a-záéíóúüñA-ZÁÉÍÓÚÜÑ]+$/g, '');
  const lowerToken = cleanFirstToken.toLowerCase();
  const normalizedToken = stripAccents(lowerToken);

  if (!cleanFirstToken || EXCLUDED_NOUNS.has(lowerToken) || EXCLUDED_NOUNS.has(normalizedToken)) {
    return { matchedVerb: null, remainder: normalizedText };
  }

  // Verificar lista blanca (que siempre terminan en -ar/-er/-ir en su forma simple)
  const whitelisted = INFINITIVE_VERB_MAP.get(normalizedToken);
  if (whitelisted && /(?:ar|er|ir)$/.test(normalizedToken)) {
    const remainder = firstSpaceIdx === -1 ? '' : normalizedText.slice(firstSpaceIdx).trim();
    return { matchedVerb: whitelisted, remainder };
  }

  return { matchedVerb: null, remainder: normalizedText };
}

function getSignificantWords(fragment: string): string[] {
  const words = stripAccents(fragment.toLowerCase())
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  return words.filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

function isMeaningfulPurpose(afterPara: string): { valid: boolean; reason?: string } {
  const trimmed = afterPara.trim();
  if (!trimmed) {
    return { valid: false, reason: 'El conector "para" no incluye un propósito operativo.' };
  }

  const normalizedAfter = stripAccents(trimmed.toLowerCase()).replace(/[.!?,;:]+$/g, '').trim();
  if (/^(?:eso|esto|aquello|el\s+sistema|la\s+aplicacion|el\s+modulo|la\s+plataforma|lo\s+mismo|etc\.?)$/i.test(normalizedAfter)) {
    return { valid: false, reason: `El propósito "para ${trimmed}" es genérico o de relleno.` };
  }

  const sigWords = getSignificantWords(trimmed);
  if (sigWords.length < 2) {
    if (sigWords.length === 1 && WEAK_SINGLE_PURPOSE_WORDS.has(sigWords[0])) {
      return { valid: false, reason: `El propósito "para ${trimmed}" es demasiado general; requiere resultado operativo concreto.` };
    }
    return { valid: false, reason: 'El propósito posterior a "para" requiere al menos 2 palabras significativas.' };
  }

  return { valid: true };
}

function findBestParaSplit(remainder: string): {
  hasPara: boolean;
  objectPart: string;
  purposePart: string;
  purposeCheck: { valid: boolean; reason?: string };
} {
  const paraMatches = [...remainder.matchAll(/\s+para\s+/gi)];
  if (paraMatches.length === 0) {
    return {
      hasPara: false,
      objectPart: remainder.trim(),
      purposePart: '',
      purposeCheck: { valid: false, reason: 'Falta el conector "para" con el propósito o resultado esperado.' },
    };
  }

  // Evaluar splits (útil si el objeto incluye "para usuarios" antes del "para <propósito>")
  let fallbackResult: {
    hasPara: boolean;
    objectPart: string;
    purposePart: string;
    purposeCheck: { valid: boolean; reason?: string };
  } | null = null;

  for (let i = paraMatches.length - 1; i >= 0; i--) {
    const match = paraMatches[i];
    const idx = match.index ?? 0;
    const objectPart = remainder.slice(0, idx).trim();
    const purposePart = remainder.slice(idx + match[0].length).trim();
    const purposeCheck = isMeaningfulPurpose(purposePart);
    const objSigWords = getSignificantWords(objectPart);

    const candidate = {
      hasPara: true,
      objectPart,
      purposePart,
      purposeCheck,
    };

    if (objSigWords.length >= 1 && purposeCheck.valid) {
      return candidate;
    }

    if (!fallbackResult) {
      fallbackResult = candidate;
    }
  }

  return fallbackResult!;
}

function inferVerbFromText(text: string, activityType?: string | null): string {
  const lower = stripAccents(text.toLowerCase());

  if (/^(?:actualizaci[oó]n|actualiz)/i.test(lower)) return 'Actualizar';
  if (/^(?:correcci[oó]n|correg|error|bug|fix|hotfix|falla|incidencia)/i.test(lower)) return 'Corregir';
  if (/^(?:revisi[oó]n|revis|auditor)/i.test(lower)) return 'Revisar';
  if (/^(?:documentaci[oó]n|document|manual|guia)/i.test(lower)) return 'Documentar';
  if (/^(?:configuraci[oó]n|configur|parametriz)/i.test(lower)) return 'Configurar';
  if (/^(?:an[aá]lisis|analiz|investig|diagn[oó]st)/i.test(lower)) return 'Analizar';
  if (/^(?:validaci[oó]n|valid|verificaci[oó]n|verific|prueba|test)/i.test(lower)) return 'Validar';
  if (/^(?:implementaci[oó]n|implement|desarrollo|desarroll|creaci[oó]n|construcci[oó]n)/i.test(lower)) return 'Desarrollar';
  if (/^(?:migraci[oó]n|migr)/i.test(lower)) return 'Migrar';
  if (/^(?:optimizaci[oó]n|optimiz)/i.test(lower)) return 'Optimizar';
  if (/^(?:capacitaci[oó]n|capacit|taller|curso)/i.test(lower)) return 'Capacitar';
  if (/^(?:monitoreo|monitore)/i.test(lower)) return 'Monitorear';
  if (/^(?:respaldo|respald)/i.test(lower)) return 'Respaldar';
  if (/^(?:despliegue|despleg|publicaci[oó]n)/i.test(lower)) return 'Desplegar';
  if (/^(?:mantenimiento)/i.test(lower)) return 'Mantener';
  if (/^(?:solicitud|apoyo|atenci[oó]n|soporte|reuni[oó]n|junta|seguimiento)/i.test(lower)) return 'Atender';

  if (/(correg|error|bug|fix|hotfix|falla|repar|incidencia)/i.test(lower)) return 'Corregir';
  if (/(actualiz|renovar|cambio|ajuste)/i.test(lower)) return 'Actualizar';
  if (/(document|manual|guia|readme|markdown)/i.test(lower)) return 'Documentar';
  if (/(configur|setup|permiso|credencial|entorno|ambiente)/i.test(lower)) return 'Configurar';
  if (/(analiz|analisis|investig|evalu|levantamiento)/i.test(lower)) return 'Analizar';
  if (/(valid|verific|prueba|test|qa)/i.test(lower)) return 'Validar';
  if (/(desarroll|implement|constru|endpoint|modulo|componente|pantalla|vista|api|servicio)/i.test(lower)) return 'Desarrollar';

  const typeLower = (activityType || '').toLowerCase();
  if (typeLower.includes('bug')) return 'Corregir';
  if (typeLower.includes('doc')) return 'Documentar';
  if (typeLower.includes('analy') || typeLower.includes('research')) return 'Analizar';
  if (typeLower.includes('review')) return 'Revisar';
  if (typeLower.includes('train')) return 'Capacitar';
  if (typeLower.includes('support')) return 'Atender';

  return 'Atender';
}

function inferPurposeByVerbAndContext(verb: string, objectText: string, activityType?: string | null): string {
  const v = stripAccents(verb.toLowerCase());
  const combined = stripAccents(`${objectText} ${activityType || ''}`.toLowerCase());

  if (v === 'corregir' || v === 'reparar' || v === 'resolver' || v === 'depurar') {
    return 'para restablecer la operación correcta del servicio y evitar incidencias';
  }
  if (v === 'actualizar' || v === 'modificar' || v === 'sincronizar') {
    return 'para mantener la información y funcionalidad del sistema vigentes';
  }
  if (v === 'documentar' || v === 'redactar' || v === 'elaborar') {
    return 'para mantener actualizada la documentación técnica y facilitar su consulta';
  }
  if (v === 'configurar' || v === 'habilitar' || v === 'parametrizar' || v === 'instalar') {
    return 'para asegurar la correcta operación y disponibilidad del entorno';
  }
  if (v === 'analizar' || v === 'evaluar' || v === 'investigar' || v === 'diagnosticar') {
    return 'para determinar la viabilidad técnica y definir las acciones de atención';
  }
  if (v === 'validar' || v === 'verificar' || v === 'probar' || v === 'comprobar') {
    return 'para garantizar el cumplimiento funcional y la calidad del entregable';
  }
  if (v === 'desarrollar' || v === 'implementar' || v === 'construir' || v === 'crear' || v === 'integrar') {
    return 'para habilitar la funcionalidad requerida y optimizar el flujo operativo';
  }
  if (v === 'optimizar' || v === 'refactorizar' || v === 'mejorar') {
    return 'para incrementar el rendimiento y la mantenibilidad del componente';
  }
  if (v === 'revisar' || v === 'monitorear' || v === 'supervisar') {
    return 'para detectar oportunamente desviaciones y asegurar la continuidad operativa';
  }
  if (v === 'capacitar') {
    return 'para fortalecer las competencias técnicas y operativas del equipo';
  }
  if (v === 'respaldar' || v === 'restaurar') {
    return 'para salvaguardar la integridad y disponibilidad de la información';
  }
  if (combined.includes('reporte') || combined.includes('datos') || combined.includes('consulta')) {
    return 'para asegurar la disponibilidad y confiabilidad de la información operativa';
  }
  return 'para dar atención oportuna al requerimiento operativo del proyecto';
}

function cleanObjectPhrase(rawObject: string, inferredVerb: string): string {
  let obj = rawObject
    .replace(LEADING_FILLER_REGEX, '')
    .replace(/\b(?:etc\.?|por\s+medio\s+de|favor\s+de|se\s+solicita)\b/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
    .trim();

  // Retirar sustantivo inicial redundante cuando coincide con el verbo inferido
  const verbLower = stripAccents(inferredVerb.toLowerCase());
  const nominalPrefixes: Array<{ pattern: RegExp; allowedVerbs: string[] }> = [
    { pattern: /^(?:actualizaci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+|a\s+|en\s+)?/i, allowedVerbs: ['actualizar'] },
    { pattern: /^(?:correcci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+|a\s+|en\s+)?/i, allowedVerbs: ['corregir'] },
    { pattern: /^(?:revisi[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+|a\s+)?/i, allowedVerbs: ['revisar'] },
    { pattern: /^(?:documentaci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['documentar'] },
    { pattern: /^(?:configuraci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['configurar'] },
    { pattern: /^(?:an[aá]lisis)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['analizar'] },
    { pattern: /^(?:validaci[oó]n|verificaci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['validar', 'verificar'] },
    { pattern: /^(?:implementaci[oó]n|desarrollo|creaci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['desarrollar', 'implementar', 'crear'] },
    { pattern: /^(?:migraci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['migrar'] },
    { pattern: /^(?:optimizaci[oó]n)\s+(?:de\s+|del\s+|de\s+la\s+|de\s+los\s+|de\s+las\s+)?/i, allowedVerbs: ['optimizar'] },
    { pattern: /^(?:mantenimiento)\s+(?:a\s+|de\s+|del\s+|de\s+la\s+|en\s+)?/i, allowedVerbs: ['mantener'] },
    { pattern: /^(?:capacitaci[oó]n)\s+(?:sobre\s+|de\s+|en\s+)?/i, allowedVerbs: ['capacitar'] },
    { pattern: /^(?:taller\s+de\s+capacitaci[oó]n|taller)\s+(?:sobre\s+|de\s+|en\s+)?/i, allowedVerbs: ['capacitar'] },
  ];

  for (const entry of nominalPrefixes) {
    if (entry.allowedVerbs.includes(verbLower) && entry.pattern.test(obj)) {
      const stripped = obj.replace(entry.pattern, '').trim();
      if (stripped.length >= 3) {
        // Si empezaba con "del ...", preservar artículo "el ..."
        if (/^[a-záéíóúüñ]+\s+del\s+/i.test(obj)) {
          obj = obj.replace(/^[a-záéíóúüñ]+\s+del\s+/i, 'el ').trim();
        } else if (verbLower === 'capacitar') {
          obj = `al equipo sobre ${stripped}`;
        } else {
          obj = stripped;
        }
      }
      break;
    }
  }

  obj = obj.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '').trim();
  const firstWord = obj.split(/\s+/)[0] || '';
  if (obj && !/^[A-ZÁÉÍÓÚÜÑ0-9]{2,}$/.test(firstWord)) {
    obj = obj.charAt(0).toLowerCase() + obj.slice(1);
  }
  return obj;
}

function buildProposedDescription(
  normalizedText: string,
  matchedVerb: string | null,
  remainder: string,
  activityType?: string | null
): string {
  if (!normalizedText) {
    return 'Documentar el alcance de la actividad asignada para dar trazabilidad al entregable técnico';
  }

  let effectiveVerb = matchedVerb;
  let sourceAfterVerb = remainder;

  if (!effectiveVerb) {
    const withoutFiller = normalizedText.replace(LEADING_FILLER_REGEX, '').trim();
    const afterFillerVerb = extractLeadingInfinitiveVerb(withoutFiller);
    if (afterFillerVerb.matchedVerb) {
      effectiveVerb = afterFillerVerb.matchedVerb;
      sourceAfterVerb = afterFillerVerb.remainder;
    } else {
      effectiveVerb = inferVerbFromText(withoutFiller || normalizedText, activityType);
      sourceAfterVerb = withoutFiller || normalizedText;
    }
  }

  const verb = effectiveVerb;
  const split = findBestParaSplit(sourceAfterVerb);

  let rawObject = split.hasPara ? split.objectPart : sourceAfterVerb;
  let objectClean = cleanObjectPhrase(rawObject, verb);

  if (!objectClean || getSignificantWords(objectClean).length === 0) {
    objectClean = 'el componente técnico asignado';
  }

  let purposeClause = '';
  if (split.hasPara && split.purposeCheck.valid) {
    const cleanedPurpose = split.purposePart
      .replace(ANYWHERE_FILLER_REGEX, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, '')
      .trim();
    if (isMeaningfulPurpose(cleanedPurpose).valid) {
      purposeClause = `para ${cleanedPurpose}`;
    }
  }

  if (!purposeClause) {
    purposeClause = inferPurposeByVerbAndContext(verb, objectClean, activityType);
  }

  const capitalizedVerb = verb.charAt(0).toUpperCase() + verb.slice(1);
  return `${capitalizedVerb} ${objectClean} ${purposeClause}`.replace(/\s+/g, ' ').trim();
}

function escapeMarkdownCell(value: string): string {
  return value
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

function extractActivityReferenceDate(activity: ActivityListDto): string | null {
  return (
    activity.actualStartDate ||
    activity.estimatedStartDate ||
    activity.actualCompletionDate ||
    activity.estimatedDeliveryDate ||
    null
  );
}

function matchesYearMonth(dateStr: string | null, targetYear: number, targetMonth: number): boolean {
  if (!dateStr) return false;
  const trimmed = dateStr.trim();
  if (!trimmed) return false;

  // Fechas calendario YYYY-MM-DD o ISO sin zona horaria explícita
  const naiveMatch = trimmed.match(/^(\d{4})-(\d{2})-\d{2}(?:$|[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$)/);
  if (naiveMatch) {
    return Number(naiveMatch[1]) === targetYear && Number(naiveMatch[2]) === targetMonth;
  }

  // Fechas ISO con zona horaria explícita -> evaluar en America/Mexico_City
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    const ymMatch = trimmed.match(/^(\d{4})-(\d{2})/);
    if (ymMatch) {
      return Number(ymMatch[1]) === targetYear && Number(ymMatch[2]) === targetMonth;
    }
    return false;
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: MEXICO_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(parsed);

  let y = 0;
  let m = 0;
  for (const part of parts) {
    if (part.type === 'year') y = Number(part.value);
    if (part.type === 'month') m = Number(part.value);
  }
  return y === targetYear && m === targetMonth;
}

export class AuditService {
  /**
   * Clasifica una descripción individual contra la fórmula:
   * [Verbo en infinitivo] + [objeto específico] + para + [propósito o resultado esperado]
   */
  public classifyDescription(
    rawDescription: string | null | undefined,
    activityType?: string | null
  ): {
    normalizedDescription: string;
    classification: AuditClassification;
    meetsFormat: AuditMeetsFormat;
    observations: string;
    proposedDescription: string;
  } {
    const normalized = normalizeDescriptionText(rawDescription);

    if (!normalized) {
      return {
        normalizedDescription: '',
        classification: '🔴 No cumple',
        meetsFormat: 'No',
        observations: 'Descripción vacía o sin texto evaluable.',
        proposedDescription: buildProposedDescription('', null, '', activityType),
      };
    }

    const { matchedVerb, remainder } = extractLeadingInfinitiveVerb(normalized);
    const hasLeadingFiller = LEADING_FILLER_REGEX.test(normalized);

    if (!matchedVerb || hasLeadingFiller) {
      const firstWord = normalized.split(/\s+/)[0] || normalized;
      const obs = hasLeadingFiller
        ? 'Inicia con frase de relleno o cortesía en lugar de verbo en infinitivo.'
        : `No inicia con verbo en infinitivo válido (inicia con "${firstWord}").`;

      return {
        normalizedDescription: normalized,
        classification: '🔴 No cumple',
        meetsFormat: 'No',
        observations: obs,
        proposedDescription: buildProposedDescription(normalized, null, normalized, activityType),
      };
    }

    const split = findBestParaSplit(remainder);
    const objWords = getSignificantWords(split.objectPart);
    const hasFillerAnywhere = ANYWHERE_FILLER_REGEX.test(normalized);

    const issues: string[] = [];
    if (objWords.length === 0) {
      issues.push('Falta especificar el objeto técnico después del verbo.');
    }
    if (!split.hasPara) {
      issues.push('Falta el conector "para" seguido del propósito o resultado esperado.');
    } else if (!split.purposeCheck.valid) {
      issues.push(split.purposeCheck.reason || 'El propósito después de "para" es insuficiente.');
    }
    if (hasFillerAnywhere) {
      issues.push('Contiene frases o muletillas de relleno innecesarias (ej. "etc.", "favor de").');
    }

    if (issues.length === 0) {
      return {
        normalizedDescription: normalized,
        classification: '✅ Cumple',
        meetsFormat: 'Sí',
        observations: 'Cumple con verbo en infinitivo, objeto específico y propósito operativo.',
        proposedDescription: 'Sin cambios',
      };
    }

    return {
      normalizedDescription: normalized,
      classification: '🟡 Parcial',
      meetsFormat: 'No / Parcial',
      observations: issues.join(' '),
      proposedDescription: buildProposedDescription(normalized, matchedVerb, remainder, activityType),
    };
  }

  /**
   * Audita las descripciones de actividades del mes objetivo para los responsables solicitados
   * haciendo un máximo de 2 llamadas a la API.
   */
  public async auditActivityDescriptions(
    params?: AuditActivityDescriptionsParams
  ): Promise<AuditActivityDescriptionsResult> {
    const currentYM = getCurrentMexicoYearMonth();
    const year = params?.year ?? currentYM.year;
    const month = params?.month ?? currentYM.month;
    const requestedIds =
      params?.responsibleIds && params.responsibleIds.length > 0
        ? Array.from(new Set(params.responsibleIds))
        : [...DEFAULT_AUDIT_RESPONSIBLE_IDS];

    await authManager.getValidToken();

    let apiCalls = 0;

    logger.info(
      `Iniciando auditoría de descripciones para ${year}-${String(month).padStart(2, '0')} (IDs: ${requestedIds.join(', ')})...`
    );

    const activitiesRes = await apiClient.get<ActivityListDto[]>('/api/v1/Activities');
    apiCalls++;

    const responsibles: ResponsibleDto[] = await catalogService.getResponsibles();
    apiCalls++;

    const rawData = activitiesRes.data as unknown;
    const allActivities: ActivityListDto[] = Array.isArray(rawData)
      ? rawData
      : Array.isArray((rawData as { items?: ActivityListDto[] })?.items)
        ? (rawData as { items: ActivityListDto[] }).items
        : Array.isArray((rawData as { data?: ActivityListDto[] })?.data)
          ? (rawData as { data: ActivityListDto[] }).data
          : [];

    // Mapas id -> nombre y nombre normalizado -> id
    const responsibleMap = new Map<number, string>();
    const normalizedNameToId = new Map<string, number>();

    for (const resp of responsibles) {
      const displayName = resp.fullName?.trim() || resp.username?.trim() || `Responsable ${resp.id}`;
      responsibleMap.set(resp.id, displayName);

      if (resp.fullName?.trim()) {
        normalizedNameToId.set(normalizeName(resp.fullName), resp.id);
      }
      if (resp.username?.trim()) {
        normalizedNameToId.set(normalizeName(resp.username), resp.id);
        normalizedNameToId.set(normalizeName(resp.username.replace(/\./g, ' ')), resp.id);
      }
    }

    for (const id of requestedIds) {
      if (!responsibleMap.has(id)) {
        responsibleMap.set(id, `Responsable ${id}`);
      }
    }

    const targetIdSet = new Set<number>(requestedIds);

    const resolveActivityTargetResponsibleId = (activity: ActivityListDto): number | null => {
      const rawRespId = (activity as ActivityListDto & { responsibleId?: number | null }).responsibleId;
      if (rawRespId !== undefined && rawRespId !== null && !Number.isNaN(Number(rawRespId))) {
        const numericId = Number(rawRespId);
        if (targetIdSet.has(numericId)) {
          return numericId;
        }
      }

      if (activity.responsibleName) {
        const norm = normalizeName(activity.responsibleName);
        const mappedId = normalizedNameToId.get(norm);
        if (mappedId !== undefined && targetIdSet.has(mappedId)) {
          return mappedId;
        }
      }

      return null;
    };

    const groupedByUser = new Map<number, AuditedActivityItem[]>();
    for (const id of requestedIds) {
      groupedByUser.set(id, []);
    }

    for (const activity of allActivities) {
      const targetUserId = resolveActivityTargetResponsibleId(activity);
      if (targetUserId === null) continue;

      const refDate = extractActivityReferenceDate(activity);
      if (!matchesYearMonth(refDate, year, month)) continue;

      const evaluated = this.classifyDescription(activity.description, activity.type);
      const displayId = activity.activityId?.trim() || String(activity.id);

      groupedByUser.get(targetUserId)!.push({
        id: activity.id,
        activityId: displayId,
        currentDescription: evaluated.normalizedDescription || '(Sin descripción)',
        classification: evaluated.classification,
        meetsFormat: evaluated.meetsFormat,
        observations: evaluated.observations,
        proposedDescription: evaluated.proposedDescription,
        referenceDate: refDate,
      });
    }

    const byUser: AuditedUserReport[] = [];
    let totalEvaluadas = 0;
    let cumplen = 0;
    let parciales = 0;
    let noCumplen = 0;

    for (const id of requestedIds) {
      const items = groupedByUser.get(id) || [];
      let userCumplen = 0;
      let userParciales = 0;
      let userNoCumplen = 0;

      for (const item of items) {
        if (item.classification === '✅ Cumple') userCumplen++;
        else if (item.classification === '🟡 Parcial') userParciales++;
        else userNoCumplen++;
      }

      totalEvaluadas += items.length;
      cumplen += userCumplen;
      parciales += userParciales;
      noCumplen += userNoCumplen;

      byUser.push({
        responsibleId: id,
        responsibleName: responsibleMap.get(id) || `Responsable ${id}`,
        total: items.length,
        cumplen: userCumplen,
        parciales: userParciales,
        noCumplen: userNoCumplen,
        activities: items,
      });
    }

    if (cumplen + parciales + noCumplen !== totalEvaluadas) {
      throw new Error(
        `Inconsistencia interna en auditoría: ${cumplen} + ${parciales} + ${noCumplen} !== ${totalEvaluadas}`
      );
    }

    const totals: AuditTotals = {
      totalEvaluadas,
      cumplen,
      parciales,
      noCumplen,
    };

    const markdown = this.buildMarkdownReport({
      year,
      month,
      totals,
      byUser,
    });

    return {
      year,
      month,
      responsibleIds: requestedIds,
      apiCalls,
      totals,
      byUser,
      markdown,
    };
  }

  private buildMarkdownReport(params: {
    year: number;
    month: number;
    totals: AuditTotals;
    byUser: AuditedUserReport[];
  }): string {
    const { year, month, totals, byUser } = params;
    const periodLabel = `${year}-${String(month).padStart(2, '0')}`;
    const lines: string[] = [];

    lines.push('# Cuadro comparativo de redacción de actividades');
    lines.push('');
    lines.push(`**Periodo evaluado:** ${periodLabel}`);
    lines.push('');

    for (const user of byUser) {
      lines.push(`## ${user.responsibleName} (ID ${user.responsibleId})`);
      lines.push('');

      if (user.activities.length === 0) {
        lines.push(`_Sin actividades registradas en ${periodLabel} (0 actividades)._`);
        lines.push('');
        continue;
      }

      lines.push(
        '| ID | Descripción actual | Clasificación | Cumple Formato: [Verbo infinitivo] + [objeto específico] + para + [propósito o resultado] | Observaciones | Propuesta de redacción |'
      );
      lines.push('| --- | --- | --- | --- | --- | --- |');

      for (const act of user.activities) {
        const colId = escapeMarkdownCell(act.activityId);
        const colDesc = escapeMarkdownCell(act.currentDescription);
        const colClass = escapeMarkdownCell(act.classification);
        const colFormat = escapeMarkdownCell(act.meetsFormat);
        const colObs = escapeMarkdownCell(act.observations);
        const colProp = escapeMarkdownCell(act.proposedDescription);
        lines.push(`| ${colId} | ${colDesc} | ${colClass} | ${colFormat} | ${colObs} | ${colProp} |`);
      }

      lines.push('');
    }

    lines.push('## Resumen');
    lines.push('');
    lines.push(`- Total evaluadas: **${totals.totalEvaluadas}**`);
    lines.push(`- ✅ Cumplen completamente: **${totals.cumplen}**`);
    lines.push(`- 🟡 Cumplen parcialmente: **${totals.parciales}**`);
    lines.push(`- 🔴 No cumplen: **${totals.noCumplen}**`);
    lines.push('');
    lines.push('| Responsable | ID | Total | ✅ Cumplen | 🟡 Parciales | 🔴 No cumplen |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const user of byUser) {
      lines.push(
        `| ${escapeMarkdownCell(user.responsibleName)} | ${user.responsibleId} | ${user.total} | ${user.cumplen} | ${user.parciales} | ${user.noCumplen} |`
      );
    }

    return lines.join('\n');
  }
}

export const auditService = new AuditService();
