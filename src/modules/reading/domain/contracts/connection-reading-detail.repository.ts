import {
  ConnectionReadingDetail,
  ReadingDateRange,
} from '../schemas/response/reading-history';

/** Injection token for IConnectionReadingDetailRepository implementations (DIP). */
export const CONNECTION_READING_DETAIL_REPOSITORY = Symbol(
  'CONNECTION_READING_DETAIL_REPOSITORY',
);

/**
 * Segregated read repository contract (ISP + DIP) for querying
 * detailed reading history by cadastral key and YYYY-MM date range.
 */
export interface IConnectionReadingDetailRepository {
  findReadingDetailByCadastralKey(
    cadastralKey: string,
    dateRange: ReadingDateRange,
  ): Promise<ConnectionReadingDetail[]>;
}
