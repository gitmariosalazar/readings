import { ConceptDetailSqlResult } from './reading-sql.result.interface';

export interface ReadingLocationSqlResult {
  lat: number | string;
  lng: number | string;
}

export interface ReadingUserSqlResult {
  user_id: string;
  username: string;
  full_name: string;
}

export interface ReadingUpdaterSqlResult extends ReadingUserSqlResult {
  updated_at: string | Date | null;
}

export interface ReadingPhotoSqlResult {
  photo_id: number | string;
  url: string;
  description: string | null;
  created_at: string | Date | null;
}

export interface ReadingObservationSqlResult {
  observation_id: number | string;
  title: string;
  description: string | null;
  created_at: string | Date | null;
}

export interface ConnectionReadingDetailSqlResult {
  reading_id: number | string;
  connection_id: string;
  address: string | null;
  reading_code: string | null;
  card_id: string | null;
  client_name: string | null;
  meter_number: string | null;
  reading_year: number | string;
  reading_month_name: string;
  reading_month: string; // Formato 'YYYY-MM'
  reading_date: string | Date;
  reading_time: string | null;
  previous_reading: number | string;
  current_reading: number | string;
  consumption: number | string;
  observation: string | null;
  reading_value: number | string;
  location_reading: ReadingLocationSqlResult | null;
  created_by: ReadingUserSqlResult | null;
  updated_by: ReadingUpdaterSqlResult[] | null;
  photos: ReadingPhotoSqlResult[] | null;
  observations: ReadingObservationSqlResult[] | null;
  concept_details: ConceptDetailSqlResult[] | null;
}
