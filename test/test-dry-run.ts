import assert from 'node:assert/strict';
import { handleToolCall, getToolDefinitions } from '../src/tools/index.js';
import { formatStandardizedTitle } from '../src/utils/nlp-resolver.js';
import { getCurrentMexicoDate, resolveEffectiveWorkDate } from '../src/utils/date-utils.js';
import { resolveResponsibleId, resolveAttendeeIds } from '../src/utils/person-resolver.js';
import { parseAndValidateProductMarkdown, PRODUCT_PROCESS_TEMPLATE_MD } from '../src/utils/product-template.js';
import { authManager } from '../src/services/auth-manager.js';

async function runDryRunTests() {
  console.log('=== TEST 1: Verificar Definición de Herramientas ===');
  const tools = getToolDefinitions();
  console.log(`Total de herramientas registradas: ${tools.length}`);
  assert.ok(tools.length >= 50, `Se esperaban >= 50 tools, se encontraron ${tools.length}`);

  const expectedNewTools = [
    'track_get_weekly_report',
    'track_get_executive_summary',
    'track_get_work_item_observations',
    'track_add_work_item_observation',
    'track_list_activity_evidence',
    'track_delete_activity_evidence',
    'track_gitlab_create_issue',
    'track_get_deliverables',
    'track_create_deliverable',
    'track_get_performance_suggestions',
    'track_compare_cicd_jobs',
    'track_audit_activity_descriptions',
  ];
  for (const name of expectedNewTools) {
    assert.ok(tools.some((t) => t.name === name), `Falta registrar tool ${name}`);
  }

  console.log('\n=== TEST 1.1: Verificar fix #1 formatStandardizedTitle ===');
  const preservedTitle = formatStandardizedTitle(
    'Actualizar módulo de Comunidad Informática para corregir permisos',
    'Comunidad Informática',
  );
  assert.ok(
    preservedTitle.includes('Comunidad Informática'),
    `formatStandardizedTitle borró texto intermedio: ${preservedTitle}`,
  );
  const strippedPrefix = formatStandardizedTitle(
    'Comunidad Informática: Actualizar módulo de reportes para exportar PDF',
    'Comunidad Informática',
  );
  assert.equal(strippedPrefix, 'Actualizar módulo de reportes para exportar PDF');

  console.log('\n=== TEST 1.2: Verificar date-utils (America/Mexico_City y retroactivo) ===');
  const todayMx = getCurrentMexicoDate();
  assert.match(todayMx, /^\d{4}-\d{2}-\d{2}$/);
  const todayEffective = resolveEffectiveWorkDate();
  assert.equal(todayEffective.retroactiveDays, 0);
  assert.equal(todayEffective.retroactiveWarning, undefined);
  const pastEffective = resolveEffectiveWorkDate('2026-01-10');
  assert.ok(pastEffective.retroactiveDays > 0);
  assert.ok(pastEffective.retroactiveWarning?.includes('Registro retroactivo'));

  console.log('\n=== TEST 2: track_create_activity (Inferencia Natural + Dry-Run) ===');
  const catProducts = await handleToolCall('track_get_catalogs', { catalog: 'products' });
  const firstProduct = (catProducts.products || []).find((p: any) => p.serviceId) || (catProducts.products || [])[0];
  const resCreate = await handleToolCall('track_create_activity', {
    description: 'Implementación de vista de autenticación y corrección de bug en Comunidad Informática',
    estimatedHours: 3.5,
    productId: firstProduct?.id || 1,
    serviceId: firstProduct?.serviceId ?? undefined,
    dryRun: true,
  });
  assert.equal(resCreate.dryRun, true);
  assert.ok(
    resCreate.payloadPrepared.description.includes('Comunidad Informática'),
    'La descripción de creación no debe perder Comunidad Informática',
  );

  console.log('\n=== TEST 2.1: Verificar person-resolver ("yo" y nombres) ===');
  await authManager.getValidToken();
  const sessionRespId = authManager.getResponsibleId();
  const selfResolved = await resolveResponsibleId({ name: 'yo' });
  assert.equal(selfResolved.id, sessionRespId);
  assert.equal(selfResolved.resolvedFrom, 'session');

  const emptyAttendees = await resolveAttendeeIds({ includeCurrentUserIfEmpty: true });
  assert.deepEqual(emptyAttendees.attendeeIds, [sessionRespId]);

  const catResponsibles = await handleToolCall('track_get_catalogs', { catalog: 'responsibles' });
  assert.ok(catResponsibles.serverCurrentDate === todayMx);
  const samplePersons = (catResponsibles.responsibles || []).slice(0, 2);
  if (samplePersons.length > 0 && samplePersons[0].fullName) {
    const firstTokens = samplePersons[0].fullName.split(/\s+/).slice(0, 2).join(' ');
    const resolvedByName = await resolveResponsibleId({ name: firstTokens });
    assert.equal(resolvedByName.id, samplePersons[0].id);

    const meetingDry = await handleToolCall('track_create_meeting', {
      title: 'Revisión técnica de DTOs',
      scheduledDate: `${todayMx}T10:30:00-06:00`,
      attendeeNames: ['yo', firstTokens],
      dryRun: true,
    });
    assert.equal(meetingDry.dryRun, true);
    assert.ok(meetingDry.payloadPrepared.attendeeIds.includes(sessionRespId));
    assert.ok(meetingDry.payloadPrepared.attendeeIds.includes(samplePersons[0].id));
    assert.equal(meetingDry.payloadPrepared.location, undefined);
  }

  console.log('\n=== TEST 3: track_update_activity (Dry-Run) ===');
  const resUpdate = await handleToolCall('track_update_activity', {
    id: 105,
    notes: 'Avance tras pruebas unitarias y actualización de notas',
    dryRun: true,
  });
  assert.equal(resUpdate.dryRun, true);

  console.log('\n=== TEST 4: track_close_activity (Dry-Run) ===');
  const resClose = await handleToolCall('track_close_activity', {
    id: 105,
    notes: 'Tarea completada satisfactoriamente y testeada.',
    dryRun: true,
  });
  assert.equal(resClose.dryRun, true);

  console.log('\n=== TEST 4.1: track_advance_process_stage + múltiples workEntries (Dry-Run + Prevalidación 100%) ===');
  await assert.rejects(
    () =>
      handleToolCall('track_log_work_hours', {
        activityId: 105,
        workEntries: [
          { notes: 'Mini-actividad excedente', hoursWorked: 0.5, progressDelta: 20, responsibleName: 'yo' },
        ],
        dryRun: true,
      }),
    /superaría el 100%/,
  );

  const resMultiEntries = await handleToolCall('track_log_work_hours', {
    activityId: 105,
    workEntries: [
      { notes: 'Mini-actividad 1', hoursWorked: 0.5, progressDelta: 0, responsibleName: 'yo' },
      { notes: 'Mini-actividad 2', hoursWorked: 1.0, progressDelta: 0, responsibleId: 31 },
    ],
    dryRun: true,
  });
  assert.equal(resMultiEntries.dryRun, true);
  assert.equal(resMultiEntries.entriesCount, 2);
  assert.equal(resMultiEntries.totalHoursLogged, 1.5);
  assert.equal(resMultiEntries.totalProgressDelta, 0);

  console.log('\n=== TEST 5: track_log_work_hours con fecha pasada (retroactivo) ===');
  const resLog = await handleToolCall('track_log_work_hours', {
    activityId: 105,
    hoursWorked: 2.5,
    workDate: '2026-01-10',
    notes: 'Commits de desarrollo',
    dryRun: true,
  });
  assert.equal(resLog.dryRun, true);
  assert.equal(resLog.simulatedEntry.progressDelta, 0);
  assert.match(resLog.simulatedEntry.workDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.doesNotMatch(resLog.simulatedEntry.workDate, /T/);
  assert.ok(resLog.retroactiveWarning);

  console.log('\n=== TEST 5.1: workDate ISO se serializa como DateOnly en el payload ===');
  const resIsoLog = await handleToolCall('track_log_work_hours', {
    activityId: 105,
    hoursWorked: 1,
    workDate: '2026-01-10T18:30:00-06:00',
    notes: 'Validación de contrato DateOnly',
    dryRun: true,
  });
  assert.equal(resIsoLog.simulatedEntry.workDate, '2026-01-10');

  console.log('\n=== TEST 9: track_report_app_issue ("Bug", "Idea" y alias "Issue" -> "Bug") ===');
  const resIssueAlias = await handleToolCall('track_report_app_issue', {
    title: 'Error de visualización en panel de métricas',
    description: 'La gráfica de balance tarda más de 30 segundos en renderizar',
    severity: 'Medium',
    type: 'Issue',
    dryRun: true,
  });
  assert.equal(resIssueAlias.reportedIssue.type, 'Bug');

  const resIssueBug = await handleToolCall('track_report_app_issue', {
    title: 'Error directo tipo Bug',
    description: 'Validación directa con Bug',
    type: 'Bug',
    dryRun: true,
  });
  assert.equal(resIssueBug.reportedIssue.type, 'Bug');

  const resIdea = await handleToolCall('track_submit_idea', {
    title: 'Exportación masiva de reportes a formato XLSX y PDF',
    description: 'Agregar botón para descargar reporte mensual.',
    screenshotBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    fileName: 'mockup_exportacion.png',
    dryRun: true,
  });
  assert.equal(resIdea.reportedIssue.type, 'Idea');

  console.log('\n=== TEST 12: Nuevas tools en Dry-Run ===');
  const resObsAdd = await handleToolCall('track_add_work_item_observation', {
    workItemId: 1,
    content: 'Observación de prueba en dry-run',
    collaboratorName: 'yo',
    dryRun: true,
  });
  assert.equal(resObsAdd.dryRun, true);

  const resDelEv = await handleToolCall('track_delete_activity_evidence', {
    activityId: 105,
    evidenceId: 1,
    dryRun: true,
  });
  assert.equal(resDelEv.dryRun, true);

  const resGitLab = await handleToolCall('track_gitlab_create_issue', {
    projectId: 11,
    workItemId: 1,
    repositoryId: 1,
    dryRun: true,
  });
  assert.equal(resGitLab.dryRun, true);

  const resDeliv = await handleToolCall('track_create_deliverable', {
    name: 'Documento de arquitectura',
    productId: 1,
    requiresReview: true,
    dryRun: true,
  });
  assert.equal(resDeliv.dryRun, true);

  console.log('\n=== TEST 13: Plantilla de Producto, Servicios, SSPTIC, Etapas y ProjectProcess ===');
  const tplRes = await handleToolCall('track_get_product_process_template', {});
  assert.ok(tplRes.templateMarkdown.includes('# Proceso:'));
  assert.equal(tplRes.guidedWizardSteps.length, 5);

  const tplParsed = parseAndValidateProductMarkdown(PRODUCT_PROCESS_TEMPLATE_MD);
  assert.equal(tplParsed.isValid, true);
  assert.equal(tplParsed.extractedStages.length, 3);
  assert.equal(tplParsed.extractedDeliverables.length, 3);

  const incompleteRes = await handleToolCall('track_create_product', {
    name: 'Producto incompleto',
    serviceId: 4,
    processFlowMarkdown: '# Proceso: Borrador mínimo',
    confirmIncompleteMarkdown: false,
    dryRun: false,
  });
  assert.equal(incompleteRes.status, 'REQUIRES_CONFIRMATION');
  assert.equal(incompleteRes.requiresConfirmation, true);
  assert.ok(incompleteRes.missingSections.length > 0);

  const cascadeProd = await handleToolCall('track_create_product', {
    name: 'Flujos SDMX',
    serviceId: 4,
    processFlowMarkdown: PRODUCT_PROCESS_TEMPLATE_MD,
    autoCreateStagesAndDeliverables: true,
    dryRun: true,
  });
  assert.equal(cascadeProd.product.dryRun, true);
  assert.equal(cascadeProd.createdStages.length, 3);
  assert.equal(cascadeProd.createdDeliverables.length, 3);

  const srvDry = await handleToolCall('track_create_service', { name: 'Servicio Demo', dryRun: true });
  assert.equal(srvDry.dryRun, true);
  const sspticLinkDry = await handleToolCall('track_ssptic_link', {
    idServicio: 1,
    mode: 'service',
    localServiceId: 4,
    dryRun: true,
  });
  assert.equal(sspticLinkDry.dryRun, true);
  const stageDry = await handleToolCall('track_create_process_stage', {
    productId: 1,
    name: 'Análisis',
    order: 1,
    dryRun: true,
  });
  assert.equal(stageDry.dryRun, true);
  const ppDry = await handleToolCall('track_manage_project_process', {
    action: 'create',
    projectId: 11,
    productId: 1,
    name: 'Proceso CI',
    dryRun: true,
  });
  assert.equal(ppDry.dryRun, true);
  const delivUpdDry = await handleToolCall('track_update_deliverable', { id: 1, name: 'Act', dryRun: true });
  assert.equal(delivUpdDry.dryRun, true);

  console.log('\n>>> TODOS LOS TESTS DE DRY-RUN Y ESQUEMAS COMPLETADOS CON ÉXITO <<<');
}

runDryRunTests().catch((err) => {
  console.error('Fallo en test de dry-run:', err);
  process.exit(1);
});
