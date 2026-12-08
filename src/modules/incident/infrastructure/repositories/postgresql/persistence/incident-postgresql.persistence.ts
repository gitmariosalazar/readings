import { Injectable, Inject } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { UUID } from 'crypto';
import { InterfaceIncidentRepository } from '../../../../domain/contracts/incident.interface.repository';
import { IncidentModel } from '../../../../domain/schemas/model/incident.model';
import { IncidentCategoryModel } from '../../../../domain/schemas/model/incident-category-type.model';
import {
  DatabaseAbstract,
  IDatabaseClient,
} from '../../../../../../shared/connections/database/abstract/abstract.database';
import {
  IncidentCategorySQLResult,
  IncidentSQLResult,
} from '../../../interfaces/sql/incident-sql.result.interface';
import { IncidentSQLAdapter } from '../../../adapters/incident-sql.adapter';
import { IncidentDetailRowResponse } from '../../../../domain/schemas/response/view_incident.response';
import { IncidentAdapter } from '../../../adapters/incident.adapter';
import { IncidentDetailRowSQLResult } from '../../../interfaces/sql/view_incidents.sql-result';
import { IncidentDashboardResponseDto } from '../../../../application/dtos/response/incident-dashboard.dto';
import { IncidentDashboardMapper } from '../../../../application/mappers/incident-dashboard.mapper';
import { IncidentChangeDetail } from '../../../../application/dtos/request/resolve-incident.request';
import { IMeterHistoryRecorder } from '../../../services/meter-history-recorder.interface';
import { DEFAULT_PERMITTED_INCIDENT_CATEGORIES } from '../../../../domain/constants/incident-categories.constants';

@Injectable()
export class IncidentPersistencePostgreSQL implements InterfaceIncidentRepository {
  constructor(
    private readonly databaseService: DatabaseAbstract,
    @Inject('MeterHistoryRecorder')
    private readonly meterHistoryRecorder: IMeterHistoryRecorder,
  ) {}

  async getIncidentDashboardKpis(): Promise<IncidentDashboardResponseDto | null> {
    try {
      const query = /*sql */ `
        SELECT jsonb_build_object(
            
            -- 1. KPIs GLOBALES (Tarjetas Superiores)
            'kpis_generales', (
                SELECT jsonb_build_object(
                    'total_incidentes', COUNT(*),
                    'total_pendientes', COUNT(*) FILTER (WHERE status NOT IN ('RESUELTO', 'FALSO_REPORTE')),
                    'total_resueltos', COUNT(*) FILTER (WHERE status = 'RESUELTO'),
                    'total_criticos_activos', COUNT(*) FILTER (WHERE current_priority = 'CRITICA' AND status NOT IN ('RESUELTO', 'FALSO_REPORTE')),
                    'costo_reparacion_acumulado', COALESCE(SUM(repair_cost), 0.00),
                    'tiempo_promedio_resolucion_dias', ROUND(AVG(open_days) FILTER (WHERE status = 'RESUELTO'), 1)
                )
                FROM public.view_incidentes_detalle
            ),

            -- 2. DISTRIBUCIÓN POR ESTADO (Para Gráfico de Dona / Pastel)
            'por_estado', (
                SELECT jsonb_agg(jsonb_build_object('estado', status, 'cantidad', count))
                FROM (
                    SELECT status, COUNT(*) as count 
                    FROM public.view_incidentes_detalle 
                    GROUP BY status
                    ORDER BY count DESC
                ) t
            ),

            -- 3. DISTRIBUCIÓN POR CATEGORÍA Y TIPO (Para Gráfico de Barras / Treemap)
            'por_categoria', (
                SELECT jsonb_agg(jsonb_build_object(
                    'categoria', category_name,
                    'cantidad', count,
                    'costo_total', total_cost
                ))
                FROM (
                    SELECT category_name, COUNT(*) as count, SUM(repair_cost) as total_cost
                    FROM public.view_incidentes_detalle
                    GROUP BY category_name
                    ORDER BY count DESC
                ) t
            ),

            -- 4. INCIDENTES POR ORIGEN (Para ver adopción de canales web vs físicos)
            'por_origen_reporte', (
                SELECT jsonb_agg(jsonb_build_object('origen', report_origin, 'cantidad', count))
                FROM (
                    SELECT report_origin, COUNT(*) as count 
                    FROM public.view_incidentes_detalle 
                    GROUP BY report_origin
                    ORDER BY count DESC
                ) t
            ),

            -- 5. INCIDENTES POR PRIORIDAD (Gráfico de Columnas o Embudo)
            'por_prioridad', (
                SELECT jsonb_agg(jsonb_build_object('prioridad', current_priority, 'cantidad', count))
                FROM (
                    SELECT current_priority, COUNT(*) as count 
                    FROM public.view_incidentes_detalle 
                    GROUP BY current_priority
                    ORDER BY 
                        CASE current_priority 
                            WHEN 'CRITICA' THEN 1 
                            WHEN 'ALTA' THEN 2 
                            WHEN 'MEDIA' THEN 3 
                            WHEN 'BAJA' THEN 4 
                            ELSE 5 
                        END
                ) t
            ),

            -- 6. TENDENCIA DE REPORTES (Últimos 30 días - Para Gráfico de Líneas/Área)
            'tendencia_ultimos_30_dias', (
                SELECT jsonb_agg(jsonb_build_object(
                    'fecha', fecha::date,
                    'cantidad_reportada', cantidad
                ))
                FROM (
                    SELECT DATE_TRUNC('day', report_date) AS fecha, COUNT(*) AS cantidad
                    FROM public.view_incidentes_detalle
                    WHERE report_date >= CURRENT_DATE - INTERVAL '30 days'
                    GROUP BY DATE_TRUNC('day', report_date)
                    ORDER BY fecha ASC
                ) t
            ),

            -- 7. TOP 10 INCIDENTES CRÍTICOS SIN RESOLVER (Para Tabla de Acción Inmediata)
            'atencion_inmediata', (
                SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'incident_code', incident_code,
                    'connection_id', connection_id,
                    'category', category_name,
                    'type', incident_type_name,
                    'days_open', pending_days,
                    'latitude', latitude,
                    'longitude', longitude
                )), '[]'::jsonb)
                FROM (
                    SELECT incident_code, connection_id, category_name, incident_type_name, pending_days, latitude, longitude
                    FROM public.view_incidentes_detalle
                    WHERE current_priority = 'CRITICA' AND status NOT IN ('RESUELTO', 'FALSO_REPORTE')
                    ORDER BY pending_days DESC NULLS LAST
                    LIMIT 10
                ) t
            )

        ) AS "dashboard_data";
      `;
      const result = await this.databaseService.query<Record<string, unknown>>(
        query,
        [],
      );

      if (!result || result.length === 0 || !result[0]?.dashboard_data) {
        return null;
      }
      return IncidentDashboardMapper.toDto(
        result[0].dashboard_data as Record<string, unknown>,
      );
    } catch (error) {
      throw error;
    }
  }

  async createIncident(
    incident: IncidentModel,
    images: string[],
    shouldCreateTicket: boolean = true,
  ): Promise<IncidentModel | null> {
    try {
      return await this.databaseService.transaction(
        async (client: IDatabaseClient) => {
          // ====================================================================
          // 1. INSERTAR HISTORIAL SIEMPRE (Esté dañado o no)
          // ====================================================================
          const isValidHistorial: boolean =
            !!incident.connectionId &&
            !!incident.meterCondition &&
            !!incident.meterPhysicalState &&
            !!incident.reporterUserId;

          if (isValidHistorial) {
            const insertHistorialQuery = /* sql */ `
              INSERT INTO public.historial_estado_medidor (
                acometida_id, 
                condicion_medidor, 
                estado_fisico, 
                observaciones, 
                usuario_registro_id
              ) VALUES (
                $1, $2, $3, $4, $5
              );
            `;

            await client.query(insertHistorialQuery, [
              incident.connectionId,
              incident.meterCondition,
              incident.meterPhysicalState,
              incident.reportDescription,
              incident.reporterUserId,
            ]);
          }

          // ====================================================================
          // 2. OBEDECER ORDEN DEL CASO DE USO
          // ====================================================================
          if (!shouldCreateTicket) {
            return null;
          }

          // ====================================================================
          // 3. INSERTAR EL INCIDENTE
          // ====================================================================
          const lat = incident.coordinates?.lat ?? null;
          const lng = incident.coordinates?.lng ?? null;

          const insertQuery = /* sql */ `
            INSERT INTO public.incidente_medidor (
              acometida_id, lectura_id, tipo_incidente_id, descripcion_reporte,
              direccion_referencia, origen_reporte, prioridad, usuario_reporta_id,
              cliente_usuario_reporta_id, coordenadas, datos_reportante,
              condicion_medidor, estado_fisico, requiere_accion_inmediata
            ) VALUES (
              $1, $2, $3, $4, $5, $6, $7, $8, $9,
              CASE WHEN $10::double precision IS NOT NULL AND $11::double precision IS NOT NULL
                   THEN ST_SetSRID(ST_MakePoint($11, $10), 4326) ELSE NULL END,
              $12, $13, $14, $15
            )
            RETURNING
              incidente_id AS incident_id,
              acometida_id,
              codigo_incidente,
              lectura_id,
              tipo_incidente_id,
              descripcion_reporte,
              direccion_referencia,
              estado,
              origen_reporte,
              prioridad,
              fecha_reporte,
              usuario_reporta_id,
              cliente_usuario_reporta_id,
              ST_X(coordenadas) as longitude,
              ST_Y(coordenadas) as latitude,
              fecha_resolucion,
              usuario_resuelve_id,
              descripcion_resolucion,
              cobrar_a_usuario,
              costo_reparacion,
              datos_reportante AS "reportClient";
          `;

          const result = await client.query<any>(insertQuery, [
            incident.connectionId,
            incident.readingId,
            incident.incidentTypeId,
            incident.reportDescription,
            incident.referenceAddress,
            incident.reportOrigin,
            incident.priority,
            incident.reporterUserId,
            incident.clienteUsuarioReportaId,
            lat,
            lng,
            incident.reportClient
              ? JSON.stringify(incident.reportClient)
              : null,
            incident.meterCondition ?? null,
            incident.meterPhysicalState ?? null,
            incident.requiresImmediateAction ?? false,
          ]);

          if (result.length === 0) return null;
          const createdIncident = result[0];

          // ====================================================================
          // 4. INSERTAR FOTOS DEL INCIDENTE
          // ====================================================================
          if (images.length > 0) {
            const insertPhotoQuery = /* sql */ `
              INSERT INTO public.foto_incidente (incidente_id, ruta_archivo, tipo_foto)
              VALUES ($1, $2, 'REPORTE');
            `;
            for (const url of images) {
              await client.query(insertPhotoQuery, [
                createdIncident.incident_id,
                url,
              ]);
            }
          }

          return IncidentSQLAdapter.fromSQLResultToModel(createdIncident);
        },
      );
    } catch (error) {
      const err = error as Error;
      throw new RpcException({
        statusCode: 500,
        message: `Error al crear el incidente en PostgreSQL: ${err}`,
      });
    }
  }

  async resolveIncident(
    incidentId: string,
    resolverUserId: UUID,
    description: string,
    repairCost: number,
    chargeToUser: boolean,
    images: string[],
    changeDetails?: IncidentChangeDetail[] | null,
  ): Promise<IncidentModel | null> {
    try {
      return await this.databaseService.transaction(
        async (client: IDatabaseClient) => {
          // 1. Update incident state
          const updateQuery = /* sql */ `
          UPDATE public.incidente_medidor
          SET
            estado = 'RESUELTO',
            fecha_resolucion = NOW(),
            usuario_resuelve_id = $1,
            descripcion_resolucion = $2,
            costo_reparacion = $3,
            cobrar_a_usuario = $4,
            detalles_cambio = $5,
            updated_at = NOW()
          WHERE incidente_id = $6
          RETURNING
            incidente_id AS incident_id, acometida_id, lectura_id, tipo_incidente_id, descripcion_reporte,
            direccion_referencia, estado, origen_reporte, prioridad, fecha_reporte, usuario_reporta_id,
            cliente_usuario_reporta_id, ST_X(coordenadas) as longitude, ST_Y(coordenadas) as latitude,
            fecha_resolucion, usuario_resuelve_id, descripcion_resolucion, cobrar_a_usuario, costo_reparacion;
        `;

          // Solo se guarda si el usuario realmente envió detalles de cambio; caso contrario queda null
          const changeDetailsJson =
            changeDetails && changeDetails.length > 0
              ? JSON.stringify(changeDetails)
              : null;

          const result = await client.query<IncidentSQLResult>(updateQuery, [
            resolverUserId,
            description,
            repairCost,
            chargeToUser,
            changeDetailsJson,
            incidentId,
          ]);

          if (result.length === 0) return null;
          const resolvedIncident = result[0];

          // 2. Insert resolution photos
          if (images.length > 0) {
            const insertPhotoQuery = /* sql */ `
            INSERT INTO public.foto_incidente (incidente_id, ruta_archivo, tipo_foto)
            VALUES ($1, $2, 'RESOLUCION');
          `;
            for (const url of images) {
              await client.query(insertPhotoQuery, [incidentId, url]);
            }
          }

          // 3. Registrar en historial_medidores cada reemplazo físico de medidor reportado
          if (resolvedIncident.acometida_id && changeDetails?.length) {
            for (const changeDetail of changeDetails) {
              await this.meterHistoryRecorder.recordMeterReplacement(client, {
                connectionId: resolvedIncident.acometida_id,
                changeDetail,
              });
            }
          }

          return IncidentSQLAdapter.fromSQLResultToModel(resolvedIncident);
        },
      );
    } catch (error) {
      const err = error as Error;
      throw new RpcException({
        statusCode: 500,
        message: `Error al resolver el incidente en PostgreSQL: ${err.message}`,
      });
    }
  }

  async findIncidentsByConnection(
    connectionId: string,
  ): Promise<IncidentDetailRowResponse[]> {
    const query = /* sql */ `
      SELECT
          a.*,
          b.estado_anterior AS previous_order_state,
          b.estado_nuevo AS current_order_state,
          aco.estado_actualizacion AS updated_status
      FROM public.view_incidentes_detalle a
      LEFT JOIN work_orders.orden_trabajo c
          ON c.id_entidad_origen = a.incident_id
      LEFT JOIN acometida aco
          ON aco.acometida_id = a.connection_id
      LEFT JOIN LATERAL (
          SELECT estado_anterior, estado_nuevo
          FROM work_orders.historial_estado_orden_trabajo
          WHERE id_orden_trabajo = c.id_orden_trabajo
          ORDER BY id_historial DESC, fecha_cambio DESC
          LIMIT 1
      ) b ON true
      WHERE a.connection_id = $1
      ORDER BY a.report_date DESC;
    `;
    const result = await this.databaseService.query<IncidentDetailRowSQLResult>(
      query,
      [connectionId],
    );
    return IncidentAdapter.fromSQLResultListToResponseList(result);
  }

  async findById(
    incidentId: string,
  ): Promise<IncidentDetailRowResponse | null> {
    const query = /* sql */ `
      SELECT
          a.*,
          b.estado_anterior AS previous_order_state,
          b.estado_nuevo AS current_order_state,
          aco.estado_actualizacion AS updated_status
      FROM public.view_incidentes_detalle a
      LEFT JOIN work_orders.orden_trabajo c
          ON c.id_entidad_origen = a.incident_id
      LEFT JOIN acometida aco
          ON aco.acometida_id = a.connection_id
      LEFT JOIN LATERAL (
          SELECT estado_anterior, estado_nuevo
          FROM work_orders.historial_estado_orden_trabajo
          WHERE id_orden_trabajo = c.id_orden_trabajo
          ORDER BY id_historial DESC, fecha_cambio DESC
          LIMIT 1
      ) b ON true
      WHERE a.incident_id = $1::uuid
      ORDER BY a.report_date DESC;
    `;
    const result = await this.databaseService.query<IncidentDetailRowSQLResult>(
      query,
      [incidentId],
    );
    if (result.length === 0) return null;
    return IncidentAdapter.fromSQLResultToResponse(result[0]);
  }

  /**
   * Normalizes `categoriesPermit` coming from HTTP/Kafka (supports both `number[]`
   * and PostgreSQL array literals like `"{1,7,8,9}"`), falling back to the domain
   * default permitted categories when empty or invalid.
   */
  private normalizePermittedCategories(
    categoriesPermit?: number[] | string | null,
  ): number[] {
    let parsed: number[] = [];

    if (Array.isArray(categoriesPermit)) {
      parsed = categoriesPermit
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0);
    } else if (typeof categoriesPermit === 'string') {
      parsed = categoriesPermit
        .replace(/^\{|\}$/g, '')
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((id) => Number.isInteger(id) && id > 0);
    }

    return parsed.length > 0
      ? Array.from(new Set(parsed))
      : [...DEFAULT_PERMITTED_INCIDENT_CATEGORIES];
  }

  async findIncidents(
    filters: {
      categoriesPermit: number[]; // Array of permitted category IDs [1, 7, 8, 9, ...]
      connectionId?: string | null;
      status?: string | null;
      priority?: string | null;
      categoryId?: number | null;
      sector?: string | null;
      reference?: string | null;
      reportDate?: Date | null;
      startDate?: string | null;
      endDate?: string | null;
      internalUserId?: string | null;
      externalUserId?: string | null;
      categoryCode?: string | null;
      incidentTypeId?: number | null;
    },
    limit?: number | null,
    offset?: number | null,
  ): Promise<{ items: IncidentDetailRowResponse[]; totalCount: number }> {
    const permittedCategories = this.normalizePermittedCategories(
      filters.categoriesPermit,
    );

    let query = /* sql */ `
      SELECT
          a.*,
          b.estado_anterior AS previous_order_state,
          b.estado_nuevo AS current_order_state,
          aco.estado_actualizacion AS updated_status,
          COUNT(*) OVER() as full_count
      FROM public.view_incidentes_detalle a
      INNER JOIN public.incidente_medidor im
          ON im.incidente_id = a.incident_id
      LEFT JOIN acometida aco
          ON aco.acometida_id = a.connection_id
      LEFT JOIN work_orders.orden_trabajo c
          ON c.id_entidad_origen = a.incident_id
      LEFT JOIN LATERAL (
          SELECT estado_anterior, estado_nuevo
          FROM work_orders.historial_estado_orden_trabajo
          WHERE id_orden_trabajo = c.id_orden_trabajo
          ORDER BY id_historial DESC, fecha_cambio DESC
          LIMIT 1
      ) b ON true
      WHERE 1=1
    `;

    const values: any[] = [];
    let paramIndex = 1;

    query += /* sql */ ` AND a.category_id = ANY($${paramIndex}::int[])`;
    values.push(permittedCategories);
    paramIndex++;

    if (filters.connectionId) {
      query += /* sql */ ` AND a.connection_id = $${paramIndex}`;
      values.push(filters.connectionId.trim());
      paramIndex++;
    }

    if (filters.status) {
      query += /* sql */ ` AND a.status = $${paramIndex}`;
      values.push(filters.status);
      paramIndex++;
    }

    if (filters.priority) {
      query += /* sql */ ` AND a.current_priority = $${paramIndex}`;
      values.push(filters.priority);
      paramIndex++;
    }

    if (filters.categoryId) {
      query += /* sql */ ` AND a.category_id = $${paramIndex}`;
      values.push(filters.categoryId);
      paramIndex++;
    }

    if (filters.internalUserId) {
      query += /* sql */ ` AND im.usuario_reporta_id = $${paramIndex}`;
      values.push(filters.internalUserId);
      paramIndex++;
    }

    if (filters.externalUserId) {
      query += /* sql */ ` AND a.client_user_id_incident = $${paramIndex}`;
      values.push(filters.externalUserId);
      paramIndex++;
    }

    if (filters.incidentTypeId) {
      const incidentTypeId = Number(filters.incidentTypeId);
      if (incidentTypeId === 20 || incidentTypeId === 31) {
        query += /* sql */ ` AND (a.incident_type_id = $${paramIndex} OR a.incident_type_id = $${paramIndex + 1})`;
        values.push(20, 31);
        paramIndex += 2;
      } else {
        query += /* sql */ ` AND a.incident_type_id = $${paramIndex}`;
        values.push(incidentTypeId);
        paramIndex++;
      }
    }

    if (filters.reportDate) {
      query += /* sql */ ` AND a.report_date::date = $${paramIndex}::date`;
      values.push(filters.reportDate);
      paramIndex++;
    }

    if (filters.startDate && filters.endDate) {
      query += /* sql */ ` AND a.report_date BETWEEN $${paramIndex} AND $${paramIndex + 1}`;
      values.push(filters.startDate, filters.endDate);
      paramIndex += 2;
    }

    if (filters.sector) {
      query += /* sql */ ` AND CAST(split_part(a.connection_id, '-', 1) AS INTEGER) = $${paramIndex}`;
      values.push(filters.sector);
      paramIndex++;
    }

    if (filters.reference) {
      query += /* sql */ ` AND a.reference_address ILIKE $${paramIndex}`;
      values.push(`%${filters.reference}%`);
      paramIndex++;
    }

    if (filters.categoryCode) {
      query += /* sql */ ` AND a.category_code = $${paramIndex}`;
      values.push(filters.categoryCode);
      paramIndex++;
    }

    query += /* sql */ ` ORDER BY a.report_date DESC`;

    if (limit !== undefined && limit !== null && Number.isFinite(Number(limit))) {
      query += /* sql */ ` LIMIT $${paramIndex}`;
      values.push(Number(limit));
      paramIndex++;
    }
    if (
      offset !== undefined &&
      offset !== null &&
      Number.isFinite(Number(offset))
    ) {
      query += /* sql */ ` OFFSET $${paramIndex}`;
      values.push(Number(offset));
      paramIndex++;
    }

    query += `;`;

    const result = await this.databaseService.query<
      IncidentDetailRowSQLResult & { full_count: string }
    >(query, values);
    return {
      items: IncidentAdapter.fromSQLResultListToResponseList(result),
      totalCount: result.length > 0 ? Number(result[0].full_count) : 0,
    };
  }

  async findIncidentsByClientUserId(
    filters: {
      externalUserId: string;
      connectionId?: string | null;
      status?: string | null;
      priority?: string | null;
      categoryId?: number | null;
      sector?: string | null;
      reference?: string | null;
      reportDate?: Date | null;
      startDate?: string | null;
      endDate?: string | null;
    },
    limit?: number | null,
    offset?: number | null,
  ): Promise<{ items: IncidentDetailRowResponse[]; totalCount: number }> {
    try {
      let query = /* sql */ `
      SELECT
          a.*,
          b.estado_anterior AS previous_order_state,
          b.estado_nuevo AS current_order_state,
          aco.estado_actualizacion AS updated_status,
          COUNT(*) OVER() as full_count
      FROM public.view_incidentes_detalle a
      INNER JOIN public.incidente_medidor im
          ON im.codigo_incidente = a.incident_code
      LEFT JOIN work_orders.orden_trabajo c
          ON c.id_entidad_origen = a.incident_id
      LEFT JOIN acometida aco
          ON aco.acometida_id = a.connection_id
      LEFT JOIN LATERAL (
          SELECT estado_anterior, estado_nuevo
          FROM work_orders.historial_estado_orden_trabajo
          WHERE id_orden_trabajo = c.id_orden_trabajo
          ORDER BY id_historial DESC, fecha_cambio DESC
          LIMIT 1
      ) b ON true
      WHERE im.cliente_usuario_reporta_id = $1
        OR im.acometida_id in (
          select a.acometida_id from acometida ac
          inner join cliente_usuario cu on cu.cliente_id = ac.cliente_id
          where cu.cliente_usuario_id = $1
        )
    `;

      const values: any[] = [filters.externalUserId];
      let paramIndex = 2;

      // Filtros opcionales adicionales sobre los datos de ese cliente
      if (filters.connectionId) {
        query += /* sql */ ` AND a.connection_id = $${paramIndex}`;
        values.push(filters.connectionId);
        paramIndex++;
      }

      if (filters.status) {
        query += /* sql */ ` AND a.status = $${paramIndex}`;
        values.push(filters.status);
        paramIndex++;
      }

      if (filters.priority) {
        query += /* sql */ ` AND a.current_priority = $${paramIndex}`;
        values.push(filters.priority);
        paramIndex++;
      }

      if (filters.categoryId) {
        query += /* sql */ ` AND a.category_id = $${paramIndex}`;
        values.push(filters.categoryId);
        paramIndex++;
      }

      if (filters.sector) {
        query += /* sql */ ` AND split_part(a.connection_id, '-', 1) = $${paramIndex}`;
        values.push(filters.sector.toString());
        paramIndex++;
      }

      if (filters.reference) {
        query += /* sql */ ` AND a.reference_address ILIKE $${paramIndex}`;
        values.push(`%${filters.reference}%`);
        paramIndex++;
      }

      if (filters.reportDate) {
        query += /* sql */ ` AND a.report_date::date = $${paramIndex}`;
        values.push(filters.reportDate);
        paramIndex++;
      }

      if (filters.startDate && filters.endDate) {
        query += /* sql */ ` AND a.report_date BETWEEN $${paramIndex} AND $${paramIndex + 1}`;
        values.push(filters.startDate, filters.endDate);
        paramIndex += 2;
      }

      query += /* sql */ ` ORDER BY a.report_date DESC`;

      if (
        limit !== undefined &&
        limit !== null &&
        Number.isFinite(Number(limit))
      ) {
        query += /* sql */ ` LIMIT $${paramIndex}`;
        values.push(Number(limit));
        paramIndex++;
      }
      if (
        offset !== undefined &&
        offset !== null &&
        Number.isFinite(Number(offset))
      ) {
        query += /* sql */ ` OFFSET $${paramIndex}`;
        values.push(Number(offset));
        paramIndex++;
      }

      query += `;`;

      const result = await this.databaseService.query<
        IncidentDetailRowSQLResult & { full_count: string }
      >(query, values);

      return {
        items: IncidentAdapter.fromSQLResultListToResponseList(result),
        totalCount: result.length > 0 ? Number(result[0].full_count) : 0,
      };
    } catch (error) {
      throw error;
    }
  }

  async findIncidentCategories(): Promise<IncidentCategoryModel[]> {
    const query = /* sql */ `
      SELECT
          cim.categoria_incidente_id AS "category_id",
          cim.codigo AS "category_code",
          cim.nombre AS "category_name",
          cim.descripcion AS "category_description",
          COALESCE(
              json_agg(
                  json_build_object(
                      'type_code', tim.tipo_incidente_id,
                      'type_name', tim.nombre,
                      'type_description', tim.descripcion,
                      'suggested_priority', tim.prioridad_sugerida
                  ) ORDER BY tim.nombre
              ) FILTER (WHERE tim.tipo_incidente_id IS NOT NULL),
              '[]'::json
          ) AS "incident_types"
      FROM public.categoria_incidente_medidor cim
      LEFT JOIN public.tipo_incidente_medidor tim
          ON cim.categoria_incidente_id = tim.categoria_incidente_id
          AND tim.activo = true
      WHERE cim.activo = true
      GROUP BY
          cim.categoria_incidente_id,
          cim.codigo,
          cim.nombre,
          cim.descripcion
      ORDER BY
          cim.categoria_incidente_id;
    `;
    const result =
      await this.databaseService.query<IncidentCategorySQLResult>(query);
    return result.map((r) =>
      IncidentSQLAdapter.fromIncidentCategorySQLResultToResponse(r),
    );
  }
}
