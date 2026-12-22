import { ConceptDetailResponse } from './reading-basic.response';

export interface ReadingLocationResponse {
  lat: number;
  lng: number;
}

export interface ReadingUserResponse {
  userId: string;
  username: string;
  fullName: string;
}

export interface ReadingUpdaterResponse extends ReadingUserResponse {
  updatedAt: string | Date | null;
}

export interface ReadingPhotoResponse {
  photoId: number;
  url: string;
  description: string | null;
  createdAt: string | Date | null;
}

export interface ReadingObservationResponse {
  observationId: number;
  title: string;
  description: string | null;
  createdAt: string | Date | null;
}

export interface ConnectionReadingDetailResponse {
  readingId: number;
  connectionId: string;
  address: string | null;
  readingCode: string | null;
  cardId: string | null;
  clientName: string | null;
  meterNumber: string | null;
  readingYear: number;
  readingMonthName: string;
  readingMonth: string;
  readingDate: string | Date;
  readingTime: string | null;
  previousReading: number;
  currentReading: number;
  consumption: number;
  observation: string | null;
  readingValue: number;
  locationReading: ReadingLocationResponse | null;
  createdBy: ReadingUserResponse | null;
  updatedBy: ReadingUpdaterResponse[];
  photos: ReadingPhotoResponse[];
  observations: ReadingObservationResponse[];
  conceptDetails: ConceptDetailResponse[] | null;
}
