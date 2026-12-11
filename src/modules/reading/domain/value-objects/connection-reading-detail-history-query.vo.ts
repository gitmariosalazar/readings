import { DomainValidationError } from '../errors/domain-validation.error';
import { ReadingDateRange } from '../schemas/response/reading-history';
import { YearMonthRange } from './year-month-range.vo';

/**
 * Immutable Value Object encapsulating the validated query criteria for
 * retrieving a connection's detailed reading history.
 */
export class ConnectionReadingDetailHistoryQuery {
  readonly cadastralKey: string;
  readonly dateRange: YearMonthRange;

  private constructor(cadastralKey: string, dateRange: YearMonthRange) {
    this.cadastralKey = cadastralKey;
    this.dateRange = dateRange;
  }

  static create(
    cadastralKey?: string | null,
    dateRange?: Partial<ReadingDateRange> | null,
  ): ConnectionReadingDetailHistoryQuery {
    const normalizedCadastralKey =
      typeof cadastralKey === 'string' ? cadastralKey.trim() : '';

    if (!normalizedCadastralKey) {
      throw new DomainValidationError('Cadastral key is required');
    }

    const validatedDateRange = YearMonthRange.create(dateRange);

    return new ConnectionReadingDetailHistoryQuery(
      normalizedCadastralKey,
      validatedDateRange,
    );
  }
}
