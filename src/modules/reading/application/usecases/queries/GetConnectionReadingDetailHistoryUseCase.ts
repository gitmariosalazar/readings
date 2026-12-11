import { Inject, Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { statusCode } from '../../../../../settings/environments/status-code';
import {
  CONNECTION_READING_DETAIL_REPOSITORY,
  IConnectionReadingDetailRepository,
} from '../../../domain/contracts/connection-reading-detail.repository';
import { DomainValidationError } from '../../../domain/errors/domain-validation.error';
import { ConnectionReadingDetailHistoryQuery } from '../../../domain/value-objects/connection-reading-detail-history-query.vo';
import { GetConnectionReadingDetailHistoryRequest } from '../../dtos/request/get-connection-reading-detail-history.request';
import { ConnectionReadingDetailResponse } from '../../dtos/response/connection-reading-detail.response';
import { ConnectionReadingDetailResponseMapper } from '../../mappers/connection-reading-detail-response.mapper';

/**
 * Query Use Case (SRP + DIP + ISP):
 * Retrieves the detailed reading history for a connection within a validated
 * YYYY-MM date range using the segregated IConnectionReadingDetailRepository port.
 */
@Injectable()
export class GetConnectionReadingDetailHistoryUseCase {
  constructor(
    @Inject(CONNECTION_READING_DETAIL_REPOSITORY)
    private readonly connectionReadingDetailRepository: IConnectionReadingDetailRepository,
  ) {}

  async execute(
    request: GetConnectionReadingDetailHistoryRequest,
  ): Promise<ConnectionReadingDetailResponse[]> {
    let query: ConnectionReadingDetailHistoryQuery;
    try {
      query = ConnectionReadingDetailHistoryQuery.create(
        request?.cadastralKey,
        request?.dateRange,
      );
    } catch (error: unknown) {
      if (error instanceof DomainValidationError) {
        throw new RpcException({
          statusCode: statusCode.BAD_REQUEST,
          message: error.message,
        });
      }
      throw error;
    }

    const details =
      await this.connectionReadingDetailRepository.findReadingDetailByCadastralKey(
        query.cadastralKey,
        query.dateRange,
      );

    if (!details || details.length === 0) {
      throw new RpcException({
        statusCode: statusCode.NOT_FOUND,
        message: `No reading details found for cadastral key "${query.cadastralKey}" between ${query.dateRange.fromMonth} and ${query.dateRange.toMonth}`,
      });
    }

    return ConnectionReadingDetailResponseMapper.toResponseList(details);
  }
}
