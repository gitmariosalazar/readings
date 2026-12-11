import { DomainValidationError } from '../errors/domain-validation.error';
import { ReadingDateRange } from '../schemas/response/reading-history';

const YEAR_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * Immutable Value Object representing a validated YYYY-MM date range.
 * Enforces format validity and chronological ordering (fromMonth <= toMonth).
 */
export class YearMonthRange implements ReadingDateRange {
  readonly fromMonth: string;
  readonly toMonth: string;

  private constructor(fromMonth: string, toMonth: string) {
    this.fromMonth = fromMonth;
    this.toMonth = toMonth;
  }

  static create(dateRange?: Partial<ReadingDateRange> | null): YearMonthRange {
    const rawFromMonth =
      typeof dateRange?.fromMonth === 'string'
        ? dateRange.fromMonth.trim()
        : '';
    const rawToMonth =
      typeof dateRange?.toMonth === 'string' ? dateRange.toMonth.trim() : '';

    if (!rawFromMonth || !rawToMonth) {
      throw new DomainValidationError('From month and to month are required');
    }

    if (!YEAR_MONTH_REGEX.test(rawFromMonth)) {
      throw new DomainValidationError(
        `Invalid fromMonth format "${rawFromMonth}". Expected YYYY-MM`,
      );
    }

    if (!YEAR_MONTH_REGEX.test(rawToMonth)) {
      throw new DomainValidationError(
        `Invalid toMonth format "${rawToMonth}". Expected YYYY-MM`,
      );
    }

    if (rawFromMonth > rawToMonth) {
      throw new DomainValidationError(
        `fromMonth (${rawFromMonth}) cannot be greater than toMonth (${rawToMonth})`,
      );
    }

    return new YearMonthRange(rawFromMonth, rawToMonth);
  }
}
