export class ReadingHistoryModel {
  constructor(
    public readingId: number,
    public connectionId: string,
    public cardId: string,
    public clientName: string,
    public meterNumber: string,
    public readingYear: number,
    public readingMonth: string,
    public readingDate: Date,
    public readingTime: string,
    public previousReading: number,
    public currentReading: number,
    public consumption: number,
    public observation: string,
    public readingValue: number,
    public locationReading?: { lat: number; lng: number } | null,
  ) {}
}
