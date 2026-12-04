import { apiClient } from './api-client.js';
import { authManager } from './auth-manager.js';
import { ProjectDto, ServiceDto, ProductDto, CatalogItemDto, ResponsibleDto } from '../types/openapi.js';
import {
  FALLBACK_ACTIVITY_TYPES,
  FALLBACK_ACTIVITY_STATUSES,
  FALLBACK_ACTIVITY_PRIORITIES,
} from '../config/constants.js';
import { logger } from '../utils/logger.js';
import { getCurrentMexicoDate } from '../utils/date-utils.js';

export class CatalogService {
  private projectsCache: ProjectDto[] | null = null;
  private servicesCache: ServiceDto[] | null = null;
  private responsiblesCache: ResponsibleDto[] | null = null;
  private projectsCacheTimestamp: number = 0;
  private servicesCacheTimestamp: number = 0;
  private responsiblesCacheTimestamp: number = 0;
  private TTL = 5 * 60 * 1000; // 5 minutos de caché volátil en memoria

  public invalidateCache(): void {
    this.projectsCache = null;
    this.servicesCache = null;
    this.responsiblesCache = null;
    this.projectsCacheTimestamp = 0;
    this.servicesCacheTimestamp = 0;
    this.responsiblesCacheTimestamp = 0;
  }

  /**
   * Obtiene la lista dinámica de proyectos activos en tiempo real desde la API.
   */
  public async getProjects(forceRefresh = false): Promise<ProjectDto[]> {
    const now = Date.now();
    if (!forceRefresh && this.projectsCache && now - this.projectsCacheTimestamp < this.TTL) {
      return this.projectsCache;
    }

    await authManager.getValidToken();

    try {
      logger.info('Consultando proyectos activos dinámicamente desde /api/v1/Projects/active...');
      const response = await apiClient.get<ProjectDto[]>('/api/v1/Projects/active');
      if (response.data && Array.isArray(response.data)) {
        this.projectsCache = response.data;
        this.projectsCacheTimestamp = now;
        logger.info(`Se obtuvieron ${response.data.length} proyectos activos dinámicos.`);
        return response.data;
      }
    } catch (error: any) {
      logger.warn('No se pudo consultar /Projects/active, intentando /Projects:', error.message);
      try {
        const fallbackRes = await apiClient.get<ProjectDto[]>('/api/v1/Projects');
        if (fallbackRes.data && Array.isArray(fallbackRes.data)) {
          this.projectsCache = fallbackRes.data;
          this.projectsCacheTimestamp = now;
          return fallbackRes.data;
        }
      } catch (err: any) {
        logger.error('Error al consultar /Projects:', err.message);
      }
    }

    return this.projectsCache || [];
  }

  /**
   * Obtiene la lista dinámica de servicios en tiempo real desde la API.
   */
  public async getServices(forceRefresh = false): Promise<ServiceDto[]> {
    const now = Date.now();
    if (!forceRefresh && this.servicesCache && now - this.servicesCacheTimestamp < this.TTL) {
      return this.servicesCache;
    }

    await authManager.getValidToken();

    try {
      logger.info('Consultando servicios dinámicamente desde /api/v1/Services...');
      const response = await apiClient.get<ServiceDto[]>('/api/v1/Services');
      if (response.data && Array.isArray(response.data)) {
        this.servicesCache = response.data;
        this.servicesCacheTimestamp = now;
        logger.info(`Se obtuvieron ${response.data.length} servicios dinámicos.`);
        return response.data;
      }
    } catch (error: any) {
      logger.error('Error al consultar /Services:', error.message);
    }

    return this.servicesCache || [];
  }

  /**
   * Obtiene la lista dinámica de productos y entregables.
   */
  public async getProducts(): Promise<ProductDto[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<ProductDto[]>('/api/v1/Products');
      return response.data || [];
    } catch (error: any) {
      logger.warn('Error al consultar /Products:', error.message);
      return [];
    }
  }

  /**
   * Obtiene la lista dinámica de Sprints desde la API.
   */
  public async getSprints(projectId?: number): Promise<any[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<any[]>('/api/v1/Sprints');
      let sprints = response.data || [];
      if (projectId) {
        sprints = sprints.filter((s) => s.projectId === projectId);
      }
      return sprints;
    } catch (error: any) {
      logger.error('Error al consultar /Sprints:', error.message);
      return [];
    }
  }

  /**
   * Obtiene dinámicamente el último Sprint activo para un proyecto.
   * Prioriza: 1) ventana de fechas actual (America/Mexico_City), 2) estado Active/Current/InProgress,
   * 3) endDate/startDate más reciente, 4) ID descendente.
   */
  public async getLatestSprintForProject(projectId: number): Promise<any | null> {
    const sprints = await this.getSprints(projectId);
    if (!sprints || sprints.length === 0) {
      return null;
    }

    const todayMx = getCurrentMexicoDate(); // YYYY-MM-DD
    const todayDateOnly = todayMx.substring(0, 10);

    const toDateOnly = (v?: string | null): string | null => {
      if (!v) return null;
      const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : null;
    };

    const parseMs = (v?: string | null): number => {
      if (!v) return 0;
      const t = new Date(v).getTime();
      return Number.isNaN(t) ? 0 : t;
    };

    const isCurrentWindow = (s: any): boolean => {
      const start = toDateOnly(s.startDate);
      const end = toDateOnly(s.endDate);
      if (!start || !end) return false;
      return start <= todayDateOnly && todayDateOnly <= end;
    };

    const isActiveStatus = (s: any): boolean =>
      typeof s.status === 'string' && /^(active|current|inprogress)$/i.test(s.status.trim());

    sprints.sort((a, b) => {
      const winA = isCurrentWindow(a) ? 1 : 0;
      const winB = isCurrentWindow(b) ? 1 : 0;
      if (winA !== winB) return winB - winA;

      const actA = isActiveStatus(a) ? 1 : 0;
      const actB = isActiveStatus(b) ? 1 : 0;
      if (actA !== actB) return actB - actA;

      const endA = parseMs(a.endDate) || parseMs(a.startDate);
      const endB = parseMs(b.endDate) || parseMs(b.startDate);
      if (endA !== endB) return endB - endA;

      return (b.id || 0) - (a.id || 0);
    });

    logger.info(
      `Último sprint dinámico encontrado para proyecto ${projectId}: ID ${sprints[0].id} (${sprints[0].name || sprints[0].sprintName || 'Sprint'}, estado: ${sprints[0].status || 'N/A'})`,
    );
    return sprints[0];
  }

  /**
   * Consulta tipos de actividad dinámicos.
   */
  public async getActivityTypes(): Promise<string[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<CatalogItemDto[]>('/api/v1/catalogs/activity-types');
      if (response.data && Array.isArray(response.data) && response.data.length > 0) {
        return response.data.map((item) => item.name || item.displayName || 'Development');
      }
    } catch {
      // Ignorar fallo y usar fallback
    }

    return [...FALLBACK_ACTIVITY_TYPES];
  }

  /**
   * Consulta estados dinámicos.
   */
  public async getActivityStatuses(): Promise<string[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<CatalogItemDto[]>('/api/v1/catalogs/activity-statuses');
      if (response.data && Array.isArray(response.data) && response.data.length > 0) {
        return response.data.map((item) => item.name || item.displayName || 'Pending');
      }
    } catch {
      // Ignorar fallo y usar fallback
    }

    return [...FALLBACK_ACTIVITY_STATUSES];
  }

  /**
   * Consulta prioridades dinámicas.
   */
  public async getActivityPriorities(): Promise<string[]> {
    await authManager.getValidToken();

    try {
      const response = await apiClient.get<CatalogItemDto[]>('/api/v1/catalogs/activity-priorities');
      if (response.data && Array.isArray(response.data) && response.data.length > 0) {
        return response.data.map((item) => item.name || item.displayName || 'Medium');
      }
    } catch {
      // Ignorar fallo y usar fallback
    }

    return [...FALLBACK_ACTIVITY_PRIORITIES];
  }

  /**
   * Obtiene la lista de responsables en el sistema (docentes, enlaces, desarrolladores, etc.).
   */
  public async getResponsibles(forceRefresh = false): Promise<ResponsibleDto[]> {
    const now = Date.now();
    if (!forceRefresh && this.responsiblesCache && now - this.responsiblesCacheTimestamp < this.TTL) {
      return this.responsiblesCache;
    }

    await authManager.getValidToken();

    try {
      logger.info('Consultando responsables dinámicamente desde /api/v1/Responsibles/active...');
      const response = await apiClient.get<ResponsibleDto[]>('/api/v1/Responsibles/active');
      if (response.data && Array.isArray(response.data)) {
        this.responsiblesCache = response.data;
        this.responsiblesCacheTimestamp = now;
        logger.info(`Se obtuvieron ${response.data.length} responsables activos.`);
        return response.data;
      }
    } catch {
      try {
        const fallbackRes = await apiClient.get<ResponsibleDto[]>('/api/v1/Responsibles');
        if (fallbackRes.data && Array.isArray(fallbackRes.data)) {
          this.responsiblesCache = fallbackRes.data;
          this.responsiblesCacheTimestamp = now;
          return fallbackRes.data;
        }
      } catch (err: any) {
        logger.warn('Error al consultar /Responsibles:', err.message);
      }
    }

    if (this.responsiblesCache && this.responsiblesCache.length > 0) {
      return this.responsiblesCache;
    }

    // Fallback sin envenenar responsiblesCache global
    const authUser = authManager.getCachedResponsible();
    if (authUser) {
      return [authUser];
    }
    return [{
      id: authManager.getResponsibleId(),
      fullName: authManager.getResponsibleName(),
      active: true,
    }];
  }

  /**
   * Resumen completo y dinámico de todos los catálogos para contexto del LLM.
   */
  public async getAllCatalogsSummary(): Promise<any> {
    const [projects, services, products, responsibles, activityTypes, activityStatuses, activityPriorities] = await Promise.all([
      this.getProjects(),
      this.getServices(),
      this.getProducts(),
      this.getResponsibles(),
      this.getActivityTypes(),
      this.getActivityStatuses(),
      this.getActivityPriorities(),
    ]);

    return {
      projectsCount: projects.length,
      projects: projects.map((p) => ({ id: p.id, name: p.name, prefix: p.prefix })),
      servicesCount: services.length,
      services: services.map((s) => ({ id: s.id, name: s.name })),
      productsCount: products.length,
      responsiblesCount: responsibles.length,
      responsibles: responsibles.map((r) => ({ id: r.id, fullName: r.fullName, username: r.username })),
      activityTypes,
      activityStatuses,
      activityPriorities,
    };
  }
}

export const catalogService = new CatalogService();
