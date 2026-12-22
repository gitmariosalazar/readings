import {
  ConnectionReadingDetail,
  ReadingLocation,
  ReadingObservation,
  ReadingPhoto,
  ReadingUpdater,
  ReadingUser,
} from '../../domain/schemas/response/reading-history';
import { ConceptDetailResponse } from '../dtos/response/reading-basic.response';
import {
  ConnectionReadingDetailResponse,
  ReadingLocationResponse,
  ReadingObservationResponse,
  ReadingPhotoResponse,
  ReadingUpdaterResponse,
  ReadingUserResponse,
} from '../dtos/response/connection-reading-detail.response';

/**
 * Pure Application Layer mapper (SRP) decoupling Domain models from
 * Application Response DTOs returned across microservice boundaries.
 */
export class ConnectionReadingDetailResponseMapper {
  static toResponse(
    domain: ConnectionReadingDetail,
  ): ConnectionReadingDetailResponse {
    return {
      readingId: domain.readingId,
      connectionId: domain.connectionId,
      address: domain.address,
      readingCode: domain.readingCode,
      cardId: domain.cardId,
      clientName: domain.clientName,
      meterNumber: domain.meterNumber,
      readingYear: domain.readingYear,
      readingMonthName: domain.readingMonthName,
      readingMonth: domain.readingMonth,
      readingDate: domain.readingDate,
      readingTime: domain.readingTime,
      previousReading: domain.previousReading,
      currentReading: domain.currentReading,
      consumption: domain.consumption,
      observation: domain.observation,
      readingValue: domain.readingValue,
      locationReading: domain.locationReading
        ? this.mapLocation(domain.locationReading)
        : null,
      createdBy: domain.createdBy ? this.mapUser(domain.createdBy) : null,
      updatedBy: domain.updatedBy.map((updater) => this.mapUpdater(updater)),
      photos: domain.photos.map((photo) => this.mapPhoto(photo)),
      observations: domain.observations.map((obs) => this.mapObservation(obs)),
      conceptDetails: domain.conceptDetails
        ? domain.conceptDetails.map((concept) => this.mapConceptDetail(concept))
        : null,
    };
  }

  static toResponseList(
    items: readonly ConnectionReadingDetail[],
  ): ConnectionReadingDetailResponse[] {
    return items.map((item) => this.toResponse(item));
  }

  private static mapLocation(
    location: ReadingLocation,
  ): ReadingLocationResponse {
    return {
      lat: location.lat,
      lng: location.lng,
    };
  }

  private static mapUser(user: ReadingUser): ReadingUserResponse {
    return {
      userId: user.userId,
      username: user.username,
      fullName: user.fullName,
    };
  }

  private static mapUpdater(updater: ReadingUpdater): ReadingUpdaterResponse {
    return {
      userId: updater.userId,
      username: updater.username,
      fullName: updater.fullName,
      updatedAt: updater.updatedAt,
    };
  }

  private static mapPhoto(photo: ReadingPhoto): ReadingPhotoResponse {
    return {
      photoId: photo.photoId,
      url: photo.url,
      description: photo.description,
      createdAt: photo.createdAt,
    };
  }

  private static mapObservation(
    observation: ReadingObservation,
  ): ReadingObservationResponse {
    return {
      observationId: observation.observationId,
      title: observation.title,
      description: observation.description,
      createdAt: observation.createdAt,
    };
  }

  private static mapConceptDetail(
    concept: ConceptDetailResponse,
  ): ConceptDetailResponse {
    return {
      code: concept.code,
      name: concept.name,
      order: concept.order,
      amount: concept.amount,
      formula: concept.formula,
      conceptId: concept.conceptId,
      description: concept.description,
      defaultValue: concept.defaultValue,
      tariffVersion: concept.tariffVersion,
      calculationBase: concept.calculationBase,
      calculationType: concept.calculationType,
      isCompanyService: concept.isCompanyService,
      percentageApplied: concept.percentageApplied,
    };
  }
}
