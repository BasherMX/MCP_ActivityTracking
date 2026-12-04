/**
 * Plantilla institucional homologada para Procesos de Productos (processFlowMarkdown),
 * guía paso a paso para construcción desde cero y validador/extractor de pasos y entregables.
 */

export const PRODUCT_PROCESS_TEMPLATE_MD = `# Proceso: [Nombre del Producto / Proceso]

---

## Metadatos

| Campo | Valor |
|-------|-------|
| **ID** | PROC-[PREFIJO]-[001] |
| **Versión** | 1.0 |
| **Estado** | Borrador |
| **Servicio** | [Nombre del Servicio padre] |
| **Producto** | [Nombre del Producto] |
| **Práctica ITIL 4 principal** | [Ej. S10 – Gestión de cambios] |
| **Práctica ITIL 4 secundaria** | [Ej. S16 – Gestión de solicitudes de servicio] |
| **Criticidad** | [Alta / Media / Baja] |
| **Dueño del proceso** | [Área o rol responsable] |
| **Fecha de creación** | YYYY-MM-DD |
| **Última revisión** | YYYY-MM-DD |
| **Revisado por** | [Rol / herramienta] |

---

## Objetivo

> ⚠️ *Borrador pendiente de validación.*
>
> [Describir el propósito operativo del proceso, qué garantiza y qué valor entrega al servicio.]

---

## Alcance

**Incluye:**
- [Actividad o componente incluido 1]
- [Actividad o componente incluido 2]

**Excluye:**
- [Actividad o escenario excluido 1]
- [Actividad o escenario excluido 2]

---

## Disparador

| Campo | Detalle |
|-------|---------|
| **Evento / Condición** | [Qué evento inicia el proceso] |
| **Origen A** | [Área solicitante / requerimiento interno] |
| **Origen B** | [Requerimiento externo / ticket / oficio] |
| **Receptor inicial** | [Rol o área receptora] |
| **Frecuencia esperada** | [Por demanda / Mensual / Semanal] |
| **Canal de entrada** | [Correo institucional / oficio / sistema de tickets] |

---

## Flujo del proceso

### Diagrama

\`\`\`mermaid
flowchart TD
    START([Trigger: Inicio del proceso])
    START --> P1[Paso 1: Recepción y análisis\nRol Responsable]
    P1 --> P2[Paso 2: Ejecución\nRol Técnico]
    P2 --> GW1{¿Validación exitosa?}
    GW1 -- No --> P2
    GW1 -- Sí --> P3[Paso 3: Cierre y publicación\nRol Responsable]
    P3 --> END([Fin: Entregable publicado])
\`\`\`

---

### Pasos detallados

#### Paso 1: [Nombre de la Etapa 1]

| Campo | Detalle |
|-------|---------|
| **Tipo BPMN** | Task |
| **Responsable (R)** | [Rol ejecutor] |
| **Accountable (A)** | [Rol responsable final] |
| **Entradas** | [Insumo inicial] |
| **Salidas** | [Resultado del paso 1] |
| **Herramientas** | [Herramientas / sistemas utilizados] |
| **Dependencias de servicios** | 🔗 [SIN dependencias / CON dependencias — Detalle] |
| **Automatizable** | [Sí / Parcialmente / No] |
| **Notas** | [Consideraciones clave del paso] |

##### Actividades

1. [Actividad 1.1]
2. [Actividad 1.2]

##### Validaciones obligatorias

- ✅ [Criterio obligatorio 1]
- ⚠️ [Criterio de advertencia]

---

#### Paso 2: [Nombre de la Etapa 2]

| Campo | Detalle |
|-------|-------|
| **Tipo BPMN** | Task + Gateway XOR (¿Validación exitosa?) |
| **Responsable (R)** | [Rol ejecutor] |
| **Accountable (A)** | [Rol responsable final] |
| **Entradas** | [Salidas del Paso 1] |
| **Salidas** | [Resultado del paso 2] |
| **Herramientas** | [Herramientas utilizadas] |
| **Dependencias de servicios** | 🔗 [Detalle de dependencias] |
| **Automatizable** | [Sí / Parcialmente / No] |
| **Notas** | [Notas clave] |

##### Actividades

1. [Actividad 2.1]
2. [Actividad 2.2]

---

#### Paso 3: [Nombre de la Etapa 3 - Cierre]

| Campo | Detalle |
|-------|-------|
| **Tipo BPMN** | Task |
| **Responsable (R)** | [Rol ejecutor] |
| **Accountable (A)** | [Rol responsable final] |
| **Entradas** | [Salidas del Paso 2] |
| **Salidas** | [Entregable final en producción] |
| **Herramientas** | [Herramientas utilizadas] |
| **Dependencias de servicios** | 🔗 [Detalle de dependencias] |
| **Automatizable** | [Sí / Parcialmente / No] |
| **Notas** | [Requiere evidencia documental de validación y pruebas] |

##### Actividades

1. [Actividad 3.1]
2. [Actividad 3.2]

---

## Matriz RACI

| Actividad | [Rol 1] | [Rol 2] | [Rol 3] |
|-----------|---------|---------|---------|
| Paso 1: [Nombre de la Etapa 1] | **A** | **R** | I |
| Paso 2: [Nombre de la Etapa 2] | I | **R/A** | C |
| Paso 3: [Nombre de la Etapa 3 - Cierre] | C | **R/A** | I |
| **Proceso completo** | **A** | **R** | I |

**Leyenda:** \`R\` Responsible · \`A\` Accountable · \`C\` Consulted · \`I\` Informed · \`R/A\` Mismo rol ejecuta y responde (documentar como riesgo)

---

## Entradas y salidas del proceso

### Entradas globales

| Entrada | Tipo | Proveedor | Formato | Obligatoria |
|---------|------|-----------|---------|-------------|
| [Solicitud inicial] | Solicitud | [Área] | [Oficio / correo / ticket] | Sí |

### Salidas globales

| Salida | Tipo | Consumidor | Formato | Evidencia generada |
|--------|------|------------|---------|-------------------|
| [Producto terminado] | Entregable | [Usuarios] | [Documento / Sistema] | [Registro / Acta] |

---

## Condiciones de fin

### Fin exitoso

- [Condición de éxito 1]
- [Evidencia documental almacenada en bitácora]

### Fin por excepción / fallo

- [Condición de excepción / cancelación]

### Flujos alternativos

| ID | Condición | Paso donde ocurre | Resultado |
|----|-----------|-------------------|-----------|
| ALT-01 | [Validación técnica falla] | Paso 2 | [Regresa al paso previo para corrección] |

---

## Riesgos del proceso

| ID | Descripción | Categoría | Probabilidad | Impacto | Control | Tipo |
|----|-------------|-----------|-------------|---------|---------|------|
| R01 | [Descripción del riesgo] | [Operativo / Técnico / Calidad] | [Baja / Media / Alta] | [Bajo / Medio / Alto] | [Control preventivo o correctivo] | [Preventivo / Detectivo] |

---

## KPIs e indicadores

| ID | Indicador | Fórmula / Métrica | Frecuencia | Meta |
|----|-----------|-------------------|------------|------|
| KPI-01 | [Tiempo de atención] | [Desde solicitud hasta cierre] | [Por ejecución] | [< N días hábiles] |

---

## SLA del proceso

| Nivel | Tiempo máximo | Condición |
|-------|--------------|-----------|
| [Acuse de recepción] | [1 día hábil] | [Desde la recepción de la solicitud] |

---

## Integración con el catálogo de productos

| Campo | Valor |
|-------|-------|
| **Producto** | [Nombre del Producto] |
| **Servicio padre** | [Nombre del Servicio padre] |
| **Tipo de proceso** | [Entrega / Actualización / Soporte] |
| **Posición en cadena de valor** | [Inicio → Ejecución → Publicación] |
| **Consume productos del catálogo** | [Listar dependencias] |
| **Produce para productos del catálogo** | [Listar salidas] |
| **Procesos relacionados** | [IDs de procesos relacionados o N/A] |

---

## Entregables esperados

1. [Entregable esperado 1]
2. [Entregable esperado 2]
3. Bitácora técnica con registro de cada etapa.

---

## Bitácora técnica sugerida

| Fecha/Hora | Artefacto | Tipo de operación | Resultado | Nota técnica |
|------------|-----------|------------------|-----------|--------------|
| DD/MM/AAAA HH:MM | [Componente] | [Operación] | ✅ / ❌ | — |

---

## Historial de versiones

| Versión | Fecha | Autor (Rol) | Cambios |
|---------|-------|-------------|---------|
| 1.0 | YYYY-MM-DD | [Autor / Rol] | Versión inicial del proceso |
`;

export const GUIDED_WIZARD_STEPS = [
  {
    step: 1,
    title: 'Identidad y Metadatos',
    questions: [
      '¿A qué Servicio pertenece el producto (nombre o ID)?',
      '¿Cuál es el nombre del Producto y el ID del proceso (ej. PROC-XXX-001)?',
      '¿Cuál es la criticidad (Alta/Media/Baja), dueño del proceso y práctica ITIL 4 principal?',
    ],
  },
  {
    step: 2,
    title: 'Objetivo, Alcance y Disparador',
    questions: [
      '¿Cuál es el objetivo principal del proceso?',
      '¿Qué incluye y qué excluye explícitamente el alcance?',
      '¿Qué evento o solicitud dispara el proceso y por qué canal entra?',
    ],
  },
  {
    step: 3,
    title: 'Flujo del Proceso y Pasos Detallados',
    questions: [
      '¿Cuáles son los pasos/etapas ordenados (Paso 1..N)? Cada paso se puede registrar como ProcessStage.',
      'Para cada paso: ¿quién es Responsable (R) y Accountable (A), cuáles son sus entradas/salidas y si es repetible?',
    ],
  },
  {
    step: 4,
    title: 'RACI, Entradas/Salidas y Condiciones de Fin',
    questions: [
      '¿Qué roles participan en la Matriz RACI?',
      '¿Cuáles son las condiciones de fin exitoso, de excepción y flujos alternativos (ALT-01..)?',
    ],
  },
  {
    step: 5,
    title: 'Riesgos, KPIs, SLA, Integración y Entregables',
    questions: [
      '¿Cuáles son los riesgos principales, KPIs (metas) y SLAs?',
      '¿Cuáles son los entregables esperados numerados? Cada entregable se puede registrar en Deliverables.',
    ],
  },
];

export interface ExtractedStage {
  order: number;
  name: string;
  description: string;
  isRepeatable: boolean;
}

export interface ExtractedDeliverable {
  name: string;
  requiresReview: boolean;
}

export interface ProductMarkdownValidationResult {
  isValid: boolean;
  missingSections: string[];
  warnings: string[];
  extractedMetadata: {
    title?: string;
    processId?: string;
    serviceName?: string;
    productName?: string;
    version?: string;
    status?: string;
    objective?: string;
  };
  extractedStages: ExtractedStage[];
  extractedDeliverables: ExtractedDeliverable[];
}

const REQUIRED_SECTIONS: Array<{ label: string; regex: RegExp }> = [
  { label: 'Título (# Proceso: ...)', regex: /^#\s+Proceso:/m },
  { label: '## Metadatos', regex: /^##\s+Metadatos\b/im },
  { label: '## Objetivo', regex: /^##\s+Objetivo\b/im },
  { label: '## Alcance', regex: /^##\s+Alcance\b/im },
  { label: '## Disparador', regex: /^##\s+Disparador\b/im },
  { label: '## Flujo del proceso', regex: /^##\s+Flujo del proceso\b/im },
  { label: '### Pasos detallados (#### Paso N: ...)', regex: /^####\s+Paso\s+\d+\s*:/im },
  { label: '## Matriz RACI', regex: /^##\s+Matriz RACI\b/im },
  { label: '## Entradas y salidas del proceso', regex: /^##\s+Entradas y salidas del proceso\b/im },
  { label: '## Condiciones de fin', regex: /^##\s+Condiciones de fin\b/im },
  { label: '## Riesgos del proceso', regex: /^##\s+Riesgos del proceso\b/im },
  { label: '## KPIs e indicadores', regex: /^##\s+KPIs e indicadores\b/im },
  { label: '## SLA del proceso', regex: /^##\s+SLA del proceso\b/im },
  { label: '## Integración con el catálogo de productos', regex: /^##\s+Integración con el catálogo/im },
  { label: '## Entregables esperados', regex: /^##\s+Entregables esperados\b/im },
  { label: '## Historial de versiones', regex: /^##\s+Historial de versiones\b/im },
];

/**
 * Valida un Markdown contra la plantilla homologada y extrae metadatos, pasos (etapas) y entregables.
 */
export function parseAndValidateProductMarkdown(markdown: string): ProductMarkdownValidationResult {
  const text = (markdown || '').trim();
  const missingSections: string[] = [];
  const warnings: string[] = [];

  for (const sec of REQUIRED_SECTIONS) {
    if (!sec.regex.test(text)) {
      missingSections.push(sec.label);
    }
  }

  if (!/```mermaid/i.test(text)) {
    warnings.push('No se encontró diagrama ```mermaid``` dentro de ## Flujo del proceso.');
  }

  // Extraer título y metadatos de tabla
  const titleMatch = text.match(/^#\s+Proceso:\s*(.+)$/m);
  const metaField = (fieldName: string): string | undefined => {
    const escaped = fieldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = text.match(new RegExp(`\\|\\s*\\*\\*${escaped}\\*\\*\\s*\\|\\s*([^|\\r\\n]+)\\|`, 'i'));
    return m ? m[1].trim() : undefined;
  };

  // Extraer objetivo (primer párrafo no vacío que no sea blockquote)
  let objective: string | undefined;
  const objSectionMatch = text.match(/##\s+Objetivo\s*([\s\S]*?)(?=\n---|\n##\s|$)/i);
  if (objSectionMatch) {
    const lines = objSectionMatch[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('>'));
    if (lines.length > 0) {
      objective = lines.join(' ').replace(/^>\s*/, '').trim();
    }
  }

  // Extraer pasos: #### Paso N: Nombre
  const extractedStages: ExtractedStage[] = [];
  const stepRegex = /^####\s+Paso\s+(\d+)\s*:\s*(.+)$/gm;
  const stepMatches = [...text.matchAll(stepRegex)];
  for (let i = 0; i < stepMatches.length; i++) {
    const match = stepMatches[i];
    const order = Number(match[1]);
    const name = match[2].trim();
    const startIdx = (match.index ?? 0) + match[0].length;
    const endIdx =
      i + 1 < stepMatches.length
        ? (stepMatches[i + 1].index ?? text.length)
        : text.indexOf('\n## ', startIdx);
    const body = text.slice(startIdx, endIdx > startIdx ? endIdx : undefined);

    const notesMatch = body.match(/\|\s*\*\*Notas\*\*\s*\|\s*([^|\r\n]+)\|/i);
    const salMatch = body.match(/\|\s*\*\*Salidas\*\*\s*\|\s*([^|\r\n]+)\|/i);
    const description =
      (notesMatch ? notesMatch[1].trim() : '') ||
      (salMatch ? `Salidas: ${salMatch[1].trim()}` : `Etapa ${order}: ${name}`);

    const isRepeatable = /Gateway XOR|regresa|retorno|repetible/i.test(body);
    extractedStages.push({ order, name, description, isRepeatable });
  }

  if (extractedStages.length === 0) {
    warnings.push('No se extrajo ninguna etapa (#### Paso N: Nombre) para ProcessStages.');
  }

  // Extraer entregables esperados
  const extractedDeliverables: ExtractedDeliverable[] = [];
  const delivSection = text.match(/##\s+Entregables esperados\s*([\s\S]*?)(?=\n---|\n##\s|$)/i);
  if (delivSection) {
    const lines = delivSection[1].split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*(?:\d+\.|-|\*)\s+(.+)$/);
      if (m) {
        const cleanName = m[1].trim().replace(/\.$/, '');
        if (cleanName) {
          extractedDeliverables.push({
            name: cleanName,
            requiresReview: /validaci[oó]n|aprobaci[oó]n|revisi[oó]n|dictamen/i.test(cleanName),
          });
        }
      }
    }
  }

  if (extractedDeliverables.length === 0) {
    warnings.push('No se extrajeron entregables numerados en ## Entregables esperados.');
  }

  return {
    isValid: missingSections.length === 0,
    missingSections,
    warnings,
    extractedMetadata: {
      title: titleMatch ? titleMatch[1].trim() : undefined,
      processId: metaField('ID'),
      serviceName: metaField('Servicio'),
      productName: metaField('Producto'),
      version: metaField('Versión'),
      status: metaField('Estado'),
      objective,
    },
    extractedStages,
    extractedDeliverables,
  };
}
