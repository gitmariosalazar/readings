import { ConceptDetailResponse } from '../../application/dtos/response/reading-basic.response';
import {
  ConnectionReadingDetail,
  ReadingLocation,
  ReadingUser,
  ReadingUpdater,
  ReadingPhoto,
  ReadingObservation,
} from '../../domain/schemas/response/reading-history';
import { ConceptDetailSqlResult } from '../interfaces/sql/reading-sql.result.interface';
import {
  ConnectionReadingDetailSqlResult,
  ReadingLocationSqlResult,
  ReadingUserSqlResult,
  ReadingUpdaterSqlResult,
  ReadingPhotoSqlResult,
  ReadingObservationSqlResult,
} from '../interfaces/sql/reading.sql.history-result';

export class ConnectionReadingDetailMapper {
  static toDomain(
    sql: ConnectionReadingDetailSqlResult,
  ): ConnectionReadingDetail {
    return {
      readingId: this.toSafeNumber(sql.reading_id),
      connectionId: sql.connection_id,
      address: sql.address ?? null,
      readingCode: sql.reading_code ?? null,
      cardId: sql.card_id ?? null,
      clientName: sql.client_name ?? null,
      meterNumber: sql.meter_number ?? null,
      readingYear: this.toSafeNumber(sql.reading_year),
      readingMonthName: sql.reading_month_name,
      readingMonth: sql.reading_month,
      readingDate: sql.reading_date,
      readingTime: sql.reading_time ?? null,
      previousReading: this.toSafeNumber(sql.previous_reading),
      currentReading: this.toSafeNumber(sql.current_reading),
      consumption: this.toSafeNumber(sql.consumption),
      observation: sql.observation ?? null,
      readingValue: this.toSafeNumber(sql.reading_value),
      locationReading: sql.location_reading
        ? this.mapLocation(sql.location_reading)
        : null,
      createdBy: sql.created_by ? this.mapUser(sql.created_by) : null,
      updatedBy: Array.isArray(sql.updated_by)
        ? sql.updated_by.map((updater) => this.mapUpdater(updater))
        : [],
      photos: Array.isArray(sql.photos)
        ? sql.photos.map((photo) => this.mapPhoto(photo))
        : [],
      observations: Array.isArray(sql.observations)
        ? sql.observations.map((obs) => this.mapObservation(obs))
        : [],
      conceptDetails: Array.isArray(sql.concept_details)
        ? sql.concept_details.map((concept) => this.mapConceptDetail(concept))
        : null,
    };
  }

  static toDomainList(
    rows: readonly ConnectionReadingDetailSqlResult[],
  ): ConnectionReadingDetail[] {
    return rows.map((row) => this.toDomain(row));
  }

  private static toSafeNumber(
    value: number | string | null | undefined,
  ): number {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private static mapLocation(sql: ReadingLocationSqlResult): ReadingLocation {
    return {
      lat: this.toSafeNumber(sql.lat),
      lng: this.toSafeNumber(sql.lng),
    };
  }

  private static mapUser(sql: ReadingUserSqlResult): ReadingUser {
    return {
      userId: String(sql.user_id),
      username: sql.username,
      fullName: sql.full_name,
    };
  }

  private static mapUpdater(sql: ReadingUpdaterSqlResult): ReadingUpdater {
    return {
      userId: String(sql.user_id),
      username: sql.username,
      fullName: sql.full_name,
      updatedAt: sql.updated_at ?? null,
    };
  }

  private static mapPhoto(sql: ReadingPhotoSqlResult): ReadingPhoto {
    return {
      photoId: this.toSafeNumber(sql.photo_id),
      url: sql.url,
      description: sql.description ?? null,
      createdAt: sql.created_at ?? null,
    };
  }

  private static mapObservation(
    sql: ReadingObservationSqlResult,
  ): ReadingObservation {
    return {
      observationId: this.toSafeNumber(sql.observation_id),
      title: sql.title,
      description: sql.description ?? null,
      createdAt: sql.created_at ?? null,
    };
  }
  private static mapConceptDetail(
    sql: ConceptDetailSqlResult,
  ): ConceptDetailResponse {
    return {
      code: sql.code,
      name: sql.name,
      order: this.toSafeNumber(sql.order),
      amount: this.toSafeNumber(sql.amount),
      formula: sql.formula,
      conceptId: this.toSafeNumber(sql.concept_id),
      description: sql.description,
      defaultValue: sql.default_value,
      tariffVersion: sql.tariff_version,
      calculationBase: this.toSafeNumber(sql.calculation_base),
      calculationType: sql.calculation_type,
      isCompanyService: Boolean(sql.is_company_service),
      percentageApplied:
        sql.percentage_applied !== null && sql.percentage_applied !== undefined
          ? this.toSafeNumber(sql.percentage_applied)
          : null,
    };
  }
}
