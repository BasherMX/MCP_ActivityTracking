import assert from 'node:assert/strict';
import { apiClient } from '../src/services/api-client.js';
import { authManager } from '../src/services/auth-manager.js';
import { env } from '../src/config/env.js';
import { runInSession, UserSession } from '../src/services/session-context.js';
import { handleToolCall, getToolDefinitions } from '../src/tools/index.js';
import { reportService } from '../src/services/report-service.js';
import { activityService } from '../src/services/activity-service.js';
import { catalogService } from '../src/services/catalog-service.js';
import { resolveProjectFromText, resolveResponsibleFromText } from '../src/utils/nlp-resolver.js';

function makeJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

async function runOfflineTests() {
  const apiCalls: Array<{ method: string; url: string }> = [];

  // Mock adapter para que ninguna prueba toque la red real
  apiClient.defaults.adapter = async (config) => {
    const method = (config.method || 'get').toUpperCase();
    const url = config.url || '';
    apiCalls.push({ method, url });

    const ok = (data: any) => ({
      data,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    });

    if (url.includes('/Responsibles/active')) {
      return ok([
        { id: 6, fullName: 'Brayan Vázquez', username: 'brayan.vazquez', active: true, services: [{ id: 4 }] },
        { id: 31, fullName: 'Adrián García', username: 'adrian.garcia', active: true, services: [{ id: 5 }] },
      ]);
    }
    if (url.includes('/Projects/active')) {
      return ok([
        { id: 11, name: 'Comunidad Informática', prefix: 'CI' },
        { id: 99, name: 'Proyecto C++ (v2)', prefix: 'C++' },
      ]);
    }
    if (url.includes('/Services')) {
      return ok([
        { id: 4, name: 'Desarrollo' },
        { id: 5, name: 'Soporte' },
      ]);
    }
    if (url.includes('/Products')) {
      return ok([
        { id: 10, name: 'Módulo Web', serviceId: 4 },
      ]);
    }
    if (url.includes('/Reports/capacity-workload')) {
      return ok({
        year: 2026,
        month: 12,
        personCapacities: [
          { responsibleId: 31, fullName: 'Adrián García', monthlyCapacity: 160, hoursExecuted: 120 },
        ],
      });
    }
    if (url === '/api/v1/Activities' && method === 'GET') {
      return ok([
        { id: 501, description: 'Act 1', responsibleName: 'Brayan Vázquez', status: 'Pending' },
      ]);
    }
    if (url.startsWith('/api/v1/Activities/') && method === 'GET') {
      return ok({ id: 501, description: 'Act 1', progressPercentage: 50, productId: 10 });
    }
    if (method === 'POST' || method === 'PUT' || method === 'DELETE') {
      throw new Error(`No debería ejecutarse mutación HTTP real en pruebas offline: ${method} ${url}`);
    }
    return ok([]);
  };

  console.log('1. Verificando registro de 69 tools...');
  const tools = getToolDefinitions();
  assert.equal(tools.length, 69, `Se esperaban 69 tools, encontradas: ${tools.length}`);

  console.log('2. Verificando DRY_RUN_MODE por defecto y respeto cuando es true...');
  assert.equal(typeof env.DRY_RUN_MODE, 'boolean');
  const prevDryRun = env.DRY_RUN_MODE;
  try {
    (env as any).DRY_RUN_MODE = true;
    const session: UserSession = {
      sessionId: 'unit-dryrun',
      username: 'brayan.vazquez',
      token: makeJwt({ nameid: 6, unique_name: 'brayan.vazquez', exp: Math.floor(Date.now() / 1000) + 86400 * 30 }),
      lastActiveAt: Date.now(),
    };
    const res = await runInSession(session, () =>
      handleToolCall('track_create_service', { name: 'Servicio Prueba' }),
    );
    assert.equal(res.dryRun, true, 'Debe respetar env.DRY_RUN_MODE=true cuando se omite dryRun');
    assert.equal(res.status, 'SIMULATION_SUCCESS');
  } finally {
    (env as any).DRY_RUN_MODE = prevDryRun;
  }

  console.log('3. Verificando cálculo de expiración de token (base64url) y throttling de avisos...');
  const fiveDaysSec = Math.floor(Date.now() / 1000) + 5 * 86400;
  const expiringSession: UserSession = {
    sessionId: 'unit-expiring',
    username: 'brayan.vazquez',
    token: makeJwt({ nameid: 6, unique_name: 'brayan.vazquez', exp: fiveDaysSec }),
    lastActiveAt: Date.now(),
  };
  await runInSession(expiringSession, async () => {
    const info = authManager.getTokenExpirationInfo();
    assert.equal(info.hasToken, true);
    assert.equal(info.isJwt, true);
    assert.equal(info.isExpiringSoon, true);
    assert.equal(info.isExpired, false);
    assert.ok(info.remainingDays !== null && info.remainingDays >= 4.9 && info.remainingDays <= 5.1);
    assert.ok(info.warningMessage?.includes('Te quedan 5 días'));

    // Primer aviso se emite
    const warn1 = authManager.shouldEmitTokenExpirationWarning();
    assert.ok(warn1 !== null, 'Debe emitir el primer aviso cuando quedan <= 7 días');
    // Segundo aviso inmediato se suprime (throttling)
    const warn2 = authManager.shouldEmitTokenExpirationWarning();
    assert.equal(warn2, null, 'No debe emitir aviso en cada respuesta consecutiva');

    // track_get_catalogs({ catalog: 'user' }) expone tokenExpiration
    const userCat = await handleToolCall('track_get_catalogs', { catalog: 'user' });
    assert.ok(userCat.tokenExpiration);
    assert.equal(userCat.tokenExpiration.isExpiringSoon, true);
  });

  // Token con > 7 días NO debe activar aviso
  const thirtyDaysSec = Math.floor(Date.now() / 1000) + 30 * 86400;
  const healthySession: UserSession = {
    sessionId: 'unit-healthy',
    username: 'brayan.vazquez',
    token: makeJwt({ nameid: 6, unique_name: 'brayan.vazquez', exp: thirtyDaysSec }),
    lastActiveAt: Date.now(),
  };
  await runInSession(healthySession, async () => {
    const info = authManager.getTokenExpirationInfo();
    assert.equal(info.isExpiringSoon, false);
    assert.equal(authManager.shouldEmitTokenExpirationWarning(), null);
  });

  // Token expirado
  const expiredSession: UserSession = {
    sessionId: 'unit-expired',
    username: 'brayan.vazquez',
    token: makeJwt({ nameid: 6, unique_name: 'brayan.vazquez', exp: Math.floor(Date.now() / 1000) - 60 }),
    lastActiveAt: Date.now(),
  };
  await runInSession(expiredSession, async () => {
    const info = authManager.getTokenExpirationInfo();
    assert.equal(info.isExpired, true);
    assert.equal(info.remainingDays, 0);
  });

  console.log('4. Verificando aislamiento de sesión HTTP/SSE (cero fuga de token .env)...');
  const anonSession: UserSession = {
    sessionId: 'unit-anon',
    username: '',
    lastActiveAt: Date.now(),
  };
  await runInSession(anonSession, async () => {
    assert.equal(authManager.getCurrentToken(), null);
    assert.equal(await authManager.getValidToken(), null);
  });

  console.log('5. Verificando bloqueo de path traversal en sesión remota...');
  await runInSession(healthySession, async () => {
    await assert.rejects(
      () => handleToolCall('track_get_product_process_template', { outputPath: '/tmp/evil.md' }),
      /deshabilitado en modo remoto/,
    );
  });

  console.log('6. Verificando nlp-resolver (regex especial + acentos)...');
  const projResolved = resolveProjectFromText('Soporte para proyecto C++', [
    { id: 99, name: 'Proyecto C++ (v2)', prefix: 'C++' } as any,
  ]);
  assert.equal(projResolved.id, 99);
  const respResolved = resolveResponsibleFromText('asignar a adrian garcia', [
    { id: 31, fullName: 'Adrián García', username: 'adrian.garcia', active: true } as any,
  ]);
  assert.equal(respResolved.id, 31);

  console.log('7. Verificando reportService sin fallback erróneo a personList[0]...');
  await runInSession(healthySession, async () => {
    const cap = await reportService.getCapacityWorkload({ responsibleId: 6 });
    assert.equal(cap.personSummary, null);
    assert.equal(cap.compliancePercentage, 0);
  });

  console.log('8. Verificando validación de productId en dryRun y getAllActivities sin N+1...');
  await runInSession(healthySession, async () => {
    await assert.rejects(
      () => activityService.createActivity({ description: 'Test sin producto', projectId: 11, serviceId: 4, type: 'Development', priority: 'Medium' }, true),
      /productId/,
    );
    apiCalls.length = 0;
    catalogService.invalidateCache();
    activityService.invalidateActivitiesCache();
    const acts = await activityService.getAllActivities(true);
    assert.equal(acts.length, 1);
    assert.equal(apiCalls.filter((c) => c.url.includes('/Activities')).length, 1, 'Debe usar GET /api/v1/Activities sin N+1');
  });

  console.log('9. Verificando propagación de error y default en workEntries de track_advance_process_stage...');
  await runInSession(healthySession, async () => {
    await assert.rejects(
      () =>
        handleToolCall('track_advance_process_stage', {
          activityId: 501,
          stageId: 1,
          workEntries: [{ hoursWorked: 1, responsibleName: 'Persona Inexistente XYZ' }],
          dryRun: true,
        }),
      /No se encontró/,
    );
    const defaultEntryRes = await handleToolCall('track_advance_process_stage', {
      activityId: 501,
      stageId: 1,
      workEntries: [{ hoursWorked: 1.5, notes: 'Avance sin responsibleName explícito' }],
      dryRun: true,
    });
    assert.equal(defaultEntryRes.timeAndProgressLog.dryRun, true);
  });

  console.log('10. Verificando token-only session en track_get_catalogs({ catalog: "user" }) sin fuga de .env...');
  const tokenOnlySession: UserSession = {
    sessionId: 'unit-token-only',
    username: '',
    token: makeJwt({ exp: Math.floor(Date.now() / 1000) + 10 * 86400 }),
    lastActiveAt: Date.now(),
  };
  await runInSession(tokenOnlySession, async () => {
    const userCatalog = await handleToolCall('track_get_catalogs', { catalog: 'user' });
    assert.equal(userCatalog.authenticatedUser.username, 'usuario.sesion');
    assert.equal(userCatalog.tokenExpiration.hasToken, true);
  });

  console.log('11. Verificando closeActivity(dryRun=true, force=true) sin GET innecesario...');
  await runInSession(healthySession, async () => {
    apiCalls.length = 0;
    const closeSim = await activityService.closeActivity(9999, 'Cierre simulado', undefined, true, true);
    assert.equal(closeSim.dryRun, true);
    assert.equal(
      apiCalls.filter((c) => c.url.includes('/Activities/9999')).length,
      0,
      'No debe consultar GET /Activities/9999 en dryRun con force=true',
    );
  });

  console.log('\n>>> TODAS LAS PRUEBAS UNITARIAS OFFLINE PASARON CON ÉXITO <<<');
}

runOfflineTests().catch((err) => {
  console.error('Fallo en pruebas offline:', err);
  process.exit(1);
});
