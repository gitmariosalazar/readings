import { ConceptDetailResponse } from '../../../application/dtos/response/reading-basic.response';

export interface ReadingDateRange {
  readonly fromMonth: string;
  readonly toMonth: string;
}

export interface ReadingLocation {
  lat: number;
  lng: number;
}

export interface ReadingUser {
  userId: string;
  username: string;
  fullName: string;
}

export interface ReadingUpdater extends ReadingUser {
  updatedAt: string | Date | null;
}

export interface ReadingPhoto {
  photoId: number;
  url: string;
  description: string | null;
  createdAt: string | Date | null;
}

export interface ReadingObservation {
  observationId: number;
  title: string;
  description: string | null;
  createdAt: string | Date | null;
}

export interface ConnectionReadingDetail {
  readingId: number;
  connectionId: string;
  address: string | null;
  readingCode: string | null;
  cardId: string | null;
  clientName: string | null;
  meterNumber: string | null;
  readingYear: number;
  readingMonthName: string;
  readingMonth: string; // Formato 'YYYY-MM'
  readingDate: string | Date;
  readingTime: string | null;
  previousReading: number;
  currentReading: number;
  consumption: number;
  observation: string | null;
  readingValue: number;
  locationReading: ReadingLocation | null;
  createdBy: ReadingUser | null;
  updatedBy: ReadingUpdater[];
  photos: ReadingPhoto[];
  observations: ReadingObservation[];
  conceptDetails: ConceptDetailResponse[] | null;
}
