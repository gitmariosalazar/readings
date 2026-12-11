export interface ReadingDateRangeRequest {
  readonly fromMonth: string;
  readonly toMonth: string;
}

export interface GetConnectionReadingDetailHistoryRequest {
  readonly cadastralKey: string;
  readonly dateRange: ReadingDateRangeRequest;
}
