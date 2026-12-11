import { InterfaceReadingRepository } from '../../../../domain/contracts/reading.interface.repository';
import { Injectable } from '@nestjs/common';
import { toZonedTime } from 'date-fns-tz';
import {
  BillingConceptValidity,
  HistorialAjusteLecturaSqlResult,
  PendingReadingConnectionSQLResult,
  RangoTarifaSQLResult,
  ReadingBasicInfoSQLResult,
  ReadingDetailedSQLResult,
  ReadingHistorySQLResult,
  ReadingImagesSQLResult,
  ReadingInfoSQLResult,
  ReadingNoveltySQLResult,
  ReadingSQLResult,
  TakenReadingConnectionSQLResult,
  TarifaSQLResult,
} from '../../../interfaces/sql/reading-sql.result.interface';
import { ReadingSQLAdapter } from '../../../adapters/reading-sql.adapter';
import {
  DatabaseAbstract,
  IDatabaseClient,
} from '../../../../../../shared/connections/database/abstract/abstract.database';
import { ReadingBasicInfoModel } from '../../../../domain/schemas/model/reading-basic-info.model';
import {
  ReadingDetailedModel,
  ReadingInfoModel,
} from '../../../../domain/schemas/model/reading-info.model';
import {
  ReadingModel,
  ReadingNoveltyModel,
} from '../../../../domain/schemas/model/reading.model';
import { RpcException } from '@nestjs/microservices';
import { statusCode } from '../../../../../../settings/environments/status-code';
import { getTypeCurrentConsumption } from '../../../../../../shared/types/novelty.type';
import { ReadingHistoryModel } from '../../../../domain/schemas/model/reading-history.model';
import { ReadingImagesModel } from '../../../../domain/schemas/model/reading-images.model';
import { PendingReadingConnectionModel } from '../../../../domain/schemas/model/pending-reading-connection.model';
import { TakenReadingConnectionModel } from '../../../../domain/schemas/model/taken-reading-connection.model';
import { ReadingAdjustmentModel } from '../../../../domain/schemas/model/reading-adjustment.model';
import { UUID } from 'crypto';
import {
  HistorialAjusteLectura,
  MapRouteFeatureCollection,
} from '../../../../domain/schemas/response/map-geojson';
import {
  CalculateReadingValueModel,
  RateConnectionModel,
  RateRangeModel,
} from '../../../../domain/schemas/model/calculate-reading-value.model';
import { ConnectionBenefitModel } from '../../../../domain/schemas/model/connection-benefit.model';
import {
  TrashRateAssignmentModel,
  TrashRateCategoryTariffModel,
} from '../../../../domain/schemas/model/trash-rate.model';
import { ConnectionReadingDetailSqlResult } from '../../../interfaces/sql/reading.sql.history-result';
import { ConnectionReadingDetailMapper } from '../../../adapters/ConnectionReadingDetailMapper';
import {
  ConnectionReadingDetail,
  ReadingDateRange,
} from '../../../../domain/schemas/response/reading-history';
import { IConnectionReadingDetailRepository } from '../../../../domain/contracts/connection-reading-detail.repository';

@Injectable()
export class ReadingPersistenceMySQL
  implements InterfaceReadingRepository, IConnectionReadingDetailRepository
{
  constructor(private readonly databaseService: DatabaseAbstract) {}

  async getMovileWorkPackConnections(filters?: {
    sector?: number;
    cadastralKeys?: string[];
  }): Promise<ReadingInfoModel[]> {
    try {
      // Si no se envían claves específicas, $1 es NULL y la consulta opera en MODO GLOBAL
      // Si se envía un sector, se puede añadir la condición: AND (ai.sector = $2 OR $2::int IS NULL)
      const hasKeys =
        filters?.cadastralKeys && filters.cadastralKeys.length > 0;

      let query = /*sql*/ `
              WITH constantes AS (
                -- Evaluamos las fechas del sistema una sola vez para toda la consulta
                SELECT
                  CURRENT_DATE AS hoy,
                  date_trunc('month', CURRENT_DATE)::date AS mes_actual_date,
                  to_char(CURRENT_DATE, 'YYYY-MM') AS mes_actual_str
              ),
  
              lecturas_filtradas AS (
                -- 1. Reducimos el universo de lectura antes de la función de ventana
                SELECT
                  l.lectura_id,
                  l.acometida_id,
                  l.fecha_lectura,
                  l.hora_lectura,
                  l.lectura_anterior,
                  l.lectura_actual,
                  l.valor_lectura,
                  COALESCE(l.mes_lectura, to_char(l.fecha_lectura, 'YYYY-MM')) AS mes_lectura_calc,
                  l.novedad
                FROM lectura l
                WHERE l.fecha_lectura IS NOT NULL
                  AND l.novedad IS NOT NULL
                  -- Soporta tanto búsqueda individual ($1) como proceso global ($1 IS NULL)
                  AND ($1::text IS NULL OR l.acometida_id = $1)
              ),
  
              lecturas_procesadas AS (
                -- 2. Una sola pasada sobre las lecturas con ventana ordenada aprovechando índices B-Tree
                SELECT
                  lf.lectura_id,
                  lf.acometida_id,
                  lf.fecha_lectura,
                  lf.hora_lectura,
                  lf.lectura_anterior,
                  lf.lectura_actual,
                  lf.valor_lectura,
                  lf.mes_lectura_calc,
                  ROW_NUMBER() OVER (
                    PARTITION BY lf.acometida_id
                    ORDER BY lf.fecha_lectura DESC, lf.hora_lectura DESC
                  ) AS rn,
                  MAX(
                    CASE 
                      WHEN lf.novedad NOT LIKE '%INICIAL AUTOMÁTICA%'
                      AND lf.novedad NOT LIKE '%CAMBIO MEDIDOR%'
                      AND lf.novedad NOT LIKE '%CAMBIO DE MEDIDOR%'
                      THEN lf.mes_lectura_calc
                    END
                  ) OVER (PARTITION BY lf.acometida_id) AS max_mes_normal
                FROM lecturas_filtradas lf
              ),
  
              top_lecturas AS (
                -- 3. Reducimos a máximo 2 lecturas por acometida y calculamos flags de negocio
                SELECT
                  lp.lectura_id,
                  lp.acometida_id,
                  lp.fecha_lectura,
                  lp.hora_lectura,
                  lp.lectura_anterior,
                  lp.lectura_actual,
                  lp.valor_lectura,
                  lp.mes_lectura_calc,
                  lp.rn,
                  -- Conversión directa a fecha del 1er día de mes
                  (lp.mes_lectura_calc || '-01')::date AS mes_lectura_trunc,
                  (lp.max_mes_normal = c.mes_actual_str) AS ya_tomada_mes_actual,
                  CASE
                    WHEN lp.max_mes_normal IS NULL THEN c.mes_actual_date
                    WHEN ((lp.max_mes_normal || '-01')::date + INTERVAL '1 month')::date < c.mes_actual_date
                      THEN c.mes_actual_date
                    ELSE ((lp.max_mes_normal || '-01')::date + INTERVAL '1 month')::date
                  END AS mes_que_toca
                FROM lecturas_procesadas lp
                CROSS JOIN constantes c
                WHERE lp.rn <= 2
              ),
  
              ultimo_periodo AS (
                -- 4. Período filtrado únicamente para las acometidas que existen en top_lecturas
                SELECT DISTINCT ON (sl.acometida_id)
                  sl.acometida_id,
                  COALESCE(sl.fecha_inicio_periodo, c.hoy - INTERVAL '1 month')::date AS inicio,
                  COALESCE(sl.fecha_fin_periodo, c.hoy + INTERVAL '1 month')::date AS fin
                FROM siguiente_lectura sl
                CROSS JOIN constantes c
                WHERE ($1::text IS NULL OR sl.acometida_id = $1)
                  AND sl.acometida_id IN (SELECT DISTINCT acometida_id FROM top_lecturas)
                ORDER BY sl.acometida_id, sl.fecha_fin_periodo DESC NULLS LAST
              ),
  
              acometida_info AS (
                -- 5. Ejecutamos los JOINs de cliente, tarifa, PostGIS y vista cliente_contacto
                --    UNA SOLA VEZ por acometida (en lugar de duplicarlo para rn=1 y rn=2)
                SELECT
                  ac.acometida_id,
                  ac.direccion AS address,
                  ac.sector,
                  ac.cuenta AS account,
                  ac.numero_medidor AS meter_number,
                  ac.tarifa_id AS rate_id,
                  ac.tiene_fachada AS has_facade,
                  CASE
                    WHEN ac.coordenadas IS NOT NULL THEN
                      json_build_object('lat', ST_Y(ac.coordenadas), 'lng', ST_X(ac.coordenadas))
                    ELSE NULL
                  END AS connection_location,
                  c.cliente_id AS card_id,
                  COALESCE(ci.nombres || ' ' || ci.apellidos, e.razon_social) AS client_name,
                  cc.phones AS client_phones,
                  cc.correos AS client_emails,
                  ct.nombre AS rate_name,
                  cp.average_consumption,
                  cp.average_value,
                  est.id_estado AS connection_state_id,
                  est.nombre AS connection_state_name,
                  est.permite_lectura AS permit_reading
                FROM acometida ac
                LEFT JOIN cat_estados_acometida est ON ac.estado_id = est.id_estado
                LEFT JOIN cliente c ON c.cliente_id = ac.cliente_id
                LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
                LEFT JOIN empresa e ON e.ruc = c.cliente_id
                LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
                LEFT JOIN categoria ct ON ct.categoria_id = t.categoria_id
                LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
                LEFT JOIN cliente_contacto cc ON cc.cliente_id = c.cliente_id
                WHERE ($1::text IS NULL OR ac.acometida_id = $1)
                  AND ac.acometida_id IN (SELECT DISTINCT acometida_id FROM top_lecturas)
              )
  
              -- =========================================================================
              -- RESULTADO FINAL (Exactamente las 33 columnas intactas y con el mismo tipo)
              -- =========================================================================
              SELECT
                l.lectura_id AS "reading_id",
                l.fecha_lectura AS "previous_reading_date",
                l.hora_lectura AS "reading_time",
                ai.acometida_id AS "cadastral_key",
                ai.card_id AS "card_id",
                ai.client_name AS "client_name",
                ai.client_phones AS "client_phones",
                ai.client_emails AS "client_emails",
                ai.address AS address,
                l.lectura_anterior AS "previous_reading",
                l.lectura_actual AS "current_reading",
                l.valor_lectura AS "reading_value",
                ai.sector,
                ai.account AS account,
                ai.average_consumption AS "average_consumption",
                ai.average_value AS "average_value",
                ai.meter_number AS "meter_number",
                ai.rate_id AS "rate_id",
                ai.rate_name AS "rate_name",
  
                CASE
                  WHEN l.rn = 1
                    AND l.mes_que_toca = c.mes_actual_date
                    AND NOT COALESCE(l.ya_tomada_mes_actual, false)
                  THEN true
                  WHEN l.rn = 2 THEN true
                  ELSE false
                END AS "has_current_reading",
  
                l.mes_que_toca AS "next_month_to_take_debug",
                c.mes_actual_date AS "current_month_debug",
                COALESCE(l.ya_tomada_mes_actual, false) AS "already_taken_current_month_debug",
                l.mes_lectura_trunc AS "reading_month_debug",
                up.inicio AS "start_date_period",
                up.fin AS "end_date_period",
                COALESCE(c.hoy BETWEEN up.inicio AND up.fin, false) AS "in_period_debug",
                l.mes_lectura_calc AS "month_reading",
                ai.connection_state_id AS "connection_state_id",
                ai.connection_state_name AS "connection_state_name",
                ai.permit_reading AS "permit_reading",
                ai.connection_location AS "connection_location",
                ai.has_facade AS "has_facade"
  
              FROM top_lecturas l
              CROSS JOIN constantes c
              JOIN acometida_info ai ON ai.acometida_id = l.acometida_id
              LEFT JOIN ultimo_periodo up ON up.acometida_id = l.acometida_id
  
              ORDER BY l.acometida_id, l.mes_lectura_calc DESC, l.fecha_lectura DESC, l.hora_lectura DESC;
      `;

      // Si se envían varias claves en un array para sincronizar una ruta específica:
      if (hasKeys) {
        query = query
          .replace(
            '($1::text IS NULL OR l.acometida_id = $1)',
            'l.acometida_id = ANY($1::text[])',
          )
          .replace(
            '($1::text IS NULL OR sl.acometida_id = $1)',
            'sl.acometida_id = ANY($1::text[])',
          )
          .replace(
            '($1::text IS NULL OR ac.acometida_id = $1)',
            'ac.acometida_id = ANY($1::text[])',
          );
      }

      const params = hasKeys ? [filters.cadastralKeys] : [null];

      const result = await this.databaseService.query<ReadingInfoSQLResult>(
        query,
        params,
      );

      return result.map((value) =>
        ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingInfoModel(value),
      );
    } catch (error) {
      throw new RpcException({
        statusCode: 500,
        message: `Error en sincronización global de lecturas: ${error}`,
      });
    }
  }

  async findReadingBasicInfo(
    cadastralKey: string,
  ): Promise<ReadingBasicInfoModel[]> {
    const query: string = `
      SELECT
          l.lectura_id AS "reading_id",
          l.fecha_lectura AS "previous_reading_date",
          ac.acometida_id AS "cadastral_key",
          c.cliente_id AS "card_id",
          COALESCE(CONCAT(ci.nombres, ' ', ci.apellidos), e.razon_social) AS "client_name",
          ac.direccion AS address,
          l.lectura_anterior AS "previous_reading",
          l.lectura_actual AS "current_reading",
          ac.sector,
          ac.cuenta AS account,
          l.valor_lectura AS "reading_value",
          cp.average_consumption AS "average_consumption",
          ac.numero_medidor AS "meter_number",
          ac.tarifa_id AS "rate_id",
          ct.nombre AS "rate_name"
      FROM acometida ac
          LEFT JOIN cliente c ON ac.cliente_id = c.cliente_id
          LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
          LEFT JOIN empresa e ON e.ruc = c.cliente_id
          INNER JOIN lectura l ON l.acometida_id = ac.acometida_id
          INNER JOIN tarifa t on t.tarifa_id = ac.tarifa_id
          left join categoria ct on t.categoria_id = ct.categoria_id
          LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
          WHERE ac.acometida_id = ? AND l.fecha_lectura IS NOT NULL
          ORDER BY l.fecha_lectura DESC LIMIT 2;
    `;
    const result = await this.databaseService.query<ReadingBasicInfoSQLResult>(
      query,
      [cadastralKey],
    );
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingBasicInfoModel(r),
    );
  }

  async findReadingInfo(cadastralKey: string): Promise<ReadingInfoModel[]> {
    const query: string = `
      WITH ultima_lectura_valida AS (
        SELECT l.*
        FROM lectura l
        WHERE l.acometida_id = ?
          AND l.fecha_lectura IS NOT NULL
          AND l.novedad IS NOT NULL
          AND l.novedad NOT LIKE '%INICIAL AUTOMÁTICA%'
          AND l.novedad NOT LIKE '%CAMBIO MEDIDOR%'
        ORDER BY l.fecha_lectura DESC
        LIMIT 5
      ),
      ranked AS (
        SELECT
          *,
          ROW_NUMBER() OVER (PARTITION BY acometida_id ORDER BY fecha_lectura DESC) AS rn,
          DATE_FORMAT(fecha_lectura, '%Y-%m-01') AS mes_lectura_trunc
        FROM ultima_lectura_valida
      ),
      mes_actual AS (
        SELECT DATE_FORMAT(CURRENT_DATE, '%Y-%m-01') AS mes_hoy
      ),
      lectura_mes_actual_existe AS (
        SELECT
          EXISTS (
            SELECT 1
            FROM lectura l
            WHERE l.acometida_id = ?
              AND DATE_FORMAT(l.fecha_lectura, '%Y-%m-01') = DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
              AND l.novedad NOT LIKE '%INICIAL AUTOMÁTICA%'
              AND l.novedad NOT LIKE '%CAMBIO MEDIDOR%'
          ) AS ya_tomada_mes_actual
      ),
      proximo_mes_esperado AS (
        SELECT
          COALESCE(
            DATE_FORMAT(MAX(l.fecha_lectura) + INTERVAL 1 MONTH, '%Y-%m-01'),
            DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
          ) AS mes_que_toca
        FROM lectura l
        WHERE l.acometida_id = ?
          AND l.fecha_lectura IS NOT NULL
          AND l.novedad NOT LIKE '%INICIAL AUTOMÁTICA%'
          AND l.novedad NOT LIKE '%CAMBIO MEDIDOR%'
      ),
      periodo AS (
        SELECT
          COALESCE(sl.fecha_inicio_periodo, CURRENT_DATE - INTERVAL 1 MONTH) AS inicio,
          sl.fecha_siguiente_lectura AS fecha_mitad,
          COALESCE(sl.fecha_fin_periodo, CURRENT_DATE + INTERVAL 1 MONTH) AS fin
        FROM siguiente_lectura sl
        WHERE sl.acometida_id = ?
      ),
      lectura_en_periodo AS (
        SELECT
          p.inicio,
          p.fin,
          (CURRENT_DATE BETWEEN p.inicio AND p.fin) AS en_periodo,
          EXISTS (
            SELECT 1
            FROM lectura l2
            WHERE l2.acometida_id = ?
              AND l2.fecha_lectura >= COALESCE(p.fecha_mitad, p.inicio)
              AND l2.novedad NOT LIKE '%INICIAL AUTOMÁTICA%'
              AND l2.novedad NOT LIKE '%CAMBIO MEDIDOR%'
          ) AS ya_tomada_en_periodo_actual
        FROM periodo p
      )
      SELECT
        l.lectura_id AS "reading_id",
        l.fecha_lectura AS "previous_reading_date",
        l.hora_lectura AS "reading_time",
        ac.acometida_id AS "cadastral_key",
        c.cliente_id AS "card_id",
        COALESCE(CONCAT(ci.nombres, ' ', ci.apellidos), e.razon_social) AS "client_name",
        cc.phones AS "client_phones",
        cc.correos AS "client_emails",
        ac.direccion AS address,
        l.lectura_anterior AS "previous_reading",
        l.lectura_actual AS "current_reading",
        l.valor_lectura AS "reading_value",
        ac.sector,
        ac.cuenta AS account,
        cp.average_consumption AS "average_consumption",
        cp.average_value AS "average_value",
        ac.numero_medidor AS "meter_number",
        ac.tarifa_id AS "rate_id",
        ct.nombre AS "rate_name",
        CASE
          WHEN l.rn = 1
          AND pme.mes_que_toca = ma.mes_hoy
          AND NOT lmae.ya_tomada_mes_actual
          THEN true
          WHEN l.rn = 2 THEN true
          ELSE false
        END AS "has_current_reading",
        pme.mes_que_toca AS "next_month_to_take_debug",
        ma.mes_hoy AS "current_month_debug",
        lmae.ya_tomada_mes_actual AS "already_taken_current_month_debug",
        l.mes_lectura_trunc AS "reading_month_debug",
        lep.inicio AS "start_date_period",
        lep.fin AS "end_date_period",
        lep.en_periodo AS "in_period_debug",
        l.mes_lectura AS "month_reading",
        est.id_estado AS "connection_state_id",
        est.nombre AS "connection_state_name",
        est.descripcion AS "connection_state_description",
        est.permite_lectura AS "permit_reading"
      FROM ranked l
      CROSS JOIN proximo_mes_esperado pme
      CROSS JOIN mes_actual ma
      CROSS JOIN lectura_mes_actual_existe lmae
      CROSS JOIN periodo p
      CROSS JOIN lectura_en_periodo lep
      JOIN acometida ac ON ac.acometida_id = l.acometida_id
      JOIN cat_estados_acometida est ON ac.estado_id = est.id_estado
      LEFT JOIN cliente c ON c.cliente_id = ac.cliente_id
      LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
      LEFT JOIN empresa e ON e.ruc = c.cliente_id
      INNER JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
      LEFT JOIN categoria ct ON ct.categoria_id = t.categoria_id
      LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
      LEFT JOIN cliente_contacto cc ON cc.cliente_id = c.cliente_id
      WHERE l.rn <= 2
      ORDER BY l.fecha_lectura DESC;
    `;

    const result = await this.databaseService.query<ReadingInfoSQLResult>(
      query,
      [cadastralKey, cadastralKey, cadastralKey, cadastralKey, cadastralKey],
    );
    if (result.length === 0) {
      throw new RpcException({
        statusCode: statusCode.NOT_FOUND,
        message: `No readings found for cadastral key: ${cadastralKey}`,
      });
    }
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingInfoModel(r),
    );
  }

  async findReadingInfoForUpdated(
    cadastralKey: string,
    yearAndMonth?: string,
  ): Promise<ReadingInfoModel[]> {
    const query: string = /*sql*/ `
WITH target_mes AS (
  -- Convierte el parámetro $2 ('YYYY-MM') en fecha base de inicio de mes
  SELECT 
    to_date($2, 'YYYY-MM')::date AS mes_solicitado,
    (to_date($2, 'YYYY-MM') - INTERVAL '1 month')::date AS mes_anterior
),

ultima_lectura_valida AS (
  -- 1. Obtenemos la lectura del mes solicitado y la del mes anterior
  SELECT
    l.lectura_id,
    l.acometida_id,
    l.fecha_lectura,
    l.hora_lectura,
    l.lectura_anterior,
    l.lectura_actual,
    l.valor_lectura,
    l.mes_lectura
  FROM lectura l
  CROSS JOIN target_mes tm
  WHERE l.acometida_id = $1
    AND l.fecha_lectura IS NOT NULL
    AND l.novedad IS NOT NULL
    AND (
      l.mes_lectura = to_char(tm.mes_solicitado, 'YYYY-MM')
      OR l.mes_lectura = to_char(tm.mes_anterior, 'YYYY-MM')
      OR date_trunc('month', l.fecha_lectura)::date = tm.mes_solicitado
      OR date_trunc('month', l.fecha_lectura)::date = tm.mes_anterior
    )
  ORDER BY l.fecha_lectura DESC
  LIMIT 2
),

ranked AS (
  -- 2. Enumeramos: rn=1 (mes solicitado o más reciente) y rn=2 (mes anterior)
  SELECT
    *,
    ROW_NUMBER() OVER (PARTITION BY acometida_id ORDER BY fecha_lectura DESC) AS rn,
    date_trunc('month', fecha_lectura)::date AS mes_lectura_trunc
  FROM ultima_lectura_valida
),

mes_actual AS (
  -- 3. Fecha de control del mes en curso
  SELECT date_trunc('month', CURRENT_DATE)::date AS mes_hoy
),

lectura_mes_actual_existe AS (
  -- 4. Bandera: ¿Ya se digitó la lectura del mes en curso?
  SELECT
    EXISTS (
      SELECT 1
      FROM lectura l
      WHERE l.acometida_id = $1
        AND date_trunc('month', l.fecha_lectura)::date = date_trunc('month', CURRENT_DATE)::date
        AND l.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
        AND l.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
        AND l.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
    ) AS ya_tomada_mes_actual
),

proximo_mes_esperado AS (
  -- 5. Determinamos el mes teórico esperado
  SELECT
    CASE
      WHEN MAX(l.mes_lectura) IS NULL THEN date_trunc('month', CURRENT_DATE)::date
      WHEN (to_date(MAX(l.mes_lectura), 'YYYY-MM') + INTERVAL '1 month')::date < date_trunc('month', CURRENT_DATE)::date
      THEN date_trunc('month', CURRENT_DATE)::date
      ELSE (to_date(MAX(l.mes_lectura), 'YYYY-MM') + INTERVAL '1 month')::date
    END AS mes_que_toca
  FROM lectura l
  WHERE l.acometida_id = $1
    AND l.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
    AND l.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
    AND l.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
),

periodo AS (
  -- 6. Rangos de control de Siguiente Lectura
  SELECT
    COALESCE(sl.fecha_inicio_periodo, CURRENT_DATE - INTERVAL '1 month') AS inicio,
    sl.fecha_siguiente_lectura AS fecha_mitad,
    COALESCE(sl.fecha_fin_periodo, CURRENT_DATE + INTERVAL '1 month') AS fin
  FROM siguiente_lectura sl
  WHERE sl.acometida_id = $1
),

lectura_en_periodo AS (
  -- 7. Control secundario de periodo
  SELECT
    p.inicio,
    p.fin,
    (CURRENT_DATE BETWEEN p.inicio AND p.fin) AS en_periodo,
    EXISTS (
      SELECT 1
      FROM lectura l2
      WHERE l2.acometida_id = $1
        AND l2.fecha_lectura::date >= COALESCE(p.fecha_mitad, p.inicio)::date
        AND l2.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
        AND l2.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
        AND l2.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
    ) AS ya_tomada_en_periodo_actual
  FROM periodo p
)

-- ==========================================
-- RESULTADO FINAL EXACTO
-- ==========================================
SELECT
  l.lectura_id AS "reading_id",
  l.fecha_lectura AS "previous_reading_date",
  l.hora_lectura AS "reading_time",
  ac.acometida_id AS "cadastral_key",
  c.cliente_id AS "card_id",
  COALESCE(ci.nombres || ' ' || ci.apellidos, e.razon_social) AS "client_name",
  cc.phones AS "client_phones",
  cc.correos AS "client_emails",
  ac.direccion AS address,
  l.lectura_anterior AS "previous_reading",
  l.lectura_actual AS "current_reading",
  l.valor_lectura AS "reading_value",
  ac.sector,
  ac.cuenta AS account,
  cp.average_consumption AS "average_consumption",
  cp.average_value AS "average_value",
  ac.numero_medidor AS "meter_number",
  ac.tarifa_id AS "rate_id",
  ct.nombre AS "rate_name",

  -- Lógica de permisos de edición
  CASE
    WHEN l.rn = 1
        AND pme.mes_que_toca = ma.mes_hoy
        AND NOT COALESCE(lmae.ya_tomada_mes_actual, false)
    THEN true
    WHEN l.rn = 2 THEN true
    ELSE false
  END AS "has_current_reading",

  -- Campos de Auditoría / Debug
  pme.mes_que_toca AS "next_month_to_take_debug",
  ma.mes_hoy AS "current_month_debug",
  COALESCE(lmae.ya_tomada_mes_actual, false) AS "already_taken_current_month_debug",
  l.mes_lectura_trunc AS "reading_month_debug",
  lep.inicio AS "start_date_period",
  lep.fin AS "end_date_period",
  COALESCE(lep.en_periodo, false) AS "in_period_debug",
  l.mes_lectura AS "month_reading",
  est.id_estado AS "connection_state_id",
  est.nombre AS "connection_state_name",
  est.permite_lectura AS "permit_reading",
  CASE
    WHEN ac.coordenadas IS NOT NULL THEN
      json_build_object('lat', ST_Y(ac.coordenadas), 'lng', ST_X(ac.coordenadas))
    ELSE NULL
  END AS "connection_location"

FROM ranked l
CROSS JOIN proximo_mes_esperado pme
CROSS JOIN mes_actual ma
CROSS JOIN lectura_mes_actual_existe lmae
LEFT JOIN periodo p ON true
LEFT JOIN lectura_en_periodo lep ON true
JOIN acometida ac ON ac.acometida_id = l.acometida_id
LEFT JOIN cat_estados_acometida est ON ac.estado_id = est.id_estado
LEFT JOIN cliente c ON c.cliente_id = ac.cliente_id
LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
LEFT JOIN empresa e ON e.ruc = c.cliente_id
LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
LEFT JOIN categoria ct ON ct.categoria_id = t.categoria_id
LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
LEFT JOIN cliente_contacto cc ON cc.cliente_id = c.cliente_id

ORDER BY l.fecha_lectura DESC;
    `;

    const result = await this.databaseService.query<ReadingInfoSQLResult>(
      query,
      [cadastralKey, cadastralKey, cadastralKey, cadastralKey, cadastralKey],
    );
    if (result.length === 0) {
      throw new RpcException({
        statusCode: statusCode.NOT_FOUND,
        message: `No readings found for cadastral key: ${cadastralKey}`,
      });
    }
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingInfoModel(r),
    );
  }

  async verifyReadingIfExist(readingId: number): Promise<boolean> {
    const query: string = `SELECT 1 FROM lectura WHERE lectura_id = ? LIMIT 1`;
    const result = await this.databaseService.query(query, [readingId]);
    return result.length > 0;
  }

  async updateCurrentReading(
    readingId: number,
    reading: ReadingModel,
    updateUserId: UUID,
  ): Promise<ReadingModel | null> {
    return this.databaseService.transaction(async (client: IDatabaseClient) => {
      const updateQuery: string = `
        UPDATE lectura
        SET valor_lectura = ?,
            tasa_alcantarillado = ?,
            lectura_actual = ?,
            novedad = ?,
            tipo_novedad_lectura_id = ?
        WHERE lectura_id = ?;
      `;
      const updateParams = [
        reading.readingValue ?? 0,
        reading.sewerRate ?? 0,
        reading.currentReading ?? 0,
        reading.novelty ?? 'NO NOVELTY',
        reading.typeNoveltyReadingId ?? 1,
        readingId,
      ];

      const { affectedRows } = await client.execute(updateQuery, updateParams);
      if (affectedRows === 0) return null;

      await client.query(
        `INSERT INTO usuario_lectura(usuario_id, lectura_id, action_type_id) VALUES (?, ?, 2)`,
        [updateUserId, readingId],
      );

      const selectQuery = `
      SELECT
        lectura_id as "reading_id",
        acometida_id as "connection_id",
        fecha_lectura as "reading_date",
        hora_lectura as "reading_time",
        sector as "sector",
        cuenta as "account",
        clave_catastral as "cadastral_key",
        valor_lectura as "reading_value",
        tasa_alcantarillado as "sewer_rate",
        lectura_anterior as "previous_reading",
        lectura_actual as "current_reading",
        codigo_ingreso_renta as "rental_income_code",
        novedad as "novelty",
        codigo_ingreso as "income_code",
        codigo_lectura as "reading_code"
        FROM lectura WHERE lectura_id = ?`;
      const rows = await client.query<ReadingSQLResult>(selectQuery, [
        readingId,
      ]);

      return ReadingSQLAdapter.fromReadingSQLResultToReadingModel(rows[0]);
    });
  }

  async updateSpecialReading(
    readingId: number,
    reading: ReadingModel,
    auditData: ReadingAdjustmentModel,
  ): Promise<ReadingModel | null> {
    return this.databaseService.transaction(async (client: IDatabaseClient) => {
      const oldReadingQuery = `SELECT lectura_anterior, lectura_actual FROM lectura WHERE lectura_id = ?`;
      const oldReadingResult = await client.query<any>(oldReadingQuery, [
        readingId,
      ]);
      if (oldReadingResult.length === 0) return null;

      const lecturaAnteriorPrevia =
        Number(oldReadingResult[0].lectura_anterior) || 0;
      const lecturaActualPrevia =
        Number(oldReadingResult[0].lectura_actual) || 0;
      const consumoPrevio = lecturaActualPrevia - lecturaAnteriorPrevia;

      const lecturaAnteriorNueva = auditData.lecturaAnteriorNueva ?? 0;
      const lecturaActualNueva = auditData.lecturaActualNueva ?? 0;
      const consumoNuevo = lecturaActualNueva - lecturaAnteriorNueva;

      const updateQuery: string = `
        UPDATE lectura
        SET valor_lectura = ?,
            tasa_alcantarillado = ?,
            lectura_actual = ?,
            lectura_anterior = ?,
            novedad = ?,
            tipo_novedad_lectura_id = ?
        WHERE lectura_id = ?;
      `;
      const updateParams = [
        reading.readingValue ?? 0,
        reading.sewerRate ?? 0,
        reading.currentReading ?? 0,
        reading.previousReading ?? 0,
        reading.novelty ?? 'NO NOVELTY',
        reading.typeNoveltyReadingId ?? 1,
        readingId,
      ];

      const { affectedRows } = await client.execute(updateQuery, updateParams);
      if (affectedRows === 0) return null;

      await client.query(
        `INSERT INTO usuario_lectura(usuario_id, lectura_id, action_type_id) VALUES (?, ?, (SELECT id FROM cat_action_types cat where cat.code LIKE '%UPDATE%' LIMIT 1))`,
        [auditData.usuarioId, readingId],
      );

      const auditQuery = `
        INSERT INTO historial_ajuste_lectura (
          lectura_id, tipo_ajuste_id,
          lectura_anterior_previa, lectura_actual_previa, consumo_previo,
          lectura_anterior_nueva, lectura_actual_nueva, consumo_nuevo,
          justificacion, usuario_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
      await client.query(auditQuery, [
        readingId,
        auditData.tipoAjusteId,
        lecturaAnteriorPrevia,
        lecturaActualPrevia,
        consumoPrevio,
        lecturaAnteriorNueva,
        lecturaActualNueva,
        consumoNuevo,
        auditData.justificacion,
        auditData.usuarioId,
      ]);

      const selectQuery = `
      SELECT
        lectura_id as "reading_id",
        acometida_id as "connection_id",
        fecha_lectura as "reading_date",
        hora_lectura as "reading_time",
        sector as "sector",
        cuenta as "account",
        clave_catastral as "cadastral_key",
        valor_lectura as "reading_value",
        tasa_alcantarillado as "sewer_rate",
        lectura_anterior as "previous_reading",
        lectura_actual as "current_reading",
        codigo_ingreso_renta as "rental_income_code",
        novedad as "novelty",
        codigo_ingreso as "income_code",
        codigo_lectura as "reading_code"
        FROM lectura WHERE lectura_id = ?`;
      const rows = await client.query<ReadingSQLResult>(selectQuery, [
        readingId,
      ]);

      return ReadingSQLAdapter.fromReadingSQLResultToReadingModel(rows[0]);
    });
  }

  async createReading(
    reading: ReadingModel,
    creatorUserId: UUID,
  ): Promise<ReadingModel | null> {
    return this.databaseService.transaction(async (client: IDatabaseClient) => {
      const acometidaId = reading.connectionId;

      const pendQuery = `SELECT lectura_estado_id FROM lectura_estado WHERE codigo = 'PEND' LIMIT 1;`;
      const fuerQuery = `SELECT lectura_estado_id FROM lectura_estado WHERE codigo = 'FUER' LIMIT 1;`;
      const estadoAcometidaQuery = `
          SELECT est.permite_lectura, est.nombre AS estado_nombre
          FROM acometida ac
          JOIN cat_estados_acometida est ON ac.estado_id = est.id_estado
          WHERE ac.acometida_id = ?
          LIMIT 1;
      `;

      const [pendRows, fuerRows, estadoAcometidaRows] = await Promise.all([
        client.query<any>(pendQuery),
        client.query<any>(fuerQuery),
        client.query<any>(estadoAcometidaQuery, [acometidaId]),
      ]);

      if (estadoAcometidaRows.length === 0) {
        throw new RpcException({
          statusCode: statusCode.NOT_FOUND,
          message: `La acometida ${acometidaId} no existe o no tiene estado registrado.`,
        });
      }
      if (!estadoAcometidaRows[0].permite_lectura) {
        throw new RpcException({
          statusCode: statusCode.FORBIDDEN,
          message: `La acometida ${acometidaId} tiene estado "${estadoAcometidaRows[0].estado_nombre}" y no permite el ingreso de lecturas.`,
        });
      }

      const pendId = pendRows.length > 0 ? pendRows[0].lectura_estado_id : null;
      const fuerId = fuerRows.length > 0 ? fuerRows[0].lectura_estado_id : null;
      if (!pendId || !fuerId) {
        throw new RpcException({
          statusCode: statusCode.INTERNAL_SERVER_ERROR,
          message: `Estados PEND o FUER no encontrados.`,
        });
      }

      const timeZone = 'America/Guayaquil';
      const now = new Date();
      const zonedDate = toZonedTime(now, timeZone);
      const fechaLecturaInput = reading.readingDate ?? zonedDate;
      const mesLectura = zonedDate.toISOString().split('T')[0].slice(0, 7);
      const novedadInput = reading.novelty ?? 'LECTURA NORMAL';
      const observation = novedadInput.includes('LECTURA NORMAL')
        ? 'NORMAL'
        : novedadInput;
      const isEspecial =
        novedadInput.includes('INICIAL') ||
        novedadInput.includes('CAMBIO DE MEDIDOR');

      const countQuery = `
        SELECT 
          SUM(CASE WHEN novedad NOT LIKE '%INICIAL%' AND novedad NOT LIKE '%CAMBIO DE MEDIDOR%' THEN 1 ELSE 0 END) AS normales,
          SUM(CASE WHEN novedad LIKE '%INICIAL%' OR novedad LIKE '%CAMBIO DE MEDIDOR%' THEN 1 ELSE 0 END) AS especiales
        FROM lectura
        WHERE acometida_id = ?
          AND DATE_FORMAT(fecha_lectura, '%Y-%m') = ?
          AND lectura_estado_id IS NOT NULL;
      `;
      const countRows = await client.query<any>(countQuery, [
        acometidaId,
        mesLectura,
      ]);
      const normales = parseInt(countRows[0].normales || '0', 10);
      const especiales = parseInt(countRows[0].especiales || '0', 10);

      if (!isEspecial && normales >= 1) {
        throw new RpcException({
          statusCode: statusCode.CONFLICT,
          message: `Ya existe una lectura normal en ${mesLectura} para la acometida ${acometidaId}.`,
        });
      }
      if (isEspecial && especiales >= 2) {
        throw new RpcException({
          statusCode: statusCode.CONFLICT,
          message: `Máximo 2 lecturas especiales en ${mesLectura}.`,
        });
      }

      const avgQuery = `SELECT average_consumption, average_value FROM consumo_promedio WHERE acometida_id = ? LIMIT 1;`;
      const avgRows = await client.query<any>(avgQuery, [acometidaId]);
      const averageConsumption =
        avgRows.length > 0
          ? parseFloat(avgRows[0].average_consumption || '0')
          : 0;
      const averageValue =
        avgRows.length > 0 ? parseFloat(avgRows[0].average_value || '0') : 0;

      // <-- NUEVO: Obtener novedades dinámicas configuradas en la BD dentro de la transacción
      const noveltiesRows = await client.query<any>(`
            SELECT 
                tipo_novedad_lectura_id AS id,
                nombre AS title,
                descripcion AS description,
                min_porcentaje AS "minPercentage",
                max_porcentaje AS "maxPercentage",
                accion_recomendada AS "actionRecommended"
            FROM 
                tipo_novedad_lectura
            ORDER BY 
                tipo_novedad_lectura_id ASC;
          `);
      const calculatedNovelty = getTypeCurrentConsumption(
        reading.previousReading,
        reading.currentReading,
        averageConsumption,
        averageValue,
        noveltiesRows, // <-- Pasar las novedades obtenidas de la BD
      );

      const nextQuery = `SELECT fecha_inicio_periodo, fecha_fin_periodo FROM siguiente_lectura WHERE acometida_id = ?;`;
      const nextRows = await client.query<any>(nextQuery, [acometidaId]);

      let estadoId = pendId;
      let novedadFinal = calculatedNovelty.title;
      let observationFinal = observation;

      const hoy = new Date(fechaLecturaInput);
      hoy.setHours(0, 0, 0, 0);

      if (nextRows.length > 0) {
        const inicioDate = new Date(nextRows[0].fecha_inicio_periodo);
        const finDate = new Date(nextRows[0].fecha_fin_periodo);
        if (hoy < inicioDate || hoy > finDate) {
          estadoId = fuerId;
          observationFinal = observation || 'LECTURA FUERA DE PERIODO';
        }
      } else {
        estadoId = fuerId;
        observationFinal = observation || 'LECTURA SIN PERIODO DEFINIDO';
      }

      // Autogenerar sec_id y codigo_lectura (ya que MySQL no soporta 2 AUTO_INCREMENT ni triggers sobre la misma tabla insertada)
      const maxSecResult = await client.query<any>(
        'SELECT COALESCE(MAX(sec_id), 0) as max_sec FROM lectura;',
      );
      const nextSecId = Number(maxSecResult[0].max_sec) + 1;
      const codigoLectura = `L-EPAA-${String(nextSecId).padStart(12, '0')}`;

      const insertQuery = `
        INSERT INTO lectura(
          sec_id, codigo_lectura, acometida_id, fecha_lectura, hora_lectura, sector, cuenta, clave_catastral,
          valor_lectura, tasa_alcantarillado, lectura_anterior, lectura_actual,
          codigo_ingreso_renta, novedad, codigo_ingreso, tipo_novedad_lectura_id, lectura_estado_id, mes_lectura, observacion,ubicacion_captura
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
      `;

      const horaLectura =
        reading.readingTime ||
        new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          timeZone: 'America/Guayaquil',
          hour12: false,
        }).format(new Date());

      const params = [
        nextSecId,
        codigoLectura,
        acometidaId,
        fechaLecturaInput,
        horaLectura,
        reading.sector,
        reading.account,
        reading.cadastralKey,
        reading.readingValue ?? 0,
        reading.sewerRate ?? 0,
        reading.previousReading ?? 0,
        reading.currentReading ?? 0,
        reading.rentalIncomeCode ?? null,
        novedadFinal,
        reading.incomeCode ?? null,
        reading.typeNoveltyReadingId ?? 1,
        estadoId,
        mesLectura,
        observationFinal,
        reading.locationCapture ?? null,
      ];

      const { insertId } = await client.execute(insertQuery, params);

      const selectQuery = `
      SELECT 
        lectura_id as "reading_id",
        acometida_id as "connection_id",
        fecha_lectura as "reading_date",
        hora_lectura as "reading_time",
        sector as "sector",
        cuenta as "account",
        clave_catastral as "cadastral_key",
        valor_lectura as "reading_value",
        tasa_alcantarillado as "sewer_rate",
        lectura_anterior as "previous_reading",
        lectura_actual as "current_reading",
        codigo_ingreso_renta as "rental_income_code",
        novedad as "novelty",
        codigo_ingreso as "income_code",
        codigo_lectura as "reading_code"
      FROM lectura WHERE lectura_id = ?`;
      const selectRows = await client.query<any>(selectQuery, [insertId]);

      await client.query(
        `INSERT INTO usuario_lectura(usuario_id, lectura_id, action_type_id) VALUES (?, ?, 1)`,
        [creatorUserId, insertId],
      );

      return ReadingSQLAdapter.fromReadingSQLResultToReadingModel(
        selectRows[0],
      );
    });
  }

  async save(
    reading: ReadingModel,
    creatorUserId: UUID,
  ): Promise<ReadingModel> {
    const result = await this.createReading(reading, creatorUserId);
    if (!result) throw new Error('Failed to save reading');
    return result;
  }

  async findReadingHistoryByCadastralKey(
    cadastralKey: string,
    limit: number,
    offset: number,
  ): Promise<ReadingHistoryModel[]> {
    const query: string = `
      SELECT
          l.lectura_id AS reading_id,
          l.acometida_id AS connection_id,
          SUBSTRING(l.mes_lectura, 1, 4) AS reading_year,
          CASE SUBSTRING(l.mes_lectura, 6, 2)
              WHEN '01' THEN 'ENERO' WHEN '02' THEN 'FEBRERO' WHEN '03' THEN 'MARZO'
              WHEN '04' THEN 'ABRIL' WHEN '05' THEN 'MAYO' WHEN '06' THEN 'JUNIO'
              WHEN '07' THEN 'JULIO' WHEN '08' THEN 'AGOSTO' WHEN '09' THEN 'SEPTIEMBRE'
              WHEN '10' THEN 'OCTUBRE' WHEN '11' THEN 'NOVIEMBRE' WHEN '12' THEN 'DICIEMBRE'
              ELSE 'Mes inválido'
          END AS reading_month,
          l.fecha_lectura AS reading_date,
          l.hora_lectura AS reading_time,
          l.lectura_anterior AS previous_reading,
          l.lectura_actual AS current_reading,
          (l.lectura_actual - l.lectura_anterior) AS consumption,
          l.novedad AS observation
      FROM lectura l
      WHERE l.acometida_id = ?
        AND l.fecha_lectura IS NOT NULL
      ORDER BY l.fecha_lectura DESC
      LIMIT ? OFFSET ?;
    `;
    const result = await this.databaseService.query<ReadingHistorySQLResult>(
      query,
      [cadastralKey, limit, offset],
    );
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingHistoryModel(r),
    );
  }

  async findReadingDetailByCadastralKey(
    cadastralKey: string,
    dateRange: ReadingDateRange,
  ): Promise<ConnectionReadingDetail[]> {
    const query: string = /*sql*/ `
            SELECT
                l.lectura_id                                               AS reading_id,
                l.acometida_id                                             AS connection_id,
                ac.direccion                                               AS address,
                l.codigo_lectura                                           AS reading_code,
                c.cliente_id                                               AS "card_id",
                COALESCE(ci.nombres || ' ' || ci.apellidos, e.razon_social) AS "client_name",
                ac.numero_medidor                                          AS meter_number,
                substring(l.mes_lectura FROM 1 FOR 4)::integer             AS reading_year,
                CASE substring(l.mes_lectura FROM 6 FOR 2)::integer
                    WHEN 1  THEN 'ENERO'
                    WHEN 2  THEN 'FEBRERO'
                    WHEN 3  THEN 'MARZO'
                    WHEN 4  THEN 'ABRIL'
                    WHEN 5  THEN 'MAYO'
                    WHEN 6  THEN 'JUNIO'
                    WHEN 7  THEN 'JULIO'
                    WHEN 8  THEN 'AGOSTO'
                    WHEN 9  THEN 'SEPTIEMBRE'
                    WHEN 10 THEN 'OCTUBRE'
                    WHEN 11 THEN 'NOVIEMBRE'
                    WHEN 12 THEN 'DICIEMBRE'
                    ELSE 'Mes inválido'
                END                                                        AS reading_month_name,
                l.mes_lectura                                            AS reading_month,
                l.fecha_lectura                                             AS reading_date,
                l.hora_lectura                                              AS reading_time,
                l.lectura_anterior                                         AS previous_reading,
                l.lectura_actual                                           AS current_reading,
                (l.lectura_actual - l.lectura_anterior)                    AS consumption,
                l.novedad                                                  AS observation,
                l.valor_lectura                                            AS reading_value,
                CASE
                    WHEN l.ubicacion_captura IS NOT NULL THEN
                        json_build_object('lat', ST_Y(l.ubicacion_captura), 'lng', ST_X(l.ubicacion_captura))
                    ELSE NULL
                END                                                        AS "location_reading",
  
                -- 1. Usuario creador (objeto único)
                CASE
                    WHEN uc.usuario_id IS NOT NULL THEN
                        json_build_object(
                            'user_id', uc.usuario_id,
                            'username', uc.username,
                            'full_name', COALESCE(ec.nombres || ' ' || ec.apellidos, uc.username)
                        )
                    ELSE NULL
                END                                                        AS "created_by",
  
                -- 2. Usuarios que actualizaron (arreglo JSON)
                COALESCE(upd.updaters, '[]'::json)                         AS "updated_by",
  
                -- 3. Fotos de la lectura (arreglo JSON)
                COALESCE(ph.photos, '[]'::json)                            AS "photos",
                COALESCE(notes.observations, '[]'::json) AS observations
  
            FROM lectura l
            JOIN acometida ac ON ac.acometida_id = l.acometida_id
            LEFT JOIN cliente c ON c.cliente_id = ac.cliente_id
            LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
            LEFT JOIN empresa e ON e.ruc = c.cliente_id
  
            -- Creador único
            LEFT JOIN LATERAL (
                SELECT ul.usuario_id
                FROM public.usuario_lectura ul
                WHERE ul.lectura_id = l.lectura_id
                ORDER BY ul.usuario_lectura_id ASC
                LIMIT 1
            ) ruc ON true
            LEFT JOIN public.usuarios uc ON uc.usuario_id = ruc.usuario_id
            LEFT JOIN public.empleados ec ON ec.usuario_id = uc.usuario_id
  
            -- Múltiples actualizadores agrupados en JSON
            LEFT JOIN LATERAL (
                SELECT json_agg(
                    json_build_object(
                        'user_id', uu.usuario_id,
                        'username', uu.username,
                        'full_name', COALESCE(eu.nombres || ' ' || eu.apellidos, uu.username),
                        'updated_at', ul.created_at
                    )
                    ORDER BY ul.usuario_lectura_id ASC
                ) AS updaters
                FROM public.usuario_lectura ul
                JOIN public.usuarios uu ON uu.usuario_id = ul.usuario_id
                LEFT JOIN public.empleados eu ON eu.usuario_id = uu.usuario_id
                WHERE ul.lectura_id = l.lectura_id
                  AND ul.usuario_id IS DISTINCT FROM ruc.usuario_id
            ) upd ON true
  
            -- Fotos de la lectura agrupadas en JSON (ajusta nombre de tabla y columnas)
            LEFT JOIN LATERAL (
                SELECT json_agg(
                    json_build_object(
                        'photo_id', fl.foto_lectura_id,
                        'url', fl.imagen_url,              -- o ruta_archivo / image_url según tu tabla
                        'description', fl.descripcion,   -- opcional si tienes descripción/tipo de foto
                        'created_at', fl.created_at      -- opcional si guardas fecha de subida
                    )
                    ORDER BY fl.foto_lectura_id ASC
                ) AS photos
                FROM public.foto_lectura fl
                WHERE fl.lectura_id = l.lectura_id
            ) ph ON true
  
            -- Múltiples actualizadores agrupados en JSON
            LEFT JOIN LATERAL (
                SELECT json_agg(
                    json_build_object(
                        'observation_id', read_obs.observacion_id,
                        'title', obs.titulo_observacion,
                        'description', obs.detalle_observacion,
                        'created_at', obs.created_at
                    )
                    ORDER BY read_obs.observacion_lectura_id ASC
                ) AS observations
                FROM public.observacion obs
                JOIN public.observacion_lectura read_obs ON read_obs.observacion_id = obs.observacion_id
                WHERE read_obs.lectura_id = l.lectura_id
            ) notes ON true
  
            WHERE l.acometida_id = $1 AND TO_DATE(l.mes_lectura, 'YYYY-MM') BETWEEN TO_DATE($2, 'YYYY-MM') AND TO_DATE($3, 'YYYY-MM')
              AND l.fecha_lectura IS NOT NULL
              AND COALESCE(l.novedad, '')     !~* 'CAMBIO|INICIAL|MEDIDOR'
              AND COALESCE(l.observacion, '') !~* 'CAMBIO|INICIAL|MEDIDOR'
            ORDER BY TO_DATE(l.mes_lectura, 'YYYY-MM') DESC;
      `;
    const result =
      await this.databaseService.query<ConnectionReadingDetailSqlResult>(
        query,
        [cadastralKey, dateRange.fromMonth, dateRange.toMonth],
      );
    return ConnectionReadingDetailMapper.toDomainList(result);
  }

  async getAllReadingsImages(): Promise<ReadingImagesModel[]> {
    const query: string = `
      SELECT
          fl.clave_catastral AS cadastral_key,
          fl.lectura_id AS reading_id,
          l.lectura_anterior as previews_reading,
          l.lectura_actual AS current_reading,
          JSON_ARRAYAGG(fl.imagen_url) AS images,
          l.mes_lectura AS reading_month,
          SUBSTRING(l.mes_lectura, 1, 4) AS reading_year,
          CASE SUBSTRING(l.mes_lectura, 6, 2)
              WHEN '01' THEN 'ENERO' WHEN '02' THEN 'FEBRERO' WHEN '03' THEN 'MARZO'
              WHEN '04' THEN 'ABRIL' WHEN '05' THEN 'MAYO' WHEN '06' THEN 'JUNIO'
              WHEN '07' THEN 'JULIO' WHEN '08' THEN 'AGOSTO' WHEN '09' THEN 'SEPTIEMBRE'
              WHEN '10' THEN 'OCTUBRE' WHEN '11' THEN 'NOVIEMBRE' WHEN '12' THEN 'DICIEMBRE'
              ELSE 'Mes inválido'
          END AS reading_month_name,
          l.novedad AS novelty,
          (l.lectura_actual - l.lectura_anterior) as consumption,
          l.observacion AS observation
      FROM foto_lectura fl
      INNER JOIN lectura l ON l.clave_catastral = fl.clave_catastral AND l.lectura_id = fl.lectura_id
      GROUP BY fl.clave_catastral, fl.lectura_id, l.mes_lectura, l.lectura_anterior, l.lectura_actual, l.novedad, l.observacion
      ORDER BY fl.clave_catastral;
    `;
    const result =
      await this.databaseService.query<ReadingImagesSQLResult>(query);
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingImagesModel(r),
    );
  }

  async findReadingsImagesByCadastralKey(
    cadastralKey: string,
  ): Promise<ReadingImagesModel[]> {
    const query: string = `
      SELECT
          fl.clave_catastral AS cadastral_key,
          fl.lectura_id AS reading_id,
          l.lectura_anterior as previews_reading,
          l.lectura_actual AS current_reading,
          JSON_ARRAYAGG(fl.imagen_url) AS images,
          l.mes_lectura AS reading_month,
          SUBSTRING(l.mes_lectura, 1, 4) AS reading_year,
          CASE SUBSTRING(l.mes_lectura, 6, 2)
              WHEN '01' THEN 'ENERO' WHEN '02' THEN 'FEBRERO' WHEN '03' THEN 'MARZO'
              WHEN '04' THEN 'ABRIL' WHEN '05' THEN 'MAYO' WHEN '06' THEN 'JUNIO'
              WHEN '07' THEN 'JULIO' WHEN '08' THEN 'AGOSTO' WHEN '09' THEN 'SEPTIEMBRE'
              WHEN '10' THEN 'OCTUBRE' WHEN '11' THEN 'NOVIEMBRE' WHEN '12' THEN 'DICIEMBRE'
              ELSE 'Mes inválido'
          END AS reading_month_name,
          l.novedad AS novelty,
          (l.lectura_actual - l.lectura_anterior) as consumption,
          l.observacion AS observation
      FROM foto_lectura fl
      INNER JOIN lectura l ON l.clave_catastral = fl.clave_catastral AND l.lectura_id = fl.lectura_id
      WHERE fl.clave_catastral = ?
      GROUP BY fl.clave_catastral, fl.lectura_id, l.mes_lectura, l.lectura_anterior, l.lectura_actual, l.novedad, l.observacion
      ORDER BY fl.clave_catastral;
    `;
    const result = await this.databaseService.query<ReadingImagesSQLResult>(
      query,
      [cadastralKey],
    );
    return result.map((r) =>
      ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingImagesModel(r),
    );
  }

  async getPendingReadingsByMonth(
    dateMonth: string,
    sector?: number | number[] | null,
  ): Promise<PendingReadingConnectionModel[]> {
    const dateMonthFormatted = dateMonth.replace('/', '-');
    const params: any[] = [dateMonthFormatted];
    let sectorClause = '';
    if (sector != null) {
      const sectors = Array.isArray(sector) ? sector : [sector];
      sectorClause = `AND ac.sector IN (${sectors.map(() => '?').join(',')})`;
      params.push(...sectors);
    }

    const query = `
      SELECT ac.acometida_id AS cadastral_key,
      ac.numero_medidor AS meter_number,
      ac.direccion AS address,
      ac.sector,
      ac.cuenta AS account,
      ac.tarifa_id AS rate_id,
      ac.estado,
      ct.nombre AS rate_name,
      COALESCE(CONCAT(ci.nombres, ' ', ci.apellidos), e.razon_social, 'Sin nombre') AS client_name,
      c.cliente_id AS card_id,
      cp.average_consumption AS average_consumption,
      JSON_ARRAY() as customers_emails, JSON_ARRAY() as customers_phones
      FROM acometida ac
      LEFT JOIN cliente c ON ac.cliente_id = c.cliente_id
      LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
      LEFT JOIN empresa e ON e.ruc = c.cliente_id
      LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
      LEFT JOIN categoria ct ON t.categoria_id = ct.categoria_id
      LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
      WHERE NOT EXISTS (SELECT 1 FROM lectura l WHERE l.acometida_id = ac.acometida_id AND DATE_FORMAT(l.fecha_lectura, '%Y-%m') = ?) ${sectorClause} AND ac.estado_id = 1;
    `;
    const result =
      await this.databaseService.query<PendingReadingConnectionSQLResult>(
        query,
        params,
      );
    return result.map((r) =>
      ReadingSQLAdapter.fromPendingReadingConnectionPostgreSQLResultToPendingReadingConnectionModel(
        r,
      ),
    );
  }

  async getTakenReadingsByMonth(
    dateMonth: string,
    sector?: number | number[] | null,
    userId?: string | null,
  ): Promise<TakenReadingConnectionModel[]> {
    const dateMonthFormatted = dateMonth.replace('/', '-');
    const params: any[] = [dateMonthFormatted];
    let sectorClause = '';
    if (sector != null) {
      const sectors = Array.isArray(sector) ? sector : [sector];
      sectorClause = `AND ac.sector IN (${sectors.map(() => '?').join(',')})`;
      params.push(...sectors);
    }

    let userIdClause = '';
    if (userId) {
      userIdClause = `AND u_creador.cedula = ?`;
      params.push(userId);
    }

    const query = /*sql*/ `
      SELECT
        l.lectura_id AS reading_id,
        l.fecha_lectura AS reading_date,
        ac.acometida_id AS cadastral_key,
        ac.numero_medidor AS meter_number,
        ac.direccion AS address,
        ac.sector,
        ac.cuenta AS account,
        COALESCE(CONCAT(ci.nombres, ' ', ci.apellidos), e.razon_social, 'Sin nombre') AS client_name,
        c.cliente_id AS card_id,
        l.lectura_anterior AS previous_reading,
        l.lectura_actual AS current_reading,
        l.valor_lectura AS reading_value,
        (l.lectura_actual - l.lectura_anterior) AS calculated_consumption,
        cp.average_consumption AS average_consumption,
        ct.nombre AS rate_name,
        l.tipo_novedad_lectura_id AS reading_type_id,
        l.novedad AS reading_type_name,
        l.novedad AS novelty,
        l.codigo_lectura AS reading_code,
        -- Información del usuario creador/recolector
        u_creador.cedula AS creator_card_id,
        u_creador.nombres AS creator_first_name,
        u_creador.apellidos AS creator_last_name,

        -- Información del usuario actualizador (si aplica)
        u_actualizador.cedula AS updater_card_id,
        u_actualizador.nombres AS updater_first_name,
        u_actualizador.apellidos AS updater_last_name
        FROM acometida ac
        INNER JOIN lectura l ON l.acometida_id = ac.acometida_id
        LEFT JOIN cliente c ON ac.cliente_id = c.cliente_id
        LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
        LEFT JOIN empresa e ON e.ruc = c.cliente_id
        LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
        LEFT JOIN categoria ct ON t.categoria_id = ct.categoria_id
        LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id

        -- Join específico para obtener el USUARIO CREADOR
        LEFT JOIN usuario_lectura ulc ON l.lectura_id = ulc.lectura_id
                                    AND ulc.action_type_id = 1 -- Sustituir por el ID/Código de la acción "CREAR/REGISTRAR"
        LEFT JOIN cat_action_types act_c ON act_c.id = ulc.action_type_id
        LEFT JOIN empleados u_creador ON u_creador.usuario_id = ulc.usuario_id

        -- Join específico para obtener el USUARIO ACTUALIZADOR / MODIFICADOR
        LEFT JOIN usuario_lectura ulu ON l.lectura_id = ulu.lectura_id
                                    AND ulu.action_type_id = 2 -- Sustituir por el ID/Código de la acción "ACTUALIZAR/EDITAR"
        LEFT JOIN cat_action_types act_u ON act_u.id = ulu.action_type_id
        LEFT JOIN empleados u_actualizador ON u_actualizador.usuario_id = ulu.usuario_id
      WHERE DATE_FORMAT(l.fecha_lectura, '%Y-%m') = ? 
        -- AND l.novedad NOT IN ('NORMAL', 'LECTURA NORMAL')
        ${sectorClause}
        ${userIdClause};
    `;
    const result =
      await this.databaseService.query<TakenReadingConnectionSQLResult>(
        query,
        params,
      );
    return result.map((r) =>
      ReadingSQLAdapter.fromTakenReadingConnectionPostgreSQLResultToTakenReadingConnectionModel(
        r,
      ),
    );
  }

  async getTakenReadingEstimatesOrAverage(
    dateMonth: string,
    sector?: number | number[] | null,
    userId?: string | null,
  ): Promise<TakenReadingConnectionModel[]> {
    return this.getTakenReadingsByMonth(dateMonth, sector, userId);
  }

  async getReadingByNovelty(
    dateMonth: string,
    novelty?: string,
    sector?: number,
    userId?: string | null,
  ): Promise<ReadingNoveltyModel[]> {
    const dateMonthFormatted = dateMonth.replace('/', '-');

    // 1. Iniciamos SOLO con el mes, que es el primer '?' obligatorio en tu WHERE
    const params: any[] = [dateMonthFormatted];

    // 2. Procesamos la Novedad PRIMERO, porque en tu WHERE va antes que el sector
    let noveltyCondition = '';
    // Usamos if (novelty) para descartar automáticamente null, undefined y strings vacíos ('')
    if (novelty) {
      noveltyCondition = `AND l.novedad = ?`;
      params.push(novelty);
    } else {
      noveltyCondition = `AND l.novedad IS NOT NULL`;
    }

    // 3. Procesamos el Sector DESPUÉS, porque en tu WHERE va al final
    let sectorClause = '';
    if (sector != null) {
      if (isNaN(Number(sector))) {
        throw new RpcException({
          statusCode: statusCode.BAD_REQUEST, // Ajusta tu statusCode
          message: `El sector debe ser un número válido.`,
        });
      }
      sectorClause = `AND ac.sector = ?`;
      params.push(Number(sector));
    }

    let userIdClause = '';
    if (userId) {
      userIdClause = `AND u_creador.cedula = ?`;
      params.push(userId);
    }

    const query = /*sql*/ `
      SELECT
        l.lectura_id AS                       reading_id,
        l.fecha_lectura AS                    reading_date,
        l.mes_lectura AS                      reading_month,
        l.hora_lectura AS                     reading_time,
        ac.acometida_id AS                    cadastral_key,
        ac.numero_medidor AS                  meter_number,
        ac.direccion AS                       address,
        ac.sector,
        ac.cuenta AS                          account,
        COALESCE(CONCAT(ci.nombres, ' ', ci.apellidos), e.razon_social, 'Sin nombre') AS client_name,
        c.cliente_id AS                       card_id,
        l.lectura_anterior AS                 previous_reading,
        l.lectura_actual AS                   current_reading,
        l.valor_lectura AS                    reading_value,
        (l.lectura_actual - l.lectura_anterior) AS calculated_consumption,
        cp.average_consumption AS             average_consumption,
        ct.nombre AS                          rate_name,
        l.tipo_novedad_lectura_id AS          reading_type_id,
        l.novedad AS                          reading_type_name,
        l.novedad AS                          novelty,
        tnl.tipo_novedad_lectura_id AS        novelty_type_id,
        tnl.nombre AS                         novelty_type_name,
        tnl.descripcion AS                    novelty_type_description,
        JSON_ARRAYAGG(fl.imagen_url) AS       images,
        l.codigo_lectura AS                   reading_code,
        -- Información del usuario creador/recolector
        u_creador.cedula AS creator_card_id,
        u_creador.nombres AS creator_first_name,
        u_creador.apellidos AS creator_last_name,

        -- Información del usuario actualizador (si aplica)
        u_actualizador.cedula AS updater_card_id,
        u_actualizador.nombres AS updater_first_name,
        u_actualizador.apellidos AS updater_last_name
      FROM acometida ac
      INNER JOIN lectura l ON l.acometida_id = ac.acometida_id
      LEFT JOIN cliente c ON ac.cliente_id = c.cliente_id
      LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
      LEFT JOIN empresa e ON e.ruc = c.cliente_id
      LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
      LEFT JOIN categoria ct ON t.categoria_id = ct.categoria_id
      LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
      LEFT JOIN tipo_novedad_lectura tnl ON tnl.tipo_novedad_lectura_id = l.tipo_novedad_lectura_id
      LEFT JOIN foto_lectura fl ON fl.lectura_id = l.lectura_id AND fl.clave_catastral = ac.acometida_id
        -- Join específico para obtener el USUARIO CREADOR
        LEFT JOIN usuario_lectura ulc ON l.lectura_id = ulc.lectura_id
                                    AND ulc.action_type_id = 1 -- Sustituir por el ID/Código de la acción "CREAR/REGISTRAR"
        LEFT JOIN cat_action_types act_c ON act_c.id = ulc.action_type_id
        LEFT JOIN empleados u_creador ON u_creador.usuario_id = ulc.usuario_id

        -- Join específico para obtener el USUARIO ACTUALIZADOR / MODIFICADOR
        LEFT JOIN usuario_lectura ulu ON l.lectura_id = ulu.lectura_id
                                    AND ulu.action_type_id = 2 -- Sustituir por el ID/Código de la acción "ACTUALIZAR/EDITAR"
        LEFT JOIN cat_action_types act_u ON act_u.id = ulu.action_type_id
        LEFT JOIN empleados u_actualizador ON u_actualizador.usuario_id = ulu.usuario_id
      WHERE l.mes_lectura = ? 
        ${noveltyCondition} 
        ${sectorClause}
        ${userIdClause}
      GROUP BY l.lectura_id, ac.acometida_id, ac.numero_medidor, ac.direccion, ac.sector, ac.cuenta, c.cliente_id, ci.nombres, ci.apellidos, e.razon_social, l.lectura_anterior, l.lectura_actual, l.valor_lectura, cp.average_consumption, ct.nombre, l.tipo_novedad_lectura_id, l.novedad, tnl.tipo_novedad_lectura_id, tnl.nombre, tnl.descripcion, u_creador.cedula, u_creador.nombres, u_creador.apellidos, u_actualizador.cedula, u_actualizador.nombres, u_actualizador.apellidos, l.codigo_lectura
      ORDER BY l.fecha_lectura DESC;
    `;

    const result = await this.databaseService.query<ReadingNoveltySQLResult>(
      query,
      params,
    );

    return result.map((r) =>
      ReadingSQLAdapter.fromReadingNoveltySQLResultToReadingNoveltyModel(r),
    );
  }

  async calculateReadingValue(
    cadastralKey: string,
    consumptionM3: number,
  ): Promise<CalculateReadingValueModel> {
    try {
      console.log('========== [calculateReadingValue] INICIO ==========');
      console.log(
        `[1] Parámetros recibidos → cadastralKey: "${cadastralKey}", consumptionM3: ${consumptionM3}`,
      );

      // Helper para construir el modelo de respuesta de forma segura
      const buildData = (
        overrides: Partial<{
          waterConsumptionValue: number;
          baseRate: number;
          rateName: string;
          sewerageValue: number;
          others: number;
          additionalCost: number;
          fixedRatePerM3: number;
          total: number;
        }> = {},
      ): CalculateReadingValueModel => {
        const data = {
          cadastralKey,
          consumption: consumptionM3,
          waterConsumptionValue: 0,
          baseRate: 0,
          rateName: '',
          sewerageValue: 0,
          others: 0,
          additionalCost: 0,
          fixedRatePerM3: 0,
          total: 0,
          ...overrides,
        };
        console.log('[buildData] Objeto data construido:', data);
        return new CalculateReadingValueModel(data);
      };

      // 1. Validación inicial de consumo negativo (antes de cualquier query)
      if (consumptionM3 < 0) {
        console.warn(
          `[1.1] Consumo negativo detectado (${consumptionM3}). Se retorna data en ceros.`,
        );
        console.log(
          '========== [calculateReadingValue] FIN (consumo negativo) ==========',
        );
        return buildData();
      }
      console.log(`[1.2] Consumo válido (>= 0). Continuando...`);

      const resultAcometida: RateConnectionModel =
        await this.getRateConnection(cadastralKey);
      console.log(
        `[2.2] Resultado queryAcometida (filas: ${resultAcometida ? 1 : 0}):`,
        resultAcometida,
      );

      if (!resultAcometida) {
        console.warn(
          `[2.3] No se encontró acometida para la clave catastral: ${cadastralKey}`,
        );
        console.log(
          '========== [calculateReadingValue] FIN (sin acometida) ==========',
        );
        return buildData();
      }

      const tarifa: number = Number(resultAcometida.categoryId);
      // nombre puede no venir en el SELECT actual; se usa de forma segura
      const rateName: string = resultAcometida.categoryName;
      console.log(
        `[2.4] categoria_id (tarifa) obtenida: ${tarifa} (raw: ${resultAcometida.categoryId}), rateName: "${rateName}"`,
      );

      const resultTarifas: RateRangeModel[] = await this.getRateRange(tarifa);
      console.log(
        `[3.2] Resultado queryTarifas (filas: ${resultTarifas.length}):`,
        resultTarifas,
      );

      if (resultTarifas.length === 0) {
        console.warn(
          `[3.3] No se encontraron rangos para la tarifa: ${tarifa}`,
        );
        console.log(
          '========== [calculateReadingValue] FIN (sin rangos) ==========',
        );
        return buildData({ rateName });
      }

      // 4. Inicializar variables de rango
      let min = 0;
      let max = 0;
      let bas = 0;
      let adic = 0;
      let bMinimo = 0;
      let bMaximo = 0;

      bMinimo = resultTarifas[0].min;
      bMaximo = resultTarifas[resultTarifas.length - 1].max;

      for (let i = 0; i < resultTarifas.length; i++) {
        const row = resultTarifas[i];
        const minimo = Number(row.min);
        const maximo = Number(row.max);

        if (consumptionM3 >= minimo && consumptionM3 <= maximo) {
          min = minimo;
          max = maximo;
          bas = Number(row.base);
          adic = Number(row.additional);

          break;
        } else {
          console.log(
            `  [5.${i + 1}.✗] No coincide (consumptionM3 ${consumptionM3} no está entre ${minimo} y ${maximo})`,
          );
        }
      }

      // 6. Validar si se encontró un rango
      if (bas === 0) {
        return buildData({ rateName });
      }

      // 7. Cálculo final
      let valorPagar: number;

      if (consumptionM3 >= 0 && consumptionM3 <= 10) {
        valorPagar = bas;
      } else {
        const m3Adicionales = consumptionM3 - (min - 1);
        valorPagar = bas + m3Adicionales * adic;
      }
      // 9. Retornar data completa con todos los valores calculados
      return buildData({
        waterConsumptionValue: valorPagar,
        baseRate: bas,
        rateName,
        sewerageValue: 0,
        others: 0,
        additionalCost: adic,
        fixedRatePerM3: adic,
        total: valorPagar,
      });
    } catch (error) {
      throw error;
    }
  }

  async getRateConnection(cadastralKey: string): Promise<RateConnectionModel> {
    try {
      const query = /*sql*/ `
        SELECT cat.categoria_id AS "categoryId", cat.nombre AS "categoryName" FROM acometida a
          INNER JOIN tarifa t
          ON a.tarifa_id = t.tarifa_id
          INNER JOIN categoria cat ON cat.categoria_id = t.categoria_id
          WHERE acometida_id = $1;
        `;
      const result = await this.databaseService.query<RateConnectionModel>(
        query,
        [cadastralKey],
      );
      return result[0];
    } catch (error) {
      console.error('[ERROR] Error al obtener RateConnection:', error);
      throw error;
    }
  }

  async getRateRange(tarifaId: number): Promise<RateRangeModel[]> {
    try {
      const query = /*sql*/ `
        SELECT
            minimo AS "min",
            maximo AS "max",
            base AS "base",
            adicional AS "additional"
        FROM valor_tarifa
        WHERE id_categoria = $1
        ORDER BY minimo ASC;
        `;
      const result = await this.databaseService.query<RateRangeModel>(query, [
        tarifaId,
      ]);
      return result;
    } catch (error) {
      console.error('[ERROR] Error al obtener RateRange:', error);
      throw error;
    }
  }

  async getBillingConceptValidity(): Promise<BillingConceptValidity[]> {
    try {
      const query = /*sql*/ `
          SELECT
              cc.id_concepto        AS "conceptId",
              cc.codigo             AS "code",
              cc.nombre             AS "name",
              cc.descripcion        AS "description",
              vcc.valor_default     AS "defaultValue",
              vcc.activo            AS "isActive",
              vcc.porcentaje_agua   AS "waterPercentage"
          FROM concepto_cobro cc
          INNER JOIN vigencia_concepto_cobro vcc
              ON cc.id_concepto = vcc.concepto_cobro_id
          WHERE vcc.activo IS TRUE;
        `;
      const result = await this.databaseService.query<BillingConceptValidity>(
        query,
        [],
      );
      return result;
    } catch (error) {
      console.error('[ERROR] Error al obtener BillingConceptValidity:', error);
      throw error;
    }
  }

  async getActiveBenefitsByCadastralKey(
    _cadastralKey: string,
  ): Promise<ConnectionBenefitModel[]> {
    return [];
  }

  async getMapGeojsonByDayAndByUser(
    date: string,
    userId?: string,
  ): Promise<MapRouteFeatureCollection> {
    try {
      const params: any[] = [date];
      let userIdClause = '';
      if (userId) {
        userIdClause = `AND u.usuario_id = $2`;
        params.push(userId);
      }

      const query = /*sql*/ `
          WITH lecturas_ordenadas AS (
              SELECT
                  l.lectura_id,
                  l.acometida_id,
                  l.clave_catastral,
                  l.hora_lectura,
                  l.fecha_lectura,
                  l.novedad,
                  l.ubicacion_captura,
                  a.coordenadas,
                  u.usuario_id,
                  emp.cedula,
                  -- Numeramos las lecturas cronológicamente (1, 2, 3...)
                  ROW_NUMBER() OVER(ORDER BY l.fecha_lectura ASC) AS orden,
                  -- Contamos el total para poder detectar cuál es la última
                  COUNT(*) OVER() AS total_lecturas
              FROM lectura l
              JOIN acometida a ON l.acometida_id = a.acometida_id
              LEFT JOIN usuario_lectura u on u.lectura_id = l.lectura_id
              LEFT JOIN empleados emp on emp.usuario_id = u.usuario_id
              WHERE l.ubicacion_captura IS NOT NULL
                AND a.coordenadas IS NOT NULL
                AND DATE(l.fecha_lectura) = $1
                ${userIdClause}
                -- AND l.sector = 1
                -- AND U.usuario_id = '9d131562-c443-43c1-af24-2a20356c44a4'
          )
          SELECT json_build_object(
              'type', 'FeatureCollection',
              'features', (
                  SELECT json_agg(feature)
                  FROM (
  
                      -- 1. LINESTRING: La ruta del lector (Línea Roja)
                      SELECT json_build_object(
                          'type', 'Feature',
                          'geometry', ST_AsGeoJSON(ST_MakeLine(ubicacion_captura ORDER BY fecha_lectura))::json,
                          'properties', json_build_object('tipo', 'ruta_lector', 'stroke', '#ff0000', 'stroke-width', 2)
                      ) AS feature
                      FROM lecturas_ordenadas
  
                      UNION ALL
  
                      -- 2. POINTS: Medidores/Casas (Puntos Azules)
                      SELECT json_build_object(
                          'type', 'Feature',
                          'geometry', ST_AsGeoJSON(coordenadas)::json,
                          'properties', json_build_object(
                              'tipo', 'medidor',
                              'clave_catastral', acometida_id,
                              'marker-color', '#0000ff'
                          )
                      )
                      FROM lecturas_ordenadas
  
                      UNION ALL
  
                      -- 3. POINTS: Capturas de las lecturas (Puntos Verdes, Inicial Negro, Final Naranja)
                      SELECT json_build_object(
                          'type', 'Feature',
                          'geometry', ST_AsGeoJSON(ubicacion_captura)::json,
                          'properties', json_build_object(
                              'tipo', CASE
                                          WHEN orden = 1 THEN 'punto_inicio'
                                          WHEN orden = total_lecturas THEN 'punto_final'
                                          ELSE 'captura'
                                      END,
                              'orden_visita', orden,
                              'es_inicio', orden = 1,
                              'es_fin', orden = total_lecturas,
                              'clave_catastral', clave_catastral,
                              'hora_lectura', hora_lectura,
                              'usuario_lectura', cedula,
                              'novedad', novedad,
                              'marker-color', CASE
                                                  WHEN orden = 1 THEN '#000000' -- Negro para el Inicio
                                                  WHEN orden = total_lecturas THEN '#ff9900' -- Naranja para el Fin
                                                  ELSE '#008000' -- Verde para los demás
                                              END,
                              'marker-size', CASE
                                                  WHEN orden = 1 OR orden = total_lecturas THEN 'medium'
                                                  ELSE 'small'
                                            END
                          )
                      )
                      FROM lecturas_ordenadas
  
                  ) AS todas_las_geometrias
              )
          ) AS map_geojson;
        `;

      const result = await this.databaseService.query<{
        geojson: MapRouteFeatureCollection;
      }>(query, params);
      return result[0]?.geojson || { type: 'FeatureCollection', features: [] };
    } catch (error) {
      console.error('Error fetching map geojson:', error);
      throw error;
    }
  }

  async getDetailedReadingInfoByCadastralKey(
    cadastralKey: string,
    yearAndMonth: string,
  ): Promise<ReadingDetailedModel | null> {
    try {
      const query = /*sql*/ `
WITH vars AS (
    -- 0. AQUI DEFINES TU VARIABLE
    SELECT $1::varchar(10) AS cadastralKey,
           $2::varchar(7) AS yearAndMonth
),
ultima_lectura_valida AS (
    -- 1. Traemos la última lectura (añadidos novedad y observacion)
    SELECT
      l.lectura_id,
      l.acometida_id,
      l.fecha_lectura,
      l.hora_lectura,
      l.lectura_anterior,
      l.lectura_actual,
      l.valor_lectura,
      l.mes_lectura,
      l.novedad,      -- << Añadido para mostrar en el SELECT final
      l.observacion,  -- << Añadido para mostrar en el SELECT final
      date_trunc('month', l.fecha_lectura)::date AS mes_lectura_trunc,
      l.ubicacion_captura
    FROM lectura l
    WHERE l.acometida_id = (SELECT cadastralKey FROM vars)
      AND l.mes_lectura = (SELECT yearAndMonth FROM vars)
    ORDER BY l.fecha_lectura DESC
    LIMIT 1
),
mes_actual AS (
    SELECT date_trunc('month', CURRENT_DATE)::date AS mes_hoy
),
lectura_mes_actual_existe AS (
    SELECT
      EXISTS (
        SELECT 1 FROM lectura l
        WHERE l.acometida_id = (SELECT cadastralKey FROM vars)
          AND date_trunc('month', l.fecha_lectura)::date = date_trunc('month', CURRENT_DATE)::date
          AND l.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
          AND l.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
          AND l.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
          AND l.mes_lectura = (SELECT yearAndMonth FROM vars)
      ) AS ya_tomada_mes_actual
),
proximo_mes_esperado AS (
    SELECT
      CASE
        WHEN MAX(l.mes_lectura) IS NULL THEN date_trunc('month', CURRENT_DATE)::date
        WHEN (to_date(MAX(l.mes_lectura), 'YYYY-MM') + INTERVAL '1 month')::date < date_trunc('month', CURRENT_DATE)::date
        THEN date_trunc('month', CURRENT_DATE)::date
        ELSE (to_date(MAX(l.mes_lectura), 'YYYY-MM') + INTERVAL '1 month')::date
      END AS mes_que_toca
    FROM lectura l
    WHERE l.acometida_id = (SELECT cadastralKey FROM vars)
      AND l.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
      AND l.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
      AND l.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
      AND l.mes_lectura = (SELECT yearAndMonth FROM vars)
),
periodo AS (
    SELECT
      COALESCE(sl.fecha_inicio_periodo, CURRENT_DATE - INTERVAL '1 month') AS inicio,
      sl.fecha_siguiente_lectura AS fecha_mitad,
      COALESCE(sl.fecha_fin_periodo, CURRENT_DATE + INTERVAL '1 month') AS fin
    FROM siguiente_lectura sl
    WHERE sl.acometida_id = (SELECT cadastralKey FROM vars)
),
lectura_en_periodo AS (
    SELECT
      p.inicio,
      p.fin,
      (CURRENT_DATE BETWEEN p.inicio AND p.fin) AS en_periodo,
      EXISTS (
        SELECT 1 FROM lectura l2
        WHERE l2.acometida_id = (SELECT cadastralKey FROM vars)
          AND l2.fecha_lectura::date >= COALESCE(p.fecha_mitad, p.inicio)::date
          AND l2.novedad NOT ILIKE '%INICIAL AUTOMÁTICA%'
          AND l2.novedad NOT ILIKE '%CAMBIO MEDIDOR%'
          AND l2.novedad NOT ILIKE '%CAMBIO DE MEDIDOR%'
          AND l2.mes_lectura = (SELECT yearAndMonth FROM vars)
      ) AS ya_tomada_en_periodo_actual
    FROM periodo p
)

-- ==========================================
-- RESULTADO FINAL CON IMÁGENES Y CÁLCULOS
-- ==========================================
SELECT
  l.lectura_id AS "reading_id",
  l.fecha_lectura AS "previous_reading_date",
  l.hora_lectura AS "reading_time",
  ac.acometida_id AS "cadastral_key",
  c.cliente_id AS "card_id",
  COALESCE(ci.nombres || ' ' || ci.apellidos, e.razon_social) AS "client_name",
  cc.phones AS "client_phones",
  cc.correos AS "client_emails",
  ac.direccion AS address,
  l.lectura_anterior AS "previous_reading",
  l.lectura_actual AS "current_reading",
  l.valor_lectura AS "reading_value",
  ac.sector,
  ac.cuenta AS account,
  cp.average_consumption AS "average_consumption",
  cp.average_value AS "average_value",
  ac.numero_medidor AS "meter_number",
  ac.tarifa_id AS "rate_id",
  ct.nombre AS "rate_name",

  -- ==========================================
  -- 📸 IMÁGENES Y CAMPOS SOLICITADOS
  -- ==========================================
  (
    SELECT jsonb_agg(
           json_build_object(
            'id', fl.foto_lectura_id,
            'path', fl.imagen_url,
            'novelty', fl.descripcion
           )
        )
    FROM foto_lectura fl
    WHERE fl.lectura_id = l.lectura_id
  ) AS "images",

  l.mes_lectura AS "reading_month",
  substring(l.mes_lectura FROM 1 FOR 4)::integer AS "reading_year",
  CASE substring(l.mes_lectura FROM 6 FOR 2)::integer
      WHEN 1  THEN 'ENERO'
      WHEN 2  THEN 'FEBRERO'
      WHEN 3  THEN 'MARZO'
      WHEN 4  THEN 'ABRIL'
      WHEN 5  THEN 'MAYO'
      WHEN 6  THEN 'JUNIO'
      WHEN 7  THEN 'JULIO'
      WHEN 8  THEN 'AGOSTO'
      WHEN 9  THEN 'SEPTIEMBRE'
      WHEN 10 THEN 'OCTUBRE'
      WHEN 11 THEN 'NOVIEMBRE'
      WHEN 12 THEN 'DICIEMBRE'
      ELSE 'Mes inválido'
  END AS "reading_month_name",
  l.novedad AS "novelty",
  (l.lectura_actual - l.lectura_anterior) AS "consumption",
  l.observacion AS "observation",
  -- ==========================================

  -- LÓGICA DE NEGOCIO
  CASE
    WHEN pme.mes_que_toca = ma.mes_hoy
         AND NOT COALESCE(lmae.ya_tomada_mes_actual, false)
    THEN true
    ELSE false
  END AS "has_current_reading",

  -- DEBUG
  pme.mes_que_toca AS "next_month_to_take_debug",
  ma.mes_hoy AS "current_month_debug",
  COALESCE(lmae.ya_tomada_mes_actual, false) AS "already_taken_current_month_debug",
  l.mes_lectura_trunc AS "reading_month_debug",
  lep.inicio AS "start_date_period",
  lep.fin AS "end_date_period",
  COALESCE(lep.en_periodo, false) AS "in_period_debug",
  est.id_estado AS "connection_state_id",
  est.nombre AS "connection_state_name",
  est.permite_lectura AS "permit_reading",
  CASE
    WHEN ac.coordenadas IS NOT NULL THEN
      json_build_object('lat', ST_Y(ac.coordenadas), 'lng', ST_X(ac.coordenadas))
      ELSE NULL
  END as "connection_location",
  CASE
    WHEN l.ubicacion_captura IS NOT NULL THEN
      json_build_object('lat', ST_Y(l.ubicacion_captura), 'lng', ST_X(l.ubicacion_captura))
      ELSE NULL
  END as "reading_location",
  (
    SELECT jsonb_agg(
        json_build_object(
            'id', ob.observacion_id,
            'title', ob.titulo_observacion,
            'observation', ob.detalle_observacion
        )
    ) FROM observacion ob inner join observacion_lectura ol
      on ob.observacion_id = ol.observacion_id
      where l.lectura_id = ol.lectura_id
  ) AS observations

FROM ultima_lectura_valida l
CROSS JOIN proximo_mes_esperado pme
CROSS JOIN mes_actual ma
CROSS JOIN lectura_mes_actual_existe lmae
LEFT JOIN periodo p ON true
LEFT JOIN lectura_en_periodo lep ON true
JOIN acometida ac ON ac.acometida_id = l.acometida_id
LEFT JOIN cat_estados_acometida est ON ac.estado_id = est.id_estado
LEFT JOIN cliente c ON c.cliente_id = ac.cliente_id
LEFT JOIN ciudadano ci ON ci.ciudadano_id = c.cliente_id
LEFT JOIN empresa e ON e.ruc = c.cliente_id
LEFT JOIN tarifa t ON t.tarifa_id = ac.tarifa_id
LEFT JOIN categoria ct ON ct.categoria_id = t.categoria_id
LEFT JOIN consumo_promedio cp ON cp.acometida_id = ac.acometida_id
LEFT JOIN cliente_contacto cc ON cc.cliente_id = c.cliente_id;
      `;

      const result = await this.databaseService.query<ReadingDetailedSQLResult>(
        query,
        [cadastralKey, yearAndMonth],
      );

      if (result.length === 0) {
        throw new RpcException({
          statusCode: 404,
          message: `No se encontró información de lectura para la clave catastral '${cadastralKey}' y mes '${yearAndMonth}'.`,
        });
      }

      return result.map((r) =>
        ReadingSQLAdapter.fromReadingPostgreSQLResultToReadingDetailedModel(r),
      )[0];
    } catch (error) {
      console.error('Error fetching detailed reading info:', error);
      throw error;
    }
  }

  async generateInitialReadingOnMeterChange(
    acometidaId: string,
    nuevoNumeroMedidor: string,
    sector: number,
    cuenta: number,
    claveCatastral: string,
    fechaInicioLecturas: Date | string,
  ): Promise<void> {
    await this.databaseService.transaction(async (client: IDatabaseClient) => {
      // 1. Obtener ID del estado PEND
      const stateQuery = `SELECT lectura_estado_id FROM lectura_estado WHERE codigo = 'PEND' LIMIT 1;`;
      const stateResult = await client.query<{ lectura_estado_id: number }>(
        stateQuery,
      );
      if (!stateResult || stateResult.length === 0) {
        throw new RpcException({
          statusCode: statusCode.INTERNAL_SERVER_ERROR,
          message: 'Estado PEND no encontrado',
        });
      }
      const pendId = stateResult[0].lectura_estado_id;

      // 2. Buscar si ya existe una lectura en estado PEND para esta acometida
      const findQuery = `
        SELECT lectura_id 
        FROM lectura 
        WHERE acometida_id = ? AND lectura_estado_id = ?
        ORDER BY fecha_lectura DESC, lectura_id DESC 
        LIMIT 1;
      `;
      const findResult = await client.query<{ lectura_id: number }>(findQuery, [
        acometidaId,
        pendId,
      ]);

      let v_lectura_id: number;
      let novedad = `LECTURA INICIAL POR CAMBIO DE MEDIDOR: ${nuevoNumeroMedidor}`;

      if (findResult && findResult.length > 0) {
        v_lectura_id = findResult[0].lectura_id;
        novedad = `ACTUALIZACIÓN DE LECTURA POR CAMBIO DE MEDIDOR: ${nuevoNumeroMedidor}`;
        const updateQuery = `
          UPDATE lectura
          SET observacion = ?,
              updated_at = NOW()
          WHERE lectura_id = ?;
        `;
        await client.execute(updateQuery, [novedad, v_lectura_id]);
      } else {
        const insertQuery = `
          INSERT INTO lectura (
            acometida_id, fecha_lectura, hora_lectura, sector, cuenta, clave_catastral,
            valor_lectura, tasa_alcantarillado, lectura_anterior, lectura_actual,
            novedad, tipo_novedad_lectura_id, lectura_estado_id
          ) VALUES (
            ?, CURRENT_DATE(), CURRENT_TIME(), ?, ?, ?, 0, 0, 0, 0, ?, 8, ?
          );
        `;
        const insertResult = await client.execute(insertQuery, [
          acometidaId,
          sector,
          cuenta,
          claveCatastral,
          novedad,
          pendId,
        ]);
        v_lectura_id = insertResult.insertId;
      }

      // 3. Contar lecturas completadas (REAL o FACT)
      const countQuery = `
        SELECT COUNT(*) as count_completadas
        FROM lectura l
        JOIN lectura_estado le ON le.lectura_estado_id = l.lectura_estado_id
        WHERE l.acometida_id = ? AND le.codigo IN ('REAL', 'FACT');
      `;
      const countResult = await client.query<{ count_completadas: string }>(
        countQuery,
        [acometidaId],
      );
      const countCompletadas = parseInt(countResult[0].count_completadas, 10);

      // 4. Calcular e insertar en siguiente_lectura
      const upsertSiguienteLecturaQuery = `
        INSERT INTO siguiente_lectura (
            acometida_id,
            ultima_lectura_id,
            fecha_siguiente_lectura,
            fecha_inicio_periodo,
            fecha_fin_periodo
        ) 
        SELECT 
            ?, 
            ?, 
            DATE_ADD(?, INTERVAL (? + 1) MONTH), 
            DATE_FORMAT(DATE_ADD(?, INTERVAL (? + 1) MONTH), '%Y-%m-01'), 
            LAST_DAY(DATE_ADD(?, INTERVAL (? + 1) MONTH))
        ON DUPLICATE KEY UPDATE
            ultima_lectura_id = VALUES(ultima_lectura_id),
            fecha_siguiente_lectura = VALUES(fecha_siguiente_lectura),
            fecha_inicio_periodo = VALUES(fecha_inicio_periodo),
            fecha_fin_periodo = VALUES(fecha_fin_periodo);
      `;

      const fechaBaseStr =
        fechaInicioLecturas instanceof Date
          ? fechaInicioLecturas.toISOString().split('T')[0]
          : fechaInicioLecturas;

      await client.execute(upsertSiguienteLecturaQuery, [
        acometidaId,
        v_lectura_id,
        fechaBaseStr,
        countCompletadas,
        fechaBaseStr,
        countCompletadas,
        fechaBaseStr,
        countCompletadas,
      ]);
    });
  }

  async getReadingAdjustmentHistoryByReadingId(
    readingId: number,
  ): Promise<HistorialAjusteLectura[]> {
    const query = `
        SELECT
            l.ajuste_id,
            l.lectura_id,
            l.tipo_ajuste_id,
            l.usuario_id,
            l.fecha_solicitud,
            l.lectura_anterior_previa,
            l.lectura_actual_previa,
            l.consumo_previo,
            l.lectura_anterior_nueva,
            l.lectura_actual_nueva,
            l.consumo_nuevo,
            l.justificacion,
            l.evidencia_url,
            l.estado_aprobacion,
            l.fecha_aprobacion,
            l.observacion_aprobacion,
            l.created_at
        FROM
            historial_ajuste_lectura l
        WHERE
            l.lectura_id = $1;
      `;
    const result =
      await this.databaseService.query<HistorialAjusteLecturaSqlResult>(query, [
        readingId,
      ]);
    const historialAjusteLectura: HistorialAjusteLectura[] = result.map((row) =>
      ReadingSQLAdapter.toHistorialAjusteLectura(row),
    );

    return historialAjusteLectura || [];
  }

  async getActiveTrashRateByCadastralKey(
    _cadastralKey: string,
  ): Promise<TrashRateAssignmentModel | null> {
    return null;
  }

  async getActiveTrashRateConfig(
    _categoryId: number,
    _versionSheet?: string,
  ): Promise<TrashRateCategoryTariffModel | null> {
    return null;
  }
}
